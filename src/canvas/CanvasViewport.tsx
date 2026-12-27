import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  CanvasCursorOverlay,
  resolveEraserScreenRadiusPx,
} from '../components/CanvasCursorOverlay.tsx';
import {
  DEFAULT_CAMERA,
  ZOOM_SENSITIVITY,
  panCamera,
  screenToWorld,
  worldToScreen,
  zoomAtPoint,
} from './camera.ts';
import {
  CanvasHistory,
  type RemovedEntry,
  type ReplacedEntry,
} from './history.ts';
import {
  doesEraserSegmentHitStroke,
  splitStrokeByEraserSegment,
} from './hitTest.ts';
import { toSerializableImages } from './imageLoader.ts';
import {
  StrokeInputFilter,
  isActiveDrawingSample,
} from './inputFilter.ts';
import {
  computeProportionalScale,
  duplicateRenderImage,
  duplicateRenderStroke,
  getSelectionBounds,
  hitTestImageAtPoint,
  hitTestSelection,
  recolorRenderStroke,
  selectItemsInLasso,
  transformImage,
  transformRenderStroke,
} from './lasso.ts';
import { PdfPageCache } from './pdfRenderer.ts';
import {
  computeBackingStoreSize,
  renderActiveLayer,
  renderBaseLayer,
  resizeCanvasToPhysicalSize,
  type ActiveOverlayState,
  type CanvasMetrics,
} from './renderer.ts';
import {
  applyDraftShapeHandleDrag,
  buildDraftShapeStrokeData,
  constrainShapeEnd,
  getDraftShapeHandleCursor,
  getDraftShapeScreenBounds,
  hitTestDraftShape,
  isDraftShapeMeaningful,
  normalizeDraftShape,
} from './shapes.ts';
import {
  buildStrokeCenterPath2D,
  buildStrokePath2D,
  clampPressure,
  computeStrokeBounds,
  createStrokeStyle,
  hydrateRenderStroke,
  normalizePointerType,
  resolveInputPressure,
  resolveSimulatePressure,
  toSerializableStrokes,
} from './stroke.ts';
import {
  isBindingUsed,
  matchesShortcut,
  type ShortcutMap,
} from '../settings/shortcuts.ts';
import type {
  ActiveStrokePreview,
  BoundingBox,
  Camera,
  CanvasImageData,
  DebugTelemetry,
  DraftShape,
  DraftShapeHandle,
  DraftShapeSummary,
  EraserMode,
  HistoryStatus,
  InkTool,
  InputPointerType,
  NoteBackground,
  NotePdfDocument,
  Point2D,
  PointerEventSource,
  RenderImage,
  RenderStroke,
  ResizeHandle,
  SelectionSummary,
  SelectionTransformPreview,
  ShapeKind,
  StrokeData,
  StrokePoint,
  StrokeStyle,
  ToolMode,
} from './types.ts';

export interface CanvasDocumentSnapshot {
  readonly strokes: StrokeData[];
  readonly images: CanvasImageData[];
}

export interface CanvasViewportHandle {
  loadDocument: (
    strokes: readonly StrokeData[],
    images: readonly RenderImage[],
    pdf?: NotePdfDocument | null,
    pdfBytes?: Uint8Array | null,
  ) => void;
  getCameraAndViewport: () => {
    camera: Camera;
    width: number;
    height: number;
  };
  addImage: (image: RenderImage) => void;
  recolorSelection: (color: string) => void;
  duplicateSelection: () => void;
  deleteSelection: () => void;
  clearSelection: () => void;
  commitDraftShape: () => void;
  cancelDraftShape: () => void;
  undo: () => void;
  redo: () => void;
  clear: () => void;
  zoomBy: (factor: number) => void;
  resetView: () => void;
}

interface CanvasViewportProps {
  tool: ToolMode;
  shapeKind: ShapeKind;
  inkColor: string;
  inkSize: number;
  penPressureEnabled: boolean;
  eraserSize: number;
  eraserMode: EraserMode;
  eraserMatchCursor: boolean;
  background: NoteBackground;
  shortcuts: ShortcutMap;
  shortcutsDisabled: boolean;
  onSelectTool: (tool: ToolMode) => void;
  onToggleToolShortcut: (tool: ToolMode) => void;
  onTelemetryChange: (telemetry: DebugTelemetry) => void;
  onHistoryChange: (status: HistoryStatus) => void;
  onSelectionChange: (selection: SelectionSummary) => void;
  onDraftShapeChange: (draft: DraftShapeSummary | null) => void;
  onDocumentChange: (snapshot: CanvasDocumentSnapshot) => void;
}

type InteractionMode =
  | 'idle'
  | 'drawing'
  | 'erasing'
  | 'panning'
  | 'lasso-drawing'
  | 'selection-moving'
  | 'selection-resizing'
  | 'shape-drawing'
  | 'shape-moving'
  | 'shape-resizing';

let fallbackItemCounter = 0;

function createItemId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  fallbackItemCounter += 1;
  return `${prefix}-${Date.now()}-${fallbackItemCounter}`;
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

function cursorForSelectionHover(
  hit: ReturnType<typeof hitTestSelection>,
): string | null {
  if (!hit) return null;
  if (hit.kind === 'body') return 'move';
  return hit.handle === 'nw' || hit.handle === 'se'
    ? 'nwse-resize'
    : 'nesw-resize';
}

const EMPTY_SELECTION_SUMMARY: SelectionSummary = {
  strokeCount: 0,
  imageCount: 0,
  screenBounds: null,
};

const CanvasViewportInner = forwardRef<
  CanvasViewportHandle,
  CanvasViewportProps
