import { boundsIntersect } from './camera.ts';
import {
  buildStrokeCenterPath2D,
  buildStrokePath2D,
  computeStrokeBounds,
} from './stroke.ts';
import type {
  BoundingBox,
  Point2D,
  RenderStroke,
  StrokeData,
  StrokePoint,
} from './types.ts';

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
  // Exact 1:1 match: half the stroke width plus the exact world-space eraser cursor radius
  const hitRadius = stroke.style.size * 0.5 + eraserRadius;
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

function lerpStrokePoint(
  a: StrokePoint,
  b: StrokePoint,
  t: number,
): StrokePoint {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    pressure: a.pressure + (b.pressure - a.pressure) * t,
  };
}

/**
 * Computes the contiguous normalized interval `[tEnter, tExit] ⊆ [0, 1]` where
 * segment `p0 -> p1` passes within `radius` of eraser swipe capsule `segA -> segB`.
 * Because the distance between a line and a convex capsule is strictly convex in `t`,
 * the intersection is guaranteed to be at most one contiguous interval.
 */
function findSegmentEraserInterval(
  p0: Point2D,
  p1: Point2D,
  segA: Point2D,
  segB: Point2D,
  radius: number,
): readonly [number, number] | null {
  const radiusSq = radius * radius;
  if (distanceSquaredSegmentToSegment(segA, segB, p0, p1) > radiusSq) {
    return null;
  }

  const distSqAt = (t: number): number =>
    distanceSquaredPointToSegment(
      { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t },
      segA,
      segB,
    );

  // Locate minimum of the convex distance function via 16-step ternary search
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 16; i += 1) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (distSqAt(m1) < distSqAt(m2)) {
      hi = m2;
    } else {
      lo = m1;
    }
  }
  const tMin = (lo + hi) * 0.5;
  if (distSqAt(tMin) > radiusSq) {
    return null;
  }

  // Binary search entry boundary on [0, tMin]
  let tEnter = 0;
  if (distSqAt(0) > radiusSq) {
    let a = 0;
    let b = tMin;
    for (let i = 0; i < 14; i += 1) {
      const mid = (a + b) * 0.5;
      if (distSqAt(mid) <= radiusSq) {
        b = mid;
      } else {
        a = mid;
      }
    }
    tEnter = b;
  }

  // Binary search exit boundary on [tMin, 1]
  let tExit = 1;
  if (distSqAt(1) > radiusSq) {
    let a = tMin;
    let b = 1;
    for (let i = 0; i < 14; i += 1) {
      const mid = (a + b) * 0.5;
      if (distSqAt(mid) <= radiusSq) {
        a = mid;
      } else {
        b = mid;
      }
    }
    tExit = a;
  }

  return tExit > tEnter ? [tEnter, tExit] : null;
}

function appendUniquePoint(list: StrokePoint[], pt: StrokePoint): void {
  const prev = list[list.length - 1];
  if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 1e-4) {
    return;
  }
  list.push(pt);
}

function buildSplitStrokeData(
  source: StrokeData,
  points: readonly StrokePoint[],
  nextId: string,
): StrokeData {
  return {
    ...source,
    id: nextId,
    points,
    bounds: computeStrokeBounds(points, Math.max(8, source.style.size * 1.6)),
  };
}

/**
 * Pure geometric Vector Precision / Area Eraser:
 * Splits or trims a StrokeData polyline cleanly wherever it passes inside the
 * eraser swipe capsule `(segA -> segB, eraserRadius)`.
 * - Returns `null` if the eraser does not intersect the stroke at all.
 * - Returns `[]` if the entire stroke was erased.
 * - Returns `1+` surviving StrokeData fragments preserving style & pressure.
 */
export function splitStrokeDataByEraserSegment(
  stroke: StrokeData,
  segA: Point2D,
  segB: Point2D,
  eraserRadius: number,
  createId: () => string,
): StrokeData[] | null {
  const swipeBounds: BoundingBox = {
    minX: Math.min(segA.x, segB.x) - eraserRadius - stroke.style.size * 0.5,
    minY: Math.min(segA.y, segB.y) - eraserRadius - stroke.style.size * 0.5,
    maxX: Math.max(segA.x, segB.x) + eraserRadius + stroke.style.size * 0.5,
    maxY: Math.max(segA.y, segB.y) + eraserRadius + stroke.style.size * 0.5,
  };
  if (!boundsIntersect(stroke.bounds, swipeBounds)) {
    return null;
  }

  const points = stroke.points;
  const count = points.length;
  if (count === 0) {
    return null;
  }

  if (count === 1) {
    const pt = points[0]!;
    const dotHitRadius = eraserRadius + stroke.style.size * 0.25;
    if (
      distanceSquaredPointToSegment(pt, segA, segB) <=
      dotHitRadius * dotHitRadius
    ) {
      return [];
    }
    return null;
  }

  const survivingRuns: StrokePoint[][] = [];
  let currentRun: StrokePoint[] = [];
  let didCut = false;

  const commitRunIfValid = (run: StrokePoint[]) => {
    if (run.length < 2) {
      return;
    }
    const first = run[0]!;
    const last = run[run.length - 1]!;
    let totalLen = 0;
    for (let k = 1; k < run.length; k += 1) {
      const a = run[k - 1]!;
      const b = run[k]!;
      totalLen += Math.hypot(b.x - a.x, b.y - a.y);
    }
    if (totalLen >= 0.4 || Math.hypot(last.x - first.x, last.y - first.y) >= 0.4) {
      survivingRuns.push(run);
    }
  };

  for (let i = 0; i < count - 1; i += 1) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const cut = findSegmentEraserInterval(p0, p1, segA, segB, eraserRadius);

    if (!cut) {
      appendUniquePoint(currentRun, p0);
      if (i === count - 2) {
        appendUniquePoint(currentRun, p1);
      }
      continue;
    }

    didCut = true;
    const [tEnter, tExit] = cut;

    if (tEnter > 1e-4) {
      appendUniquePoint(currentRun, p0);
      appendUniquePoint(currentRun, lerpStrokePoint(p0, p1, tEnter));
    }
    commitRunIfValid(currentRun);
    currentRun = [];

    if (tExit < 1 - 1e-4) {
      appendUniquePoint(currentRun, lerpStrokePoint(p0, p1, tExit));
      if (i === count - 2) {
        appendUniquePoint(currentRun, p1);
      }
    }
  }

  commitRunIfValid(currentRun);

  if (!didCut) {
    return null;
  }

  return survivingRuns.map((run) =>
    buildSplitStrokeData(stroke, run, createId()),
  );
}

/**
 * Hydrated RenderStroke wrapper around `splitStrokeDataByEraserSegment` that rebuilds
 * cached world-space Path2D handles for surviving vector fragments.
 */
export function splitStrokeByEraserSegment(
  stroke: RenderStroke,
  segA: Point2D,
  segB: Point2D,
  eraserRadius: number,
  createId: () => string,
): RenderStroke[] | null {
  const splitData = splitStrokeDataByEraserSegment(
    stroke,
    segA,
    segB,
    eraserRadius,
    createId,
  );
  if (splitData === null) {
    return null;
  }
  return splitData.map((data) => ({
    ...data,
    path2d: buildStrokePath2D(
      data.points,
      data.pointerType,
      data.style,
      true,
      data.simulatePressure,
      data.tool,
    ),
    centerPath2d: buildStrokeCenterPath2D(data.points, data.tool),
  }));
}
