import {
  GlobalWorkerOptions,
  getDocument,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  DEFAULT_PDF_PAGE_GAP,
  PDF_WORLD_SCALE,
  computePdfPageMetrics,
  type RawPdfPageSize,
} from './pdfLayout.ts';
import type { PdfPageMetric } from './types.ts';

// Strictly local bundled worker asset (zero CDN dependencies, works offline in Tauri WebView2)
GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MAX_CACHED_PAGES = 14;
const MAX_RENDER_PIXEL_DIM = 2400;
const MIN_RENDER_SCALE = 0.75;
const MAX_RENDER_SCALE = 3.0;

interface CachedPdfPage {
  readonly pageNumber: number;
  readonly canvas: HTMLCanvasElement;
  readonly renderedScale: number;
  lastUsedTick: number;
}

/**
 * Inspects a local PDF byte buffer offline and returns world-space page metrics
 * for every page (respecting embedded PDF page rotation).
 */
export async function inspectPdfBytes(
  bytes: Uint8Array,
  pageGap: number = DEFAULT_PDF_PAGE_GAP,
): Promise<PdfPageMetric[]> {
  const loadingTask = getDocument({
    data: bytes.slice(),
    isEvalSupported: false,
    useSystemFonts: true,
  });
  const doc = await loadingTask.promise;

  try {
    const rawPages: RawPdfPageSize[] = [];
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale: 1 });
      rawPages.push({
        widthPt: viewport.width,
        heightPt: viewport.height,
      });
      page.cleanup();
    }
    return computePdfPageMetrics(rawPages, pageGap);
  } finally {
    await doc.destroy();
  }
}

export interface PdfRenderLookup {
  readonly getPageCanvas: (
    pageNumber: number,
    worldWidth: number,
    worldHeight: number,
    desiredZoom: number,
    dpr: number,
  ) => HTMLCanvasElement | null;
  readonly isMissing: boolean;
}

/**
 * LRU viewport-culled PDF page renderer backed by a single active PDFDocumentProxy.
 * Renders only pages requested by the visible viewport (plus neighbor prefetch),
 * caps cached pages to keep 50-100+ page textbooks fast and low-memory, and triggers
 * `onPageReady` asynchronously as bitmaps finish rasterizing.
 */
export class PdfPageCache implements PdfRenderLookup {
  private doc: PDFDocumentProxy | null = null;
  private disposed = false;
  private missing = false;
  private tick = 0;
  private readonly cache = new Map<number, CachedPdfPage>();
  private readonly inFlightScale = new Map<number, number>();
  private readonly activeTasks = new Map<number, RenderTask>();
  private readonly onPageReady: () => void;

  constructor(onPageReady: () => void) {
    this.onPageReady = onPageReady;
  }

  get isMissing(): boolean {
    return this.missing;
  }

  markMissing(): void {
    this.missing = true;
    this.onPageReady();
  }

  async load(bytes: Uint8Array): Promise<void> {
    this.missing = false;
    const loadingTask = getDocument({
      data: bytes.slice(),
      isEvalSupported: false,
      useSystemFonts: true,
    });
    const doc = await loadingTask.promise;
    if (this.disposed) {
      await doc.destroy();
      return;
    }
    this.doc = doc;
    this.onPageReady();
  }

  getPageCanvas(
    pageNumber: number,
    worldWidth: number,
    worldHeight: number,
    desiredZoom: number,
    dpr: number,
  ): HTMLCanvasElement | null {
    if (this.disposed || this.missing) {
      return null;
    }

    this.tick += 1;
    const targetScale = this.computeTargetScale(
      worldWidth,
      worldHeight,
      desiredZoom,
      dpr,
    );

    const existing = this.cache.get(pageNumber);
    if (existing) {
      existing.lastUsedTick = this.tick;
      const ratio = targetScale / existing.renderedScale;
      if (ratio <= 1.35 && ratio >= 0.55) {
        return existing.canvas;
      }
      // Keep displaying the previous crisp bitmap while sharpening in background
      this.enqueueRender(pageNumber, targetScale);
      return existing.canvas;
    }

    this.enqueueRender(pageNumber, targetScale);
    return null;
  }

