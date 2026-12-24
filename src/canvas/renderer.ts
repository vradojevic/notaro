import { boundsIntersect, getViewportWorldBounds } from './camera.ts';
import type {
  ActiveStrokePreview,
  BoundingBox,
  Camera,
  NoteBackground,
  PaperTheme,
  RenderStroke,
} from './types.ts';

interface PaperPalette {
  readonly paper: string;
  readonly dot: string;
  readonly gridLine: string;
  readonly ruledLine: string;
}

const PAPER_PALETTES: Record<PaperTheme, PaperPalette> = {
  light: {
    paper: '#fbfbfa',
    dot: '#cccdc8',
    gridLine: '#e8e8e4',
    ruledLine: '#dde2ec',
  },
  dark: {
    paper: '#17181c',
    dot: '#3a3e48',
    gridLine: '#262932',
    ruledLine: '#272c38',
  },
};

const BASE_GRID_SPACING = 32;
const MIN_SCREEN_GRID_SPACING = 22;
const DOT_TILE_SIZE = 128;

// Offscreen dot tile canvases cached per theme so dot-grid rendering takes 1 GPU draw call
const dotTileCache: Partial<Record<PaperTheme, HTMLCanvasElement>> = {};

function getDotTileCanvas(theme: PaperTheme): HTMLCanvasElement {
  const cached = dotTileCache[theme];
  if (cached) {
    return cached;
  }

  const tile = document.createElement('canvas');
  tile.width = DOT_TILE_SIZE;
  tile.height = DOT_TILE_SIZE;
  const tileCtx = tile.getContext('2d');
  if (tileCtx) {
    tileCtx.fillStyle = PAPER_PALETTES[theme].dot;
    tileCtx.beginPath();
    tileCtx.arc(DOT_TILE_SIZE / 2, DOT_TILE_SIZE / 2, 4.4, 0, Math.PI * 2);
    tileCtx.fill();
  }

  dotTileCache[theme] = tile;
  return tile;
}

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
 * Computes an adaptive world-space pattern spacing that stays visually calm
 * across deep zoom-in and zoom-out levels.
 */
function getAdaptiveSpacing(zoom: number, baseSpacing: number): number {
  let spacing = baseSpacing;
  while (spacing * zoom < MIN_SCREEN_GRID_SPACING) {
    spacing *= 2;
  }
  while (spacing * zoom > MIN_SCREEN_GRID_SPACING * 4 && spacing > 8) {
    spacing /= 2;
  }
  return spacing;
}

function renderDotGrid(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  camera: Camera,
  viewportBounds: BoundingBox,
  theme: PaperTheme,
): void {
  const gridSpacing = getAdaptiveSpacing(camera.zoom, BASE_GRID_SPACING);
  const tile = getDotTileCanvas(theme);
  const pattern = ctx.createPattern(tile, 'repeat');

  if (pattern && typeof pattern.setTransform === 'function') {
    const scale = gridSpacing / DOT_TILE_SIZE;
    pattern.setTransform(
      new DOMMatrix()
        .translate(-gridSpacing / 2, -gridSpacing / 2)
        .scale(scale, scale),
    );
    ctx.setTransform(
      dpr * camera.zoom,
      0,
      0,
      dpr * camera.zoom,
      dpr * camera.x,
      dpr * camera.y,
    );
    ctx.fillStyle = pattern;
    ctx.fillRect(
      viewportBounds.minX,
      viewportBounds.minY,
      viewportBounds.maxX - viewportBounds.minX,
      viewportBounds.maxY - viewportBounds.minY,
    );
    return;
  }

  // Lightweight fillRect fallback if CanvasPattern.setTransform is unavailable
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = PAPER_PALETTES[theme].dot;
  const startX = Math.floor(viewportBounds.minX / gridSpacing) * gridSpacing;
  const endX = Math.ceil(viewportBounds.maxX / gridSpacing) * gridSpacing;
  const startY = Math.floor(viewportBounds.minY / gridSpacing) * gridSpacing;
  const endY = Math.ceil(viewportBounds.maxY / gridSpacing) * gridSpacing;
  const size = Math.max(2, Math.min(3, camera.zoom * 1.5));
  const half = size / 2;

  for (let wx = startX; wx <= endX; wx += gridSpacing) {
    const sx = wx * camera.zoom + camera.x - half;
    if (sx < -size || sx > cssWidth + size) continue;
    for (let wy = startY; wy <= endY; wy += gridSpacing) {
      const sy = wy * camera.zoom + camera.y - half;
      if (sy < -size || sy > cssHeight + size) continue;
      ctx.fillRect(sx, sy, size, size);
    }
  }
}

