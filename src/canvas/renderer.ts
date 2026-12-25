import { boundsIntersect, getViewportWorldBounds } from './camera.ts';
import { getImageBounds, getSelectionHandleScreenPositions } from './lasso.ts';
import { resolveInkDisplayColor } from './stroke.ts';
import type {
  ActiveStrokePreview,
  BoundingBox,
  Camera,
  NoteBackground,
  PaperTheme,
  Point2D,
  RenderImage,
  RenderStroke,
  SelectionTransformPreview,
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
const DOT_TILE_SIZE = 256;
const MAX_VECTOR_DOT_COUNT = 600;
const SELECTION_COLOR = '#2563eb';
const HANDLE_SIZE_PX = 9;

/**
 * Minimum effective pixel ratio for crisp 2x supersampled antialiasing on 1x/1.25x/1.5x displays.
 * Extra supersampling above native DPR is capped within a GPU-safe pixel budget so FPS stays smooth.
 */
export const MIN_SUPERSAMPLE_DPR = 2;
const MAX_SUPERSAMPLE_PIXELS = 4096 * 2304; // ~9.4M pixels (full 2x on 1080p, safe on 1440p/4K)
const MAX_SUPERSAMPLE_DIM = 4096;

export interface BackingStoreSize {
  readonly width: number;
  readonly height: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly effectiveDpr: number;
}

export interface CanvasMetrics {
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

export interface ActiveOverlayState {
  readonly activeStroke: ActiveStrokePreview | null;
  readonly lassoPolygon: readonly Point2D[] | null;
  readonly selectionBounds: BoundingBox | null;
  readonly movingStrokes: readonly RenderStroke[] | null;
  readonly movingImages: readonly RenderImage[] | null;
  readonly transformPreview: SelectionTransformPreview | null;
}

// Offscreen dot tile canvases cached per theme (used only when zoomed far out with >600 dots)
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
    tileCtx.arc(DOT_TILE_SIZE / 2, DOT_TILE_SIZE / 2, 8.8, 0, Math.PI * 2);
    tileCtx.fill();
  }

  dotTileCache[theme] = tile;
  return tile;
}

/**
 * Computes optimal physical backing-store dimensions for crisp vector rendering:
 * - Always at least native device pixel resolution (using devicePixelContentBoxSize when available).
 * - Applies >=2x supersampling on low-DPI (1x/1.25x/1.5x) displays for razor-sharp antialiasing,
 *   capped safely to avoid GPU texture bloat on ultra-wide / 4K displays.
 */
export function computeBackingStoreSize(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  deviceBoxWidth?: number,
  deviceBoxHeight?: number,
  minSupersample: number = MIN_SUPERSAMPLE_DPR,
): BackingStoreSize {
  const safeW = Math.max(1, cssWidth);
  const safeH = Math.max(1, cssHeight);
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;

  const nativeW =
    deviceBoxWidth && deviceBoxWidth > 0
      ? Math.round(deviceBoxWidth)
      : Math.round(safeW * safeDpr);
  const nativeH =
    deviceBoxHeight && deviceBoxHeight > 0
      ? Math.round(deviceBoxHeight)
      : Math.round(safeH * safeDpr);

  const desiredScale = Math.max(safeDpr, minSupersample);
  const budgetScaleByPixels = Math.sqrt(MAX_SUPERSAMPLE_PIXELS / (safeW * safeH));
  const budgetScaleByDim = Math.min(
    MAX_SUPERSAMPLE_DIM / safeW,
    MAX_SUPERSAMPLE_DIM / safeH,
  );
  const cappedSupersampleScale = Math.min(
    desiredScale,
    budgetScaleByPixels,
    budgetScaleByDim,
  );

  // Never drop below native physical pixel count
  const width = Math.max(nativeW, Math.round(safeW * cappedSupersampleScale));
  const height = Math.max(nativeH, Math.round(safeH * cappedSupersampleScale));
  const scaleX = width / safeW;
  const scaleY = height / safeH;

  return {
    width,
    height,
    scaleX,
    scaleY,
    effectiveDpr: (scaleX + scaleY) / 2,
  };
}

