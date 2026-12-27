import { boundsIntersect, worldToScreen } from './camera.ts';
import {
  buildStrokeCenterPath2D,
  buildStrokePath2D,
  computeStrokeBounds,
} from './stroke.ts';
import type {
  BoundingBox,
  Camera,
  CanvasImageData,
  Point2D,
  RenderImage,
  RenderStroke,
  ResizeHandle,
  StrokeData,
  StrokePoint,
} from './types.ts';

export const SELECTION_HANDLE_HIT_RADIUS_PX = 12;
export const DUPLICATE_OFFSET_WORLD = 24;
export const MIN_IMAGE_WORLD_SIZE = 24;
export const LASSO_STROKE_COVERAGE_THRESHOLD = 0.9;
const MIN_ARC_SAMPLES = 24;
const MAX_ARC_STEP_WORLD = 4;

/**
 * Uniformly samples points along a stroke polyline by arc length so fast,
 * sparsely-sampled strokes are evaluated accurately against the 90% lasso threshold.
 */
export function sampleStrokeUniformly(
  points: readonly Point2D[],
  maxStepWorld: number = MAX_ARC_STEP_WORLD,
): Point2D[] {
  const first = points[0];
  if (!first) {
    return [];
  }
  if (points.length === 1) {
    return [{ x: first.x, y: first.y }];
  }

  let totalLength = 0;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    if (!prev || !curr) continue;
    totalLength += Math.hypot(curr.x - prev.x, curr.y - prev.y);
  }

  if (totalLength < 1e-6) {
    return [{ x: first.x, y: first.y }];
  }

  const step = Math.max(0.25, Math.min(maxStepWorld, totalLength / MIN_ARC_SAMPLES));
  const samples: Point2D[] = [{ x: first.x, y: first.y }];

  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    if (!prev || !curr) continue;

    const segLen = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    if (segLen < 1e-6) continue;

    const subdivisions = Math.max(1, Math.ceil(segLen / step));
    for (let s = 1; s <= subdivisions; s += 1) {
      const t = s / subdivisions;
      samples.push({
        x: prev.x + (curr.x - prev.x) * t,
        y: prev.y + (curr.y - prev.y) * t,
      });
    }
  }

  return samples;
}

/**
 * Ray-casting point-in-polygon test in 2D world space.
 */
export function isPointInPolygon(
  point: Point2D,
  polygon: readonly Point2D[],
): boolean {
  const len = polygon.length;
  if (len < 3) {
    return false;
  }

  let inside = false;
  for (let i = 0, j = len - 1; i < len; j = i, i += 1) {
    const pi = polygon[i];
    const pj = polygon[j];
    if (!pi || !pj) continue;

    const intersects =
      pi.y > point.y !== pj.y > point.y &&
      point.x <
        ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y || 1e-12) + pi.x;
    if (intersects) {
      inside = !inside;
    }
  }

  return inside;
}

