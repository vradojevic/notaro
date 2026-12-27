import { describe, expect, it } from 'vitest';
import {
  distanceSquaredPointToSegment,
  distanceSquaredSegmentToSegment,
  doesEraserSegmentHitStroke,
  segmentsIntersect,
  splitStrokeDataByEraserSegment,
} from './hitTest.ts';
import { DEFAULT_PEN_STYLE, computeStrokeBounds } from './stroke.ts';
import type { StrokeData } from './types.ts';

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

  it('splits and trims strokes cleanly in area/precision eraser mode', () => {
    let idCounter = 0;
    const nextId = () => `frag-${++idCounter}`;

    const fullStroke: StrokeData = {
      id: 's-line',
      tool: 'pen',
      pointerType: 'pen',
      simulatePressure: false,
      style: DEFAULT_PEN_STYLE,
      points: [
        { x: 0, y: 0, pressure: 0.4 },
        { x: 100, y: 0, pressure: 0.8 },
      ],
      bounds: computeStrokeBounds(
        [
          { x: 0, y: 0, pressure: 0.4 },
          { x: 100, y: 0, pressure: 0.8 },
        ],
        10,
      ),
      createdAt: 1,
    };

    // Missed swipe returns null without cloning or mutating
    expect(
      splitStrokeDataByEraserSegment(
        fullStroke,
        { x: 50, y: 40 },
        { x: 60, y: 40 },
        10,
        nextId,
      ),
    ).toBeNull();

    // Vertical swipe at x=50 with radius=10 splits [0..100] into [0..40] and [60..100]
    const split = splitStrokeDataByEraserSegment(
      fullStroke,
      { x: 50, y: -20 },
      { x: 50, y: 20 },
      10,
      nextId,
    );
    expect(split).not.toBeNull();
    expect(split).toHaveLength(2);

    const left = split![0]!;
    const right = split![1]!;
    expect(left.points[0]!.x).toBeCloseTo(0, 3);
    expect(left.points[left.points.length - 1]!.x).toBeCloseTo(40, 1);
    // Pressure should be smoothly interpolated at cut boundary
    expect(left.points[left.points.length - 1]!.pressure).toBeCloseTo(0.56, 2);

    expect(right.points[0]!.x).toBeCloseTo(60, 1);
    expect(right.points[0]!.pressure).toBeCloseTo(0.64, 2);
    expect(right.points[right.points.length - 1]!.x).toBeCloseTo(100, 3);

    // Wide swipe engulfing the entire fragment returns []
    const wiped = splitStrokeDataByEraserSegment(
      left,
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      10,
      nextId,
    );
    expect(wiped).toEqual([]);
  });
});
