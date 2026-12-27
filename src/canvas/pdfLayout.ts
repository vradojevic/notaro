import { boundsIntersect } from './camera.ts';
import type {
  BoundingBox,
  CanvasImageData,
  PdfPageMetric,
  Point2D,
  StrokeData,
} from './types.ts';

/**
 * Fixed world-units-per-PDF-point ratio (96 CSS px / 72 PDF pt = 4/3).
 * Ensures an A4 PDF page (595.28 x 841.89 pt) displays at natural 100% reading
 * size (~794 x 1123 world px) while giving an exact reversible linear mapping
 * back into PDF points during vector export.
 */
export const PDF_WORLD_SCALE = 96 / 72;
export const DEFAULT_PDF_PAGE_GAP = 32;

export const A4_WIDTH_PT = 595.28;
export const A4_HEIGHT_PT = 841.89;
export const STANDARD_EXPORT_MARGIN_WORLD = 48;

export interface RawPdfPageSize {
  readonly widthPt: number;
  readonly heightPt: number;
}

export type StandardPdfExportLayout = 'fit' | 'a4';

/**
 * Computes vertically stacked, X-centered world-space page slots for a PDF document.
 * Page 1 starts at `worldY = 0` and each subsequent page follows after `pageGap`.
 */
export function computePdfPageMetrics(
  rawPages: readonly RawPdfPageSize[],
  pageGap: number = DEFAULT_PDF_PAGE_GAP,
): PdfPageMetric[] {
  const safeGap = Math.max(0, Number.isFinite(pageGap) ? pageGap : DEFAULT_PDF_PAGE_GAP);
  const pages: PdfPageMetric[] = [];
  let cursorY = 0;

  for (let i = 0; i < rawPages.length; i += 1) {
    const raw = rawPages[i];
    if (!raw) continue;
    const widthPt = Math.max(1, raw.widthPt);
    const heightPt = Math.max(1, raw.heightPt);
    const worldWidth = widthPt * PDF_WORLD_SCALE;
    const worldHeight = heightPt * PDF_WORLD_SCALE;

    pages.push({
      pageNumber: i + 1,
      widthPt,
      heightPt,
      worldX: -worldWidth * 0.5,
      worldY: cursorY,
      worldWidth,
      worldHeight,
    });

    cursorY += worldHeight + safeGap;
  }

  return pages;
}

export function getPdfPageBounds(page: PdfPageMetric): BoundingBox {
  return {
    minX: page.worldX,
    minY: page.worldY,
    maxX: page.worldX + page.worldWidth,
    maxY: page.worldY + page.worldHeight,
  };
}

/**
 * Viewport culling helper for PDF pages: returns all pages intersecting `viewportBounds`
 * plus `neighborMargin` pages above and below for smooth scrolling without popping.
 */
export function getVisiblePdfPages(
  pages: readonly PdfPageMetric[],
  viewportBounds: BoundingBox,
  neighborMargin: number = 1,
): PdfPageMetric[] {
  if (pages.length === 0) {
    return [];
  }

  let firstVisible = -1;
  let lastVisible = -1;

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (!page) continue;
    if (boundsIntersect(getPdfPageBounds(page), viewportBounds)) {
      if (firstVisible === -1) {
        firstVisible = i;
      }
      lastVisible = i;
    }
  }

  if (firstVisible === -1) {
    return [];
  }

  const start = Math.max(0, firstVisible - Math.max(0, neighborMargin));
  const end = Math.min(pages.length - 1, lastVisible + Math.max(0, neighborMargin));
  return pages.slice(start, end + 1);
}

/**
 * Maps a world-space coordinate onto a PDF page's bottom-left point coordinate system.
 */
export function worldPointToPdfPoint(
  worldPoint: Point2D,
  page: PdfPageMetric,
): Point2D {
  const scaleX = page.widthPt / page.worldWidth;
  const scaleY = page.heightPt / page.worldHeight;
  return {
    x: (worldPoint.x - page.worldX) * scaleX,
    y: page.heightPt - (worldPoint.y - page.worldY) * scaleY,
  };
}

export interface PdfRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Maps a top-left world-space rectangle onto a bottom-left PDF rectangle in points.
 */
export function worldRectToPdfRect(
  worldX: number,
  worldY: number,
  worldWidth: number,
  worldHeight: number,
  page: PdfPageMetric,
): PdfRect {
  const scaleX = page.widthPt / page.worldWidth;
  const scaleY = page.heightPt / page.worldHeight;
  const width = worldWidth * scaleX;
  const height = worldHeight * scaleY;
  const x = (worldX - page.worldX) * scaleX;
  const y = page.heightPt - (worldY - page.worldY + worldHeight) * scaleY;
  return { x, y, width, height };
}

