import { worldToScreen } from './camera.ts';
import { computeStrokeBounds } from './stroke.ts';
import type {
  BoundingBox,
  Camera,
  DraftShape,
  DraftShapeHandle,
  Point2D,
  ShapeKind,
  StrokeData,
  StrokePoint,
} from './types.ts';

/**
 * Subtle magnetic snap angle (in degrees) for horizontal/vertical lines even
 * without holding Shift — ideal when drawing straight underlines/axes by stylus alone.
 */
const LINE_MAGNETIC_SNAP_DEG = 3.5;
const LINE_MAGNETIC_MIN_SCREEN_PX = 22;

const HANDLE_HIT_RADIUS_PX = 12;
const LINE_BODY_MIN_HIT_PX = 10;
export const SHAPE_DRAG_DEADZONE_SCREEN_PX = 8;
const SHAPE_SAMPLE_STEP_WORLD = 4;

export interface ConstrainedEndResult {
  readonly x: number;
  readonly y: number;
  readonly snappedAxis: 'horizontal' | 'vertical' | null;
}

/**
 * Applies Shift geometric constraints (0°/45°/90° lines, perfect squares/circles)
 * plus subtle magnetic horizontal/vertical alignment for lines.
 */
export function constrainShapeEnd(
  kind: ShapeKind,
  start: Point2D,
  rawEnd: Point2D,
  zoom: number,
  shiftKey: boolean,
): ConstrainedEndResult {
  const dx = rawEnd.x - start.x;
  const dy = rawEnd.y - start.y;

  if (kind === 'line') {
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-6) {
      return { x: rawEnd.x, y: rawEnd.y, snappedAxis: null };
    }

    if (shiftKey) {
      const step = Math.PI / 4; // 45-degree increments
      const angle = Math.round(Math.atan2(dy, dx) / step) * step;
      const sx = start.x + Math.cos(angle) * dist;
      const sy = start.y + Math.sin(angle) * dist;
      const absCos = Math.abs(Math.cos(angle));
      const snappedAxis =
        absCos > 0.99 ? 'horizontal' : absCos < 0.01 ? 'vertical' : null;
      return { x: sx, y: sy, snappedAxis };
    }

    // Soft magnetic horizontal/vertical snap for stylus ergonomics
    if (dist * zoom >= LINE_MAGNETIC_MIN_SCREEN_PX) {
      const thresholdRad = (LINE_MAGNETIC_SNAP_DEG * Math.PI) / 180;
      const absDx = Math.abs(dx);
      const absDy = Math.abs(dy);
      if (absDx > absDy && Math.atan2(absDy, absDx) <= thresholdRad) {
        return { x: rawEnd.x, y: start.y, snappedAxis: 'horizontal' };
      }
      if (absDy > absDx && Math.atan2(absDx, absDy) <= thresholdRad) {
        return { x: start.x, y: rawEnd.y, snappedAxis: 'vertical' };
      }
    }

    return { x: rawEnd.x, y: rawEnd.y, snappedAxis: null };
  }

  // Rectangle & Ellipse
  if (shiftKey) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    const sx = dx >= 0 ? 1 : -1;
    const sy = dy >= 0 ? 1 : -1;
    return {
      x: start.x + sx * side,
      y: start.y + sy * side,
      snappedAxis: null,
    };
  }

  return { x: rawEnd.x, y: rawEnd.y, snappedAxis: null };
}

/**
 * Keeps line endpoints verbatim, and normalizes rectangle/ellipse corners so
 * `startX <= endX` and `startY <= endY`.
 */
export function normalizeDraftShape(draft: DraftShape): DraftShape {
  if (draft.kind === 'line') {
    return draft;
  }
  return {
    ...draft,
    startX: Math.min(draft.startX, draft.endX),
    startY: Math.min(draft.startY, draft.endY),
    endX: Math.max(draft.startX, draft.endX),
    endY: Math.max(draft.startY, draft.endY),
  };
}

/**
 * Returns true if the draft shape is large enough in screen space to keep
 * (prevents accidental microscopic taps from spawning stray shapes).
 */
