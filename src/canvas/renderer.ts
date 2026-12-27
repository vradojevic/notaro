import { boundsIntersect, getViewportWorldBounds, worldToScreen } from './camera.ts';
import { getImageBounds, getSelectionHandleScreenPositions } from './lasso.ts';
import { getPdfPageBounds, getVisiblePdfPages } from './pdfLayout.ts';
import type { PdfRenderLookup } from './pdfRenderer.ts';
import { getDraftShapeHandleWorldPoints } from './shapes.ts';
import { resolveInkDisplayColor } from './stroke.ts';
import type {
  ActiveStrokePreview,
  BoundingBox,
  Camera,
  DraftShape,
  NoteBackground,
  NotePdfDocument,
  PaperTheme,
  Point2D,
  RenderImage,
  RenderStroke,
  SelectionTransformPreview,
} from './types.ts';

interface PaperPalette {
  readonly paper: string;
  readonly dot: string;
  readonly gridMinor: string;
  readonly gridMajor: string;
  readonly ruledLine: string;
}

const PAPER_PALETTES: Record<PaperTheme, PaperPalette> = {
  light: {
    paper: '#FCFBF8',
    dot: 'rgba(28, 25, 23, 0.22)',
    gridMinor: 'rgba(28, 25, 23, 0.048)',
    gridMajor: 'rgba(28, 25, 23, 0.095)',
    ruledLine: 'rgba(28, 25, 23, 0.09)',
  },
  dark: {
    paper: '#0E0E10',
    dot: 'rgba(255, 255, 255, 0.20)',
    gridMinor: 'rgba(255, 255, 255, 0.04)',
    gridMajor: 'rgba(255, 255, 255, 0.082)',
    ruledLine: 'rgba(255, 255, 255, 0.085)',
  },
};

export const DEFAULT_GRID_SIZE = 24;
export const GRID_SIZE_RANGE = { min: 16, max: 96, step: 4 } as const;

const MAJOR_GRID_INTERVAL = 5;
const MIN_SCREEN_GRID_SPACING = 20;
const STATIC_GRID_FADE_END_PX = 4;
const STATIC_GRID_FADE_START_PX = 12;
const DOT_TILE_SIZE = 256;
const MAX_VECTOR_DOT_COUNT = 1200;
const SELECTION_COLOR = '#C8552E';
const HANDLE_SIZE_PX = 9;

/**
 * Exact 2x integer physical supersampling (true 2x2 hardware bilinear box-filter SSAA).
 * IMPORTANT: Chromium/WebView2 composites <canvas> textures with a single-tap 2x2
 * bilinear filter (no mipmaps). Exact 2x averages all 4 sub-pixels cleanly (0.25 each),
 * whereas 3x or fractional multipliers skip texels and introduce shimmering/aliasing.
 */
const MAX_INTEGER_SSAA_DIM = 5120;
const MAX_INTEGER_SSAA_PIXELS = 5120 * 2880; // Covers exact 2x physical SSAA up to 1440p

/**
 * Below this screen-space stroke diameter (in CSS px), switch from variable-width
 * ribbon fill to pre-filtered anti-aliased C1 Bezier centerline rendering so deeply
 * zoomed-out handwriting stays smooth and continuous with zero pixel stair-stepping.
 */
const ZOOM_OUT_PREFILTER_THRESHOLD_PX = 1.75;
const ZOOM_OUT_MIN_AA_WIDTH_PX = 1.25;

/**
 * Ultra-fine screen-space outer edge anti-aliasing feather applied strictly on clean
 * non-overlapping single-contour opaque ink ribbons (adds only ~0.22px per side at
 * 24% alpha to smooth diagonal stair-steps into photographic 256-level transitions
 * without blurring or visibly thickening the line).
 */
const EDGE_AA_FRINGE_SCREEN_PX = 0.45;
const EDGE_AA_FRINGE_ALPHA = 0.24;