/**
 * Returns all PDF pages whose world bounds intersect the given bounding box.
 */
export function findIntersectingPdfPages(
  bounds: BoundingBox,
  pages: readonly PdfPageMetric[],
): PdfPageMetric[] {
  const matches: PdfPageMetric[] = [];
  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (!page) continue;
    if (boundsIntersect(bounds, getPdfPageBounds(page))) {
      matches.push(page);
    }
  }
  return matches;
}

/**
 * Computes the combined world-space bounding box of all strokes and images in a note.
 * Returns `null` if the note is completely empty.
 */
export function computeContentBounds(
  strokes: readonly StrokeData[],
  images: readonly CanvasImageData[],
): BoundingBox | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < strokes.length; i += 1) {
    const s = strokes[i];
    if (!s) continue;
    if (s.bounds.minX < minX) minX = s.bounds.minX;
    if (s.bounds.minY < minY) minY = s.bounds.minY;
    if (s.bounds.maxX > maxX) maxX = s.bounds.maxX;
    if (s.bounds.maxY > maxY) maxY = s.bounds.maxY;
  }

  for (let i = 0; i < images.length; i += 1) {
    const img = images[i];
    if (!img) continue;
    if (img.x < minX) minX = img.x;
    if (img.y < minY) minY = img.y;
    if (img.x + img.width > maxX) maxX = img.x + img.width;
    if (img.y + img.height > maxY) maxY = img.y + img.height;
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return null;
  }

  return { minX, minY, maxX, maxY };
}

/**
 * Computes virtual PDF page slots for exporting a standard infinite-canvas note
 * (without an imported PDF background):
 * - `'fit'`: a single clean page fitted around all content with comfortable margins.
 * - `'a4'`: standard A4 pages (595.28 x 841.89 pt) tiling the content vertically
 *   (scaling horizontally to fit A4 width if content is wider than one A4 sheet).
 */
export function computeStandardExportPages(
  contentBounds: BoundingBox | null,
  layout: StandardPdfExportLayout,
): PdfPageMetric[] {
  if (!contentBounds) {
    return [
      {
        pageNumber: 1,
        widthPt: A4_WIDTH_PT,
        heightPt: A4_HEIGHT_PT,
        worldX: (-A4_WIDTH_PT * PDF_WORLD_SCALE) / 2,
        worldY: 0,
        worldWidth: A4_WIDTH_PT * PDF_WORLD_SCALE,
        worldHeight: A4_HEIGHT_PT * PDF_WORLD_SCALE,
      },
    ];
  }

  const paddedMinX = contentBounds.minX - STANDARD_EXPORT_MARGIN_WORLD;
  const paddedMinY = contentBounds.minY - STANDARD_EXPORT_MARGIN_WORLD;
  const paddedWidth = Math.max(
    120,
    contentBounds.maxX - contentBounds.minX + STANDARD_EXPORT_MARGIN_WORLD * 2,
  );
  const paddedHeight = Math.max(
    120,
    contentBounds.maxY - contentBounds.minY + STANDARD_EXPORT_MARGIN_WORLD * 2,
  );

  if (layout === 'fit') {
    const widthPt = Math.max(144, paddedWidth / PDF_WORLD_SCALE);
    const heightPt = Math.max(144, paddedHeight / PDF_WORLD_SCALE);
    return [
      {
        pageNumber: 1,
        widthPt,
        heightPt,
        worldX: paddedMinX,
        worldY: paddedMinY,
        worldWidth: paddedWidth,
        worldHeight: paddedHeight,
      },
    ];
  }

  // A4 multi-page: fit width cleanly to A4 (never clip wide notes), tile vertically
  const defaultA4WorldW = A4_WIDTH_PT * PDF_WORLD_SCALE;
  const pageWorldW = Math.max(defaultA4WorldW, paddedWidth);
  const pageWorldH = pageWorldW * (A4_HEIGHT_PT / A4_WIDTH_PT);
  const pageCount = Math.max(1, Math.ceil(paddedHeight / pageWorldH));
  const originX =
    paddedWidth < pageWorldW
      ? paddedMinX - (pageWorldW - paddedWidth) * 0.5
      : paddedMinX;

  const pages: PdfPageMetric[] = [];
  for (let i = 0; i < pageCount; i += 1) {
    pages.push({
      pageNumber: i + 1,
      widthPt: A4_WIDTH_PT,
      heightPt: A4_HEIGHT_PT,
      worldX: originX,
      worldY: paddedMinY + i * pageWorldH,
      worldWidth: pageWorldW,
      worldHeight: pageWorldH,
    });
  }

  return pages;
}