/**
 * Resizes a canvas backing store to exact target physical pixels.
 */
export function resizeCanvasToPhysicalSize(
  canvas: HTMLCanvasElement,
  physicalWidth: number,
  physicalHeight: number,
): boolean {
  const targetWidth = Math.max(1, Math.round(physicalWidth));
  const targetHeight = Math.max(1, Math.round(physicalHeight));

  if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    return true;
  }

  return false;
}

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

function setScreenTransform(
  ctx: CanvasRenderingContext2D,
  metrics: CanvasMetrics,
): void {
  ctx.setTransform(metrics.scaleX, 0, 0, metrics.scaleY, 0, 0);
}

function setWorldTransform(
  ctx: CanvasRenderingContext2D,
  metrics: CanvasMetrics,
  camera: Camera,
): void {
  ctx.setTransform(
    metrics.scaleX * camera.zoom,
    0,
    0,
    metrics.scaleY * camera.zoom,
    metrics.scaleX * camera.x,
    metrics.scaleY * camera.y,
  );
}

function renderDotGrid(
  ctx: CanvasRenderingContext2D,
  metrics: CanvasMetrics,
  camera: Camera,
  viewportBounds: BoundingBox,
  theme: PaperTheme,
): void {
  const gridSpacing = getAdaptiveSpacing(camera.zoom, BASE_GRID_SPACING);
  const startX = Math.floor(viewportBounds.minX / gridSpacing) * gridSpacing;
  const endX = Math.ceil(viewportBounds.maxX / gridSpacing) * gridSpacing;
  const startY = Math.floor(viewportBounds.minY / gridSpacing) * gridSpacing;
  const endY = Math.ceil(viewportBounds.maxY / gridSpacing) * gridSpacing;

  const cols = Math.floor((endX - startX) / gridSpacing) + 1;
  const rows = Math.floor((endY - startY) / gridSpacing) + 1;

  // Render pure vector dots directly when dot count is modest (zero bitmap magnification on zoom-in)
  if (cols * rows <= MAX_VECTOR_DOT_COUNT) {
    setScreenTransform(ctx, metrics);
    ctx.fillStyle = PAPER_PALETTES[theme].dot;
    const dotRadius = Math.max(1, Math.min(1.8, (gridSpacing * camera.zoom) * 0.036));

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
    return;
  }

  // High-density zoom-out fallback: crisp 256x256 GPU-tiled pattern
  const tile = getDotTileCanvas(theme);
  const pattern = ctx.createPattern(tile, 'repeat');

  if (pattern && typeof pattern.setTransform === 'function') {
    const scale = gridSpacing / DOT_TILE_SIZE;
    pattern.setTransform(
      new DOMMatrix()
        .translate(-gridSpacing / 2, -gridSpacing / 2)
        .scale(scale, scale),
    );
    setWorldTransform(ctx, metrics, camera);
    ctx.fillStyle = pattern;
    ctx.fillRect(
      viewportBounds.minX,
      viewportBounds.minY,
      viewportBounds.maxX - viewportBounds.minX,
      viewportBounds.maxY - viewportBounds.minY,
    );
    return;
  }

  setScreenTransform(ctx, metrics);
  ctx.fillStyle = PAPER_PALETTES[theme].dot;
  const size = Math.max(2, Math.min(3, camera.zoom * 1.5));
  const half = size / 2;

  for (let wx = startX; wx <= endX; wx += gridSpacing) {
    const sx = wx * camera.zoom + camera.x - half;
    if (sx < -size || sx > metrics.cssWidth + size) continue;
    for (let wy = startY; wy <= endY; wy += gridSpacing) {
      const sy = wy * camera.zoom + camera.y - half;
      if (sy < -size || sy > metrics.cssHeight + size) continue;
      ctx.fillRect(sx, sy, size, size);
    }
  }
}

