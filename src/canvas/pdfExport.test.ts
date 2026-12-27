import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { exportNoteToPdfBytes, type PdfExportAssetLoader } from './pdfExport.ts';
import { A4_HEIGHT_PT, A4_WIDTH_PT, computePdfPageMetrics } from './pdfLayout.ts';
import { createEmptyNote, type NoteDocument } from '../storage/types.ts';

function createSampleNote(extra?: Partial<NoteDocument>): NoteDocument {
  return {
    ...createEmptyNote('Calculus Notes', {
      pattern: 'square-grid',
      theme: 'light',
      gridMode: 'static',
      gridSize: 24,
    }),
    strokes: [
      {
        id: 'hl-1',
        tool: 'highlighter',
        pointerType: 'pen',
        simulatePressure: false,
        style: {
          color: '#eab308',
          size: 20,
          opacity: 0.36,
          thinning: 0.08,
          smoothing: 0.08,
          streamline: 0,
        },
        points: [
          { x: -120, y: 80, pressure: 0.5 },
          { x: 120, y: 80, pressure: 0.5 },
        ],
        bounds: { minX: -140, minY: 60, maxX: 140, maxY: 100 },
        createdAt: 1000,
      },
      {
        id: 'pen-1',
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
          { x: -100, y: 120, pressure: 0.4 },
          { x: 0, y: 160, pressure: 0.7 },
          { x: 110, y: 130, pressure: 0.5 },
        ],
        bounds: { minX: -110, minY: 110, maxX: 120, maxY: 170 },
        createdAt: 1001,
      },
      {
        id: 'fp-1',
        tool: 'fountain',
        pointerType: 'pen',
        simulatePressure: false,
        style: {
          color: '#1d4ed8',
          size: 6,
          opacity: 1,
          thinning: 0.35,
          smoothing: 0.25,
          streamline: 0.04,
        },
        points: [
          { x: -80, y: 200, pressure: 0.5 },
          { x: 40, y: 250, pressure: 0.6 },
        ],
        bounds: { minX: -95, minY: 185, maxX: 55, maxY: 265 },
        createdAt: 1002,
      },
    ],
    ...extra,
  };
}

const EMPTY_ASSETS: PdfExportAssetLoader = {
  loadAsset: async () => null,
  loadPdf: async () => null,
};

describe('offline PDF export (pdf-lib)', () => {
  it('overlays annotations onto an existing local PDF preserving exact page count and dimensions', async () => {
    const sourceDoc = await PDFDocument.create();
    sourceDoc.addPage([612, 792]); // US Letter
    sourceDoc.addPage([595, 842]); // A4
    const sourceBytes = await sourceDoc.save();

    const pages = computePdfPageMetrics([
      { widthPt: 612, heightPt: 792 },
      { widthPt: 595, heightPt: 842 },
    ]);

    const note = createSampleNote({
      pdf: {
        pdfFile: 'lecture.pdf',
        originalName: 'Lecture.pdf',
        pageCount: 2,
        pageGap: 32,
        pages,
      },
    });

    const exportedBytes = await exportNoteToPdfBytes(note, {
      loadAsset: async () => null,
      loadPdf: async (file) => (file === 'lecture.pdf' ? sourceBytes : null),
    });

    expect(exportedBytes.byteLength).toBeGreaterThan(sourceBytes.byteLength);

    const parsed = await PDFDocument.load(exportedBytes);
    expect(parsed.getPageCount()).toBe(2);
    expect(parsed.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    expect(parsed.getPage(1).getSize()).toEqual({ width: 595, height: 842 });
  });

  it('exports standard notes cleanly in both Fit-to-Content and A4 Multi-page modes with optional grid', async () => {
    const note = createSampleNote();

    const fitWithGrid = await exportNoteToPdfBytes(note, EMPTY_ASSETS, {
      layout: 'fit',
      includeBackground: true,
    });
    const fitNoGrid = await exportNoteToPdfBytes(note, EMPTY_ASSETS, {
      layout: 'fit',
      includeBackground: false,
    });
    expect(fitWithGrid.byteLength).toBeGreaterThan(fitNoGrid.byteLength);

    const parsedFit = await PDFDocument.load(fitWithGrid);
    expect(parsedFit.getPageCount()).toBe(1);

    const a4Bytes = await exportNoteToPdfBytes(note, EMPTY_ASSETS, {
      layout: 'a4',
      includeBackground: false,
    });
    const parsedA4 = await PDFDocument.load(a4Bytes);
    expect(parsedA4.getPageCount()).toBe(1);
    expect(parsedA4.getPage(0).getWidth()).toBeCloseTo(A4_WIDTH_PT, 1);
    expect(parsedA4.getPage(0).getHeight()).toBeCloseTo(A4_HEIGHT_PT, 1);
  });

  it('falls back safely without throwing if a referenced imported PDF file is missing', async () => {
    const pages = computePdfPageMetrics([{ widthPt: 600, heightPt: 800 }]);
    const note = createSampleNote({
      pdf: {
        pdfFile: 'deleted-file.pdf',
        originalName: 'Deleted.pdf',
        pageCount: 1,
        pageGap: 32,
        pages,
      },
    });

    const exportedBytes = await exportNoteToPdfBytes(note, EMPTY_ASSETS, {
      layout: 'fit',
      includeBackground: false,
    });
    const parsed = await PDFDocument.load(exportedBytes);
    expect(parsed.getPageCount()).toBe(1);
  });
});
