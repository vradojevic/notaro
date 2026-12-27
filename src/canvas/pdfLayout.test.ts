import { describe, expect, it } from 'vitest';
import {
  A4_HEIGHT_PT,
  A4_WIDTH_PT,
  DEFAULT_PDF_PAGE_GAP,
  PDF_WORLD_SCALE,
  computeContentBounds,
  computePdfPageMetrics,
  computeStandardExportPages,
  findIntersectingPdfPages,
  getVisiblePdfPages,
  worldPointToPdfPoint,
  worldRectToPdfRect,
} from './pdfLayout.ts';
import type { StrokeData } from './types.ts';

describe('PDF world-space layout, viewport culling, and coordinate mapping', () => {
  it('stacks PDF pages vertically centered on X=0 with exact world scale and gap', () => {
    const pages = computePdfPageMetrics(
      [
        { widthPt: 600, heightPt: 800 },
        { widthPt: 300, heightPt: 400 },
      ],
      DEFAULT_PDF_PAGE_GAP,
    );

    expect(pages).toHaveLength(2);
    const p1 = pages[0]!;
    const p2 = pages[1]!;

    expect(p1.pageNumber).toBe(1);
    expect(p1.worldWidth).toBeCloseTo(600 * PDF_WORLD_SCALE, 4);
    expect(p1.worldHeight).toBeCloseTo(800 * PDF_WORLD_SCALE, 4);
    expect(p1.worldX).toBeCloseTo(-p1.worldWidth / 2, 4);
    expect(p1.worldY).toBe(0);

    expect(p2.pageNumber).toBe(2);
    expect(p2.worldY).toBeCloseTo(p1.worldHeight + DEFAULT_PDF_PAGE_GAP, 4);
    expect(p2.worldX).toBeCloseTo(-p2.worldWidth / 2, 4);
  });

  it('culls off-screen pages while prefetching immediate neighbors for large PDFs', () => {
    const raw100 = Array.from({ length: 100 }, () => ({
      widthPt: 600,
      heightPt: 800,
    }));
    const pages = computePdfPageMetrics(raw100, 32);

    // Viewport squarely over page 50 (index 49)
    const target = pages[49]!;
    const visible = getVisiblePdfPages(
      pages,
      {
        minX: target.worldX + 10,
        minY: target.worldY + 50,
        maxX: target.worldX + target.worldWidth - 10,
        maxY: target.worldY + 300,
      },
      1,
    );

    expect(visible.map((p) => p.pageNumber)).toEqual([49, 50, 51]);
  });

  it('maps world points and rectangles accurately into bottom-left PDF point coordinates', () => {
    const [page] = computePdfPageMetrics([{ widthPt: 600, heightPt: 800 }]);
    expect(page).toBeDefined();

    // Top-left of world page -> (0, 800) in PDF points
    const topLeft = worldPointToPdfPoint(
      { x: page!.worldX, y: page!.worldY },
      page!,
    );
    expect(topLeft.x).toBeCloseTo(0, 4);
    expect(topLeft.y).toBeCloseTo(800, 4);

    // Bottom-right of world page -> (600, 0) in PDF points
    const bottomRight = worldPointToPdfPoint(
      { x: page!.worldX + page!.worldWidth, y: page!.worldY + page!.worldHeight },
      page!,
    );
    expect(bottomRight.x).toBeCloseTo(600, 4);
    expect(bottomRight.y).toBeCloseTo(0, 4);

    // Rectangle covering top-left quarter of page
    const pdfRect = worldRectToPdfRect(
      page!.worldX,
      page!.worldY,
      page!.worldWidth / 2,
      page!.worldHeight / 4,
      page!,
    );
    expect(pdfRect.x).toBeCloseTo(0, 4);
    expect(pdfRect.width).toBeCloseTo(300, 4);
    expect(pdfRect.height).toBeCloseTo(200, 4);
    expect(pdfRect.y).toBeCloseTo(600, 4);
  });

  it('finds all PDF pages intersecting a stroke bounding box', () => {
    const pages = computePdfPageMetrics(
      [
        { widthPt: 600, heightPt: 800 },
        { widthPt: 600, heightPt: 800 },
        { widthPt: 600, heightPt: 800 },
      ],
      32,
    );
    const p1 = pages[0]!;
    const p2 = pages[1]!;

    const spanningBounds = {
      minX: -10,
      minY: p1.worldY + p1.worldHeight - 20,
      maxX: 20,
      maxY: p2.worldY + 40,
    };

    const hit = findIntersectingPdfPages(spanningBounds, pages);
    expect(hit.map((p) => p.pageNumber)).toEqual([1, 2]);
  });

  it('computes fitted and multi-page A4 layouts for standard non-PDF notes', () => {
    const tallStroke: StrokeData = {
      id: 'st-tall',
      tool: 'pen',
      pointerType: 'pen',
      simulatePressure: false,
      style: {
        color: '#1c1917',
        size: 4,
        opacity: 1,
        thinning: 0.5,
        smoothing: 0.08,
        streamline: 0,
      },
      points: [
        { x: 0, y: 0, pressure: 0.5 },
        { x: 300, y: 2400, pressure: 0.5 },
      ],
      bounds: { minX: -10, minY: -10, maxX: 310, maxY: 2410 },
      createdAt: 1000,
    };

    const bounds = computeContentBounds([tallStroke], []);
    expect(bounds).toEqual({ minX: -10, minY: -10, maxX: 310, maxY: 2410 });

    const fitPages = computeStandardExportPages(bounds, 'fit');
    expect(fitPages).toHaveLength(1);
    expect(fitPages[0]!.worldHeight).toBeGreaterThan(2400);

    const a4Pages = computeStandardExportPages(bounds, 'a4');
    expect(a4Pages.length).toBeGreaterThanOrEqual(3);
    expect(a4Pages[0]!.widthPt).toBeCloseTo(A4_WIDTH_PT, 2);
    expect(a4Pages[0]!.heightPt).toBeCloseTo(A4_HEIGHT_PT, 2);
  });
});