export function isDraftShapeMeaningful(
  draft: DraftShape,
  zoom: number,
): boolean {
  const dx = (draft.endX - draft.startX) * zoom;
  const dy = (draft.endY - draft.startY) * zoom;
  if (draft.kind === 'line') {
    return Math.hypot(dx, dy) >= SHAPE_DRAG_DEADZONE_SCREEN_PX;
  }
  return Math.max(Math.abs(dx), Math.abs(dy)) >= SHAPE_DRAG_DEADZONE_SCREEN_PX;
}

export function getDraftShapeBounds(draft: DraftShape): BoundingBox {
  const pad = Math.max(2, draft.size * 0.5);
  return {
    minX: Math.min(draft.startX, draft.endX) - pad,
    minY: Math.min(draft.startY, draft.endY) - pad,
    maxX: Math.max(draft.startX, draft.endX) + pad,
    maxY: Math.max(draft.startY, draft.endY) + pad,
  };
}

export function getDraftShapeScreenBounds(
  draft: DraftShape,
  camera: Camera,
): BoundingBox {
  const worldBounds = getDraftShapeBounds(draft);
  const tl = worldToScreen(
    { x: worldBounds.minX, y: worldBounds.minY },
    camera,
  );
  const br = worldToScreen(
    { x: worldBounds.maxX, y: worldBounds.maxY },
    camera,
  );
  return {
    minX: tl.x,
    minY: tl.y,
    maxX: br.x,
    maxY: br.y,
  };
}

export interface DraftShapeHandlePoint {
  readonly handle: Exclude<DraftShapeHandle, 'move'>;
  readonly x: number;
  readonly y: number;
}

/**
 * Returns world-space positions of all interactive resize/endpoint handles.
 * - `line`: 2 endpoints (`line-start`, `line-end`)
 * - `rectangle` / `ellipse`: 8 bounding-box handles (`nw, n, ne, e, se, s, sw, w`)
 */
export function getDraftShapeHandleWorldPoints(
  draft: DraftShape,
): DraftShapeHandlePoint[] {
  if (draft.kind === 'line') {
    return [
      { handle: 'line-start', x: draft.startX, y: draft.startY },
      { handle: 'line-end', x: draft.endX, y: draft.endY },
    ];
  }

  const minX = Math.min(draft.startX, draft.endX);
  const maxX = Math.max(draft.startX, draft.endX);
  const minY = Math.min(draft.startY, draft.endY);
  const maxY = Math.max(draft.startY, draft.endY);
  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;

  return [
    { handle: 'nw', x: minX, y: minY },
    { handle: 'n', x: midX, y: minY },
    { handle: 'ne', x: maxX, y: minY },
    { handle: 'e', x: maxX, y: midY },
    { handle: 'se', x: maxX, y: maxY },
    { handle: 's', x: midX, y: maxY },
    { handle: 'sw', x: minX, y: maxY },
    { handle: 'w', x: minX, y: midY },
  ];
}

function pointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Hit-tests a world point against the active draft shape's handles first, then its body.
 * Returns `null` when clicking outside (which signals finalization in Paint-style mode).
 */