export function getPolygonBounds(polygon: readonly Point2D[]): BoundingBox | null {
  const first = polygon[0];
  if (!first) {
    return null;
  }

  let minX = first.x;
  let minY = first.y;
  let maxX = first.x;
  let maxY = first.y;

  for (let i = 1; i < polygon.length; i += 1) {
    const p = polygon[i];
    if (!p) continue;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  return { minX, minY, maxX, maxY };
}

export function getImageBounds(image: Pick<CanvasImageData, 'x' | 'y' | 'width' | 'height'>): BoundingBox {
  return {
    minX: image.x,
    minY: image.y,
    maxX: image.x + image.width,
    maxY: image.y + image.height,
  };
}

/**
 * Tests whether a world-space point lies inside a canvas image rectangle.
 */
export function hitTestImageAtPoint<T extends Pick<CanvasImageData, 'id' | 'x' | 'y' | 'width' | 'height'>>(
  point: Point2D,
  images: readonly T[],
): T | null {
  // Iterate top-to-bottom (most recently added on top)
  for (let i = images.length - 1; i >= 0; i -= 1) {
    const img = images[i];
    if (!img) continue;
    if (
      point.x >= img.x &&
      point.x <= img.x + img.width &&
      point.y >= img.y &&
      point.y <= img.y + img.height
    ) {
      return img;
    }
  }
  return null;
}

/**
 * Selects strokes and images enclosed by a freehand lasso polygon.
 * - A stroke is selected ONLY if at least 90% of its uniformly sampled arc-length
 *   points lie inside the lasso polygon.
 * - An image is selected if its center or any corner is inside the polygon.
 */
export function selectItemsInLasso<
  S extends Pick<StrokeData, 'id' | 'points' | 'bounds'>,
  I extends Pick<CanvasImageData, 'id' | 'x' | 'y' | 'width' | 'height'>,
>(
  lassoPolygon: readonly Point2D[],
  strokes: readonly S[],
  images: readonly I[],
): { strokeIds: string[]; imageIds: string[] } {
  const polyBounds = getPolygonBounds(lassoPolygon);
  if (!polyBounds || lassoPolygon.length < 3) {
    return { strokeIds: [], imageIds: [] };
  }

  const strokeIds: string[] = [];
  for (let i = 0; i < strokes.length; i += 1) {
    const stroke = strokes[i];
    if (!stroke || !boundsIntersect(polyBounds, stroke.bounds)) {
      continue;
    }

    const samples = sampleStrokeUniformly(stroke.points);
    if (samples.length === 0) {
      continue;
    }

    let insideCount = 0;
    for (let p = 0; p < samples.length; p += 1) {
      const pt = samples[p];
      if (pt && isPointInPolygon(pt, lassoPolygon)) {
        insideCount += 1;
      }
    }

    if (insideCount / samples.length >= LASSO_STROKE_COVERAGE_THRESHOLD) {
      strokeIds.push(stroke.id);
    }
  }

  const imageIds: string[] = [];
  for (let i = 0; i < images.length; i += 1) {
    const img = images[i];
    if (!img) continue;
    const imgBounds = getImageBounds(img);
    if (!boundsIntersect(polyBounds, imgBounds)) {
      continue;
    }

    const samplePoints: Point2D[] = [
      { x: img.x + img.width / 2, y: img.y + img.height / 2 },
      { x: img.x, y: img.y },
      { x: img.x + img.width, y: img.y },
      { x: img.x, y: img.y + img.height },
      { x: img.x + img.width, y: img.y + img.height },
    ];
    if (samplePoints.some((pt) => isPointInPolygon(pt, lassoPolygon))) {
      imageIds.push(img.id);
    }
  }

  return { strokeIds, imageIds };
}

/**
 * Computes the combined world-space bounding box of all selected strokes and images.
 */
export function getSelectionBounds(
  strokes: readonly Pick<StrokeData, 'id' | 'bounds'>[],
  images: readonly Pick<CanvasImageData, 'id' | 'x' | 'y' | 'width' | 'height'>[],
  selectedStrokeIds: ReadonlySet<string>,
  selectedImageIds: ReadonlySet<string>,
): BoundingBox | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let found = false;

  for (let i = 0; i < strokes.length; i += 1) {
    const stroke = strokes[i];
    if (!stroke || !selectedStrokeIds.has(stroke.id)) continue;
    found = true;
    if (stroke.bounds.minX < minX) minX = stroke.bounds.minX;
    if (stroke.bounds.minY < minY) minY = stroke.bounds.minY;
    if (stroke.bounds.maxX > maxX) maxX = stroke.bounds.maxX;
    if (stroke.bounds.maxY > maxY) maxY = stroke.bounds.maxY;
  }

  for (let i = 0; i < images.length; i += 1) {
    const img = images[i];
    if (!img || !selectedImageIds.has(img.id)) continue;
    found = true;
    if (img.x < minX) minX = img.x;
    if (img.y < minY) minY = img.y;
    if (img.x + img.width > maxX) maxX = img.x + img.width;
    if (img.y + img.height > maxY) maxY = img.y + img.height;
  }

  return found ? { minX, minY, maxX, maxY } : null;
}

