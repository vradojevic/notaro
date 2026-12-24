import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CAMERA,
  MAX_ZOOM,
  MIN_ZOOM,
  boundsIntersect,
  clampZoom,
  getViewportWorldBounds,
  panCamera,
  screenToWorld,
  worldToScreen,
  zoomAtPoint,
} from './camera.ts';

describe('camera coordinate transforms', () => {
  it('inverts screenToWorld and worldToScreen accurately', () => {
    const camera = { x: 240, y: -120, zoom: 2.5 };
    const screenPoint = { x: 640, y: 360 };

    const worldPoint = screenToWorld(screenPoint, camera);
    const roundTrip = worldToScreen(worldPoint, camera);

    expect(roundTrip.x).toBeCloseTo(screenPoint.x, 8);
    expect(roundTrip.y).toBeCloseTo(screenPoint.y, 8);
  });

  it('keeps the world point under the cursor fixed when zooming', () => {
    const camera = { x: 100, y: 50, zoom: 1.25 };
    const cursor = { x: 512, y: 384 };

    const worldBefore = screenToWorld(cursor, camera);
    const zoomed = zoomAtPoint(camera, cursor, 4.0);
    const worldAfter = screenToWorld(cursor, zoomed);

    expect(zoomed.zoom).toBe(4.0);
    expect(worldAfter.x).toBeCloseTo(worldBefore.x, 8);
    expect(worldAfter.y).toBeCloseTo(worldBefore.y, 8);
  });

  it('clamps zoom to MIN_ZOOM and MAX_ZOOM', () => {
    expect(clampZoom(0.001)).toBe(MIN_ZOOM);
    expect(clampZoom(999)).toBe(MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(DEFAULT_CAMERA.zoom);
  });

  it('pans camera by screen delta while preserving zoom', () => {
    const camera = { x: 10, y: -20, zoom: 2 };
    const panned = panCamera(camera, -30, 45);

    expect(panned).toEqual({ x: -20, y: 25, zoom: 2 });
  });

  it('computes viewport world bounds and checks intersection', () => {
    const camera = { x: 100, y: 100, zoom: 2 };
    const viewport = getViewportWorldBounds(800, 600, camera);

    expect(viewport).toEqual({
      minX: -50,
      minY: -50,
      maxX: 350,
      maxY: 250,
    });

    expect(
      boundsIntersect(viewport, { minX: 0, minY: 0, maxX: 20, maxY: 20 }),
    ).toBe(true);
    expect(
      boundsIntersect(viewport, { minX: 400, minY: 0, maxX: 450, maxY: 50 }),
    ).toBe(false);
  });
});
