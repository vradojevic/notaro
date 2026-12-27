import {
  PDFDocument,
  clip,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  type PDFImage,
  type PDFPage,
  type RGB,
} from 'pdf-lib';
import {
  computeContentBounds,
  computeStandardExportPages,
  findIntersectingPdfPages,
  worldRectToPdfRect,
  type StandardPdfExportLayout,
} from './pdfLayout.ts';
import { DEFAULT_GRID_SIZE } from './renderer.ts';
import { buildStrokeSvgPath, resolveInkDisplayColor } from './stroke.ts';
import type {
  CanvasImageData,
  NoteBackground,
  PaperTheme,
  PdfPageMetric,
  StrokeData,
} from './types.ts';
import type { NoteDocument } from '../storage/types.ts';

export interface PdfExportOptions {
  readonly layout: StandardPdfExportLayout;
  readonly includeBackground: boolean;
}

export interface PdfExportAssetLoader {
  loadAsset: (assetFile: string) => Promise<Uint8Array | null>;
  loadPdf: (pdfFile: string) => Promise<Uint8Array | null>;
}

function parseHexToPdfRgb(hex: string): RGB {
  const cleaned = hex.trim().replace(/^#/, '');
  let r = 28;
  let g = 25;
  let b = 23;
  if (/^[0-9a-f]{3}$/i.test(cleaned)) {
    r = Number.parseInt(`${cleaned[0]}${cleaned[0]}`, 16);
    g = Number.parseInt(`${cleaned[1]}${cleaned[1]}`, 16);
    b = Number.parseInt(`${cleaned[2]}${cleaned[2]}`, 16);
  } else if (/^[0-9a-f]{6}$/i.test(cleaned)) {
    r = Number.parseInt(cleaned.slice(0, 2), 16);
    g = Number.parseInt(cleaned.slice(2, 4), 16);
    b = Number.parseInt(cleaned.slice(4, 6), 16);
  }
  return rgb(r / 255, g / 255, b / 255);
}

/**
 * Converts a WebP byte array into PNG bytes via an offscreen browser canvas so
 * `pdf-lib` (which natively embeds PNG and JPEG) can embed WebP images offline.
 */
async function convertWebpBytesToPng(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') {
    return null;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'image/webp' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode WebP image'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, img.naturalWidth);
    canvas.height = Math.max(1, img.naturalHeight);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/png'),
    );
    if (!pngBlob) return null;
    return new Uint8Array(await pngBlob.arrayBuffer());
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function embedNoteImage(
  pdfDoc: PDFDocument,
  image: CanvasImageData,
  rawBytes: Uint8Array,
): Promise<PDFImage | null> {
  try {
    if (image.mimeType === 'image/png') {
      return await pdfDoc.embedPng(rawBytes);
    }
    if (image.mimeType === 'image/jpeg') {
      return await pdfDoc.embedJpg(rawBytes);
    }
    const pngBytes = await convertWebpBytesToPng(rawBytes);
    if (pngBytes) {
      return await pdfDoc.embedPng(pngBytes);
    }
    return null;
  } catch {
    return null;
  }
}

function drawStandardPageBackground(
  pdfPage: PDFPage,
  pageMetric: PdfPageMetric,
  background: NoteBackground,
): void {
  const isDark = background.theme === 'dark';
  const paperRgb = isDark ? rgb(14 / 255, 14 / 255, 16 / 255) : rgb(252 / 255, 251 / 255, 248 / 255);
  pdfPage.drawRectangle({
    x: 0,
    y: 0,
    width: pageMetric.widthPt,
    height: pageMetric.heightPt,
    color: paperRgb,
  });

  if (background.pattern === 'blank') {
    return;
  }

  const spacingWorld = Math.max(16, Math.min(96, background.gridSize ?? DEFAULT_GRID_SIZE));
  const scaleX = pageMetric.widthPt / pageMetric.worldWidth;
  const scaleY = pageMetric.heightPt / pageMetric.worldHeight;
  const lineRgb = isDark ? rgb(1, 1, 1) : rgb(28 / 255, 25 / 255, 23 / 255);

  const startIdxX = Math.floor(pageMetric.worldX / spacingWorld);
  const endIdxX = Math.ceil((pageMetric.worldX + pageMetric.worldWidth) / spacingWorld);
  const startIdxY = Math.floor(pageMetric.worldY / spacingWorld);
  const endIdxY = Math.ceil((pageMetric.worldY + pageMetric.worldHeight) / spacingWorld);

  if (background.pattern === 'ruled-lines') {
    for (let iy = startIdxY; iy <= endIdxY; iy += 1) {
      const wy = iy * spacingWorld;
      const py = pageMetric.heightPt - (wy - pageMetric.worldY) * scaleY;
      if (py < 0 || py > pageMetric.heightPt) continue;
      pdfPage.drawLine({
        start: { x: 0, y: py },
        end: { x: pageMetric.widthPt, y: py },
        thickness: 0.5,
        color: lineRgb,
        opacity: 0.14,
      });
    }
    return;
  }

  if (background.pattern === 'square-grid') {
    for (let ix = startIdxX; ix <= endIdxX; ix += 1) {
      const wx = ix * spacingWorld;
      const px = (wx - pageMetric.worldX) * scaleX;
      if (px < 0 || px > pageMetric.widthPt) continue;
      const isMajor = ix % 5 === 0;
      pdfPage.drawLine({
        start: { x: px, y: 0 },
        end: { x: px, y: pageMetric.heightPt },
        thickness: isMajor ? 0.65 : 0.4,
        color: lineRgb,
        opacity: isMajor ? 0.15 : 0.08,
      });
    }
    for (let iy = startIdxY; iy <= endIdxY; iy += 1) {
      const wy = iy * spacingWorld;
      const py = pageMetric.heightPt - (wy - pageMetric.worldY) * scaleY;
      if (py < 0 || py > pageMetric.heightPt) continue;
      const isMajor = iy % 5 === 0;
      pdfPage.drawLine({
        start: { x: 0, y: py },
        end: { x: pageMetric.widthPt, y: py },
        thickness: isMajor ? 0.65 : 0.4,
        color: lineRgb,
        opacity: isMajor ? 0.15 : 0.08,
      });
    }
    return;
  }

  // Dot grid
  const dotRadius = Math.max(0.65, Math.min(1.2, spacingWorld * scaleX * 0.036));
  for (let ix = startIdxX; ix <= endIdxX; ix += 1) {
    const px = (ix * spacingWorld - pageMetric.worldX) * scaleX;
    if (px < 0 || px > pageMetric.widthPt) continue;
    for (let iy = startIdxY; iy <= endIdxY; iy += 1) {
      const py = pageMetric.heightPt - (iy * spacingWorld - pageMetric.worldY) * scaleY;
      if (py < 0 || py > pageMetric.heightPt) continue;
      pdfPage.drawCircle({
        x: px,
        y: py,
        size: dotRadius,
        color: lineRgb,
        opacity: 0.25,
      });
    }
  }
}

function drawStrokeOntoPdfPage(
  pdfPage: PDFPage,
  stroke: StrokeData,
  pageMetric: PdfPageMetric,
  effectiveTheme: PaperTheme,
): void {
  const localPoints = stroke.points.map((pt) => ({
    x: pt.x - pageMetric.worldX,
    y: pt.y - pageMetric.worldY,
    pressure: pt.pressure,
  }));

  const svgPath = buildStrokeSvgPath(
    localPoints,
    stroke.pointerType,
    stroke.style,
    true,
    stroke.simulatePressure,
    stroke.tool,
  );
  if (!svgPath) {
    return;
  }

  const scale = pageMetric.widthPt / pageMetric.worldWidth;
  const displayHex = resolveInkDisplayColor(stroke.style.color, effectiveTheme);
  const color = parseHexToPdfRgb(displayHex);
  const opacity =
    stroke.tool === 'highlighter'
      ? Math.max(0.05, Math.min(1, stroke.style.opacity))
      : 1;

  pdfPage.drawSvgPath(svgPath, {
    x: 0,
    y: pageMetric.heightPt,
    scale,
    color,
    opacity,
  });
}

/**
 * Exports any Notaro note completely offline to a crisp vector PDF byte array:
 * - For PDF-backed notes (when the imported PDF exists in storage): loads the
 *   original PDF via `pdf-lib` so original text & vector diagrams stay 100% sharp
 *   for printing, then overlays images, highlighters, and strokes in exact alignment.
 * - For standard notes (or if an imported PDF file is missing): creates clean pages
 *   (`fit` to content or `a4` multi-page) with optional vector paper grid & theme.
 */
export async function exportNoteToPdfBytes(
  note: NoteDocument,
  assets: PdfExportAssetLoader,
  options: PdfExportOptions = { layout: 'fit', includeBackground: true },
): Promise<Uint8Array> {
  const originalPdfBytes = note.pdf
    ? await assets.loadPdf(note.pdf.pdfFile)
    : null;

  let pdfDoc: PDFDocument;
  let pageMetrics: readonly PdfPageMetric[];
  let effectiveInkTheme: PaperTheme;
  let drawBackgroundGrid: boolean;

  if (note.pdf && originalPdfBytes) {
    pdfDoc = await PDFDocument.load(originalPdfBytes);
    const pdfPages = pdfDoc.getPages();
    pageMetrics = note.pdf.pages.slice(0, pdfPages.length);
    // PDF pages themselves are white paper so ink maps for crisp print readability
    effectiveInkTheme = 'light';
    drawBackgroundGrid = false;
  } else {
    pdfDoc = await PDFDocument.create();
    const contentBounds = computeContentBounds(note.strokes, note.images);
    pageMetrics = computeStandardExportPages(contentBounds, options.layout);
    for (let i = 0; i < pageMetrics.length; i += 1) {
      const m = pageMetrics[i]!;
      pdfDoc.addPage([m.widthPt, m.heightPt]);
    }
    effectiveInkTheme = options.includeBackground
      ? note.background.theme
      : 'light';
    drawBackgroundGrid = options.includeBackground;
  }

  // Pre-embed each referenced canvas image once across all pages
  const embeddedImages = new Map<string, PDFImage>();
  for (let i = 0; i < note.images.length; i += 1) {
    const img = note.images[i];
    if (!img || embeddedImages.has(img.assetFile)) continue;
    const raw = await assets.loadAsset(img.assetFile);
    if (!raw) continue;
    const embedded = await embedNoteImage(pdfDoc, img, raw);
    if (embedded) {
      embeddedImages.set(img.assetFile, embedded);
    }
  }

  const pdfPages = pdfDoc.getPages();

  // Group images and strokes by intersecting page(s)
  const imagesByPage = new Map<number, CanvasImageData[]>();
  const strokesByPage = new Map<number, StrokeData[]>();

  for (let i = 0; i < note.images.length; i += 1) {
    const img = note.images[i];
    if (!img) continue;
    const targets = findIntersectingPdfPages(
      {
        minX: img.x,
        minY: img.y,
        maxX: img.x + img.width,
        maxY: img.y + img.height,
      },
      pageMetrics,
    );
    for (const p of targets) {
      const list = imagesByPage.get(p.pageNumber) ?? [];
      list.push(img);
      imagesByPage.set(p.pageNumber, list);
    }
  }

  for (let i = 0; i < note.strokes.length; i += 1) {
    const stroke = note.strokes[i];
    if (!stroke) continue;
    const targets = findIntersectingPdfPages(stroke.bounds, pageMetrics);
    for (const p of targets) {
      const list = strokesByPage.get(p.pageNumber) ?? [];
      list.push(stroke);
      strokesByPage.set(p.pageNumber, list);
    }
  }

  // Render each page in strict layer order: background -> images -> highlighters -> opaque ink
  for (let i = 0; i < pageMetrics.length; i += 1) {
    const metric = pageMetrics[i];
    const pdfPage = pdfPages[i];
    if (!metric || !pdfPage) continue;

    if (drawBackgroundGrid) {
      drawStandardPageBackground(pdfPage, metric, note.background);
    }

    const pageImages = imagesByPage.get(metric.pageNumber) ?? [];
    const pageStrokes = strokesByPage.get(metric.pageNumber) ?? [];

    if (pageImages.length === 0 && pageStrokes.length === 0) {
      continue;
    }

    // Clip overlays cleanly to the page rectangle so cross-page strokes never bleed
    pdfPage.pushOperators(
      pushGraphicsState(),
      rectangle(0, 0, metric.widthPt, metric.heightPt),
      clip(),
      endPath(),
    );

    for (let j = 0; j < pageImages.length; j += 1) {
      const img = pageImages[j];
      if (!img) continue;
      const embedded = embeddedImages.get(img.assetFile);
      if (!embedded) continue;
      const rect = worldRectToPdfRect(
        img.x,
        img.y,
        img.width,
        img.height,
        metric,
      );
      pdfPage.drawImage(embedded, {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      });
    }

    // Pass 1: Highlighters beneath opaque ink
    for (let j = 0; j < pageStrokes.length; j += 1) {
      const stroke = pageStrokes[j];
      if (!stroke || stroke.tool !== 'highlighter') continue;
      drawStrokeOntoPdfPage(pdfPage, stroke, metric, effectiveInkTheme);
    }

    // Pass 2: Pen, Fountain Pen, and finalized shapes on top
    for (let j = 0; j < pageStrokes.length; j += 1) {
      const stroke = pageStrokes[j];
      if (!stroke || stroke.tool === 'highlighter') continue;
      drawStrokeOntoPdfPage(pdfPage, stroke, metric, effectiveInkTheme);
    }

    pdfPage.pushOperators(popGraphicsState());
  }

  return pdfDoc.save();
}
