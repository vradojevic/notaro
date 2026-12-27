import { describe, expect, it } from 'vitest';
import {
  SHAPE_DRAG_DEADZONE_SCREEN_PX,
  applyDraftShapeHandleDrag,
  buildDraftShapeStrokeData,
  constrainShapeEnd,
  hitTestDraftShape,
  isDraftShapeMeaningful,
  normalizeDraftShape,
} from './shapes.ts';
import type { DraftShape } from './types.ts';

describe('Paint-style shape geometry, snapping, handles, and stroke conversion', () => {
  it('magnetically snaps near-horizontal and near-vertical lines without Shift', () => {
    // 2 degrees off horizontal over 100px -> snaps cleanly to horizontal
    const horiz = constrainShapeEnd(
      'line',
      { x: 0, y: 50 },
      { x: 100, y: 53 },
      1,
      false,
    );
    expect(horiz.y).toBe(50);
    expect(horiz.snappedAxis).toBe('horizontal');

    // 2 degrees off vertical -> snaps cleanly to vertical
    const vert = constrainShapeEnd(
      'line',
      { x: 40, y: 0 },
      { x: 42, y: 120 },
      1,
      false,
    );
    expect(vert.x).toBe(40);
    expect(vert.snappedAxis).toBe('vertical');

    // 25 degrees diagonal -> stays completely free
    const diag = constrainShapeEnd(
      'line',
      { x: 0, y: 0 },
      { x: 100, y: 46 },
      1,
      false,
    );
    expect(diag.x).toBe(100);
    expect(diag.y).toBe(46);
    expect(diag.snappedAxis).toBeNull();
  });

  it('constrains Shift-held lines to 45° increments and rectangles/ellipses to squares/circles', () => {
    const diag45 = constrainShapeEnd(
      'line',
      { x: 0, y: 0 },
      { x: 100, y: 80 },
      1,
      true,
    );
    expect(Math.abs(diag45.x - diag45.y)).toBeLessThan(1e-6);

    const square = constrainShapeEnd(
      'rectangle',
      { x: 10, y: 20 },
      { x: 110, y: 70 },
      1,
      true,
    );
    expect(square.x - 10).toBe(100);
    expect(square.y - 20).toBe(100);

    const circleNeg = constrainShapeEnd(
      'ellipse',
      { x: 100, y: 100 },
      { x: 60, y: 20 },
      1,
      true,
    );
    expect(circleNeg.x).toBe(20);
    expect(circleNeg.y).toBe(20);
  });

  it('hit-tests line endpoints, line body, and 8 rectangle handles accurately', () => {
    const line: DraftShape = {
      kind: 'line',
      startX: 10,
      startY: 20,
      endX: 110,
      endY: 20,
      color: '#1c1917',
      size: 4,
    };
    expect(hitTestDraftShape({ x: 12, y: 21 }, line, 1)).toBe('line-start');
    expect(hitTestDraftShape({ x: 109, y: 19 }, line, 1)).toBe('line-end');
    expect(hitTestDraftShape({ x: 60, y: 22 }, line, 1)).toBe('move');
    expect(hitTestDraftShape({ x: 60, y: 60 }, line, 1)).toBeNull();

    const rect: DraftShape = {
      kind: 'rectangle',
      startX: 0,
      startY: 0,
      endX: 100,
      endY: 60,
      color: '#1d4ed8',
      size: 4,
    };
    expect(hitTestDraftShape({ x: 0, y: 0 }, rect, 1)).toBe('nw');
    expect(hitTestDraftShape({ x: 50, y: 0 }, rect, 1)).toBe('n');
    expect(hitTestDraftShape({ x: 100, y: 60 }, rect, 1)).toBe('se');
    expect(hitTestDraftShape({ x: 50, y: 30 }, rect, 1)).toBe('move');
    expect(hitTestDraftShape({ x: 140, y: 30 }, rect, 1)).toBeNull();
  });

  it('transforms draft shapes cleanly via handle and move drags', () => {
    const line: DraftShape = {
      kind: 'line',
      startX: 0,
      startY: 0,
      endX: 100,
      endY: 0,
      color: '#1c1917',
      size: 4,
    };
    const moved = applyDraftShapeHandleDrag(
      line,
      'move',
      { x: 20, y: 30 },
      { x: 70, y: 30 },
      1,
      false,
    );
    expect(moved.startX).toBe(20);
    expect(moved.startY).toBe(30);
    expect(moved.endX).toBe(120);
    expect(moved.endY).toBe(30);

    const rect = normalizeDraftShape({
      kind: 'rectangle',
      startX: 100,
      startY: 80,
      endX: 20,
      endY: 10,
      color: '#c8552e',
      size: 4,
    });
    expect(rect.startX).toBe(20);
    expect(rect.startY).toBe(10);
    expect(rect.endX).toBe(100);
    expect(rect.endY).toBe(80);

    const resized = applyDraftShapeHandleDrag(
      rect,
      'se',
      { x: 40, y: 20 },
      { x: 140, y: 100 },
      1,
      false,
    );
    expect(resized.endX).toBe(140);
    expect(resized.endY).toBe(100);
  });

  it('converts finalized shapes to uniform exact-geometry StrokeData', () => {
    const rectStroke = buildDraftShapeStrokeData(
      {
        kind: 'rectangle',
        startX: 0,
        startY: 0,
        endX: 80,
        endY: 40,
        color: '#1c1917',
        size: 4,
      },
      'shape-1',
      1000,
    );
    expect(rectStroke.tool).toBe('pen');
    expect(rectStroke.style.thinning).toBe(0);
    expect(rectStroke.style.smoothing).toBe(0);
    expect(rectStroke.points[0]).toEqual({ x: 0, y: 0, pressure: 0.5 });
    expect(rectStroke.points[rectStroke.points.length - 1]).toEqual({
      x: 0,
      y: 0,
      pressure: 0.5,
    });

    const ellipseStroke = buildDraftShapeStrokeData(
      {
        kind: 'ellipse',
        startX: 0,
        startY: 0,
        endX: 100,
        endY: 100,
        color: '#1d4ed8',
        size: 3,
      },
      'shape-2',
      1000,
    );
    expect(ellipseStroke.points.length).toBeGreaterThanOrEqual(49);
    // Every point sits on circle radius 50 centered at (50, 50)
    for (const pt of ellipseStroke.points) {
      expect(Math.hypot(pt.x - 50, pt.y - 50)).toBeCloseTo(50, 4);
    }
  });

  it('enforces a screen-space deadzone before starting a new shape on tap', () => {
    const smallTap: DraftShape = {
      kind: 'line',
      startX: 0,
      startY: 0,
      endX: SHAPE_DRAG_DEADZONE_SCREEN_PX - 2,
      endY: 0,
      color: '#1c1917',
      size: 4,
    };
    const dragPastDeadzone: DraftShape = {
      ...smallTap,
      endX: SHAPE_DRAG_DEADZONE_SCREEN_PX + 1,
    };

    expect(isDraftShapeMeaningful(smallTap, 1)).toBe(false);
    expect(isDraftShapeMeaningful(dragPastDeadzone, 1)).toBe(true);
  });
});