>(function CanvasViewport(
  {
    tool,
    shapeKind,
    inkColor,
    inkSize,
    penPressureEnabled,
    eraserSize,
    eraserMode,
    eraserMatchCursor,
    background,
    shortcuts,
    shortcutsDisabled,
    onSelectTool,
    onToggleToolShortcut,
    onTelemetryChange,
    onHistoryChange,
    onSelectionChange,
    onDraftShapeChange,
    onDocumentChange,
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cursorOverlayRef = useRef<HTMLDivElement | null>(null);

  const baseCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const activeCtxRef = useRef<CanvasRenderingContext2D | null>(null);

  // Latest props stored in refs so native listeners stay bound once with zero churn
  const toolRef = useRef<ToolMode>(tool);
  toolRef.current = tool;
  const shapeKindRef = useRef<ShapeKind>(shapeKind);
  shapeKindRef.current = shapeKind;
  const inkColorRef = useRef<string>(inkColor);
  inkColorRef.current = inkColor;
  const inkSizeRef = useRef<number>(inkSize);
  inkSizeRef.current = inkSize;
  const penPressureEnabledRef = useRef<boolean>(penPressureEnabled);
  penPressureEnabledRef.current = penPressureEnabled;
  const eraserSizeRef = useRef<number>(eraserSize);
  eraserSizeRef.current = eraserSize;
  const eraserModeRef = useRef<EraserMode>(eraserMode);
  eraserModeRef.current = eraserMode;
  const eraserMatchCursorRef = useRef<boolean>(eraserMatchCursor);
  eraserMatchCursorRef.current = eraserMatchCursor;
  const backgroundRef = useRef<NoteBackground>(background);
  backgroundRef.current = background;
  const shortcutsRef = useRef<ShortcutMap>(shortcuts);
  shortcutsRef.current = shortcuts;
  const shortcutsDisabledRef = useRef<boolean>(shortcutsDisabled);
  shortcutsDisabledRef.current = shortcutsDisabled;

  const onSelectToolRef = useRef(onSelectTool);
  onSelectToolRef.current = onSelectTool;
  const onToggleToolShortcutRef = useRef(onToggleToolShortcut);
  onToggleToolShortcutRef.current = onToggleToolShortcut;
  const onTelemetryChangeRef = useRef(onTelemetryChange);
  onTelemetryChangeRef.current = onTelemetryChange;
  const onHistoryChangeRef = useRef(onHistoryChange);
  onHistoryChangeRef.current = onHistoryChange;
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  const onDraftShapeChangeRef = useRef(onDraftShapeChange);
  onDraftShapeChangeRef.current = onDraftShapeChange;
  const onDocumentChangeRef = useRef(onDocumentChange);
  onDocumentChangeRef.current = onDocumentChange;

  // Imperative canvas state (zero React re-renders in hot drawing/zooming loops)
  const cameraRef = useRef<Camera>(DEFAULT_CAMERA);
  const strokesRef = useRef<RenderStroke[]>([]);
  const imagesRef = useRef<RenderImage[]>([]);
  const pdfDocRef = useRef<NotePdfDocument | null>(null);
  const pdfCacheRef = useRef<PdfPageCache | null>(null);
  const historyRef = useRef<CanvasHistory<RenderStroke, RenderImage>>(
    new CanvasHistory(),
  );
  const metricsRef = useRef<CanvasMetrics>({
    cssWidth: 1,
    cssHeight: 1,
    scaleX: 1,
    scaleY: 1,
  });
  const containerRectRef = useRef<{ left: number; top: number }>({
    left: 0,
    top: 0,
  });
  // Cached exact physical pixel dimensions from ResizeObserver devicePixelContentBoxSize
  const lastDeviceBoxRef = useRef<{ width: number; height: number } | null>(null);

  // Active interaction refs
  const interactionModeRef = useRef<InteractionMode>('idle');
  const activePointerIdRef = useRef<number | null>(null);
  const activePointerTypeRef = useRef<InputPointerType>('mouse');
  const activeInkToolRef = useRef<InkTool>('pen');
  const activeSimulatePressureRef = useRef<boolean>(false);
  const activeUseHardwarePressureRef = useRef<boolean>(true);
  const activeStrokeStyleRef = useRef<StrokeStyle>(
    createStrokeStyle('pen', inkColor, inkSize, penPressureEnabled),
  );
  const activePointsRef = useRef<StrokePoint[]>([]);
  const inputFilterRef = useRef<StrokeInputFilter>(new StrokeInputFilter());
  const activeLayerHasContentRef = useRef<boolean>(false);
  const lastPanScreenRef = useRef<Point2D>({ x: 0, y: 0 });
  const isSpacePressedRef = useRef<boolean>(false);

  // Eraser swipe batching refs (supports both Stroke Eraser and Area/Precision split)
  const lastEraserWorldRef = useRef<Point2D | null>(null);
  const preEraseIndicesRef = useRef<Map<string, RemovedEntry<RenderStroke>>>(
    new Map(),
  );
  const erasedOriginalIdsRef = useRef<Set<string>>(new Set());
  const replacementOriginMapRef = useRef<Map<string, string>>(new Map());

  // Lasso & Selection refs
  const lassoPointsRef = useRef<Point2D[]>([]);
  const selectedStrokeIdsRef = useRef<Set<string>>(new Set());
  const selectedImageIdsRef = useRef<Set<string>>(new Set());
  const selectionStartBoundsRef = useRef<BoundingBox | null>(null);
  const selectionDragOriginWorldRef = useRef<Point2D>({ x: 0, y: 0 });
  const activeResizeHandleRef = useRef<ResizeHandle | null>(null);
  const selectionTransformRef = useRef<SelectionTransformPreview | null>(null);

  // Editable draft shape refs
  const draftShapeRef = useRef<DraftShape | null>(null);
  const draftShapeOriginRef = useRef<DraftShape | null>(null);
  const draftShapeDragOriginWorldRef = useRef<Point2D>({ x: 0, y: 0 });
  const activeDraftHandleRef = useRef<DraftShapeHandle | null>(null);

  // Dirty flags & rAF scheduling
  const baseDirtyRef = useRef<boolean>(true);
  const activeDirtyRef = useRef<boolean>(false);
  const telemetryDirtyRef = useRef<boolean>(false);
  const selectionUiDirtyRef = useRef<boolean>(false);
  const draftShapeUiDirtyRef = useRef<boolean>(false);
  const rafIdRef = useRef<number | null>(null);
  const zoomSettleTimerRef = useRef<number | null>(null);

  const telemetryRef = useRef<DebugTelemetry>({
    pointerType: 'idle',
    pressure: 0,
    zoomPercent: 100,
    strokeCount: 0,
    eventSource: 'idle',
    isSpacePanning: false,
  });

  // Minimal React cursor-mode state (never updates on pointermove coordinates)
  const [isSpacePanning, setIsSpacePanning] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [isPointerPressed, setIsPointerPressed] = useState(false);
  const [selectionHoverCursor, setSelectionHoverCursor] = useState<string | null>(
    null,
  );

  const scheduleFrameRef = useRef<() => void>(() => {});
  const performUndoRef = useRef<() => void>(() => {});
  const performRedoRef = useRef<() => void>(() => {});
  const performZoomByRef = useRef<(factor: number) => void>(() => {});
  const duplicateSelectionRef = useRef<() => void>(() => {});
  const deleteSelectionRef = useRef<() => void>(() => {});
  const recolorSelectionRef = useRef<(color: string) => void>(() => {});
  const clearSelectionRef = useRef<() => void>(() => {});
  const commitDraftShapeRef = useRef<() => void>(() => {});
  const cancelDraftShapeRef = useRef<() => void>(() => {});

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

  // Repaint base layer whenever background pattern, theme, or grid scale changes
  useEffect(() => {
    baseDirtyRef.current = true;
    scheduleFrameRef.current();
  }, [
    background.pattern,
    background.theme,
    background.gridMode,
    background.gridSize,
  ]);

  // Clear selection when leaving lasso, and auto-commit draft shape when leaving shape tool
  useEffect(() => {
    if (tool !== 'lasso' && tool !== 'shape') {
      setSelectionHoverCursor(null);
    }
    if (tool !== 'lasso') {
      if (
        selectedStrokeIdsRef.current.size > 0 ||
        selectedImageIdsRef.current.size > 0
      ) {
        clearSelectionRef.current();
      }
    }
    if (tool !== 'shape') {
      if (draftShapeRef.current) {
        commitDraftShapeRef.current();
      }
    }
  }, [tool]);

  // Live-update active draft shape color & thickness from bottom toolbar before committing
  useEffect(() => {
    if (tool !== 'shape' || !draftShapeRef.current) {
      return;
    }
    if (
      draftShapeRef.current.color !== inkColor ||
      draftShapeRef.current.size !== inkSize
    ) {
      draftShapeRef.current = {
        ...draftShapeRef.current,
        color: inkColor,
        size: inkSize,
      };
      activeDirtyRef.current = true;
      draftShapeUiDirtyRef.current = true;
      scheduleFrameRef.current();
    }
  }, [tool, inkColor, inkSize]);

  useImperativeHandle(
    ref,
    () => ({
      loadDocument(
        strokes: readonly StrokeData[],
        images: readonly RenderImage[],
        pdf?: NotePdfDocument | null,
        pdfBytes?: Uint8Array | null,
      ) {
        pdfCacheRef.current?.dispose();
        pdfCacheRef.current = null;
        pdfDocRef.current = pdf ?? null;

        strokesRef.current = strokes.map(hydrateRenderStroke);
        imagesRef.current = images.slice();
        activePointsRef.current = [];
        lassoPointsRef.current = [];
        selectedStrokeIdsRef.current = new Set();
        selectedImageIdsRef.current = new Set();
        selectionTransformRef.current = null;
        draftShapeRef.current = null;
        draftShapeOriginRef.current = null;
        activeDraftHandleRef.current = null;
        interactionModeRef.current = 'idle';
        activePointerIdRef.current = null;
        historyRef.current.reset();

        if (pdf && pdf.pages.length > 0) {
          const firstPage = pdf.pages[0]!;
          const viewW = Math.max(320, metricsRef.current.cssWidth);
          const fitZoom = Math.max(
            0.4,
            Math.min(1, (viewW - 88) / Math.max(1, firstPage.worldWidth)),
          );
          cameraRef.current = {
            x: viewW * 0.5,
            y: 36,
            zoom: fitZoom,
          };

          const cache = new PdfPageCache(() => {
            baseDirtyRef.current = true;
            scheduleFrameRef.current();
          });
          pdfCacheRef.current = cache;
          if (pdfBytes && pdfBytes.byteLength > 0) {
            void cache.load(pdfBytes);
          } else {
            cache.markMissing();
          }
        } else {
          cameraRef.current = DEFAULT_CAMERA;
        }

        baseDirtyRef.current = true;
        if (activeLayerHasContentRef.current) {
          activeDirtyRef.current = true;
        }
        onHistoryChangeRef.current(historyRef.current.getStatus());
        onSelectionChangeRef.current(EMPTY_SELECTION_SUMMARY);
        onDraftShapeChangeRef.current(null);
        updateTelemetryRefValues({
          strokeCount: strokesRef.current.length,
          zoomPercent: Math.round(cameraRef.current.zoom * 100),
        });
        scheduleFrameRef.current();
      },
      getCameraAndViewport() {
        return {
          camera: cameraRef.current,
          width: metricsRef.current.cssWidth,
          height: metricsRef.current.cssHeight,
        };
      },
      addImage(image: RenderImage) {
        imagesRef.current.push(image);
        historyRef.current.push({ type: 'add-image', image });
        onHistoryChangeRef.current(historyRef.current.getStatus());
        onDocumentChangeRef.current({
          strokes: toSerializableStrokes(strokesRef.current),
          images: toSerializableImages(imagesRef.current),
        });

        // Auto-select newly pasted/inserted image so user can position/resize immediately
        selectedStrokeIdsRef.current = new Set();
        selectedImageIdsRef.current = new Set([image.id]);
        onSelectToolRef.current('lasso');

        baseDirtyRef.current = true;
        activeDirtyRef.current = true;
        selectionUiDirtyRef.current = true;
        scheduleFrameRef.current();
      },
      recolorSelection(color: string) {
        recolorSelectionRef.current(color);
      },
      duplicateSelection() {
        duplicateSelectionRef.current();
      },
      deleteSelection() {
        deleteSelectionRef.current();
      },
      clearSelection() {
        clearSelectionRef.current();
      },
      commitDraftShape() {
        commitDraftShapeRef.current();
      },
      cancelDraftShape() {
        cancelDraftShapeRef.current();
      },
      undo() {
        performUndoRef.current();
      },
      redo() {
        performRedoRef.current();
      },
      clear() {
        if (strokesRef.current.length === 0 && imagesRef.current.length === 0) {
          return;
        }
        const previousStrokes = strokesRef.current.slice();
        const previousImages = imagesRef.current.slice();
        strokesRef.current = [];
        imagesRef.current = [];
        activePointsRef.current = [];
        lassoPointsRef.current = [];
        selectedStrokeIdsRef.current = new Set();
        selectedImageIdsRef.current = new Set();
        selectionTransformRef.current = null;
        interactionModeRef.current = 'idle';
        activePointerIdRef.current = null;

        historyRef.current.push({
          type: 'clear',
          previousStrokes,
          previousImages,
        });
        onHistoryChangeRef.current(historyRef.current.getStatus());
        onSelectionChangeRef.current(EMPTY_SELECTION_SUMMARY);
        onDocumentChangeRef.current({ strokes: [], images: [] });

        baseDirtyRef.current = true;
        if (activeLayerHasContentRef.current) {
          activeDirtyRef.current = true;
        }
        updateTelemetryRefValues({ strokeCount: 0 });
        scheduleFrameRef.current();
      },
      zoomBy(factor: number) {
        performZoomByRef.current(factor);
      },
      resetView() {
        cameraRef.current = DEFAULT_CAMERA;
        baseDirtyRef.current = true;
        if (activeLayerHasContentRef.current) {
          activeDirtyRef.current = true;
        }
        if (
          selectedStrokeIdsRef.current.size > 0 ||
          selectedImageIdsRef.current.size > 0
        ) {
          selectionUiDirtyRef.current = true;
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

    const baseCtx = baseCanvas.getContext('2d', { alpha: false });
    const activeCtx = activeCanvas.getContext('2d', { alpha: true });
    if (!baseCtx || !activeCtx) {
      return;
    }

    baseCtxRef.current = baseCtx;
    activeCtxRef.current = activeCtx;

    // Imperative vector cursor overlay helpers (zero React re-renders on pointer move)
    const positionCursorOverlay = (clientX: number, clientY: number) => {
      const el = cursorOverlayRef.current;
      if (!el) return;
      el.style.transform = `translate3d(${clientX}px, ${clientY}px, 0)`;
      el.style.opacity = '1';
    };

    const hideCursorOverlay = () => {
      const el = cursorOverlayRef.current;
      if (!el) return;
      el.style.opacity = '0';
    };

    const computeSelectionSummary = (): SelectionSummary => {
      const strokeCount = selectedStrokeIdsRef.current.size;
      const imageCount = selectedImageIdsRef.current.size;
      if (strokeCount === 0 && imageCount === 0) {
        return EMPTY_SELECTION_SUMMARY;
      }

      // Hide floating action bar while actively dragging/scaling
      if (
        interactionModeRef.current === 'selection-moving' ||
        interactionModeRef.current === 'selection-resizing'
      ) {
        return { strokeCount, imageCount, screenBounds: null };
      }

      const worldBounds = getSelectionBounds(
        strokesRef.current,
        imagesRef.current,
        selectedStrokeIdsRef.current,
        selectedImageIdsRef.current,
      );
      if (!worldBounds) {
        return EMPTY_SELECTION_SUMMARY;
      }

      const tl = worldToScreen(
        { x: worldBounds.minX, y: worldBounds.minY },
        cameraRef.current,
      );
      const br = worldToScreen(
        { x: worldBounds.maxX, y: worldBounds.maxY },
        cameraRef.current,
      );

      return {
        strokeCount,
        imageCount,
        screenBounds: {
          minX: tl.x + containerRectRef.current.left,
          minY: tl.y + containerRectRef.current.top,
          maxX: br.x + containerRectRef.current.left,
          maxY: br.y + containerRectRef.current.top,
        },
      };
    };

    const flushFrame = () => {
      rafIdRef.current = null;

      const metrics = metricsRef.current;
      const camera = cameraRef.current;
      const isTransformingSelection =
        interactionModeRef.current === 'selection-moving' ||
        interactionModeRef.current === 'selection-resizing';

      if (baseDirtyRef.current && baseCtxRef.current) {
        baseDirtyRef.current = false;
        renderBaseLayer(
          baseCtxRef.current,
          metrics,
          camera,
          strokesRef.current,
          imagesRef.current,
          backgroundRef.current,
          isTransformingSelection ? selectedStrokeIdsRef.current : undefined,
          isTransformingSelection ? selectedImageIdsRef.current : undefined,
          pdfDocRef.current,
          pdfCacheRef.current,
        );
      }

      if (activeDirtyRef.current && activeCtxRef.current) {
        activeDirtyRef.current = false;

        let activeStroke: ActiveStrokePreview | null = null;
        if (activePointsRef.current.length > 0) {
          activeStroke = {
            tool: activeInkToolRef.current,
            style: activeStrokeStyleRef.current,
            path2d: buildStrokePath2D(
              activePointsRef.current,
              activePointerTypeRef.current,
              activeStrokeStyleRef.current,
              false,
              activeSimulatePressureRef.current,
              activeInkToolRef.current,
            ),
            centerPath2d: buildStrokeCenterPath2D(
              activePointsRef.current,
              activeInkToolRef.current,
            ),
          };
        }

        const lassoPolygon =
          lassoPointsRef.current.length > 1 ? lassoPointsRef.current : null;

        const hasSelection =
          selectedStrokeIdsRef.current.size > 0 ||
          selectedImageIdsRef.current.size > 0;

        const selectionBounds = hasSelection
          ? isTransformingSelection
            ? selectionStartBoundsRef.current
            : getSelectionBounds(
                strokesRef.current,
                imagesRef.current,
                selectedStrokeIdsRef.current,
                selectedImageIdsRef.current,
              )
          : null;

        const movingStrokes =
          isTransformingSelection && selectedStrokeIdsRef.current.size > 0
            ? strokesRef.current.filter((s) =>
                selectedStrokeIdsRef.current.has(s.id),
              )
            : null;
        const movingImages =
          isTransformingSelection && selectedImageIdsRef.current.size > 0
            ? imagesRef.current.filter((img) =>
                selectedImageIdsRef.current.has(img.id),
              )
            : null;

        const computeDraftShapeSummary = (): DraftShapeSummary | null => {
          const draft = draftShapeRef.current;
          if (!draft) {
            return null;
          }
          // Hide floating Done/Cancel bar while actively dragging or resizing the shape
          if (
            interactionModeRef.current === 'shape-drawing' ||
            interactionModeRef.current === 'shape-moving' ||
            interactionModeRef.current === 'shape-resizing'
          ) {
            return null;
          }
          const localBounds = getDraftShapeScreenBounds(draft, camera);
          return {
            kind: draft.kind,
            screenBounds: {
              minX: localBounds.minX + containerRectRef.current.left,
              minY: localBounds.minY + containerRectRef.current.top,
              maxX: localBounds.maxX + containerRectRef.current.left,
              maxY: localBounds.maxY + containerRectRef.current.top,
            },
          };
        };

        const isEditingDraftShape =
          interactionModeRef.current === 'shape-drawing' ||
          interactionModeRef.current === 'shape-moving' ||
          interactionModeRef.current === 'shape-resizing';

        const visibleDraftShape =
          draftShapeRef.current &&
          (interactionModeRef.current !== 'shape-drawing' ||
            isDraftShapeMeaningful(draftShapeRef.current, camera.zoom))
            ? draftShapeRef.current
            : null;

        const overlay: ActiveOverlayState = {
          activeStroke,
          lassoPolygon,
          selectionBounds,
          movingStrokes,
          movingImages,
          transformPreview: isTransformingSelection
            ? selectionTransformRef.current
            : null,
          draftShape: visibleDraftShape,
          draftShapeShowHandles: Boolean(
            visibleDraftShape &&
              interactionModeRef.current !== 'shape-drawing',
          ),
        };

        activeLayerHasContentRef.current = Boolean(
          activeStroke || lassoPolygon || selectionBounds || visibleDraftShape,
        );

        renderActiveLayer(
          activeCtxRef.current,
          metrics,
          camera,
          overlay,
          pdfDocRef.current ? 'light' : backgroundRef.current.theme,
        );

        if (isEditingDraftShape) {
          // Ensure floating pill stays hidden while dragging
          draftShapeUiDirtyRef.current = true;
        }

        if (draftShapeUiDirtyRef.current) {
          draftShapeUiDirtyRef.current = false;
          onDraftShapeChangeRef.current(computeDraftShapeSummary());
        }
      }

      if (draftShapeUiDirtyRef.current) {
        draftShapeUiDirtyRef.current = false;
        const draft = draftShapeRef.current;
        if (
          !draft ||
          interactionModeRef.current === 'shape-drawing' ||
          interactionModeRef.current === 'shape-moving' ||
          interactionModeRef.current === 'shape-resizing'
        ) {
          onDraftShapeChangeRef.current(null);
        } else {
          const localBounds = getDraftShapeScreenBounds(draft, camera);
          onDraftShapeChangeRef.current({
            kind: draft.kind,
            screenBounds: {
              minX: localBounds.minX + containerRectRef.current.left,
              minY: localBounds.minY + containerRectRef.current.top,
              maxX: localBounds.maxX + containerRectRef.current.left,
              maxY: localBounds.maxY + containerRectRef.current.top,
            },
          });
        }
      }

      if (selectionUiDirtyRef.current) {
        selectionUiDirtyRef.current = false;
        onSelectionChangeRef.current(computeSelectionSummary());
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

    const emitDocumentChanged = () => {
      onHistoryChangeRef.current(historyRef.current.getStatus());
      onDocumentChangeRef.current({
        strokes: toSerializableStrokes(strokesRef.current),
        images: toSerializableImages(imagesRef.current),
      });
      updateTelemetryRefValues({ strokeCount: strokesRef.current.length });
    };

    const pruneMissingSelectedIds = () => {
      const strokeIdSet = new Set(strokesRef.current.map((s) => s.id));
      for (const id of Array.from(selectedStrokeIdsRef.current)) {
        if (!strokeIdSet.has(id)) {
          selectedStrokeIdsRef.current.delete(id);
        }
      }
      const imageIdSet = new Set(imagesRef.current.map((img) => img.id));
      for (const id of Array.from(selectedImageIdsRef.current)) {
        if (!imageIdSet.has(id)) {
          selectedImageIdsRef.current.delete(id);
        }
      }
    };

    clearSelectionRef.current = () => {
      if (
        selectedStrokeIdsRef.current.size === 0 &&
        selectedImageIdsRef.current.size === 0
      ) {
        return;
      }
      selectedStrokeIdsRef.current = new Set();
      selectedImageIdsRef.current = new Set();
      selectionTransformRef.current = null;
      setSelectionHoverCursor(null);
      activeDirtyRef.current = true;
      selectionUiDirtyRef.current = true;
      scheduleFrame();
    };

    recolorSelectionRef.current = (nextColor: string) => {
      if (selectedStrokeIdsRef.current.size === 0) {
        return;
      }
      const replacements: ReplacedEntry<RenderStroke>[] = [];
      for (let i = 0; i < strokesRef.current.length; i += 1) {
        const stroke = strokesRef.current[i];
        if (!stroke || !selectedStrokeIdsRef.current.has(stroke.id)) continue;
        if (stroke.style.color.toLowerCase() === nextColor.toLowerCase()) continue;
        const updated = recolorRenderStroke(stroke, nextColor);
        strokesRef.current[i] = updated;
        replacements.push({ before: stroke, after: updated });
      }
      if (replacements.length === 0) {
        return;
      }
      historyRef.current.push({
        type: 'recolor-selection',
        strokes: replacements,
      });
      baseDirtyRef.current = true;
      emitDocumentChanged();
      scheduleFrame();
    };

    duplicateSelectionRef.current = () => {
      const hasStrokes = selectedStrokeIdsRef.current.size > 0;
      const hasImages = selectedImageIdsRef.current.size > 0;
      if (!hasStrokes && !hasImages) {
        return;
      }

      const addedStrokes: RenderStroke[] = [];
      for (let i = 0; i < strokesRef.current.length; i += 1) {
        const stroke = strokesRef.current[i];
        if (!stroke || !selectedStrokeIdsRef.current.has(stroke.id)) continue;
        addedStrokes.push(
          duplicateRenderStroke(stroke, createItemId('stroke')),
        );
      }

      const addedImages: RenderImage[] = [];
      for (let i = 0; i < imagesRef.current.length; i += 1) {
        const img = imagesRef.current[i];
        if (!img || !selectedImageIdsRef.current.has(img.id)) continue;
        addedImages.push(duplicateRenderImage(img, createItemId('img')));
      }

      strokesRef.current.push(...addedStrokes);
      imagesRef.current.push(...addedImages);

      historyRef.current.push({
        type: 'duplicate-selection',
        addedStrokes,
        addedImages,
      });

      // Switch selection to the newly created duplicates for intuitive chaining
      selectedStrokeIdsRef.current = new Set(addedStrokes.map((s) => s.id));
      selectedImageIdsRef.current = new Set(addedImages.map((img) => img.id));

      baseDirtyRef.current = true;
      activeDirtyRef.current = true;
      selectionUiDirtyRef.current = true;
      emitDocumentChanged();
      scheduleFrame();
    };

    deleteSelectionRef.current = () => {
      const hasStrokes = selectedStrokeIdsRef.current.size > 0;
      const hasImages = selectedImageIdsRef.current.size > 0;
      if (!hasStrokes && !hasImages) {
        return;
      }

      const removedStrokes: RemovedEntry<RenderStroke>[] = [];
      for (let i = 0; i < strokesRef.current.length; i += 1) {
        const stroke = strokesRef.current[i];
        if (stroke && selectedStrokeIdsRef.current.has(stroke.id)) {
          removedStrokes.push({ index: i, item: stroke });
        }
      }
      for (let i = strokesRef.current.length - 1; i >= 0; i -= 1) {
        const stroke = strokesRef.current[i];
        if (stroke && selectedStrokeIdsRef.current.has(stroke.id)) {
          strokesRef.current.splice(i, 1);
        }
      }

      const removedImages: RemovedEntry<RenderImage>[] = [];
      for (let i = 0; i < imagesRef.current.length; i += 1) {
        const img = imagesRef.current[i];
        if (img && selectedImageIdsRef.current.has(img.id)) {
          removedImages.push({ index: i, item: img });
        }
      }
      for (let i = imagesRef.current.length - 1; i >= 0; i -= 1) {
        const img = imagesRef.current[i];
        if (img && selectedImageIdsRef.current.has(img.id)) {
          imagesRef.current.splice(i, 1);
        }
      }

      selectedStrokeIdsRef.current = new Set();
      selectedImageIdsRef.current = new Set();
      setSelectionHoverCursor(null);

      historyRef.current.push({
        type: 'delete-selection',
        removedStrokes,
        removedImages,
      });

      baseDirtyRef.current = true;
      activeDirtyRef.current = true;
      selectionUiDirtyRef.current = true;
      emitDocumentChanged();
      scheduleFrame();
    };

    const commitHistoryMutation = () => {
      pruneMissingSelectedIds();
      baseDirtyRef.current = true;
      if (activeLayerHasContentRef.current) {
        activeDirtyRef.current = true;
      }
      selectionUiDirtyRef.current = true;
      emitDocumentChanged();
      scheduleFrame();
    };

    commitDraftShapeRef.current = () => {
      const draft = draftShapeRef.current;
      if (!draft) {
        return;
      }
      draftShapeRef.current = null;
      draftShapeOriginRef.current = null;
      activeDraftHandleRef.current = null;
      setSelectionHoverCursor(null);

      if (isDraftShapeMeaningful(draft, cameraRef.current.zoom)) {
        const strokeData = buildDraftShapeStrokeData(
          draft,
          createItemId('shape'),
        );
        const renderStroke = hydrateRenderStroke(strokeData);
        strokesRef.current.push(renderStroke);
        historyRef.current.push({ type: 'add-stroke', stroke: renderStroke });
        baseDirtyRef.current = true;
        emitDocumentChanged();
      }

      activeDirtyRef.current = true;
      draftShapeUiDirtyRef.current = true;
      scheduleFrame();
    };

    cancelDraftShapeRef.current = () => {
      if (!draftShapeRef.current) {
        return;
      }
      draftShapeRef.current = null;
      draftShapeOriginRef.current = null;
      activeDraftHandleRef.current = null;
      setSelectionHoverCursor(null);
      activeDirtyRef.current = true;
      draftShapeUiDirtyRef.current = true;
      scheduleFrame();
    };

    performUndoRef.current = () => {
      if (interactionModeRef.current !== 'idle') {
        return;
      }
      if (draftShapeRef.current) {
        cancelDraftShapeRef.current();
        return;
      }
      if (
        historyRef.current.undo({
          strokes: strokesRef.current,
          images: imagesRef.current,
        })
      ) {
        commitHistoryMutation();
      }
    };

    performRedoRef.current = () => {
      if (interactionModeRef.current !== 'idle') {
        return;
      }
      if (
        historyRef.current.redo({
          strokes: strokesRef.current,
          images: imagesRef.current,
        })
      ) {
        commitHistoryMutation();
      }
    };

    const syncCanvasSizes = (entry?: ResizeObserverEntry) => {
      const rect = container.getBoundingClientRect();
      const cssWidth = Math.max(1, rect.width);
      const cssHeight = Math.max(1, rect.height);
      const dpr = window.devicePixelRatio || 1;
      const devBox = entry?.devicePixelContentBoxSize?.[0];
      if (devBox && devBox.inlineSize > 0 && devBox.blockSize > 0) {
        lastDeviceBoxRef.current = {
          width: devBox.inlineSize,
          height: devBox.blockSize,
        };
      }

      const cachedBox = lastDeviceBoxRef.current;
      const backing = computeBackingStoreSize(
        cssWidth,
        cssHeight,
        dpr,
        cachedBox?.width,
        cachedBox?.height,
      );

      const baseResized = resizeCanvasToPhysicalSize(
        baseCanvas,
        backing.width,
        backing.height,
      );
      const activeResized = resizeCanvasToPhysicalSize(
        activeCanvas,
        backing.width,
        backing.height,
      );

      containerRectRef.current = { left: rect.left, top: rect.top };
      metricsRef.current = {
        cssWidth,
        cssHeight,
        scaleX: backing.scaleX,
        scaleY: backing.scaleY,
      };

      baseDirtyRef.current = true;
      if (activeLayerHasContentRef.current || activePointsRef.current.length > 0) {
        activeDirtyRef.current = true;
      }
      if (
        selectedStrokeIdsRef.current.size > 0 ||
        selectedImageIdsRef.current.size > 0
      ) {
        selectionUiDirtyRef.current = true;
      }

      // Repaint synchronously right after canvas backing-store resize so the compositor
      // never displays a freshly cleared black `{ alpha: false }` frame during sidebar
      // open/close transitions or window resizing.
      if (baseResized || activeResized) {
        if (rafIdRef.current !== null) {
          window.cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
        flushFrame();
      } else {
        scheduleFrame();
      }
    };

    const scheduleZoomSettleRedraw = () => {
      if (zoomSettleTimerRef.current !== null) {
        window.clearTimeout(zoomSettleTimerRef.current);
      }
      // Guarantee full-resolution backing sync and vector repaint once rapid zooming settles
      zoomSettleTimerRef.current = window.setTimeout(() => {
        zoomSettleTimerRef.current = null;
        syncCanvasSizes();
      }, 120);
    };

    performZoomByRef.current = (factor: number) => {
      const { cssWidth, cssHeight } = metricsRef.current;
      const center = { x: cssWidth / 2, y: cssHeight / 2 };
      cameraRef.current = zoomAtPoint(
        cameraRef.current,
        center,
        cameraRef.current.zoom * factor,
      );
      baseDirtyRef.current = true;
      if (activeLayerHasContentRef.current) {
        activeDirtyRef.current = true;
      }
      if (
        selectedStrokeIdsRef.current.size > 0 ||
        selectedImageIdsRef.current.size > 0
      ) {
        selectionUiDirtyRef.current = true;
      }
      updateTelemetryRefValues({
        zoomPercent: Math.round(cameraRef.current.zoom * 100),
      });
      scheduleFrame();
      scheduleZoomSettleRedraw();
    };

    syncCanvasSizes();

    const resizeObserver = new ResizeObserver((entries) => {
      syncCanvasSizes(entries[0]);
    });
    try {
      resizeObserver.observe(container, { box: 'device-pixel-content-box' });
    } catch {
      resizeObserver.observe(container);
    }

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

      const screenRadius = resolveEraserScreenRadiusPx(
        eraserSizeRef.current,
        eraserMatchCursorRef.current,
      );
      const worldRadius = screenRadius / cameraRef.current.zoom;
      const mode = eraserModeRef.current;
      let mutatedAny = false;

      if (mode === 'stroke') {
        for (let i = strokes.length - 1; i >= 0; i -= 1) {
          const stroke = strokes[i];
          if (!stroke) continue;
          if (doesEraserSegmentHitStroke(stroke, segA, segB, worldRadius)) {
            strokes.splice(i, 1);
            const rootId =
              replacementOriginMapRef.current.get(stroke.id) ?? stroke.id;
            erasedOriginalIdsRef.current.add(rootId);
            mutatedAny = true;
          }
        }
      } else {
        for (let i = strokes.length - 1; i >= 0; i -= 1) {
          const stroke = strokes[i];
          if (!stroke) continue;
          const fragments = splitStrokeByEraserSegment(
            stroke,
            segA,
            segB,
            worldRadius,
            () => createItemId('stroke'),
          );
          if (fragments === null) {
            continue;
          }
          const rootId =
            replacementOriginMapRef.current.get(stroke.id) ?? stroke.id;
          erasedOriginalIdsRef.current.add(rootId);
          for (let f = 0; f < fragments.length; f += 1) {
            const frag = fragments[f];
            if (frag) {
              replacementOriginMapRef.current.set(frag.id, rootId);
            }
          }
          strokes.splice(i, 1, ...fragments);
          mutatedAny = true;
        }
      }

      if (mutatedAny) {
        baseDirtyRef.current = true;
        updateTelemetryRefValues({ strokeCount: strokes.length });
        scheduleFrame();
      }

      return mutatedAny;
    };

    const appendStrokeSamples = (
      parentEvent: PointerEvent,
      source: PointerEventSource,
    ) => {
      // Ignore hover/lifted pointer moves where no button or stylus tip is pressed
      if (parentEvent.buttons === 0) {
        return;
      }

      const samples = getCoalescedSamples(parentEvent);
      const { left, top } = containerRectRef.current;
      const camera = cameraRef.current;
      const points = activePointsRef.current;
      const filter = inputFilterRef.current;
      let latestPressure = telemetryRef.current.pressure;
      let acceptedAny = false;

      for (let i = 0; i < samples.length; i += 1) {
        const sample = samples[i];
        if (!sample) continue;

        // Fall back to parentEvent.buttons when a browser's coalesced sub-event omits buttons
        const effectiveButtons =
          sample.buttons !== 0 ? sample.buttons : parentEvent.buttons;

        // Drop lift-off/hover samples (buttons === 0 or pen pressure === 0)
        if (
          !isActiveDrawingSample(
            activePointerTypeRef.current,
            effectiveButtons,
            sample.pressure,
            activeUseHardwarePressureRef.current,
          )
        ) {
          continue;
        }

        const world = screenToWorld(
          {
            x: sample.clientX - left,
            y: sample.clientY - top,
          },
          camera,
        );
        const pressure = resolveInputPressure(
          sample.pressure,
          activeUseHardwarePressureRef.current,
        );
        latestPressure = pressure;

        const filtered = filter.push(
          { x: world.x, y: world.y, pressure },
          camera.zoom,
          sample.timeStamp,
        );
        if (filtered) {
          points.push(filtered);
          acceptedAny = true;
        }
      }

      if (acceptedAny) {
        activeDirtyRef.current = true;
      }
      updateTelemetryRefValues({
        pointerType: activePointerTypeRef.current,
        pressure: latestPressure,
        eventSource: source,
      });
      if (acceptedAny) {
        scheduleFrame();
      }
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

    const commitSelectionTransform = () => {
      const transform = selectionTransformRef.current;
      selectionTransformRef.current = null;
      selectionStartBoundsRef.current = null;
      activeResizeHandleRef.current = null;

      if (
        !transform ||
        (Math.abs(transform.translateX) < 1e-4 &&
          Math.abs(transform.translateY) < 1e-4 &&
          Math.abs(transform.scale - 1) < 1e-4)
      ) {
        baseDirtyRef.current = true;
        activeDirtyRef.current = true;
        selectionUiDirtyRef.current = true;
        scheduleFrame();
        return;
      }

      const strokeReplacements: ReplacedEntry<RenderStroke>[] = [];
      for (let i = 0; i < strokesRef.current.length; i += 1) {
        const stroke = strokesRef.current[i];
        if (!stroke || !selectedStrokeIdsRef.current.has(stroke.id)) continue;
        const next = transformRenderStroke(
          stroke,
          transform.translateX,
          transform.translateY,
          transform.scale,
          transform.anchorX,
          transform.anchorY,
        );
        strokesRef.current[i] = next;
        strokeReplacements.push({ before: stroke, after: next });
      }

      const imageReplacements: ReplacedEntry<RenderImage>[] = [];
      for (let i = 0; i < imagesRef.current.length; i += 1) {
        const img = imagesRef.current[i];
        if (!img || !selectedImageIdsRef.current.has(img.id)) continue;
        const next = transformImage(
          img,
          transform.translateX,
          transform.translateY,
          transform.scale,
          transform.anchorX,
          transform.anchorY,
        );
        imagesRef.current[i] = next;
        imageReplacements.push({ before: img, after: next });
      }

      if (strokeReplacements.length > 0 || imageReplacements.length > 0) {
        historyRef.current.push({
          type: 'transform-selection',
          strokes: strokeReplacements,
          images: imageReplacements,
        });
        emitDocumentChanged();
      }

      baseDirtyRef.current = true;
      activeDirtyRef.current = true;
      selectionUiDirtyRef.current = true;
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
      setIsPointerPressed(false);

      // Keep cursor overlay positioned cleanly at lift-off point
      positionCursorOverlay(event.clientX, event.clientY);

      if (mode === 'panning') {
        setIsPanning(false);
        return;
      }

      if (
        mode === 'shape-drawing' ||
        mode === 'shape-moving' ||
        mode === 'shape-resizing'
      ) {
        const draft = draftShapeRef.current;
        draftShapeOriginRef.current = null;
        activeDraftHandleRef.current = null;

        if (!draft || isCancel) {
          if (mode === 'shape-drawing') {
            draftShapeRef.current = null;
          }
        } else if (
          mode === 'shape-drawing' &&
          !isDraftShapeMeaningful(draft, cameraRef.current.zoom)
        ) {
          // Discard accidental microscopic tap without leaving a stray shape
          draftShapeRef.current = null;
        } else {
          draftShapeRef.current = normalizeDraftShape({
            ...draft,
            snappedAxis: null,
          });
        }

        activeDirtyRef.current = true;
        draftShapeUiDirtyRef.current = true;
        scheduleFrame();
        return;
      }

      if (mode === 'selection-moving' || mode === 'selection-resizing') {
        commitSelectionTransform();
        return;
      }

      if (mode === 'lasso-drawing') {
        const polygon = lassoPointsRef.current;
        lassoPointsRef.current = [];

        if (!isCancel && polygon.length >= 3) {
          const { strokeIds, imageIds } = selectItemsInLasso(
            polygon,
            strokesRef.current,
            imagesRef.current,
          );
          selectedStrokeIdsRef.current = new Set(strokeIds);
          selectedImageIdsRef.current = new Set(imageIds);
        } else if (!isCancel && polygon.length > 0 && polygon[0]) {
          // Short tap in Lasso mode: select tapped image if any
          const hitImage = hitTestImageAtPoint(polygon[0], imagesRef.current);
          selectedStrokeIdsRef.current = new Set();
          selectedImageIdsRef.current = hitImage
            ? new Set([hitImage.id])
            : new Set();
        }

        activeDirtyRef.current = true;
        selectionUiDirtyRef.current = true;
        scheduleFrame();
        return;
      }

      if (mode === 'erasing') {
        lastEraserWorldRef.current = null;
        const dirtyOriginalIds = erasedOriginalIdsRef.current;
        const preEraseMap = preEraseIndicesRef.current;
        const replacementMap = replacementOriginMapRef.current;

        if (dirtyOriginalIds.size > 0) {
          const removed: RemovedEntry<RenderStroke>[] = [];
          for (const rootId of dirtyOriginalIds) {
            const entry = preEraseMap.get(rootId);
            if (entry) {
              removed.push(entry);
            }
          }
          removed.sort((a, b) => a.index - b.index);

          const added: RemovedEntry<RenderStroke>[] = [];
          const strokes = strokesRef.current;
          for (let i = 0; i < strokes.length; i += 1) {
            const s = strokes[i];
            if (!s) continue;
            const originId = replacementMap.get(s.id);
            if (originId && dirtyOriginalIds.has(originId)) {
              added.push({ index: i, item: s });
            }
          }

          historyRef.current.push({
            type: 'erase-strokes',
            removed,
            added: added.length > 0 ? added : undefined,
          });
          emitDocumentChanged();
        }

        erasedOriginalIdsRef.current = new Set();
        preEraseIndicesRef.current.clear();
        replacementOriginMapRef.current.clear();

        updateTelemetryRefValues({
          pointerType: normalizePointerType(event.pointerType),
          pressure: clampPressure(event.pressure),
          strokeCount: strokesRef.current.length,
        });
        return;
      }

      if (mode === 'drawing') {
        const points = activePointsRef.current;

        // Never append a new point on pointerup when the pointer is already lifted
        // (buttons === 0 or pressure <= 0); just commit the stroke with last: true.
        if (
          !isCancel &&
          points.length > 0 &&
          event.buttons !== 0 &&
          event.pressure > 0
        ) {
          const local = getLocalPoint(event);
          const world = screenToWorld(local, cameraRef.current);
          const finalPt = inputFilterRef.current.finish(
            {
              x: world.x,
              y: world.y,
              pressure: resolveInputPressure(
                event.pressure,
                activeUseHardwarePressureRef.current,
              ),
            },
            cameraRef.current.zoom,
            {
              isPen:
                activePointerTypeRef.current === 'pen' &&
                activeUseHardwarePressureRef.current,
              buttons: event.buttons,
            },
          );
          if (finalPt) {
            points.push(finalPt);
          }
        }

        if (points.length > 0) {
          const frozenPoints = points.slice();
          const pointerType = activePointerTypeRef.current;
          const inkTool = activeInkToolRef.current;
          const style = activeStrokeStyleRef.current;
          const simulatePressure = activeSimulatePressureRef.current;
          const committedStroke: RenderStroke = {
            id: createItemId('stroke'),
            tool: inkTool,
            pointerType,
            simulatePressure,
            style,
            points: frozenPoints,
            bounds: computeStrokeBounds(
              frozenPoints,
              Math.max(8, style.size * 1.6),
            ),
            createdAt: Date.now(),
            path2d: buildStrokePath2D(
              frozenPoints,
              pointerType,
              style,
              true,
              simulatePressure,
              inkTool,
            ),
            centerPath2d: buildStrokeCenterPath2D(frozenPoints, inkTool),
          };

          strokesRef.current.push(committedStroke);
          historyRef.current.push({
            type: 'add-stroke',
            stroke: committedStroke,
          });
          emitDocumentChanged();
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
      // Refresh stage offset once per press so sidebar docking transitions stay pixel-exact
      const rect = container.getBoundingClientRect();
      containerRectRef.current = { left: rect.left, top: rect.top };

      // Immediately update overlay cursor position & keep visible when pen touches tablet
      positionCursorOverlay(event.clientX, event.clientY);

      const pointerType = normalizePointerType(event.pointerType);
      const pressure = clampPressure(event.pressure);
      updateTelemetryRefValues({ pointerType, pressure });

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

      setIsPointerPressed(true);

      if (
        isMiddleButton ||
        toolRef.current === 'pan' ||
        isSpacePressedRef.current
      ) {
        interactionModeRef.current = 'panning';
        activePointerIdRef.current = event.pointerId;
        lastPanScreenRef.current = local;
        setIsPanning(true);
        return;
      }

      if (toolRef.current === 'shape') {
        const world = screenToWorld(local, cameraRef.current);
        const existingDraft = draftShapeRef.current;

        if (existingDraft) {
          const hit = hitTestDraftShape(
            world,
            existingDraft,
            cameraRef.current.zoom,
          );
          if (hit) {
            activePointerIdRef.current = event.pointerId;
            activePointerTypeRef.current = pointerType;
            draftShapeOriginRef.current = existingDraft;
            draftShapeDragOriginWorldRef.current = world;
            activeDraftHandleRef.current = hit;
            interactionModeRef.current =
              hit === 'move' ? 'shape-moving' : 'shape-resizing';
            activeDirtyRef.current = true;
            draftShapeUiDirtyRef.current = true;
            scheduleFrame();
            return;
          }

          // Tapping outside finalizes the previous shape,
          // and immediately dragging starts drawing the next shape in one gesture.
          // Tiny accidental taps are discarded on pointerup by isDraftShapeMeaningful.
          commitDraftShapeRef.current();
        }

        // Start drawing a brand-new draft shape
        activePointerIdRef.current = event.pointerId;
        activePointerTypeRef.current = pointerType;
        interactionModeRef.current = 'shape-drawing';
        draftShapeRef.current = {
          kind: shapeKindRef.current,
          startX: world.x,
          startY: world.y,
          endX: world.x,
          endY: world.y,
          color: inkColorRef.current,
          size: inkSizeRef.current,
          snappedAxis: null,
        };
        activeDirtyRef.current = true;
        draftShapeUiDirtyRef.current = true;
        scheduleFrame();
        return;
      }

      if (toolRef.current === 'lasso') {
        activePointerIdRef.current = event.pointerId;
        activePointerTypeRef.current = pointerType;
        const world = screenToWorld(local, cameraRef.current);

        // 1. Check existing selection handles / body first
        const currentBounds = getSelectionBounds(
          strokesRef.current,
          imagesRef.current,
          selectedStrokeIdsRef.current,
          selectedImageIdsRef.current,
        );
        if (currentBounds) {
          const hit = hitTestSelection(local, currentBounds, cameraRef.current);
          if (hit?.kind === 'handle') {
            interactionModeRef.current = 'selection-resizing';
            selectionStartBoundsRef.current = currentBounds;
            activeResizeHandleRef.current = hit.handle;
            selectionTransformRef.current = {
              translateX: 0,
              translateY: 0,
              scale: 1,
              anchorX: currentBounds.minX,
              anchorY: currentBounds.minY,
            };
            baseDirtyRef.current = true;
            activeDirtyRef.current = true;
            selectionUiDirtyRef.current = true;
            scheduleFrame();
            return;
          }
          if (hit?.kind === 'body') {
            interactionModeRef.current = 'selection-moving';
            selectionStartBoundsRef.current = currentBounds;
            selectionDragOriginWorldRef.current = world;
            selectionTransformRef.current = {
              translateX: 0,
              translateY: 0,
              scale: 1,
              anchorX: 0,
              anchorY: 0,
            };
            baseDirtyRef.current = true;
            activeDirtyRef.current = true;
            selectionUiDirtyRef.current = true;
            scheduleFrame();
            return;
          }
        }

        // 2. Otherwise start a new freehand lasso loop (clears previous selection)
        selectedStrokeIdsRef.current = new Set();
        selectedImageIdsRef.current = new Set();
        setSelectionHoverCursor(null);
        interactionModeRef.current = 'lasso-drawing';
        lassoPointsRef.current = [world];
        activeDirtyRef.current = true;
        selectionUiDirtyRef.current = true;
        scheduleFrame();
        return;
      }

      if (toolRef.current === 'eraser') {
        interactionModeRef.current = 'erasing';
        activePointerIdRef.current = event.pointerId;
        activePointerTypeRef.current = pointerType;

        const indexMap = new Map<string, RemovedEntry<RenderStroke>>();
        for (let i = 0; i < strokesRef.current.length; i += 1) {
          const stroke = strokesRef.current[i];
          if (stroke) {
            indexMap.set(stroke.id, { index: i, item: stroke });
          }
        }
        preEraseIndicesRef.current = indexMap;
        erasedOriginalIdsRef.current = new Set();
        replacementOriginMapRef.current.clear();

        const world = screenToWorld(local, cameraRef.current);
        lastEraserWorldRef.current = world;
        eraseAlongSegment(world, world);
        return;
      }

      // Start a new Pen, Fountain Pen, or Highlighter stroke
      const inkTool: InkTool =
        toolRef.current === 'highlighter'
          ? 'highlighter'
          : toolRef.current === 'fountain'
            ? 'fountain'
            : 'pen';
      const useHardwarePressure = penPressureEnabledRef.current;
      const style = createStrokeStyle(
        inkTool,
        inkColorRef.current,
        inkSizeRef.current,
        useHardwarePressure,
      );
      const simulatePressure = resolveSimulatePressure(
        inkTool,
        pointerType,
        useHardwarePressure,
      );

      interactionModeRef.current = 'drawing';
      activePointerIdRef.current = event.pointerId;
      activePointerTypeRef.current = pointerType;
      activeInkToolRef.current = inkTool;
      activeSimulatePressureRef.current = simulatePressure;
      activeUseHardwarePressureRef.current = useHardwarePressure;
      activeStrokeStyleRef.current = style;

      const world = screenToWorld(local, cameraRef.current);
      const startPt = inputFilterRef.current.reset(
        {
          x: world.x,
          y: world.y,
          pressure: resolveInputPressure(event.pressure, useHardwarePressure),
        },
        inkTool,
        event.timeStamp,
      );
      activePointsRef.current = [startPt];
      activeDirtyRef.current = true;
      scheduleFrame();
    };

    const handlePointerRawUpdate = (event: PointerEvent) => {
      if (event.pointerId !== activePointerIdRef.current) {
        return;
      }

      // Keep SVG overlay cursor locked to stylus at raw hardware polling rate.
      // Stroke & eraser samples are ingested strictly via pointermove.getCoalescedEvents()
      // so every 200-400Hz hardware buffer sample is captured consistently on Windows Ink.
      positionCursorOverlay(event.clientX, event.clientY);
    };

    const handlePointerMove = (event: PointerEvent) => {
      positionCursorOverlay(event.clientX, event.clientY);

      const mode = interactionModeRef.current;

      if (mode === 'panning' && event.pointerId === activePointerIdRef.current) {
        const local = getLocalPoint(event);
        const dx = local.x - lastPanScreenRef.current.x;
        const dy = local.y - lastPanScreenRef.current.y;
        lastPanScreenRef.current = local;

        cameraRef.current = panCamera(cameraRef.current, dx, dy);
        baseDirtyRef.current = true;
        if (activeLayerHasContentRef.current) {
          activeDirtyRef.current = true;
        }
        if (
          selectedStrokeIdsRef.current.size > 0 ||
          selectedImageIdsRef.current.size > 0
        ) {
          selectionUiDirtyRef.current = true;
        }
        if (draftShapeRef.current) {
          draftShapeUiDirtyRef.current = true;
        }
        scheduleFrame();
        return;
      }

      if (
        mode === 'shape-drawing' &&
        event.pointerId === activePointerIdRef.current &&
        draftShapeRef.current
      ) {
        const world = screenToWorld(getLocalPoint(event), cameraRef.current);
        const curr = draftShapeRef.current;
        const constrained = constrainShapeEnd(
          curr.kind,
          { x: curr.startX, y: curr.startY },
          world,
          cameraRef.current.zoom,
          event.shiftKey,
        );
        draftShapeRef.current = {
          ...curr,
          endX: constrained.x,
          endY: constrained.y,
          snappedAxis: constrained.snappedAxis,
        };
        activeDirtyRef.current = true;
        scheduleFrame();
        return;
      }

      if (
        (mode === 'shape-moving' || mode === 'shape-resizing') &&
        event.pointerId === activePointerIdRef.current &&
        draftShapeOriginRef.current &&
        activeDraftHandleRef.current
      ) {
        const world = screenToWorld(getLocalPoint(event), cameraRef.current);
        const deltaWorld = {
          x: world.x - draftShapeDragOriginWorldRef.current.x,
          y: world.y - draftShapeDragOriginWorldRef.current.y,
        };
        draftShapeRef.current = applyDraftShapeHandleDrag(
          draftShapeOriginRef.current,
          activeDraftHandleRef.current,
          deltaWorld,
          world,
          cameraRef.current.zoom,
          event.shiftKey,
        );
        activeDirtyRef.current = true;
        scheduleFrame();
        return;
      }

      if (
        mode === 'selection-moving' &&
        event.pointerId === activePointerIdRef.current
      ) {
        const world = screenToWorld(getLocalPoint(event), cameraRef.current);
        selectionTransformRef.current = {
          translateX: world.x - selectionDragOriginWorldRef.current.x,
          translateY: world.y - selectionDragOriginWorldRef.current.y,
          scale: 1,
          anchorX: 0,
          anchorY: 0,
        };
        activeDirtyRef.current = true;
        scheduleFrame();
        return;
      }

      if (
        mode === 'selection-resizing' &&
        event.pointerId === activePointerIdRef.current &&
        selectionStartBoundsRef.current &&
        activeResizeHandleRef.current
      ) {
        const world = screenToWorld(getLocalPoint(event), cameraRef.current);
        const { scale, anchor } = computeProportionalScale(
          selectionStartBoundsRef.current,
          activeResizeHandleRef.current,
          world,
        );
        selectionTransformRef.current = {
          translateX: 0,
          translateY: 0,
          scale,
          anchorX: anchor.x,
          anchorY: anchor.y,
        };
        activeDirtyRef.current = true;
        scheduleFrame();
        return;
      }

      if (
        mode === 'lasso-drawing' &&
        event.pointerId === activePointerIdRef.current
      ) {
        const world = screenToWorld(getLocalPoint(event), cameraRef.current);
        const poly = lassoPointsRef.current;
        const prev = poly[poly.length - 1];
        const minDist = 3 / cameraRef.current.zoom;
        if (
          !prev ||
          (world.x - prev.x) * (world.x - prev.x) +
            (world.y - prev.y) * (world.y - prev.y) >=
            minDist * minDist
        ) {
          poly.push(world);
          activeDirtyRef.current = true;
          scheduleFrame();
        }
        return;
      }

      if (mode === 'drawing' && event.pointerId === activePointerIdRef.current) {
        appendStrokeSamples(event, 'move');
        return;
      }

      if (mode === 'erasing' && event.pointerId === activePointerIdRef.current) {
        processEraserSamples(getCoalescedSamples(event), 'move');
        return;
      }

      // Idle hover: update telemetry and selection hover cursor
      if (activePointerIdRef.current === null) {
        updateTelemetryRefValues({
          pointerType: normalizePointerType(event.pointerType),
          pressure: clampPressure(event.pressure),
        });

        if (
          toolRef.current === 'shape' &&
          !isSpacePressedRef.current &&
          draftShapeRef.current
        ) {
          const world = screenToWorld(getLocalPoint(event), cameraRef.current);
          const hit = hitTestDraftShape(
            world,
            draftShapeRef.current,
            cameraRef.current.zoom,
          );
          const nextHover = hit ? getDraftShapeHandleCursor(hit) : null;
          setSelectionHoverCursor((prev) =>
            prev === nextHover ? prev : nextHover,
          );
        } else if (
          toolRef.current === 'lasso' &&
          !isSpacePressedRef.current &&
          (selectedStrokeIdsRef.current.size > 0 ||
            selectedImageIdsRef.current.size > 0)
        ) {
          const bounds = getSelectionBounds(
            strokesRef.current,
            imagesRef.current,
            selectedStrokeIdsRef.current,
            selectedImageIdsRef.current,
          );
          const nextHover = bounds
            ? cursorForSelectionHover(
                hitTestSelection(getLocalPoint(event), bounds, cameraRef.current),
              )
            : null;
          setSelectionHoverCursor((prev) => (prev === nextHover ? prev : nextHover));
        } else {
          setSelectionHoverCursor((prev) => (prev === null ? prev : null));
        }
      }
    };

    const handlePointerEnter = (event: PointerEvent) => {
      positionCursorOverlay(event.clientX, event.clientY);
    };

    const handlePointerLeave = () => {
      // Never hide the overlay cursor while a pointer is actively captured (stylus pressed/dragging)
      if (activePointerIdRef.current !== null) {
        return;
      }
      hideCursorOverlay();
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
        if (activeLayerHasContentRef.current) {
          activeDirtyRef.current = true;
        }
        if (
          selectedStrokeIdsRef.current.size > 0 ||
          selectedImageIdsRef.current.size > 0
        ) {
          selectionUiDirtyRef.current = true;
        }
        if (draftShapeRef.current) {
          draftShapeUiDirtyRef.current = true;
        }
        updateTelemetryRefValues({
          zoomPercent: Math.round(cameraRef.current.zoom * 100),
        });
        scheduleFrame();
        scheduleZoomSettleRedraw();
        return;
      }

      const panDx = event.shiftKey && dx === 0 ? -dy : -dx;
      const panDy = event.shiftKey && dx === 0 ? 0 : -dy;

      cameraRef.current = panCamera(cameraRef.current, panDx, panDy);
      baseDirtyRef.current = true;
      if (activeLayerHasContentRef.current) {
        activeDirtyRef.current = true;
      }
      if (
        selectedStrokeIdsRef.current.size > 0 ||
        selectedImageIdsRef.current.size > 0
      ) {
        selectionUiDirtyRef.current = true;
      }
      if (draftShapeRef.current) {
        draftShapeUiDirtyRef.current = true;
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
      if (shortcutsDisabledRef.current || isEditableElement(event.target)) {
        return;
      }

      const map = shortcutsRef.current;
      const mod = event.ctrlKey || event.metaKey;

      // 1. Action shortcuts (customizable)
      if (matchesShortcut(event, map['action.undo'])) {
        event.preventDefault();
        performUndoRef.current();
        return;
      }
      if (
        matchesShortcut(event, map['action.redo']) ||
        (!isBindingUsed(map, 'Ctrl+Shift+Z') &&
          matchesShortcut(event, 'Ctrl+Shift+Z'))
      ) {
        event.preventDefault();
        performRedoRef.current();
        return;
      }
      if (matchesShortcut(event, map['action.duplicate'])) {
        if (
          selectedStrokeIdsRef.current.size > 0 ||
          selectedImageIdsRef.current.size > 0
        ) {
          event.preventDefault();
          duplicateSelectionRef.current();
        }
        return;
      }
      if (
        matchesShortcut(event, map['action.delete']) ||
        (!isBindingUsed(map, 'Backspace') &&
          matchesShortcut(event, 'Backspace'))
      ) {
        if (draftShapeRef.current) {
          event.preventDefault();
          cancelDraftShapeRef.current();
          return;
        }
        if (
          selectedStrokeIdsRef.current.size > 0 ||
          selectedImageIdsRef.current.size > 0
        ) {
          event.preventDefault();
          deleteSelectionRef.current();
        }
        return;
      }
      if (matchesShortcut(event, map['action.resetView'])) {
        event.preventDefault();
        cameraRef.current = DEFAULT_CAMERA;
        baseDirtyRef.current = true;
        if (activeLayerHasContentRef.current) {
          activeDirtyRef.current = true;
        }
        if (
          selectedStrokeIdsRef.current.size > 0 ||
          selectedImageIdsRef.current.size > 0
        ) {
          selectionUiDirtyRef.current = true;
        }
        updateTelemetryRefValues({
          zoomPercent: Math.round(DEFAULT_CAMERA.zoom * 100),
        });
        scheduleFrame();
        scheduleZoomSettleRedraw();
        return;
      }

      // Prevent WebView2 built-in browser zoom on Ctrl + / -
      if (
        mod &&
        !event.altKey &&
        (event.key === '+' || event.key === '=' || event.key === '-')
      ) {
        event.preventDefault();
        const { cssWidth, cssHeight } = metricsRef.current;
        const center = { x: cssWidth / 2, y: cssHeight / 2 };
        const factor = event.key === '-' ? 1 / 1.2 : 1.2;
        cameraRef.current = zoomAtPoint(
          cameraRef.current,
          center,
          cameraRef.current.zoom * factor,
        );
        baseDirtyRef.current = true;
        if (activeLayerHasContentRef.current) {
          activeDirtyRef.current = true;
        }
        if (
          selectedStrokeIdsRef.current.size > 0 ||
          selectedImageIdsRef.current.size > 0
        ) {
          selectionUiDirtyRef.current = true;
        }
        updateTelemetryRefValues({
          zoomPercent: Math.round(cameraRef.current.zoom * 100),
        });
        scheduleFrame();
        scheduleZoomSettleRedraw();
        return;
      }

      if (event.key === 'Enter' && draftShapeRef.current) {
        event.preventDefault();
        commitDraftShapeRef.current();
        return;
      }

      if (event.key === 'Escape') {
        if (draftShapeRef.current) {
          event.preventDefault();
          cancelDraftShapeRef.current();
          return;
        }
        clearSelectionRef.current();
        return;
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

      // 2. Tool shortcuts (non-writing tools toggle back to lastWritingTool)
      if (!event.repeat) {
        if (matchesShortcut(event, map['tool.pen'])) {
          event.preventDefault();
          onToggleToolShortcutRef.current('pen');
        } else if (matchesShortcut(event, map['tool.fountain'])) {
          event.preventDefault();
          onToggleToolShortcutRef.current('fountain');
        } else if (matchesShortcut(event, map['tool.highlighter'])) {
          event.preventDefault();
          onToggleToolShortcutRef.current('highlighter');
        } else if (matchesShortcut(event, map['tool.shape'])) {
          event.preventDefault();
          onToggleToolShortcutRef.current('shape');
        } else if (matchesShortcut(event, map['tool.eraser'])) {
          event.preventDefault();
          onToggleToolShortcutRef.current('eraser');
        } else if (matchesShortcut(event, map['tool.lasso'])) {
          event.preventDefault();
          onToggleToolShortcutRef.current('lasso');
        } else if (matchesShortcut(event, map['tool.pan'])) {
          event.preventDefault();
          onToggleToolShortcutRef.current('pan');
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

    container.addEventListener('pointerenter', handlePointerEnter);
    container.addEventListener('pointerleave', handlePointerLeave);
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

      container.removeEventListener('pointerenter', handlePointerEnter);
      container.removeEventListener('pointerleave', handlePointerLeave);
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
      if (zoomSettleTimerRef.current !== null) {
        window.clearTimeout(zoomSettleTimerRef.current);
        zoomSettleTimerRef.current = null;
      }
      pdfCacheRef.current?.dispose();
      pdfCacheRef.current = null;
    };
  }, []);

  const isPanCursor = isPanning || isSpacePanning || tool === 'pan';
  const effectiveCursorTool: ToolMode = isPanCursor ? 'pan' : tool;
  const useCustomOverlayCursor = selectionHoverCursor === null;
  const nativeCursor = selectionHoverCursor ?? 'none';

  return (
    <div
      ref={containerRef}
      className="canvas-viewport"
      style={{ cursor: nativeCursor }}
      aria-label="Infinite vector drawing canvas"
    >
      <canvas ref={baseCanvasRef} className="canvas-layer" />
      <canvas ref={activeCanvasRef} className="canvas-layer canvas-layer-active" />
      <CanvasCursorOverlay
        ref={cursorOverlayRef}
        tool={effectiveCursorTool}
        eraserSize={eraserSize}
        eraserMatchCursor={eraserMatchCursor}
        isPressed={isPointerPressed || isPanning}
        hiddenByMode={!useCustomOverlayCursor}
      />
    </div>
  );
});

export const CanvasViewport = memo(CanvasViewportInner);