  private computeTargetScale(
    worldWidth: number,
    worldHeight: number,
    desiredZoom: number,
    dpr: number,
  ): number {
    // Target PDF.js viewport scale relative to 72pt base
    const rawScale = Math.max(
      MIN_RENDER_SCALE,
      Math.min(MAX_RENDER_SCALE, desiredZoom * Math.min(dpr, 2) * PDF_WORLD_SCALE),
    );
    const maxPt = Math.max(1, Math.max(worldWidth, worldHeight) / PDF_WORLD_SCALE);
    const maxAllowedScale = MAX_RENDER_PIXEL_DIM / maxPt;
    return Math.max(MIN_RENDER_SCALE, Math.min(rawScale, maxAllowedScale));
  }

  private enqueueRender(pageNumber: number, scale: number): void {
    if (this.disposed || !this.doc) {
      return;
    }
    const pendingScale = this.inFlightScale.get(pageNumber);
    if (pendingScale !== undefined && Math.abs(pendingScale - scale) < 0.15) {
      return;
    }

    const existingTask = this.activeTasks.get(pageNumber);
    if (existingTask) {
      try {
        existingTask.cancel();
      } catch {
        // Ignore cancel race
      }
      this.activeTasks.delete(pageNumber);
    }

    this.inFlightScale.set(pageNumber, scale);
    void this.renderPageAsync(pageNumber, scale);
  }

  private async renderPageAsync(pageNumber: number, scale: number): Promise<void> {
    const doc = this.doc;
    if (!doc || this.disposed) {
      return;
    }

    try {
      const page = await doc.getPage(pageNumber);
      if (this.disposed || this.doc !== doc) {
        page.cleanup();
        return;
      }

      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        page.cleanup();
        return;
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const renderTask = page.render({
        canvasContext: ctx,
        viewport,
      });
      this.activeTasks.set(pageNumber, renderTask);

      await renderTask.promise;
      page.cleanup();

      if (this.disposed || this.doc !== doc) {
        return;
      }

      this.activeTasks.delete(pageNumber);
      this.inFlightScale.delete(pageNumber);

      this.tick += 1;
      this.cache.set(pageNumber, {
        pageNumber,
        canvas,
        renderedScale: scale,
        lastUsedTick: this.tick,
      });
      this.evictIfNeeded();
      this.onPageReady();
    } catch {
      // Cancelled render tasks or transient failures are safely ignored
      if (this.inFlightScale.get(pageNumber) === scale) {
        this.inFlightScale.delete(pageNumber);
      }
      this.activeTasks.delete(pageNumber);
    }
  }

  private evictIfNeeded(): void {
    while (this.cache.size > MAX_CACHED_PAGES) {
      let oldestKey: number | null = null;
      let oldestTick = Infinity;
      for (const [key, entry] of this.cache.entries()) {
        if (entry.lastUsedTick < oldestTick) {
          oldestTick = entry.lastUsedTick;
          oldestKey = key;
        }
      }
      if (oldestKey === null) {
        break;
      }
      const evicted = this.cache.get(oldestKey);
      if (evicted) {
        // Release GPU backing store eagerly
        evicted.canvas.width = 0;
        evicted.canvas.height = 0;
      }
      this.cache.delete(oldestKey);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const task of this.activeTasks.values()) {
      try {
        task.cancel();
      } catch {
        // Ignore
      }
    }
    this.activeTasks.clear();
    this.inFlightScale.clear();
    for (const entry of this.cache.values()) {
      entry.canvas.width = 0;
      entry.canvas.height = 0;
    }
    this.cache.clear();

    const doc = this.doc;
    this.doc = null;
    if (doc) {
      void doc.destroy();
    }
  }
}