export function hitTestDraftShape(
  worldPoint: Point2D,
  draft: DraftShape,
  zoom: number,
): DraftShapeHandle | null {
  const handleWorldRadius = HANDLE_HIT_RADIUS_PX / Math.max(0.05, zoom);
  const handles = getDraftShapeHandleWorldPoints(draft);

  let closestHandle: Exclude<DraftShapeHandle, 'move'> | null = null;
  let closestDist = handleWorldRadius;
  for (let i = 0; i < handles.length; i += 1) {
    const h = handles[i]!;
    const dist = Math.hypot(worldPoint.x - h.x, worldPoint.y - h.y);
    if (dist <= closestDist) {
      closestDist = dist;
      closestHandle = h.handle;
    }
  }
  if (closestHandle) {
    return closestHandle;
  }

  if (draft.kind === 'line') {
    const bodyTolWorld = Math.max(
      LINE_BODY_MIN_HIT_PX / Math.max(0.05, zoom),
      draft.size * 0.5 + 6 / Math.max(0.05, zoom),
    );
    const dist = pointToSegmentDistance(
      worldPoint.x,
      worldPoint.y,
      draft.startX,
      draft.startY,
      draft.endX,
      draft.endY,
    );
    return dist <= bodyTolWorld ? 'move' : null;
  }

  // Rectangle & Ellipse: allow dragging anywhere inside or along the border to move
  const minX = Math.min(draft.startX, draft.endX);
  const maxX = Math.max(draft.startX, draft.endX);
  const minY = Math.min(draft.startY, draft.endY);
  const maxY = Math.max(draft.startY, draft.endY);
  const margin = Math.max(8 / Math.max(0.05, zoom), draft.size * 0.5);

  if (
    worldPoint.x >= minX - margin &&
    worldPoint.x <= maxX + margin &&
    worldPoint.y >= minY - margin &&
    worldPoint.y <= maxY + margin
  ) {
    return 'move';
  }

  return null;
}

export function getDraftShapeHandleCursor(handle: DraftShapeHandle): string {
  switch (handle) {
    case 'move':
      return 'move';
    case 'line-start':
    case 'line-end':
      return 'grab';
    case 'nw':
    case 'se':
      return 'nwse-resize';
    case 'ne':
    case 'sw':
      return 'nesw-resize';
    case 'n':
    case 's':
      return 'ns-resize';
    case 'e':
    case 'w':
      return 'ew-resize';
  }
}

/**
 * Pure transform helper applying a handle or body drag onto an origin draft shape.
 */
export function applyDraftShapeHandleDrag(
  origin: DraftShape,
  handle: DraftShapeHandle,
  deltaWorld: Point2D,
  cursorWorld: Point2D,
  zoom: number,
  shiftKey: boolean,
): DraftShape {
  if (handle === 'move') {
    return {
      ...origin,
      startX: origin.startX + deltaWorld.x,
      startY: origin.startY + deltaWorld.y,
      endX: origin.endX + deltaWorld.x,
      endY: origin.endY + deltaWorld.y,
      snappedAxis: null,
    };
  }

  if (origin.kind === 'line') {
    if (handle === 'line-start') {
      const constrained = constrainShapeEnd(
        'line',
        { x: origin.endX, y: origin.endY },
        cursorWorld,
        zoom,
        shiftKey,
      );
      return {
        ...origin,
        startX: constrained.x,
        startY: constrained.y,
        snappedAxis: constrained.snappedAxis,
      };
    }
    const constrained = constrainShapeEnd(
      'line',
      { x: origin.startX, y: origin.startY },
      cursorWorld,
      zoom,
      shiftKey,
    );
    return {
      ...origin,
      endX: constrained.x,
      endY: constrained.y,
      snappedAxis: constrained.snappedAxis,
    };
  }

  // Rectangle & Ellipse 8-handle resize
  let left = Math.min(origin.startX, origin.endX);
  let right = Math.max(origin.startX, origin.endX);
  let top = Math.min(origin.startY, origin.endY);
  let bottom = Math.max(origin.startY, origin.endY);

  // Corner handles support Shift-constrained square/circle resize anchored at opposite corner
  if (
    shiftKey &&
    (handle === 'nw' || handle === 'ne' || handle === 'se' || handle === 'sw')
  ) {
    const anchor: Point2D =
      handle === 'nw'
        ? { x: right, y: bottom }
        : handle === 'ne'
          ? { x: left, y: bottom }
          : handle === 'se'
            ? { x: left, y: top }
            : { x: right, y: top };
    const constrained = constrainShapeEnd(
      origin.kind,
      anchor,
      cursorWorld,
      zoom,
      true,
    );
    return {
      ...origin,
      startX: Math.min(anchor.x, constrained.x),
      startY: Math.min(anchor.y, constrained.y),
      endX: Math.max(anchor.x, constrained.x),
      endY: Math.max(anchor.y, constrained.y),
      snappedAxis: null,
    };
  }

  if (handle === 'nw' || handle === 'w' || handle === 'sw') {
    left = cursorWorld.x;
  }
  if (handle === 'ne' || handle === 'e' || handle === 'se') {
    right = cursorWorld.x;
  }
  if (handle === 'nw' || handle === 'n' || handle === 'ne') {
    top = cursorWorld.y;
  }
  if (handle === 'sw' || handle === 's' || handle === 'se') {
    bottom = cursorWorld.y;
  }

  return {
    ...origin,
    startX: Math.min(left, right),
    startY: Math.min(top, bottom),
    endX: Math.max(left, right),
    endY: Math.max(top, bottom),
    snappedAxis: null,
  };
}