function renderSquareGrid(
  ctx: CanvasRenderingContext2D,
  metrics: CanvasMetrics,
  camera: Camera,
  viewportBounds: BoundingBox,
  theme: PaperTheme,
): void {
  const gridSpacing = getAdaptiveSpacing(camera.zoom, BASE_GRID_SPACING);
  const startX = Math.floor(viewportBounds.minX / gridSpacing) * gridSpacing;
  const endX = Math.ceil(viewportBounds.maxX / gridSpacing) * gridSpacing;
  const startY = Math.floor(viewportBounds.minY / gridSpacing) * gridSpacing;
  const endY = Math.ceil(viewportBounds.maxY / gridSpacing) * gridSpacing;

  setScreenTransform(ctx, metrics);
  ctx.strokeStyle = PAPER_PALETTES[theme].gridLine;
  ctx.lineWidth = 1;
  ctx.beginPath();

  for (let wx = startX; wx <= endX; wx += gridSpacing) {
    const sx = Math.round(wx * camera.zoom + camera.x) + 0.5;
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, metrics.cssHeight);
  }

  for (let wy = startY; wy <= endY; wy += gridSpacing) {
    const sy = Math.round(wy * camera.zoom + camera.y) + 0.5;
    ctx.moveTo(0, sy);
    ctx.lineTo(metrics.cssWidth, sy);
  }

  ctx.stroke();
}

function renderRuledLines(
  ctx: CanvasRenderingContext2D,
  metrics: CanvasMetrics,
  camera: Camera,
  viewportBounds: BoundingBox,
  theme: PaperTheme,
): void {
  const lineSpacing = getAdaptiveSpacing(camera.zoom, BASE_GRID_SPACING);
  const startY = Math.floor(viewportBounds.minY / lineSpacing) * lineSpacing;
  const endY = Math.ceil(viewportBounds.maxY / lineSpacing) * lineSpacing;

  setScreenTransform(ctx, metrics);
  ctx.strokeStyle = PAPER_PALETTES[theme].ruledLine;
  ctx.lineWidth = 1;
  ctx.beginPath();

  for (let wy = startY; wy <= endY; wy += lineSpacing) {
    const sy = Math.round(wy * camera.zoom + camera.y) + 0.5;
    ctx.moveTo(0, sy);
    ctx.lineTo(metrics.cssWidth, sy);
  }

  ctx.stroke();
}

function renderStrokesTwoPass(
  ctx: CanvasRenderingContext2D,
  strokes: readonly RenderStroke[],
  viewportBounds: BoundingBox | null,
  theme: PaperTheme,
  hiddenIds?: ReadonlySet<string>,
): void {
  // Pass 1: Highlighters (semi-transparent, beneath pen ink)
  for (let i = 0; i < strokes.length; i += 1) {
    const stroke = strokes[i];
    if (!stroke || stroke.tool !== 'highlighter') continue;
    if (hiddenIds?.has(stroke.id)) continue;
    if (viewportBounds && !boundsIntersect(stroke.bounds, viewportBounds)) continue;
    ctx.globalAlpha = stroke.style.opacity;
    ctx.fillStyle = resolveInkDisplayColor(stroke.style.color, theme);
    ctx.fill(stroke.path2d);
  }

  // Pass 2: Pen ink (opaque, sharp on top)
  ctx.globalAlpha = 1;
  for (let i = 0; i < strokes.length; i += 1) {
    const stroke = strokes[i];
    if (!stroke || stroke.tool === 'highlighter') continue;
    if (hiddenIds?.has(stroke.id)) continue;
    if (viewportBounds && !boundsIntersect(stroke.bounds, viewportBounds)) continue;
    ctx.fillStyle = resolveInkDisplayColor(stroke.style.color, theme);
    ctx.fill(stroke.path2d);
  }
}

