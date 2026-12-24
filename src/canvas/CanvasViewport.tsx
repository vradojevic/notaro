import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useMemo,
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
import { getViewportCursor } from './cursor.ts';
import { StrokeHistory, type RemovedEntry } from './history.ts';
import { doesEraserSegmentHitStroke } from './hitTest.ts';
import {
  renderActiveLayer,
  renderBaseLayer,
  resizeCanvasToDisplaySize,
} from './renderer.ts';
import {
  buildStrokePath2D,
  clampPressure,
  computeStrokeBounds,
  createStrokeStyle,
  hydrateRenderStroke,
  normalizePointerType,
  toSerializableStrokes,
} from './stroke.ts';
import type {
  ActiveStrokePreview,
  Camera,
  DebugTelemetry,
  HistoryStatus,
  InkTool,
  InputPointerType,
  NoteBackground,
  Point2D,
  PointerEventSource,
  RenderStroke,
  StrokeData,
  StrokePoint,
  StrokeStyle,
  ToolMode,
} from './types.ts';

export interface CanvasViewportHandle {
  loadStrokes: (strokes: readonly StrokeData[]) => void;
  getStrokes: () => StrokeData[];
  undo: () => void;
  redo: () => void;
  clear: () => void;
  resetView: () => void;
}

interface CanvasViewportProps {
  tool: ToolMode;
  inkColor: string;
  inkSize: number;
  background: NoteBackground;
  onSelectTool: (tool: ToolMode) => void;
  onTelemetryChange: (telemetry: DebugTelemetry) => void;
  onHistoryChange: (status: HistoryStatus) => void;
  onStrokesChange: (strokes: StrokeData[]) => void;
}

type InteractionMode = 'idle' | 'drawing' | 'erasing' | 'panning';

const ERASER_SCREEN_RADIUS_PX = 10;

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

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

const CanvasViewportInner = forwardRef<
  CanvasViewportHandle,
  CanvasViewportProps