function appendSampledSegment(
  out: StrokePoint[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  includeStart: boolean,
): void {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(dist / SHAPE_SAMPLE_STEP_WORLD));
  const startIdx = includeStart ? 0 : 1;
  for (let i = startIdx; i <= steps; i += 1) {
    const t = i / steps;
    out.push({
      x: x0 + (x1 - x0) * t,
      y: y0 + (y1 - y0) * t,
      pressure: 0.5,
    });
  }
}

/**
 * Generates exact, densely sampled world-space polyline points for a finalized shape so
 * it renders cleanly at any zoom AND works seamlessly with Stroke Eraser, Area Eraser
 * (partial splitting), Lasso selection, Undo/Redo, and Light/Dark Sumi Ink adaptation.
 */
export function sampleDraftShapePoints(draft: DraftShape): StrokePoint[] {
  const points: StrokePoint[] = [];

  if (draft.kind === 'line') {
    appendSampledSegment(
      points,
      draft.startX,
      draft.startY,
      draft.endX,
      draft.endY,
      true,
    );
    return points;
  }

  const minX = Math.min(draft.startX, draft.endX);
  const maxX = Math.max(draft.startX, draft.endX);
  const minY = Math.min(draft.startY, draft.endY);
  const maxY = Math.max(draft.startY, draft.endY);

  if (draft.kind === 'rectangle') {
    appendSampledSegment(points, minX, minY, maxX, minY, true);
    appendSampledSegment(points, maxX, minY, maxX, maxY, false);
    appendSampledSegment(points, maxX, maxY, minX, maxY, false);
    appendSampledSegment(points, minX, maxY, minX, minY, false);
    return points;
  }

  // Ellipse (Ramanujan circumference estimate for uniform world-space sampling)
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const rx = Math.max(0.5, (maxX - minX) * 0.5);
  const ry = Math.max(0.5, (maxY - minY) * 0.5);
  const h = Math.pow(rx - ry, 2) / Math.pow(rx + ry, 2);
  const circumference =
    Math.PI * (rx + ry) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
  const segments = Math.max(
    48,
    Math.min(360, Math.ceil(circumference / SHAPE_SAMPLE_STEP_WORLD)),
  );

  for (let i = 0; i <= segments; i += 1) {
    const theta = (i / segments) * Math.PI * 2;
    points.push({
      x: cx + Math.cos(theta) * rx,
      y: cy + Math.sin(theta) * ry,
      pressure: 0.5,
    });
  }

  return points;
}

/**
 * Converts a finalized Paint-style draft shape into a standard serializable `StrokeData`.
 * Uses `thinning: 0` and `smoothing: 0` so lines stay uniform & razor-straight and
 * rectangle corners / ellipses preserve exact geometric fidelity.
 */
export function buildDraftShapeStrokeData(
  draft: DraftShape,
  id: string,
  createdAt: number = Date.now(),
): StrokeData {
  const points = sampleDraftShapePoints(draft);
  const size = Math.max(1, draft.size);
  return {
    id,
    tool: 'pen',
    pointerType: 'mouse',
    simulatePressure: false,
    style: {
      color: draft.color,
      size,
      opacity: 1,
      thinning: 0,
      smoothing: 0,
      streamline: 0,
    },
    points,
    bounds: computeStrokeBounds(points, size * 1.5),
    createdAt,
  };
}