/**
 * Renders the opaque base layer in strict 4-layer order:
 * 1. Paper fill + adaptive pattern
 * 2. Canvas images (underneath ink so users can write and highlight over them)
 * 3. Highlighters (semi-transparent)
 * 4. Pen strokes (opaque cached world-space Path2D rendered directly via world transform)
 */
export function renderBaseLayer(
  ctx: CanvasRenderingContext2D,
  metrics: CanvasMetrics,
  camera: Camera,
  strokes: readonly RenderStroke[],
  images: readonly RenderImage[],
  background: NoteBackground,
  hiddenStrokeIds?: ReadonlySet<string>,
  hiddenImageIds?: ReadonlySet<string>,
): void {
  const palette = PAPER_PALETTES[background.theme];

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.globalAlpha = 1;
  setScreenTransform(ctx, metrics);
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, metrics.cssWidth, metrics.cssHeight);

  const viewportBounds = getViewportWorldBounds(
    metrics.cssWidth,
    metrics.cssHeight,
    camera,
  );

  switch (background.pattern) {
    case 'blank':
      break;
    case 'dot-grid':
      renderDotGrid(ctx, metrics, camera, viewportBounds, background.theme);
      break;
    case 'square-grid':
      renderSquareGrid(ctx, metrics, camera, viewportBounds, background.theme);
      break;
    case 'ruled-lines':
      renderRuledLines(ctx, metrics, camera, viewportBounds, background.theme);
      break;
  }

  setWorldTransform(ctx, metrics, camera);

  // Layer 2: Canvas images underneath all ink
  ctx.globalAlpha = 1;
  for (let i = 0; i < images.length; i += 1) {
    const img = images[i];
    if (!img || hiddenImageIds?.has(img.id)) continue;
    if (!boundsIntersect(getImageBounds(img), viewportBounds)) continue;
    if (img.bitmap.complete && img.bitmap.naturalWidth > 0) {
      ctx.drawImage(img.bitmap, img.x, img.y, img.width, img.height);
    }
  }

  // Layers 3 & 4: Highlighters under Pen ink (pure vector Path2D in world space)
  renderStrokesTwoPass(
    ctx,
    strokes,
    viewportBounds,
    background.theme,
    hiddenStrokeIds,
  );
}

function applySelectionTransformToBounds(
  bounds: BoundingBox,
  t: SelectionTransformPreview | null,
): BoundingBox {
  if (!t) {
    return bounds;
  }
  const minX = t.anchorX + (bounds.minX - t.anchorX) * t.scale + t.translateX;
  const minY = t.anchorY + (bounds.minY - t.anchorY) * t.scale + t.translateY;
  const maxX = t.anchorX + (bounds.maxX - t.anchorX) * t.scale + t.translateX;
  const maxY = t.anchorY + (bounds.maxY - t.anchorY) * t.scale + t.translateY;
  return {
    minX: Math.min(minX, maxX),
    minY: Math.min(minY, maxY),
    maxX: Math.max(minX, maxX),
    maxY: Math.max(minY, maxY),
  };
}

/**
 * Renders the transparent active overlay:
 * - Active in-progress stroke (Pen / Highlighter)
 * - Freehand Lasso loop while encircling
 * - Live GPU-transformed vector preview of selected images & strokes during move/scale
 * - Crisp selection bounding box and 4 corner handles in screen pixel space
 */