>(function CanvasViewport(
  {
    tool,
    inkColor,
    inkSize,
    background,
    onSelectTool,
    onTelemetryChange,
    onHistoryChange,
    onStrokesChange,
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const baseCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const activeCtxRef = useRef<CanvasRenderingContext2D | null>(null);

  // Latest props stored in refs so native listeners stay bound once with zero churn
  const toolRef = useRef<ToolMode>(tool);
  toolRef.current = tool;
  const inkColorRef = useRef<string>(inkColor);
  inkColorRef.current = inkColor;
  const inkSizeRef = useRef<number>(inkSize);
  inkSizeRef.current = inkSize;
  const backgroundRef = useRef<NoteBackground>(background);
  backgroundRef.current = background;

  const onSelectToolRef = useRef(onSelectTool);
  onSelectToolRef.current = onSelectTool;
  const onTelemetryChangeRef = useRef(onTelemetryChange);
  onTelemetryChangeRef.current = onTelemetryChange;
  const onHistoryChangeRef = useRef(onHistoryChange);
  onHistoryChangeRef.current = onHistoryChange;
  const onStrokesChangeRef = useRef(onStrokesChange);
  onStrokesChangeRef.current = onStrokesChange;

  // Imperative canvas state (never triggers React re-renders during active drawing/zooming)
  const cameraRef = useRef<Camera>(DEFAULT_CAMERA);
  const strokesRef = useRef<RenderStroke[]>([]);
  const historyRef = useRef<StrokeHistory<RenderStroke>>(new StrokeHistory());
  const viewportSizeRef = useRef<{ width: number; height: number; dpr: number }>({
    width: 1,
    height: 1,
    dpr: 1,
  });
  // Cached bounding rect updated via ResizeObserver to prevent layout reflow during wheel/pointer loops
  const containerRectRef = useRef<{ left: number; top: number }>({
    left: 0,
    top: 0,
  });

  // Active interaction refs
  const interactionModeRef = useRef<InteractionMode>('idle');
  const activePointerIdRef = useRef<number | null>(null);
  const activePointerTypeRef = useRef<InputPointerType>('mouse');
  const activeInkToolRef = useRef<InkTool>('pen');
  const activeStrokeStyleRef = useRef<StrokeStyle>(
    createStrokeStyle('pen', inkColor, inkSize),
  );
  const activePointsRef = useRef<StrokePoint[]>([]);
  const activeLayerHasInkRef = useRef<boolean>(false);
  const strokeUsesRawUpdateRef = useRef<boolean>(false);
  const lastPanScreenRef = useRef<Point2D>({ x: 0, y: 0 });
  const isSpacePressedRef = useRef<boolean>(false);

  // Eraser swipe batching refs (groups all strokes erased in one drag into a single Undo step)
  const lastEraserWorldRef = useRef<Point2D | null>(null);
  const preEraseIndicesRef = useRef<Map<string, number>>(new Map());
  const erasedThisSwipeRef = useRef<RemovedEntry<RenderStroke>[]>([]);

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

  // Only toggles on Space down/up or pan drag start/end
  const [isSpacePanning, setIsSpacePanning] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  const cursorCss = useMemo(
    () => getViewportCursor(tool, isSpacePanning, isPanning),
    [tool, isSpacePanning, isPanning],
  );

  const scheduleFrameRef = useRef<() => void>(() => {});
  const performUndoRef = useRef<() => void>(() => {});
  const performRedoRef = useRef<() => void>(() => {});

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

  // Repaint base layer whenever background pattern or paper theme changes
  useEffect(() => {
    baseDirtyRef.current = true;
    scheduleFrameRef.current();
  }, [background.pattern, background.theme]);

  useImperativeHandle(
    ref,
    () => ({
      loadStrokes(strokes: readonly StrokeData[]) {
        strokesRef.current = strokes.map(hydrateRenderStroke);
        activePointsRef.current = [];
        interactionModeRef.current = 'idle';
        activePointerIdRef.current = null;
        historyRef.current.reset();
        cameraRef.current = DEFAULT_CAMERA;

        baseDirtyRef.current = true;
        if (activeLayerHasInkRef.current) {
          activeDirtyRef.current = true;
        }
        onHistoryChangeRef.current(historyRef.current.getStatus());
        updateTelemetryRefValues({
          strokeCount: strokesRef.current.length,
          zoomPercent: Math.round(DEFAULT_CAMERA.zoom * 100),
        });
        scheduleFrameRef.current();
      },
      getStrokes() {
        return toSerializableStrokes(strokesRef.current);
      },
      undo() {
        performUndoRef.current();
      },
      redo() {
        performRedoRef.current();
      },
      clear() {
        if (strokesRef.current.length === 0) {
          return;
        }
        const previous = strokesRef.current.slice();
        strokesRef.current = [];
        activePointsRef.current = [];
        interactionModeRef.current = 'idle';
        activePointerIdRef.current = null;

        historyRef.current.push({ type: 'clear', previous });
        onHistoryChangeRef.current(historyRef.current.getStatus());
        onStrokesChangeRef.current([]);

        baseDirtyRef.current = true;
        if (activeLayerHasInkRef.current) {
          activeDirtyRef.current = true;
        }
        updateTelemetryRefValues({ strokeCount: 0 });
        scheduleFrameRef.current();
      },
      resetView() {
        cameraRef.current = DEFAULT_CAMERA;
        baseDirtyRef.current = true;
        if (activePointsRef.current.length > 0) {
          activeDirtyRef.current = true;
        }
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
          backgroundRef.current,
        );
      }

      if (activeDirtyRef.current && activeCtxRef.current) {
        activeDirtyRef.current = false;
        const points = activePointsRef.current;
        let preview: ActiveStrokePreview | null = null;
        if (points.length > 0) {
          preview = {
            tool: activeInkToolRef.current,
            style: activeStrokeStyleRef.current,
            path2d: buildStrokePath2D(
              points,
              activePointerTypeRef.current,
              activeStrokeStyleRef.current,
              false,
            ),
          };
          activeLayerHasInkRef.current = true;
        } else {
          activeLayerHasInkRef.current = false;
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

    const commitHistoryMutation = () => {
      baseDirtyRef.current = true;
      onHistoryChangeRef.current(historyRef.current.getStatus());
      onStrokesChangeRef.current(toSerializableStrokes(strokesRef.current));
      updateTelemetryRefValues({ strokeCount: strokesRef.current.length });
      scheduleFrame();
    };

    performUndoRef.current = () => {
      if (interactionModeRef.current !== 'idle') {
        return;
      }
      if (historyRef.current.undo(strokesRef.current)) {
        commitHistoryMutation();
      }
    };

    performRedoRef.current = () => {
      if (interactionModeRef.current !== 'idle') {
        return;
      }
      if (historyRef.current.redo(strokesRef.current)) {
        commitHistoryMutation();
      }
    };

    const syncCanvasSizes = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);
      const dpr = window.devicePixelRatio || 1;

      containerRectRef.current = { left: rect.left, top: rect.top };
      viewportSizeRef.current = { width, height, dpr };
      resizeCanvasToDisplaySize(baseCanvas, width, height, dpr);
      resizeCanvasToDisplaySize(activeCanvas, width, height, dpr);

      baseDirtyRef.current = true;
      if (activeLayerHasInkRef.current || activePointsRef.current.length > 0) {
        activeDirtyRef.current = true;
      }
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
      const { left, top } = containerRectRef.current;
      return {
        x: event.clientX - left,
        y: event.clientY - top,
      };
    };

    const eraseAlongSegment = (segA: Point2D, segB: Point2D): boolean => {
      const strokes = strokesRef.current;
      if (strokes.length === 0) {
        return false;
      }

      const worldRadius = ERASER_SCREEN_RADIUS_PX / cameraRef.current.zoom;
      let removedAny = false;

      for (let i = strokes.length - 1; i >= 0; i -= 1) {
        const stroke = strokes[i];
        if (!stroke) continue;
        if (doesEraserSegmentHitStroke(stroke, segA, segB, worldRadius)) {
          strokes.splice(i, 1);
          const originalIndex = preEraseIndicesRef.current.get(stroke.id) ?? i;
          erasedThisSwipeRef.current.push({ index: originalIndex, item: stroke });
          removedAny = true;
        }
      }

      if (removedAny) {
        baseDirtyRef.current = true;
        updateTelemetryRefValues({ strokeCount: strokes.length });
        scheduleFrame();
      }

      return removedAny;
    };

    const appendStrokeSamples = (
      samples: readonly PointerEvent[],
      source: PointerEventSource,
    ) => {
      const { left, top } = containerRectRef.current;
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
            x: sample.clientX - left,
            y: sample.clientY - top,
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

    const processEraserSamples = (
      samples: readonly PointerEvent[],
      source: PointerEventSource,
    ) => {
      const { left, top } = containerRectRef.current;
      const camera = cameraRef.current;
      let latestPressure = telemetryRef.current.pressure;

      for (let i = 0; i < samples.length; i += 1) {
        const sample = samples[i];
        if (!sample) continue;
        const world = screenToWorld(
          {
            x: sample.clientX - left,
            y: sample.clientY - top,
          },
          camera,
        );
        latestPressure = clampPressure(sample.pressure);

        const prev = lastEraserWorldRef.current ?? world;
        eraseAlongSegment(prev, world);
        lastEraserWorldRef.current = world;
      }

      updateTelemetryRefValues({
        pointerType: activePointerTypeRef.current,
        pressure: latestPressure,
        eventSource: source,
      });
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

      if (mode === 'panning') {
        setIsPanning(false);
        return;
      }

      if (mode === 'erasing') {
        lastEraserWorldRef.current = null;
        preEraseIndicesRef.current.clear();

        if (erasedThisSwipeRef.current.length > 0) {
          const sortedRemoved = erasedThisSwipeRef.current
            .slice()
            .sort((a, b) => a.index - b.index);
          erasedThisSwipeRef.current = [];
          historyRef.current.push({ type: 'erase', removed: sortedRemoved });
          onHistoryChangeRef.current(historyRef.current.getStatus());
          onStrokesChangeRef.current(toSerializableStrokes(strokesRef.current));
        }

        updateTelemetryRefValues({
          pointerType: normalizePointerType(event.pointerType),
          pressure: clampPressure(event.pressure),
          strokeCount: strokesRef.current.length,
        });
        return;
      }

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
          const inkTool = activeInkToolRef.current;
          const style = activeStrokeStyleRef.current;
          const committedStroke: RenderStroke = {
            id: createStrokeId(),
            tool: inkTool,
            pointerType,
            style,
            points: frozenPoints,
            bounds: computeStrokeBounds(frozenPoints, Math.max(8, style.size * 1.6)),
            createdAt: Date.now(),
            path2d: buildStrokePath2D(frozenPoints, pointerType, style, true),
          };

          strokesRef.current.push(committedStroke);
          historyRef.current.push({ type: 'add', item: committedStroke });
          onHistoryChangeRef.current(historyRef.current.getStatus());
          onStrokesChangeRef.current(toSerializableStrokes(strokesRef.current));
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
        setIsPanning(true);
        return;
      }

      if (toolRef.current === 'eraser') {
        interactionModeRef.current = 'erasing';
        activePointerIdRef.current = event.pointerId;
        activePointerTypeRef.current = pointerType;
        strokeUsesRawUpdateRef.current = false;

        // Snapshot pre-swipe indices so Undo restores exact original stroke order
        const indexMap = new Map<string, number>();
        for (let i = 0; i < strokesRef.current.length; i += 1) {
          const stroke = strokesRef.current[i];
          if (stroke) {
            indexMap.set(stroke.id, i);
          }
        }
        preEraseIndicesRef.current = indexMap;
        erasedThisSwipeRef.current = [];

        const world = screenToWorld(local, cameraRef.current);
        lastEraserWorldRef.current = world;
        eraseAlongSegment(world, world);
        return;
      }

      // Start a new Pen or Highlighter stroke
      const inkTool: InkTool =
        toolRef.current === 'highlighter' ? 'highlighter' : 'pen';
      const style = createStrokeStyle(inkTool, inkColorRef.current, inkSizeRef.current);

      interactionModeRef.current = 'drawing';
      activePointerIdRef.current = event.pointerId;
      activePointerTypeRef.current = pointerType;
      activeInkToolRef.current = inkTool;
      activeStrokeStyleRef.current = style;
      strokeUsesRawUpdateRef.current = false;

      const world = screenToWorld(local, cameraRef.current);
      activePointsRef.current = [{ x: world.x, y: world.y, pressure }];
      activeDirtyRef.current = true;
      scheduleFrame();
    };

    const handlePointerRawUpdate = (event: PointerEvent) => {
      if (event.pointerId !== activePointerIdRef.current) {
        return;
      }

      if (interactionModeRef.current === 'drawing') {
        strokeUsesRawUpdateRef.current = true;
        appendStrokeSamples(getCoalescedSamples(event), 'raw');
        return;
      }

      if (interactionModeRef.current === 'erasing') {
        strokeUsesRawUpdateRef.current = true;
        processEraserSamples(getCoalescedSamples(event), 'raw');
      }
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
        if (activePointsRef.current.length > 0) {
          activeDirtyRef.current = true;
        }
        scheduleFrame();
        return;
      }

      if (
        interactionModeRef.current === 'drawing' &&
        event.pointerId === activePointerIdRef.current
      ) {
        if (strokeUsesRawUpdateRef.current) {
          return;
        }
        appendStrokeSamples(getCoalescedSamples(event), 'move');
        return;
      }

      if (
        interactionModeRef.current === 'erasing' &&
        event.pointerId === activePointerIdRef.current
      ) {
        if (strokeUsesRawUpdateRef.current) {
          return;
        }
        processEraserSamples(getCoalescedSamples(event), 'move');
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
        const clampedDy = Math.max(-250, Math.min(250, dy));
        const zoomFactor = Math.exp(-clampedDy * ZOOM_SENSITIVITY);
        const anchor = getLocalPoint(event);

        cameraRef.current = zoomAtPoint(
          cameraRef.current,
          anchor,
          cameraRef.current.zoom * zoomFactor,
        );
        baseDirtyRef.current = true;
        if (activePointsRef.current.length > 0) {
          activeDirtyRef.current = true;
        }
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
      if (activePointsRef.current.length > 0) {
        activeDirtyRef.current = true;
      }
      scheduleFrame();
    };

    const handleMouseDown = (event: MouseEvent) => {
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
      // Do not intercept keyboard shortcuts while user is typing a note title
      if (isEditableElement(event.target)) {
        return;
      }

      const mod = event.ctrlKey || event.metaKey;
      const lower = event.key.toLowerCase();

      if (mod && !event.altKey) {
        // Undo / Redo
        if (lower === 'z') {
          event.preventDefault();
          if (event.shiftKey) {
            performRedoRef.current();
          } else {
            performUndoRef.current();
          }
          return;
        }
        if (lower === 'y') {
          event.preventDefault();
          performRedoRef.current();
          return;
        }

        // Prevent WebView2 built-in browser zoom and map Ctrl+0 to Reset View
        if (event.key === '0') {
          event.preventDefault();
          cameraRef.current = DEFAULT_CAMERA;
          baseDirtyRef.current = true;
          if (activePointsRef.current.length > 0) {
            activeDirtyRef.current = true;
          }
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
          if (activePointsRef.current.length > 0) {
            activeDirtyRef.current = true;
          }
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
          setIsSpacePanning(true);
          updateTelemetryRefValues({ isSpacePanning: true });
        }
        return;
      }

      if (!mod && !event.altKey && !event.repeat) {
        if (lower === 'p') {
          onSelectToolRef.current('pen');
        } else if (lower === 'm') {
          onSelectToolRef.current('highlighter');
        } else if (lower === 'e') {
          onSelectToolRef.current('eraser');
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
      setIsSpacePanning(false);
      updateTelemetryRefValues({ isSpacePanning: false });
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
      className="canvas-viewport"
      style={{ cursor: cursorCss }}
      aria-label="Infinite vector drawing canvas"
    >
      <canvas ref={baseCanvasRef} className="canvas-layer" />
      <canvas ref={activeCanvasRef} className="canvas-layer canvas-layer-active" />
    </div>
  );
});

export const CanvasViewport = memo(CanvasViewportInner);