export interface BackingStoreSize {
  readonly width: number;
  readonly height: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly effectiveDpr: number;
  readonly ssaaMultiplier: 1 | 2;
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
  readonly draftShape?: DraftShape | null;
  readonly draftShapeShowHandles?: boolean;
}

// Offscreen dot tile canvases cached per theme (used only on extreme zoom-out with >1200 dots)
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
 * Computes optimal physical backing-store dimensions using an EXACT 2x or 1x integer
 * multiplier of the monitor's physical pixel dimensions:
 * - On 1080p and 1440p monitors (at 100%, 125%, 150%, 175% Windows scaling),
 *   applies exact 2x physical SSAA so every physical monitor pixel maps to an
 *   exact 2x2 backing texel quad (true 4-sample hardware bilinear box-filter AA).
 * - On 4K+ monitors (already dpr >= 2 native density), uses exact 1x physical pixels.
 */
export function computeBackingStoreSize(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  deviceBoxWidth?: number,
  deviceBoxHeight?: number,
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

  const canUse2xPhysical =
    safeDpr < 2 &&
    nativeW * 2 <= MAX_INTEGER_SSAA_DIM &&
    nativeH * 2 <= MAX_INTEGER_SSAA_DIM &&
    nativeW * nativeH * 4 <= MAX_INTEGER_SSAA_PIXELS;

  const ssaaMultiplier: 1 | 2 = canUse2xPhysical ? 2 : 1;
  const width = Math.max(1, nativeW * ssaaMultiplier);
  const height = Math.max(1, nativeH * ssaaMultiplier);
  const scaleX = width / safeW;
  const scaleY = height / safeH;

  return {
    width,
    height,
    scaleX,
    scaleY,
    effectiveDpr: (scaleX + scaleY) / 2,
    ssaaMultiplier,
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

export interface ResolvedGridMetrics {
  readonly spacing: number;
  readonly opacity: number;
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

/**
 * Resolves the world-space grid spacing and optical opacity for the current zoom level.
 * - `dynamic`: subdivides/merges automatically by powers of 2 so screen density stays balanced.
 * - `static`: keeps a fixed world-space cell size (`gridSize`, clamped to 16..96px) like real
 *   graph/lined paper so handwriting stays locked to the exact same squares/lines at any zoom.
 *   Only fades out smoothly at extreme zoom-out (`screenSpacing < 12px`, hidden at `<= 4px`)
 *   so the canvas never turns solid grey or renders thousands of sub-pixel lines.
 */
export function resolveGridSpacing(
  zoom: number,
  background: NoteBackground,
): ResolvedGridMetrics {
  const mode = background.gridMode ?? 'dynamic';
  if (mode === 'static') {
    const rawSize =
      typeof background.gridSize === 'number' && Number.isFinite(background.gridSize)
        ? background.gridSize
        : DEFAULT_GRID_SIZE;
    const spacing = Math.max(
      GRID_SIZE_RANGE.min,
      Math.min(GRID_SIZE_RANGE.max, rawSize),
    );
    const screenSpacing = spacing * zoom;
    if (screenSpacing <= STATIC_GRID_FADE_END_PX) {
      return { spacing, opacity: 0 };
    }
    if (screenSpacing < STATIC_GRID_FADE_START_PX) {
      return {
        spacing,
        opacity:
          (screenSpacing - STATIC_GRID_FADE_END_PX) /
          (STATIC_GRID_FADE_START_PX - STATIC_GRID_FADE_END_PX),
      };
    }
    return { spacing, opacity: 1 };
  }

  return {
    spacing: getAdaptiveSpacing(zoom, DEFAULT_GRID_SIZE),
    opacity: 1,
  };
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
  background: NoteBackground,
): void {
  const { spacing: gridSpacing, opacity } = resolveGridSpacing(
    camera.zoom,
    background,
  );
  if (opacity <= 0) {
    return;
  }

  const theme = background.theme;
  const startX = Math.floor(viewportBounds.minX / gridSpacing) * gridSpacing;
  const endX = Math.ceil(viewportBounds.maxX / gridSpacing) * gridSpacing;
  const startY = Math.floor(viewportBounds.minY / gridSpacing) * gridSpacing;
  const endY = Math.ceil(viewportBounds.maxY / gridSpacing) * gridSpacing;

  const cols = Math.floor((endX - startX) / gridSpacing) + 1;
  const rows = Math.floor((endY - startY) / gridSpacing) + 1;

  ctx.globalAlpha = opacity;

  // Render pure sub-pixel vector dots directly whenever dot count is reasonable
  if (cols * rows <= MAX_VECTOR_DOT_COUNT) {
    setScreenTransform(ctx, metrics);
    ctx.fillStyle = PAPER_PALETTES[theme].dot;
    const dotRadius = Math.max(1, Math.min(1.8, gridSpacing * camera.zoom * 0.036));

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
    ctx.globalAlpha = 1;
    return;
  }

  // Extreme zoom-out fallback: crisp 256x256 GPU-tiled pattern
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
    ctx.globalAlpha = 1;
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
  ctx.globalAlpha = 1;
}

function renderSquareGrid(
  ctx: CanvasRenderingContext2D,
  metrics: CanvasMetrics,
  camera: Camera,
  viewportBounds: BoundingBox,
  background: NoteBackground,
): void {
  const { spacing: gridSpacing, opacity } = resolveGridSpacing(
    camera.zoom,
    background,
  );
  if (opacity <= 0) {
    return;
  }

  const theme = background.theme;
  const startIdxX = Math.floor(viewportBounds.minX / gridSpacing);
  const endIdxX = Math.ceil(viewportBounds.maxX / gridSpacing);
  const startIdxY = Math.floor(viewportBounds.minY / gridSpacing);
  const endIdxY = Math.ceil(viewportBounds.maxY / gridSpacing);

  setScreenTransform(ctx, metrics);
  ctx.globalAlpha = opacity;
  ctx.lineWidth = 1;

  // Minor grid lines
  ctx.strokeStyle = PAPER_PALETTES[theme].gridMinor;
  ctx.beginPath();
  for (let ix = startIdxX; ix <= endIdxX; ix += 1) {
    if (ix % MAJOR_GRID_INTERVAL === 0) continue;
    const sx = Math.round(ix * gridSpacing * camera.zoom + camera.x) + 0.5;
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, metrics.cssHeight);
  }
  for (let iy = startIdxY; iy <= endIdxY; iy += 1) {
    if (iy % MAJOR_GRID_INTERVAL === 0) continue;
    const sy = Math.round(iy * gridSpacing * camera.zoom + camera.y) + 0.5;
    ctx.moveTo(0, sy);
    ctx.lineTo(metrics.cssWidth, sy);
  }
  ctx.stroke();

  // Major architectural grid lines every 5th division
  ctx.strokeStyle = PAPER_PALETTES[theme].gridMajor;
  ctx.beginPath();
  for (let ix = startIdxX; ix <= endIdxX; ix += 1) {
    if (ix % MAJOR_GRID_INTERVAL !== 0) continue;
    const sx = Math.round(ix * gridSpacing * camera.zoom + camera.x) + 0.5;
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, metrics.cssHeight);
  }
  for (let iy = startIdxY; iy <= endIdxY; iy += 1) {
    if (iy % MAJOR_GRID_INTERVAL !== 0) continue;
    const sy = Math.round(iy * gridSpacing * camera.zoom + camera.y) + 0.5;
    ctx.moveTo(0, sy);
    ctx.lineTo(metrics.cssWidth, sy);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function renderRuledLines(
  ctx: CanvasRenderingContext2D,
  metrics: CanvasMetrics,
  camera: Camera,
  viewportBounds: BoundingBox,
  background: NoteBackground,
): void {
  const { spacing: lineSpacing, opacity } = resolveGridSpacing(
    camera.zoom,
    background,
  );
  if (opacity <= 0) {
    return;
  }

  const theme = background.theme;
  const startY = Math.floor(viewportBounds.minY / lineSpacing) * lineSpacing;
  const endY = Math.ceil(viewportBounds.maxY / lineSpacing) * lineSpacing;

  setScreenTransform(ctx, metrics);
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = PAPER_PALETTES[theme].ruledLine;
  ctx.lineWidth = 1;
  ctx.beginPath();

  for (let wy = startY; wy <= endY; wy += lineSpacing) {
    const sy = Math.round(wy * camera.zoom + camera.y) + 0.5;
    ctx.moveTo(0, sy);
    ctx.lineTo(metrics.cssWidth, sy);
  }

  ctx.stroke();
  ctx.globalAlpha = 1;
}

/**
 * Renders an opaque Pen or Fountain Pen stroke with multi-stage smooth anti-aliasing:
 * - At normal / zoomed-in scales (`screenDiameter >= 1.75px`): fills the single-contour
 *   C1 quadratic Bezier ribbon into our exact 2x2 physical SSAA backing store, then adds
 *   a razor-thin screen-space AA edge feather (0.45px total, 24% alpha) along the clean
 *   contour so diagonal curves look silky smooth with zero pixel stair-stepping.
 * - When zoomed out (`screenDiameter < 1.75px`): switches smoothly to pre-filtered
 *   anti-aliasing along the continuous C1 Bezier centerline (`centerPath2d`), keeping
 *   screen width >= 1.25px while modulating optical alpha so thin strokes stay silky
 *   smooth and continuous at any zoom-out level.
 */
function drawOpaqueInkStroke(
  ctx: CanvasRenderingContext2D,
  path2d: Path2D,
  centerPath2d: Path2D,
  size: number,
  displayColor: string,
  effectiveZoom: number,
  isFountain: boolean,
): void {
  const screenDiameter = size * effectiveZoom;
  if (screenDiameter >= ZOOM_OUT_PREFILTER_THRESHOLD_PX) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = displayColor;
    ctx.fill(path2d);

    if (isFountain) {
      // Keep oblique chisel edges crisp with mitered joins and a finer AA fringe
      ctx.lineJoin = 'miter';
      ctx.miterLimit = 2.5;
      ctx.lineCap = 'butt';
      ctx.globalAlpha = 0.2;
      ctx.strokeStyle = displayColor;
      ctx.lineWidth = 0.35 / Math.max(0.05, effectiveZoom);
      ctx.stroke(path2d);
    } else {
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.globalAlpha = EDGE_AA_FRINGE_ALPHA;
      ctx.strokeStyle = displayColor;
      ctx.lineWidth = EDGE_AA_FRINGE_SCREEN_PX / Math.max(0.05, effectiveZoom);
      ctx.stroke(path2d);
    }
    ctx.globalAlpha = 1;
    return;
  }

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const aaScreenWidth = Math.max(screenDiameter, ZOOM_OUT_MIN_AA_WIDTH_PX);
  const coverageRatio = Math.max(0.05, screenDiameter / ZOOM_OUT_MIN_AA_WIDTH_PX);
  ctx.globalAlpha = Math.max(0.45, Math.min(1, Math.pow(coverageRatio, 0.5)));
  ctx.strokeStyle = displayColor;
  ctx.lineWidth = aaScreenWidth / Math.max(0.05, effectiveZoom);
  ctx.stroke(centerPath2d);
  ctx.globalAlpha = 1;
}

function renderStrokesTwoPass(
  ctx: CanvasRenderingContext2D,
  strokes: readonly RenderStroke[],
  viewportBounds: BoundingBox | null,
  theme: PaperTheme,
  effectiveZoom: number,
  hiddenIds?: ReadonlySet<string>,
  useMultiplyHighlighter: boolean = theme === 'light',
): void {
  // Pass 1: Highlighters (translucent multiply on light/PDF paper so text beneath stays crisp)
  if (useMultiplyHighlighter) {
    ctx.globalCompositeOperation = 'multiply';
  }
  for (let i = 0; i < strokes.length; i += 1) {
    const stroke = strokes[i];
    if (!stroke || stroke.tool !== 'highlighter') continue;
    if (hiddenIds?.has(stroke.id)) continue;
    if (viewportBounds && !boundsIntersect(stroke.bounds, viewportBounds)) continue;
    ctx.globalAlpha = stroke.style.opacity;
    ctx.fillStyle = resolveInkDisplayColor(stroke.style.color, theme);
    ctx.fill(stroke.path2d);
  }
  if (useMultiplyHighlighter) {
    ctx.globalCompositeOperation = 'source-over';
  }

  // Pass 2: Pen & Fountain Pen ink (opaque, crisp on top)
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (let i = 0; i < strokes.length; i += 1) {
    const stroke = strokes[i];
    if (!stroke || stroke.tool === 'highlighter') continue;
    if (hiddenIds?.has(stroke.id)) continue;
    if (viewportBounds && !boundsIntersect(stroke.bounds, viewportBounds)) continue;

    const displayColor = resolveInkDisplayColor(stroke.style.color, theme);
    drawOpaqueInkStroke(
      ctx,
      stroke.path2d,
      stroke.centerPath2d,
      stroke.style.size,
      displayColor,
      effectiveZoom,
      stroke.tool === 'fountain',
    );
  }
  ctx.globalAlpha = 1;
}

function renderPdfPagesLayer(
  ctx: CanvasRenderingContext2D,
  metrics: CanvasMetrics,
  camera: Camera,
  viewportBounds: BoundingBox,
  pdfDoc: NotePdfDocument,
  pdfLookup: PdfRenderLookup | null | undefined,
  backdropTheme: PaperTheme,
): void {
  const candidates = getVisiblePdfPages(pdfDoc.pages, viewportBounds, 1);
  if (candidates.length === 0) {
    return;
  }

  const invZoom = 1 / Math.max(0.05, camera.zoom);
  const borderWidth = Math.max(0.75, 1 * invZoom);

  for (let i = 0; i < candidates.length; i += 1) {
    const page = candidates[i];
    if (!page) continue;

    // Warm up neighbor pages asynchronously even if just outside the viewport
    const renderedCanvas =
      pdfLookup?.getPageCanvas(
        page.pageNumber,
        page.worldWidth,
        page.worldHeight,
        camera.zoom,
        metrics.scaleX,
      ) ?? null;

    if (!boundsIntersect(getPdfPageBounds(page), viewportBounds)) {
      continue;
    }

    ctx.save();
    ctx.shadowColor =
      backdropTheme === 'dark'
        ? 'rgba(0, 0, 0, 0.55)'
        : 'rgba(28, 25, 23, 0.14)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(page.worldX, page.worldY, page.worldWidth, page.worldHeight);
    ctx.restore();

    if (renderedCanvas && renderedCanvas.width > 0 && renderedCanvas.height > 0) {
      ctx.drawImage(
        renderedCanvas,
        page.worldX,
        page.worldY,
        page.worldWidth,
        page.worldHeight,
      );
    } else {
      ctx.save();
      ctx.fillStyle = pdfLookup?.isMissing ? '#b91c1c' : '#78716c';
      ctx.font = `500 ${Math.round(14)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = pdfLookup?.isMissing
        ? `PDF file missing (${pdfDoc.originalName}) · Page ${page.pageNumber}`
        : `Loading page ${page.pageNumber} of ${pdfDoc.pageCount}…`;
      ctx.fillText(
        label,
        page.worldX + page.worldWidth * 0.5,
        page.worldY + page.worldHeight * 0.5,
      );
      ctx.restore();
    }

    ctx.strokeStyle =
      backdropTheme === 'dark'
        ? 'rgba(255, 255, 255, 0.14)'
        : 'rgba(28, 25, 23, 0.14)';
    ctx.lineWidth = borderWidth;
    ctx.strokeRect(page.worldX, page.worldY, page.worldWidth, page.worldHeight);
  }
}

/**
 * Renders the opaque base layer in strict 5-layer order:
 * 1. Paper fill + adaptive/static grid pattern
 * 2. Imported PDF pages (viewport-culled, crisp vector-aligned world coordinates)
 * 3. Canvas images (underneath ink so users can write and highlight over them)
 * 4. Highlighters (multiply blend on light/PDF so PDF text stays razor-sharp)
 * 5. Pen, Fountain Pen & Shape strokes (opaque cached world-space Path2D)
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
  pdfDoc?: NotePdfDocument | null,
  pdfLookup?: PdfRenderLookup | null,
): void {
  const palette = PAPER_PALETTES[background.theme];

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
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
      renderDotGrid(ctx, metrics, camera, viewportBounds, background);
      break;
    case 'square-grid':
      renderSquareGrid(ctx, metrics, camera, viewportBounds, background);
      break;
    case 'ruled-lines':
      renderRuledLines(ctx, metrics, camera, viewportBounds, background);
      break;
  }

  setWorldTransform(ctx, metrics, camera);

  // Layer 2: Imported PDF pages (viewport-culled)
  if (pdfDoc && pdfDoc.pages.length > 0) {
    renderPdfPagesLayer(
      ctx,
      metrics,
      camera,
      viewportBounds,
      pdfDoc,
      pdfLookup,
      background.theme,
    );
  }

  // Layer 3: Canvas images underneath all ink
  ctx.globalAlpha = 1;
  for (let i = 0; i < images.length; i += 1) {
    const img = images[i];
    if (!img || hiddenImageIds?.has(img.id)) continue;
    if (!boundsIntersect(getImageBounds(img), viewportBounds)) continue;
    if (img.bitmap.complete && img.bitmap.naturalWidth > 0) {
      ctx.drawImage(img.bitmap, img.x, img.y, img.width, img.height);
    }
  }

  // Layers 4 & 5: Highlighters under Pen/Fountain/Shape ink
  const effectiveInkTheme: PaperTheme = pdfDoc ? 'light' : background.theme;
  renderStrokesTwoPass(
    ctx,
    strokes,
    viewportBounds,
    effectiveInkTheme,
    camera.zoom,
    hiddenStrokeIds,
    effectiveInkTheme === 'light',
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
      renderStrokesTwoPass(
        ctx,
        overlay.movingStrokes,
        null,
        theme,
        camera.zoom * t.scale,
      );
    }
    ctx.restore();
  }

  // 2. Active in-progress ink stroke
  if (overlay.activeStroke) {
    setWorldTransform(ctx, metrics, camera);
    const displayColor = resolveInkDisplayColor(
      overlay.activeStroke.style.color,
      theme,
    );
    if (overlay.activeStroke.tool === 'highlighter') {
      ctx.globalAlpha = overlay.activeStroke.style.opacity;
      ctx.fillStyle = displayColor;
      ctx.fill(overlay.activeStroke.path2d);
    } else {
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      drawOpaqueInkStroke(
        ctx,
        overlay.activeStroke.path2d,
        overlay.activeStroke.centerPath2d,
        overlay.activeStroke.style.size,
        displayColor,
        camera.zoom,
        overlay.activeStroke.tool === 'fountain',
      );
    }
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
      ctx.fillStyle = 'rgba(200, 85, 46, 0.09)';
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

    ctx.fillStyle = 'rgba(200, 85, 46, 0.05)';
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

  // 5. Editable draft shape & crisp vector handles
  if (overlay.draftShape) {
    const draft = overlay.draftShape;
    const displayColor = resolveInkDisplayColor(draft.color, theme);

    ctx.save();
    setWorldTransform(ctx, metrics, camera);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = displayColor;
    ctx.lineWidth = Math.max(0.5, draft.size);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();

    if (draft.kind === 'line') {
      ctx.moveTo(draft.startX, draft.startY);
      ctx.lineTo(draft.endX, draft.endY);
    } else if (draft.kind === 'rectangle') {
      const minX = Math.min(draft.startX, draft.endX);
      const minY = Math.min(draft.startY, draft.endY);
      const w = Math.abs(draft.endX - draft.startX);
      const h = Math.abs(draft.endY - draft.startY);
      ctx.rect(minX, minY, w, h);
    } else {
      const cx = (draft.startX + draft.endX) * 0.5;
      const cy = (draft.startY + draft.endY) * 0.5;
      const rx = Math.max(0.5, Math.abs(draft.endX - draft.startX) * 0.5);
      const ry = Math.max(0.5, Math.abs(draft.endY - draft.startY) * 0.5);
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    }
    ctx.stroke();
    ctx.restore();

    // Subtle magnetic alignment indicator when a line locks to horizontal/vertical
    if (draft.kind === 'line' && draft.snappedAxis) {
      const s0 = worldToScreen({ x: draft.startX, y: draft.startY }, camera);
      const s1 = worldToScreen({ x: draft.endX, y: draft.endY }, camera);
      ctx.save();
      setScreenTransform(ctx, metrics);
      ctx.strokeStyle = 'rgba(200, 85, 46, 0.45)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      if (draft.snappedAxis === 'horizontal') {
        const y = Math.round(s0.y) + 0.5;
        ctx.moveTo(Math.min(s0.x, s1.x) - 24, y);
        ctx.lineTo(Math.max(s0.x, s1.x) + 24, y);
      } else {
        const x = Math.round(s0.x) + 0.5;
        ctx.moveTo(x, Math.min(s0.y, s1.y) - 24);
        ctx.lineTo(x, Math.max(s0.y, s1.y) + 24);
      }
      ctx.stroke();
      ctx.restore();
    }

    if (overlay.draftShapeShowHandles) {
      ctx.save();
      setScreenTransform(ctx, metrics);

      if (draft.kind !== 'line') {
        const minX = Math.min(draft.startX, draft.endX);
        const maxX = Math.max(draft.startX, draft.endX);
        const minY = Math.min(draft.startY, draft.endY);
        const maxY = Math.max(draft.startY, draft.endY);
        const tl = worldToScreen({ x: minX, y: minY }, camera);
        const br = worldToScreen({ x: maxX, y: maxY }, camera);
        ctx.strokeStyle = SELECTION_COLOR;
        ctx.lineWidth = 1.25;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(
          Math.round(tl.x) + 0.5,
          Math.round(tl.y) + 0.5,
          Math.round(br.x - tl.x),
          Math.round(br.y - tl.y),
        );
        ctx.setLineDash([]);
      }

      const handles = getDraftShapeHandleWorldPoints(draft);
      const half = HANDLE_SIZE_PX / 2;
      for (let i = 0; i < handles.length; i += 1) {
        const h = handles[i]!;
        const sp = worldToScreen({ x: h.x, y: h.y }, camera);
        if (draft.kind === 'line') {
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = SELECTION_COLOR;
          ctx.lineWidth = 2;
          ctx.stroke();
        } else {
          const hx = Math.round(sp.x - half) + 0.5;
          const hy = Math.round(sp.y - half) + 0.5;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(hx, hy, HANDLE_SIZE_PX, HANDLE_SIZE_PX);
          ctx.strokeStyle = SELECTION_COLOR;
          ctx.lineWidth = 1.75;
          ctx.strokeRect(hx, hy, HANDLE_SIZE_PX, HANDLE_SIZE_PX);
        }
      }

      ctx.restore();
    }
  }
}
