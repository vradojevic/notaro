import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  DEFAULT_CAMERA,
  ZOOM_SENSITIVITY,
  panCamera,
  screenToWorld,
  zoomAtPoint,
} from './camera.ts';
import {
  renderActiveLayer,
  renderBaseLayer,
  resizeCanvasToDisplaySize,
} from './renderer.ts';
import {
  DEFAULT_PEN_STYLE,
  buildStrokePath2D,
  clampPressure,
  computeStrokeBounds,
  normalizePointerType,
} from './stroke.ts';
import type {
  ActiveStrokePreview,
  Camera,
  DebugTelemetry,
  InputPointerType,
  Point2D,
  PointerEventSource,
  RenderStroke,
  StrokePoint,
  ToolMode,
} from './types.ts';

export interface CanvasViewportHandle {
  clear: () => void;
  resetView: () => void;
}

interface CanvasViewportProps {
  tool: ToolMode;
  onSelectTool: (tool: ToolMode) => void;
  onTelemetryChange: (telemetry: DebugTelemetry) => void;
}

type InteractionMode = 'idle' | 'drawing' | 'panning';

let fallbackStrokeCounter = 0;

function createStrokeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  fallbackStrokeCounter += 1;
  return `stroke-${Date.now()}-${fallbackStrokeCounter}`;
}

function normalizeWheelDelta(delta: number, deltaMode: number): number {
  if (deltaMode === WheelEvent.DOM_DELTA_LINE) {
    return delta * 16;
  }
  if (deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    return delta * 800;
  }
  return delta;
}

function getCoalescedSamples(event: PointerEvent): readonly PointerEvent[] {
  if (typeof event.getCoalescedEvents === 'function') {
    const coalesced = event.getCoalescedEvents();
    if (coalesced.length > 0) {
      return coalesced;
    }
  }
  return [event];
}

export const CanvasViewport = forwardRef<
  CanvasViewportHandle,
  CanvasViewportProps
