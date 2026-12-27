import { describe, expect, it } from 'vitest';
import {
  computeProportionalScale,
  getSelectionBounds,
  hitTestImageAtPoint,
  hitTestSelection,
  isPointInPolygon,
  selectItemsInLasso,
  transformImage,
  transformStrokeData,
} from './lasso.ts';
import { DEFAULT_PEN_STYLE, computeStrokeBounds } from './stroke.ts';
import type { CanvasImageData, StrokeData } from './types.ts';

function makeStroke(id: string, xs: number[], ys: number[]): StrokeData {
  const points = xs.map((x, idx) => ({ x, y: ys[idx] ?? 0, pressure: 0.5 }));
  return {
    id,
    tool: 'pen',
    pointerType: 'pen',
    simulatePressure: false,
    style: DEFAULT_PEN_STYLE,
    points,
    bounds: computeStrokeBounds(points, 8),
    createdAt: 1,
  };
}

function makeImage(id: string, x: number, y: number, w: number, h: number): CanvasImageData {
  return {
    id,
    assetFile: `${id}.png`,
    mimeType: 'image/png',
    x,
    y,
    width: w,
    height: h,
    naturalWidth: w,
    naturalHeight: h,
    createdAt: 1,
  };
}

describe('lasso selection and transforms', () => {
  it('tests point-in-polygon accurately', () => {
    const square = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    expect(isPointInPolygon({ x: 50, y: 50 }, square)).toBe(true);
    expect(isPointInPolygon({ x: 150, y: 50 }, square)).toBe(false);
  });

  it('selects enclosed strokes only when >=90% of arc-length is inside lasso', () => {
    const sFullInside = makeStroke('s-full', [10, 50, 90], [50, 50, 50]);
    // Fast 2-point stroke: 94% inside [0..100] (x from 5 to 105, length 100, 95 inside -> 95%)
    const sNinetyFive = makeStroke('s-95', [5, 105], [40, 40]);
    // Fast 2-point stroke: 80% inside [0..100] (x from 0 to 125 -> 80% inside, center at 62.5 is inside!) -> MUST NOT select
    const sEighty = makeStroke('s-80', [0, 125], [60, 60]);
    const sOutside = makeStroke('s-out', [200, 220], [200, 220]);
    const imgInside = makeImage('i1', 30, 30, 40, 40);
    const imgOutside = makeImage('i2', 300, 300, 50, 50);

    const lasso = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];

    const res = selectItemsInLasso(
      lasso,
      [sFullInside, sNinetyFive, sEighty, sOutside],
      [imgInside, imgOutside],
    );
    expect(res.strokeIds).toEqual(['s-full', 's-95']);
    expect(res.imageIds).toEqual(['i1']);
  });

  it('hit-tests images top-to-bottom and detects selection handles and body', () => {
    const img1 = makeImage('i1', 10, 10, 100, 100);
    const img2 = makeImage('i2', 40, 40, 100, 100);
    expect(hitTestImageAtPoint({ x: 50, y: 50 }, [img1, img2])?.id).toBe('i2');
    expect(hitTestImageAtPoint({ x: 15, y: 15 }, [img1, img2])?.id).toBe('i1');
    expect(hitTestImageAtPoint({ x: 200, y: 200 }, [img1, img2])).toBeNull();

    const bounds = getSelectionBounds([], [img1], new Set(), new Set(['i1']));
    expect(bounds).toEqual({ minX: 10, minY: 10, maxX: 110, maxY: 110 });

    const camera = { x: 0, y: 0, zoom: 1 };
    expect(hitTestSelection({ x: 110, y: 110 }, bounds!, camera)).toEqual({
      kind: 'handle',
      handle: 'se',
    });
    expect(hitTestSelection({ x: 60, y: 60 }, bounds!, camera)).toEqual({
      kind: 'body',
    });
    expect(hitTestSelection({ x: 200, y: 200 }, bounds!, camera)).toBeNull();
  });

  it('translates and scales strokes and images proportionally', () => {
    const stroke = makeStroke('s1', [0, 10], [0, 20]);
    const scaledStroke = transformStrokeData(stroke, 5, 10, 2, 0, 0);
    expect(scaledStroke.points[1]).toEqual({ x: 25, y: 50, pressure: 0.5 });
    expect(scaledStroke.style.size).toBe(DEFAULT_PEN_STYLE.size * 2);

    const img = makeImage('i1', 10, 20, 100, 50);
    const bounds = { minX: 10, minY: 20, maxX: 110, maxY: 70 };
    const { scale, anchor } = computeProportionalScale(bounds, 'se', {
      x: 210,
      y: 120,
    });
    expect(scale).toBeCloseTo(2, 4);

    const scaledImg = transformImage(img, 0, 0, scale, anchor.x, anchor.y);
    expect(scaledImg.x).toBeCloseTo(10, 4);
    expect(scaledImg.y).toBeCloseTo(20, 4);
    expect(scaledImg.width).toBeCloseTo(200, 4);
    expect(scaledImg.height).toBeCloseTo(100, 4);
  });
});
