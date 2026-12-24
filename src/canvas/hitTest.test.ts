import { describe, expect, it } from 'vitest';
import {
  distanceSquaredPointToSegment,
  distanceSquaredSegmentToSegment,
  doesEraserSegmentHitStroke,
  segmentsIntersect,
} from './hitTest.ts';
import { DEFAULT_PEN_STYLE, computeStrokeBounds } from './stroke.ts';

describe('stroke eraser hit-testing', () => {
  it('detects crossing segments and computes exact distances', () => {
    expect(
      segmentsIntersect(
        { x: 0, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
        { x: 10, y: 0 },
      ),
    ).toBe(true);

    expect(
      distanceSquaredSegmentToSegment(
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 0, y: 5 },
        { x: 10, y: 5 },
      ),
    ).toBeCloseTo(25, 8);

    expect(
      distanceSquaredPointToSegment(
        { x: 5, y: 3 },
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ),
    ).toBeCloseTo(9, 8);
  });

  it('hits a stroke when a fast eraser swipe crosses over it', () => {
    const points = [
      { x: 0, y: 0, pressure: 0.5 },
      { x: 100, y: 0, pressure: 0.5 },
    ];
    const stroke = {
      points,
      bounds: computeStrokeBounds(points, DEFAULT_PEN_STYLE.size * 2),
      style: DEFAULT_PEN_STYLE,
    };

    // Fast vertical swipe crossing the middle of the horizontal stroke
    expect(
      doesEraserSegmentHitStroke(stroke, { x: 50, y: -40 }, { x: 50, y: 40 }, 4),
    ).toBe(true);

    // Swipe far away misses cleanly
    expect(
      doesEraserSegmentHitStroke(stroke, { x: 50, y: 30 }, { x: 80, y: 30 }, 4),
    ).toBe(false);
  });

  it('hits single-point dot strokes within the eraser radius', () => {
    const points = [{ x: 25, y: 25, pressure: 0.5 }];
    const stroke = {
      points,
      bounds: computeStrokeBounds(points, DEFAULT_PEN_STYLE.size * 2),
      style: DEFAULT_PEN_STYLE,
    };

    expect(
      doesEraserSegmentHitStroke(stroke, { x: 20, y: 25 }, { x: 22, y: 25 }, 6),
    ).toBe(true);
    expect(
      doesEraserSegmentHitStroke(stroke, { x: 60, y: 25 }, { x: 70, y: 25 }, 6),
    ).toBe(false);
  });
});