export function renderActiveLayer(
  ctx: CanvasRenderingContext2D,
  metrics: CanvasMetrics,
  camera: Camera,
  overlay: ActiveOverlayState,
  theme: PaperTheme = 'light',
): void {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.globalAlpha = 1;
  setScreenTransform(ctx, metrics);
  ctx.clearRect(0, 0, metrics.cssWidth, metrics.cssHeight);

  // 1. Live moving/scaling selection items (pure vector Path2D / high-quality bitmap transform)
  if (
    overlay.transformPreview &&
    ((overlay.movingImages && overlay.movingImages.length > 0) ||
      (overlay.movingStrokes && overlay.movingStrokes.length > 0))
  ) {
    const t = overlay.transformPreview;
    ctx.save();
    setWorldTransform(ctx, metrics, camera);
    ctx.translate(t.translateX + t.anchorX, t.translateY + t.anchorY);
    ctx.scale(t.scale, t.scale);
    ctx.translate(-t.anchorX, -t.anchorY);

    if (overlay.movingImages) {
      ctx.globalAlpha = 1;
      for (let i = 0; i < overlay.movingImages.length; i += 1) {
        const img = overlay.movingImages[i];
        if (img && img.bitmap.complete && img.bitmap.naturalWidth > 0) {
          ctx.drawImage(img.bitmap, img.x, img.y, img.width, img.height);
        }
      }
    }

    if (overlay.movingStrokes) {
      renderStrokesTwoPass(ctx, overlay.movingStrokes, null, theme);
    }
    ctx.restore();
  }

  // 2. Active in-progress ink stroke
  if (overlay.activeStroke) {
    setWorldTransform(ctx, metrics, camera);
    ctx.globalAlpha = overlay.activeStroke.style.opacity;
    ctx.fillStyle = resolveInkDisplayColor(
      overlay.activeStroke.style.color,
      theme,
    );
    ctx.fill(overlay.activeStroke.path2d);
    ctx.globalAlpha = 1;
  }

  // 3. Freehand lasso loop in screen space for consistent 1.5px dashed strokes at any zoom
  if (overlay.lassoPolygon && overlay.lassoPolygon.length > 1) {
    const poly = overlay.lassoPolygon;
    const first = poly[0];
    if (first) {
      ctx.save();
      setScreenTransform(ctx, metrics);
      ctx.beginPath();
      ctx.moveTo(first.x * camera.zoom + camera.x, first.y * camera.zoom + camera.y);
      for (let i = 1; i < poly.length; i += 1) {
        const pt = poly[i];
        if (!pt) continue;
        ctx.lineTo(pt.x * camera.zoom + camera.x, pt.y * camera.zoom + camera.y);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(37, 99, 235, 0.08)';
      ctx.fill();
      ctx.strokeStyle = SELECTION_COLOR;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 4. Selection bounding box & 4 corner handles
  if (overlay.selectionBounds) {
    const worldBounds = applySelectionTransformToBounds(
      overlay.selectionBounds,
      overlay.transformPreview,
    );
    const handles = getSelectionHandleScreenPositions(worldBounds, camera);
    const tl = handles.nw;
    const br = handles.se;
    const rectW = br.x - tl.x;
    const rectH = br.y - tl.y;

    ctx.save();
    setScreenTransform(ctx, metrics);

    ctx.fillStyle = 'rgba(37, 99, 235, 0.04)';
    ctx.fillRect(tl.x, tl.y, rectW, rectH);

    ctx.strokeStyle = SELECTION_COLOR;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(
      Math.round(tl.x) + 0.5,
      Math.round(tl.y) + 0.5,
      Math.round(rectW),
      Math.round(rectH),
    );
    ctx.setLineDash([]);

    const half = HANDLE_SIZE_PX / 2;
    const corners = [handles.nw, handles.ne, handles.sw, handles.se];
    for (let i = 0; i < corners.length; i += 1) {
      const c = corners[i];
      if (!c) continue;
      const hx = Math.round(c.x - half) + 0.5;
      const hy = Math.round(c.y - half) + 0.5;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(hx, hy, HANDLE_SIZE_PX, HANDLE_SIZE_PX);
      ctx.strokeStyle = SELECTION_COLOR;
      ctx.lineWidth = 1.75;
      ctx.strokeRect(hx, hy, HANDLE_SIZE_PX, HANDLE_SIZE_PX);
    }

    ctx.restore();
  }
}
