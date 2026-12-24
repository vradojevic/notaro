import { boundsIntersect } from './camera.ts';
import type { BoundingBox, Point2D, StrokeData } from './types.ts';

/**
 * Computes squared Euclidean distance from point P to segment AB.
 */
export function distanceSquaredPointToSegment(
  p: Point2D,
  a: Point2D,
  b: Point2D,
): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;

  if (lenSq <= 1e-12) {
    const dx = p.x - a.x;
    const dy = p.y - a.y;
    return dx * dx + dy * dy;
  }

  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq),
  );
  const projX = a.x + t * vx;
  const projY = a.y + t * vy;
  const dx = p.x - projX;
  const dy = p.y - projY;
  return dx * dx + dy * dy;
}

function orientation(a: Point2D, b: Point2D, c: Point2D): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: Point2D, b: Point2D, p: Point2D): boolean {
  return (
    p.x >= Math.min(a.x, b.x) - 1e-9 &&
    p.x <= Math.max(a.x, b.x) + 1e-9 &&
    p.y >= Math.min(a.y, b.y) - 1e-9 &&
    p.y <= Math.max(a.y, b.y) + 1e-9
  );
}

/**
 * Returns true if segment AB intersects segment CD.
 */
export function segmentsIntersect(
  a: Point2D,
  b: Point2D,
  c: Point2D,
  d: Point2D,
): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);

  if (o1 * o2 < 0 && o3 * o4 < 0) {
    return true;
  }

  if (Math.abs(o1) < 1e-9 && onSegment(a, b, c)) return true;
  if (Math.abs(o2) < 1e-9 && onSegment(a, b, d)) return true;
  if (Math.abs(o3) < 1e-9 && onSegment(c, d, a)) return true;
  if (Math.abs(o4) < 1e-9 && onSegment(c, d, b)) return true;

  return false;
}

/**
 * Computes squared shortest distance between two 2D segments AB and CD.
 */
export function distanceSquaredSegmentToSegment(
  a: Point2D,
  b: Point2D,
  c: Point2D,
  d: Point2D,
): number {
  if (segmentsIntersect(a, b, c, d)) {
    return 0;
  }

  return Math.min(
    distanceSquaredPointToSegment(a, c, d),
    distanceSquaredPointToSegment(b, c, d),
    distanceSquaredPointToSegment(c, a, b),
    distanceSquaredPointToSegment(d, a, b),
  );
}

/**
 * Tests whether an eraser swipe segment (segA -> segB) with given world-space radius
 * touches a stroke. Uses fast AABB rejection followed by exact segment-to-segment distance.
 */
export function doesEraserSegmentHitStroke(
  stroke: Pick<StrokeData, 'points' | 'bounds' | 'style'>,
  segA: Point2D,
  segB: Point2D,
  eraserRadius: number,
): boolean {
  const hitRadius = Math.max(1.5, stroke.style.size * 0.55) + eraserRadius;
  const swipeBounds: BoundingBox = {
    minX: Math.min(segA.x, segB.x) - hitRadius,
    minY: Math.min(segA.y, segB.y) - hitRadius,
    maxX: Math.max(segA.x, segB.x) + hitRadius,
    maxY: Math.max(segA.y, segB.y) + hitRadius,
  };

  if (!boundsIntersect(stroke.bounds, swipeBounds)) {
    return false;
  }

  const points = stroke.points;
  const first = points[0];
  if (!first) {
    return false;
  }

  const hitRadiusSq = hitRadius * hitRadius;

  if (points.length === 1) {
    return distanceSquaredPointToSegment(first, segA, segB) <= hitRadiusSq;
  }

  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    if (!p0 || !p1) {
      continue;
    }
    if (distanceSquaredSegmentToSegment(segA, segB, p0, p1) <= hitRadiusSq) {
      return true;
    }
  }

  return false;
}