function renderSquareGrid(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  camera: Camera,
  viewportBounds: BoundingBox,
  theme: PaperTheme,
): void {
  const gridSpacing = getAdaptiveSpacing(camera.zoom, BASE_GRID_SPACING);
  const startX = Math.floor(viewportBounds.minX / gridSpacing) * gridSpacing;
  const endX = Math.ceil(viewportBounds.maxX / gridSpacing) * gridSpacing;
  const startY = Math.floor(viewportBounds.minY / gridSpacing) * gridSpacing;
  const endY = Math.ceil(viewportBounds.maxY / gridSpacing) * gridSpacing;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.strokeStyle = PAPER_PALETTES[theme].gridLine;
  ctx.lineWidth = 1;
  ctx.beginPath();

  for (let wx = startX; wx <= endX; wx += gridSpacing) {
    const sx = Math.round(wx * camera.zoom + camera.x) + 0.5;
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, cssHeight);
  }

  for (let wy = startY; wy <= endY; wy += gridSpacing) {
    const sy = Math.round(wy * camera.zoom + camera.y) + 0.5;
    ctx.moveTo(0, sy);
    ctx.lineTo(cssWidth, sy);
  }

  ctx.stroke();
}

function renderRuledLines(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  dpr: number,
  camera: Camera,
  viewportBounds: BoundingBox,
  theme: PaperTheme,
): void {
  const lineSpacing = getAdaptiveSpacing(camera.zoom, BASE_GRID_SPACING);
  const startY = Math.floor(viewportBounds.minY / lineSpacing) * lineSpacing;
  const endY = Math.ceil(viewportBounds.maxY / lineSpacing) * lineSpacing;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.strokeStyle = PAPER_PALETTES[theme].ruledLine;
  ctx.lineWidth = 1;
  ctx.beginPath();

  for (let wy = startY; wy <= endY; wy += lineSpacing) {
    const sy = Math.round(wy * camera.zoom + camera.y) + 0.5;
    ctx.moveTo(0, sy);
    ctx.lineTo(cssWidth, sy);
  }

  ctx.stroke();
}

/**
 * Renders the opaque base layer:
 * 1. Paper background fill + dynamic camera-aligned pattern
 * 2. Pass 1: Highlighters (semi-transparent, always beneath pen ink)
 * 3. Pass 2: Pen strokes (opaque, razor-sharp cached world-space Path2D)
 */
export function renderBaseLayer(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  camera: Camera,
  strokes: readonly RenderStroke[],
  background: NoteBackground,
): void {
  const palette = PAPER_PALETTES[background.theme];

  // Solid paper fill in CSS pixel space
  ctx.globalAlpha = 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  const viewportBounds = getViewportWorldBounds(cssWidth, cssHeight, camera);

  switch (background.pattern) {
    case 'blank':
      break;
    case 'dot-grid':
      renderDotGrid(
        ctx,
        cssWidth,
        cssHeight,
        dpr,
        camera,
        viewportBounds,
        background.theme,
      );
      break;
    case 'square-grid':
      renderSquareGrid(
        ctx,
        cssWidth,
        cssHeight,
        dpr,
        camera,
        viewportBounds,
        background.theme,
      );
      break;
    case 'ruled-lines':
      renderRuledLines(
        ctx,
        cssWidth,
        dpr,
        camera,
        viewportBounds,
        background.theme,
      );
      break;
  }

  // World-space transform for cached vector Path2D strokes
  ctx.setTransform(
    dpr * camera.zoom,
    0,
    0,
    dpr * camera.zoom,
    dpr * camera.x,
    dpr * camera.y,
  );

  // Pass 1: Render highlighters underneath pen ink
  for (let i = 0; i < strokes.length; i += 1) {
    const stroke = strokes[i];
    if (
      !stroke ||
      stroke.tool !== 'highlighter' ||
      !boundsIntersect(stroke.bounds, viewportBounds)
    ) {
      continue;
    }
    ctx.globalAlpha = stroke.style.opacity;
    ctx.fillStyle = stroke.style.color;
    ctx.fill(stroke.path2d);
  }

  // Pass 2: Render opaque pen strokes cleanly on top
  ctx.globalAlpha = 1;
  for (let i = 0; i < strokes.length; i += 1) {
    const stroke = strokes[i];
    if (
      !stroke ||
      stroke.tool === 'highlighter' ||
      !boundsIntersect(stroke.bounds, viewportBounds)
    ) {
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
  ctx.globalAlpha = 1;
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
  ctx.globalAlpha = activeStroke.style.opacity;
  ctx.fillStyle = activeStroke.style.color;
  ctx.fill(activeStroke.path2d);
  ctx.globalAlpha = 1;
}