/**
 * Returns the 4 corner handle positions in screen coordinates for a world bounding box.
 */
export function getSelectionHandleScreenPositions(
  worldBounds: BoundingBox,
  camera: Camera,
): Record<ResizeHandle, Point2D> {
  const tl = worldToScreen({ x: worldBounds.minX, y: worldBounds.minY }, camera);
  const br = worldToScreen({ x: worldBounds.maxX, y: worldBounds.maxY }, camera);
  return {
    nw: { x: tl.x, y: tl.y },
    ne: { x: br.x, y: tl.y },
    sw: { x: tl.x, y: br.y },
    se: { x: br.x, y: br.y },
  };
}

/**
 * Returns the opposite corner world anchor point used when scaling from a corner handle.
 */
export function getOppositeCornerAnchor(
  bounds: BoundingBox,
  handle: ResizeHandle,
): Point2D {
  switch (handle) {
    case 'nw':
      return { x: bounds.maxX, y: bounds.maxY };
    case 'ne':
      return { x: bounds.minX, y: bounds.maxY };
    case 'sw':
      return { x: bounds.maxX, y: bounds.minY };
    case 'se':
      return { x: bounds.minX, y: bounds.minY };
  }
}

/**
 * Computes a proportional uniform scale factor from a corner handle drag,
 * clamped safely to prevent collapsing or exploding geometry.
 */
export function computeProportionalScale(
  bounds: BoundingBox,
  handle: ResizeHandle,
  currentWorldPoint: Point2D,
): { scale: number; anchor: Point2D } {
  const anchor = getOppositeCornerAnchor(bounds, handle);
  const handleOrigin: Point2D = {
    x: handle === 'nw' || handle === 'sw' ? bounds.minX : bounds.maxX,
    y: handle === 'nw' || handle === 'ne' ? bounds.minY : bounds.maxY,
  };

  const origDx = handleOrigin.x - anchor.x;
  const origDy = handleOrigin.y - anchor.y;
  const origDiagSq = origDx * origDx + origDy * origDy;
  if (origDiagSq < 1e-6) {
    return { scale: 1, anchor };
  }

  const currDx = currentWorldPoint.x - anchor.x;
  const currDy = currentWorldPoint.y - anchor.y;
  // Project current drag vector onto the original diagonal for smooth proportional scaling
  const rawScale = (currDx * origDx + currDy * origDy) / origDiagSq;
  const scale = Math.max(0.15, Math.min(8, rawScale));
  return { scale, anchor };
}

/**
 * Hit-tests the 4 corner handles first, then the selection box interior.
 */
export function hitTestSelection(
  screenPoint: Point2D,
  worldBounds: BoundingBox,
  camera: Camera,
): { kind: 'handle'; handle: ResizeHandle } | { kind: 'body' } | null {
  const handles = getSelectionHandleScreenPositions(worldBounds, camera);
  const hitRadiusSq = SELECTION_HANDLE_HIT_RADIUS_PX * SELECTION_HANDLE_HIT_RADIUS_PX;

  const order: readonly ResizeHandle[] = ['nw', 'ne', 'sw', 'se'];
  for (let i = 0; i < order.length; i += 1) {
    const handle = order[i];
    if (!handle) continue;
    const pos = handles[handle];
    const dx = screenPoint.x - pos.x;
    const dy = screenPoint.y - pos.y;
    if (dx * dx + dy * dy <= hitRadiusSq) {
      return { kind: 'handle', handle };
    }
  }

  const tl = handles.nw;
  const br = handles.se;
  if (
    screenPoint.x >= tl.x &&
    screenPoint.x <= br.x &&
    screenPoint.y >= tl.y &&
    screenPoint.y <= br.y
  ) {
    return { kind: 'body' };
  }

  return null;
}

