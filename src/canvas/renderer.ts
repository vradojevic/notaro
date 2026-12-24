import { boundsIntersect, getViewportWorldBounds } from './camera.ts';
import type { ActiveStrokePreview, Camera, RenderStroke } from './types.ts';

const PAPER_BACKGROUND = '#fbfbfa';
const DOT_COLOR = '#d8d8d4';
const BASE_GRID_SPACING = 32;
const MIN_SCREEN_GRID_SPACING = 22;

/**
 * Resizes a canvas backing store to match its CSS dimensions scaled by DPR.
 * Returns true if the buffer size changed.
 */
export function resizeCanvasToDisplaySize(
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
): boolean {
  const targetWidth = Math.max(1, Math.round(cssWidth * dpr));
  const targetHeight = Math.max(1, Math.round(cssHeight * dpr));

  if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    return true;
  }

  return false;
}

/**
 * Computes an adaptive world-space dot grid spacing that stays visually calm
 * across deep zoom-in and zoom-out levels.
 */
function getAdaptiveGridSpacing(zoom: number): number {
  let spacing = BASE_GRID_SPACING;
  while (spacing * zoom < MIN_SCREEN_GRID_SPACING) {
    spacing *= 2;
  }
  while (spacing * zoom > MIN_SCREEN_GRID_SPACING * 4 && spacing > 8) {
    spacing /= 2;
  }
  return spacing;
}

/**
 * Renders the opaque base layer: paper background, infinite adaptive dot grid,
 * and all committed vector strokes visible in the current viewport.
 */
export function renderBaseLayer(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  camera: Camera,
  strokes: readonly RenderStroke[],
): void {
  // Paint solid paper background in CSS pixel space
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = PAPER_BACKGROUND;
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  // Subtle infinite dot grid aligned with world coordinates
  const viewportBounds = getViewportWorldBounds(cssWidth, cssHeight, camera);
  const gridSpacing = getAdaptiveGridSpacing(camera.zoom);
  const dotRadius = Math.max(1, Math.min(1.8, camera.zoom * 0.9));

  const startX = Math.floor(viewportBounds.minX / gridSpacing) * gridSpacing;
  const endX = Math.ceil(viewportBounds.maxX / gridSpacing) * gridSpacing;
  const startY = Math.floor(viewportBounds.minY / gridSpacing) * gridSpacing;
  const endY = Math.ceil(viewportBounds.maxY / gridSpacing) * gridSpacing;

  ctx.fillStyle = DOT_COLOR;
  ctx.beginPath();
  for (let wx = startX; wx <= endX; wx += gridSpacing) {
    const sx = wx * camera.zoom + camera.x;
    for (let wy = startY; wy <= endY; wy += gridSpacing) {
      const sy = wy * camera.zoom + camera.y;
      ctx.moveTo(sx + dotRadius, sy);
      ctx.arc(sx, sy, dotRadius, 0, Math.PI * 2);
    }
  }
  ctx.fill();

  // Render committed vector strokes directly in world space for crisp zoom
  ctx.setTransform(
    dpr * camera.zoom,
    0,
    0,
    dpr * camera.zoom,
    dpr * camera.x,
    dpr * camera.y,
  );

  for (let i = 0; i < strokes.length; i += 1) {
    const stroke = strokes[i];
    if (!stroke || !boundsIntersect(stroke.bounds, viewportBounds)) {
      continue;
    }
    ctx.fillStyle = stroke.style.color;
    ctx.fill(stroke.path2d);
  }
}

/**
 * Renders only the single active in-progress stroke on the transparent overlay.
 */
export function renderActiveLayer(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  camera: Camera,
  activeStroke: ActiveStrokePreview | null,
): void {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);

  if (!activeStroke) {
    return;
  }

  ctx.setTransform(
    dpr * camera.zoom,
    0,
    0,
    dpr * camera.zoom,
    dpr * camera.x,
    dpr * camera.y,
  );
  ctx.fillStyle = activeStroke.style.color;
  ctx.fill(activeStroke.path2d);
}