>(function CanvasViewport({ tool, onSelectTool, onTelemetryChange }, ref) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const baseCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const activeCtxRef = useRef<CanvasRenderingContext2D | null>(null);

  // Latest props stored in refs so native listeners stay bound once with zero churn
  const toolRef = useRef<ToolMode>(tool);
  toolRef.current = tool;
  const onSelectToolRef = useRef(onSelectTool);
  onSelectToolRef.current = onSelectTool;
  const onTelemetryChangeRef = useRef(onTelemetryChange);
  onTelemetryChangeRef.current = onTelemetryChange;

  // Imperative canvas state (never triggers React re-renders during active drawing)
  const cameraRef = useRef<Camera>(DEFAULT_CAMERA);
  const strokesRef = useRef<RenderStroke[]>([]);
  const viewportSizeRef = useRef<{ width: number; height: number; dpr: number }>({
    width: 1,
    height: 1,
    dpr: 1,
  });

  // Active interaction refs
  const interactionModeRef = useRef<InteractionMode>('idle');
  const activePointerIdRef = useRef<number | null>(null);
  const activePointerTypeRef = useRef<InputPointerType>('mouse');
  const activePointsRef = useRef<StrokePoint[]>([]);
  const strokeUsesRawUpdateRef = useRef<boolean>(false);
  const lastPanScreenRef = useRef<Point2D>({ x: 0, y: 0 });
  const isSpacePressedRef = useRef<boolean>(false);

  // Dirty flags & rAF scheduling
  const baseDirtyRef = useRef<boolean>(true);
  const activeDirtyRef = useRef<boolean>(false);
  const telemetryDirtyRef = useRef<boolean>(false);
  const rafIdRef = useRef<number | null>(null);

  // Latest telemetry values pushed to React at most once per animation frame
  const telemetryRef = useRef<DebugTelemetry>({
    pointerType: 'idle',
    pressure: 0,
    zoomPercent: 100,
    strokeCount: 0,
    eventSource: 'idle',
    isSpacePanning: false,
  });

  // Cursor state (only changes on tool/space/pan start-end, never per move frame)
  const [cursorState, setCursorState] = useState<'pen' | 'grab' | 'grabbing'>('pen');

  useEffect(() => {
    if (interactionModeRef.current === 'panning') {
      setCursorState('grabbing');
    } else if (tool === 'pan' || isSpacePressedRef.current) {
      setCursorState('grab');
    } else {
      setCursorState('pen');
    }
  }, [tool]);

  const scheduleFrameRef = useRef<() => void>(() => {});

  const updateTelemetryRefValues = (patch: Partial<DebugTelemetry>) => {
    const prev = telemetryRef.current;
    const next: DebugTelemetry = {
      pointerType: patch.pointerType ?? prev.pointerType,
      pressure: patch.pressure ?? prev.pressure,
      zoomPercent: patch.zoomPercent ?? prev.zoomPercent,
      strokeCount: patch.strokeCount ?? prev.strokeCount,
      eventSource: patch.eventSource ?? prev.eventSource,
      isSpacePanning: patch.isSpacePanning ?? prev.isSpacePanning,
    };

    if (
      next.pointerType === prev.pointerType &&
      Math.abs(next.pressure - prev.pressure) < 0.0005 &&
      next.zoomPercent === prev.zoomPercent &&
      next.strokeCount === prev.strokeCount &&
      next.eventSource === prev.eventSource &&
      next.isSpacePanning === prev.isSpacePanning
    ) {
      return;
    }

    telemetryRef.current = next;
    telemetryDirtyRef.current = true;
    scheduleFrameRef.current();
  };

  useImperativeHandle(
    ref,
    () => ({
      clear() {
        strokesRef.current = [];
        activePointsRef.current = [];
        interactionModeRef.current = 'idle';
        activePointerIdRef.current = null;
        baseDirtyRef.current = true;
        activeDirtyRef.current = true;
        updateTelemetryRefValues({ strokeCount: 0 });
        scheduleFrameRef.current();
      },
      resetView() {
        cameraRef.current = DEFAULT_CAMERA;
        baseDirtyRef.current = true;
        activeDirtyRef.current = true;
        updateTelemetryRefValues({
          zoomPercent: Math.round(DEFAULT_CAMERA.zoom * 100),
        });
        scheduleFrameRef.current();
      },
    }),
    [],
  );

  useEffect(() => {
    const container = containerRef.current;
    const baseCanvas = baseCanvasRef.current;
    const activeCanvas = activeCanvasRef.current;
    if (!container || !baseCanvas || !activeCanvas) {
      return;
    }

    // Base layer is opaque; active overlay stays synchronized to prevent DWM flicker on Windows
    const baseCtx = baseCanvas.getContext('2d', { alpha: false });
    const activeCtx = activeCanvas.getContext('2d', { alpha: true });
    if (!baseCtx || !activeCtx) {
      return;
    }

    baseCtxRef.current = baseCtx;
    activeCtxRef.current = activeCtx;

    const flushFrame = () => {
      rafIdRef.current = null;

      const { width, height, dpr } = viewportSizeRef.current;
      const camera = cameraRef.current;

      if (baseDirtyRef.current && baseCtxRef.current) {
        baseDirtyRef.current = false;
        renderBaseLayer(
          baseCtxRef.current,
          width,
          height,
          dpr,
          camera,
          strokesRef.current,
        );
      }

      if (activeDirtyRef.current && activeCtxRef.current) {
        activeDirtyRef.current = false;
        const points = activePointsRef.current;
        let preview: ActiveStrokePreview | null = null;
        if (points.length > 0) {
          preview = {
            style: DEFAULT_PEN_STYLE,
            path2d: buildStrokePath2D(
              points,
              activePointerTypeRef.current,
              DEFAULT_PEN_STYLE,
              false,
            ),
          };
        }
        renderActiveLayer(
          activeCtxRef.current,
          width,
          height,
          dpr,
          camera,
          preview,
        );
      }

      if (telemetryDirtyRef.current) {
        telemetryDirtyRef.current = false;
        onTelemetryChangeRef.current(telemetryRef.current);
      }
    };

    const scheduleFrame = () => {
      if (rafIdRef.current !== null) {
        return;
      }
      rafIdRef.current = window.requestAnimationFrame(flushFrame);
    };
    scheduleFrameRef.current = scheduleFrame;

    const syncCanvasSizes = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);
      const dpr = window.devicePixelRatio || 1;

      viewportSizeRef.current = { width, height, dpr };
      resizeCanvasToDisplaySize(baseCanvas, width, height, dpr);
      resizeCanvasToDisplaySize(activeCanvas, width, height, dpr);

      baseDirtyRef.current = true;
      activeDirtyRef.current = true;
      scheduleFrame();
    };

    syncCanvasSizes();

    const resizeObserver = new ResizeObserver(() => {
      syncCanvasSizes();
    });
    resizeObserver.observe(container);

    // Watch for display DPI changes (e.g. moving window across monitors)
    let dprMediaQuery: MediaQueryList | null = null;
    const watchDpr = () => {
      dprMediaQuery?.removeEventListener('change', handleDprChange);
      dprMediaQuery = window.matchMedia(
        `(resolution: ${window.devicePixelRatio}dppx)`,
      );
      dprMediaQuery.addEventListener('change', handleDprChange);
    };
    const handleDprChange = () => {
      syncCanvasSizes();
      watchDpr();
    };
    watchDpr();

    const getLocalPoint = (event: { clientX: number; clientY: number }): Point2D => {
      const rect = container.getBoundingClientRect();
      return {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
    };

    const appendStrokeSamples = (
      samples: readonly PointerEvent[],
      source: PointerEventSource,
    ) => {
      const rect = container.getBoundingClientRect();
      const camera = cameraRef.current;
      const points = activePointsRef.current;
      let latestPressure = telemetryRef.current.pressure;

      for (let i = 0; i < samples.length; i += 1) {
        const sample = samples[i];
        if (!sample) {
          continue;
        }
        const world = screenToWorld(
          {
            x: sample.clientX - rect.left,
            y: sample.clientY - rect.top,
          },
          camera,
        );
        const pressure = clampPressure(sample.pressure);
        latestPressure = pressure;

        const prev = points[points.length - 1];
        if (
          prev &&
          Math.abs(prev.x - world.x) < 1e-4 &&
          Math.abs(prev.y - world.y) < 1e-4 &&
          Math.abs(prev.pressure - pressure) < 1e-4
        ) {
          continue;
        }

        points.push({ x: world.x, y: world.y, pressure });
      }

      activeDirtyRef.current = true;
      updateTelemetryRefValues({
        pointerType: activePointerTypeRef.current,
        pressure: latestPressure,
        eventSource: source,
      });
      scheduleFrame();
    };

    const finishInteraction = (event: PointerEvent, isCancel: boolean) => {
      if (event.pointerId !== activePointerIdRef.current) {
        return;
      }

      if (container.hasPointerCapture(event.pointerId)) {
        try {
          container.releasePointerCapture(event.pointerId);
        } catch {
          // Capture may already have been released by the browser
        }
      }

      const mode = interactionModeRef.current;
      interactionModeRef.current = 'idle';
      activePointerIdRef.current = null;
      strokeUsesRawUpdateRef.current = false;

      if (mode === 'drawing') {
        const points = activePointsRef.current;

        if (!isCancel && points.length > 0) {
          const local = getLocalPoint(event);
          const world = screenToWorld(local, cameraRef.current);
          const prev = points[points.length - 1];
          const moved =
            prev &&
            (Math.abs(prev.x - world.x) > 1e-4 ||
              Math.abs(prev.y - world.y) > 1e-4);

          if (moved) {
            points.push({
              x: world.x,
              y: world.y,
              pressure: clampPressure(event.pressure),
            });
          }
        }

        if (points.length > 0) {
          const frozenPoints = points.slice();
          const pointerType = activePointerTypeRef.current;
          const committedStroke: RenderStroke = {
            id: createStrokeId(),
            pointerType,
            style: DEFAULT_PEN_STYLE,
            points: frozenPoints,
            bounds: computeStrokeBounds(frozenPoints, DEFAULT_PEN_STYLE.size * 2),
            createdAt: Date.now(),
            path2d: buildStrokePath2D(
              frozenPoints,
              pointerType,
              DEFAULT_PEN_STYLE,
              true,
            ),
          };
          strokesRef.current.push(committedStroke);
        }

        activePointsRef.current = [];
        baseDirtyRef.current = true;
        activeDirtyRef.current = true;
        updateTelemetryRefValues({
          pointerType: normalizePointerType(event.pointerType),
          pressure: clampPressure(event.pressure),
          strokeCount: strokesRef.current.length,
        });
        scheduleFrame();
      }

      if (toolRef.current === 'pan' || isSpacePressedRef.current) {
        setCursorState('grab');
      } else {
        setCursorState('pen');
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      const pointerType = normalizePointerType(event.pointerType);
      const pressure = clampPressure(event.pressure);
      updateTelemetryRefValues({ pointerType, pressure });

      // Prevent secondary pointers (e.g. palm touch while drawing with pen) from interrupting
      if (activePointerIdRef.current !== null) {
        return;
      }

      const isMiddleButton = event.button === 1;
      const isPrimaryButton = event.button === 0;

      if (!isMiddleButton && !isPrimaryButton) {
        return;
      }

      event.preventDefault();

      const local = getLocalPoint(event);

      try {
        container.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture failures on synthetic events
      }

      if (isMiddleButton || toolRef.current === 'pan' || isSpacePressedRef.current) {
        interactionModeRef.current = 'panning';
        activePointerIdRef.current = event.pointerId;
        lastPanScreenRef.current = local;
        setCursorState('grabbing');
        return;
      }

      // Start a new pen/ink stroke
      interactionModeRef.current = 'drawing';
      activePointerIdRef.current = event.pointerId;
      activePointerTypeRef.current = pointerType;
      strokeUsesRawUpdateRef.current = false;

      const world = screenToWorld(local, cameraRef.current);
      activePointsRef.current = [{ x: world.x, y: world.y, pressure }];
      activeDirtyRef.current = true;
      scheduleFrame();
    };

    const handlePointerRawUpdate = (event: PointerEvent) => {
      if (
        interactionModeRef.current !== 'drawing' ||
        event.pointerId !== activePointerIdRef.current
      ) {
        return;
      }

      strokeUsesRawUpdateRef.current = true;
      const samples = getCoalescedSamples(event);
      appendStrokeSamples(samples, 'raw');
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (
        interactionModeRef.current === 'panning' &&
        event.pointerId === activePointerIdRef.current
      ) {
        const local = getLocalPoint(event);
        const dx = local.x - lastPanScreenRef.current.x;
        const dy = local.y - lastPanScreenRef.current.y;
        lastPanScreenRef.current = local;

        cameraRef.current = panCamera(cameraRef.current, dx, dy);
        baseDirtyRef.current = true;
        activeDirtyRef.current = true;
        scheduleFrame();
        return;
      }

      if (
        interactionModeRef.current === 'drawing' &&
        event.pointerId === activePointerIdRef.current
      ) {
        // Skip duplicate ingestion if pointerrawupdate is already delivering samples for this stroke
        if (strokeUsesRawUpdateRef.current) {
          return;
        }
        const samples = getCoalescedSamples(event);
        appendStrokeSamples(samples, 'move');
        return;
      }

      // Live hover telemetry (e.g. hovering stylus above the graphics tablet)
      if (activePointerIdRef.current === null) {
        updateTelemetryRefValues({
          pointerType: normalizePointerType(event.pointerType),
          pressure: clampPressure(event.pressure),
        });
      }
    };

    const handlePointerUp = (event: PointerEvent) => {
      finishInteraction(event, false);
    };

    const handlePointerCancel = (event: PointerEvent) => {
      finishInteraction(event, true);
    };

    const handleLostPointerCapture = (event: PointerEvent) => {
      finishInteraction(event, false);
    };

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();

      const dx = normalizeWheelDelta(event.deltaX, event.deltaMode);
      const dy = normalizeWheelDelta(event.deltaY, event.deltaMode);

      if (event.ctrlKey || event.metaKey) {
        // Clamp extreme per-event jumps while keeping mouse wheel and trackpad pinch smooth
        const clampedDy = Math.max(-250, Math.min(250, dy));
        const zoomFactor = Math.exp(-clampedDy * ZOOM_SENSITIVITY);
        const anchor = getLocalPoint(event);

        cameraRef.current = zoomAtPoint(
          cameraRef.current,
          anchor,
          cameraRef.current.zoom * zoomFactor,
        );
        baseDirtyRef.current = true;
        activeDirtyRef.current = true;
        updateTelemetryRefValues({
          zoomPercent: Math.round(cameraRef.current.zoom * 100),
        });
        scheduleFrame();
        return;
      }

      // Plain wheel pans the canvas (Shift + wheel pans horizontally on standard mice)
      const panDx = event.shiftKey && dx === 0 ? -dy : -dx;
      const panDy = event.shiftKey && dx === 0 ? 0 : -dy;

      cameraRef.current = panCamera(cameraRef.current, panDx, panDy);
      baseDirtyRef.current = true;
      activeDirtyRef.current = true;
      scheduleFrame();
    };

    const handleMouseDown = (event: MouseEvent) => {
      // Prevent Windows Chromium middle-click autoscroll icon
      if (event.button === 1) {
        event.preventDefault();
      }
    };

    const handleAuxClick = (event: MouseEvent) => {
      if (event.button === 1) {
        event.preventDefault();
      }
    };

    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      // Prevent WebView2 built-in browser zoom and map Ctrl+0 to Reset View
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        if (event.key === '0') {
          event.preventDefault();
          cameraRef.current = DEFAULT_CAMERA;
          baseDirtyRef.current = true;
          activeDirtyRef.current = true;
          updateTelemetryRefValues({
            zoomPercent: Math.round(DEFAULT_CAMERA.zoom * 100),
          });
          scheduleFrame();
          return;
        }
        if (event.key === '+' || event.key === '=' || event.key === '-') {
          event.preventDefault();
          const { width, height } = viewportSizeRef.current;
          const center = { x: width / 2, y: height / 2 };
          const factor = event.key === '-' ? 1 / 1.2 : 1.2;
          cameraRef.current = zoomAtPoint(
            cameraRef.current,
            center,
            cameraRef.current.zoom * factor,
          );
          baseDirtyRef.current = true;
          activeDirtyRef.current = true;
          updateTelemetryRefValues({
            zoomPercent: Math.round(cameraRef.current.zoom * 100),
          });
          scheduleFrame();
          return;
        }
      }

      if (event.code === 'Space') {
        event.preventDefault();
        if (!event.repeat && !isSpacePressedRef.current) {
          isSpacePressedRef.current = true;
          updateTelemetryRefValues({ isSpacePanning: true });
          if (interactionModeRef.current !== 'panning') {
            setCursorState('grab');
          }
        }
        return;
      }

      if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat) {
        const lower = event.key.toLowerCase();
        if (lower === 'p') {
          onSelectToolRef.current('pen');
        } else if (lower === 'h') {
          onSelectToolRef.current('pan');
        }
      }
    };

    const releaseSpacePan = () => {
      if (!isSpacePressedRef.current) {
        return;
      }
      isSpacePressedRef.current = false;
      updateTelemetryRefValues({ isSpacePanning: false });
      if (interactionModeRef.current !== 'panning') {
        setCursorState(toolRef.current === 'pan' ? 'grab' : 'pen');
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        releaseSpacePan();
      }
    };

    const supportsRawUpdate =
      'onpointerrawupdate' in window && window.isSecureContext;

    container.addEventListener('pointerdown', handlePointerDown);
    if (supportsRawUpdate) {
      container.addEventListener(
        'pointerrawupdate',
        handlePointerRawUpdate as EventListener,
      );
    }
    container.addEventListener('pointermove', handlePointerMove);
    container.addEventListener('pointerup', handlePointerUp);
    container.addEventListener('pointercancel', handlePointerCancel);
    container.addEventListener('lostpointercapture', handleLostPointerCapture);
    container.addEventListener('wheel', handleWheel, { passive: false });
    container.addEventListener('mousedown', handleMouseDown);
    container.addEventListener('auxclick', handleAuxClick);
    container.addEventListener('contextmenu', handleContextMenu);

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', releaseSpacePan);

    return () => {
      resizeObserver.disconnect();
      dprMediaQuery?.removeEventListener('change', handleDprChange);

      container.removeEventListener('pointerdown', handlePointerDown);
      if (supportsRawUpdate) {
        container.removeEventListener(
          'pointerrawupdate',
          handlePointerRawUpdate as EventListener,
        );
      }
      container.removeEventListener('pointermove', handlePointerMove);
      container.removeEventListener('pointerup', handlePointerUp);
      container.removeEventListener('pointercancel', handlePointerCancel);
      container.removeEventListener(
        'lostpointercapture',
        handleLostPointerCapture,
      );
      container.removeEventListener('wheel', handleWheel);
      container.removeEventListener('mousedown', handleMouseDown);
      container.removeEventListener('auxclick', handleAuxClick);
      container.removeEventListener('contextmenu', handleContextMenu);

      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', releaseSpacePan);

      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`canvas-viewport cursor-${cursorState}`}
      aria-label="Infinite vector drawing canvas"
    >
      <canvas ref={baseCanvasRef} className="canvas-layer" />
      <canvas ref={activeCanvasRef} className="canvas-layer canvas-layer-active" />
    </div>
  );
});