/**
 * Pure geometry transform for a StrokeData (used in both runtime and unit tests).
 */
export function transformStrokeData(
  stroke: StrokeData,
  dx: number,
  dy: number,
  scale: number,
  anchorX: number,
  anchorY: number,
): StrokeData {
  const nextPoints: StrokePoint[] = stroke.points.map((p) => ({
    x: anchorX + (p.x - anchorX) * scale + dx,
    y: anchorY + (p.y - anchorY) * scale + dy,
    pressure: p.pressure,
  }));

  const nextSize = Math.max(0.5, Math.min(96, stroke.style.size * scale));
  const nextStyle = {
    ...stroke.style,
    size: nextSize,
  };

  return {
    ...stroke,
    style: nextStyle,
    points: nextPoints,
    bounds: computeStrokeBounds(nextPoints, Math.max(8, nextSize * 1.6)),
  };
}

/**
 * Transforms a RenderStroke and rebuilds its cached world-space Path2D once on commit.
 */
export function transformRenderStroke(
  stroke: RenderStroke,
  dx: number,
  dy: number,
  scale: number,
  anchorX: number,
  anchorY: number,
): RenderStroke {
  const { path2d: _old, centerPath2d: _oldCenter, ...data } = stroke;
  const transformed = transformStrokeData(data, dx, dy, scale, anchorX, anchorY);
  return {
    ...transformed,
    path2d: buildStrokePath2D(
      transformed.points,
      transformed.pointerType,
      transformed.style,
      true,
      transformed.simulatePressure,
      transformed.tool,
    ),
    centerPath2d: buildStrokeCenterPath2D(
      transformed.points,
      transformed.tool,
    ),
  };
}

/**
 * Transforms a CanvasImageData / RenderImage position and dimensions proportionally.
 */
export function transformImage<T extends CanvasImageData>(
  image: T,
  dx: number,
  dy: number,
  scale: number,
  anchorX: number,
  anchorY: number,
): T {
  const nextWidth = Math.max(MIN_IMAGE_WORLD_SIZE, image.width * scale);
  const actualScale = nextWidth / Math.max(1e-6, image.width);
  const nextHeight = Math.max(MIN_IMAGE_WORLD_SIZE, image.height * actualScale);
  const nextX = anchorX + (image.x - anchorX) * actualScale + dx;
  const nextY = anchorY + (image.y - anchorY) * actualScale + dy;

  return {
    ...image,
    x: nextX,
    y: nextY,
    width: nextWidth,
    height: nextHeight,
  };
}

/**
 * Recolors a RenderStroke while preserving its cached Path2D geometry.
 */
export function recolorRenderStroke(
  stroke: RenderStroke,
  nextColor: string,
): RenderStroke {
  return {
    ...stroke,
    style: {
      ...stroke.style,
      color: nextColor,
    },
  };
}

/**
 * Duplicates a RenderStroke with a new id and world-space offset.
 */
export function duplicateRenderStroke(
  stroke: RenderStroke,
  newId: string,
  offsetX: number = DUPLICATE_OFFSET_WORLD,
  offsetY: number = DUPLICATE_OFFSET_WORLD,
): RenderStroke {
  const translated = transformRenderStroke(stroke, offsetX, offsetY, 1, 0, 0);
  return {
    ...translated,
    id: newId,
    createdAt: Date.now(),
  };
}

/**
 * Duplicates a RenderImage with a new id and world-space offset (reuses assetFile & bitmap).
 */
export function duplicateRenderImage(
  image: RenderImage,
  newId: string,
  offsetX: number = DUPLICATE_OFFSET_WORLD,
  offsetY: number = DUPLICATE_OFFSET_WORLD,
): RenderImage {
  return {
    ...image,
    id: newId,
    x: image.x + offsetX,
    y: image.y + offsetY,
    createdAt: Date.now(),
  };
}
