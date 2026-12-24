import type { BoundingBox, Camera, Point2D } from './types.ts';

export const DEFAULT_CAMERA: Camera = {
  x: 0,
  y: 0,
  zoom: 1,
};

export const MIN_ZOOM = 0.1; // 10%
export const MAX_ZOOM = 20; // 2000%
export const ZOOM_SENSITIVITY = 0.0015;

/**
 * Clamps a zoom factor to the supported range.
 */
export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) {
    return DEFAULT_CAMERA.zoom;
  }
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/**
 * Converts a point from screen CSS pixels to world coordinates.
 */
export function screenToWorld(point: Point2D, camera: Camera): Point2D {
  return {
    x: (point.x - camera.x) / camera.zoom,
    y: (point.y - camera.y) / camera.zoom,
  };
}

/**
 * Converts a point from world coordinates to screen CSS pixels.
 */
export function worldToScreen(point: Point2D, camera: Camera): Point2D {
  return {
    x: point.x * camera.zoom + camera.x,
    y: point.y * camera.zoom + camera.y,
  };
}

/**
 * Returns a new camera zoomed to `nextZoom` while keeping the world point
 * under `screenAnchor` pinned to the exact same screen pixel.
 */
export function zoomAtPoint(
  camera: Camera,
  screenAnchor: Point2D,
  nextZoom: number,
): Camera {
  const clampedZoom = clampZoom(nextZoom);
  if (clampedZoom === camera.zoom) {
    return camera;
  }

  const worldAnchor = screenToWorld(screenAnchor, camera);
  return {
    x: screenAnchor.x - worldAnchor.x * clampedZoom,
    y: screenAnchor.y - worldAnchor.y * clampedZoom,
    zoom: clampedZoom,
  };
}

/**
 * Translates the camera by a screen-space delta (dx, dy).
 */
export function panCamera(camera: Camera, dx: number, dy: number): Camera {
  if (dx === 0 && dy === 0) {
    return camera;
  }
  return {
    x: camera.x + dx,
    y: camera.y + dy,
    zoom: camera.zoom,
  };
}

/**
 * Computes the visible viewport rectangle in world coordinates.
 */
export function getViewportWorldBounds(
  viewportWidth: number,
  viewportHeight: number,
  camera: Camera,
): BoundingBox {
  const topLeft = screenToWorld({ x: 0, y: 0 }, camera);
  const bottomRight = screenToWorld(
    { x: viewportWidth, y: viewportHeight },
    camera,
  );

  return {
    minX: topLeft.x,
    minY: topLeft.y,
    maxX: bottomRight.x,
    maxY: bottomRight.y,
  };
}

/**
 * Returns true if two axis-aligned bounding boxes overlap or touch.
 */
export function boundsIntersect(a: BoundingBox, b: BoundingBox): boolean {
  return !(
    a.maxX < b.minX ||
    a.minX > b.maxX ||
    a.maxY < b.minY ||
    a.minY > b.maxY
  );
}
