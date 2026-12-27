import { describe, expect, it } from 'vitest';
import {
  BrowserLocalNoteStorage,
  createMemoryAssetStore,
  type KeyValueStore,
} from './browserStorage.ts';
import {
  createEmptyNote,
  parseNoteDocument,
  serializeNoteDocument,
} from './types.ts';

function createMemoryStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
  };
}

describe('note storage serialization, images, and CRUD', () => {
  it('round-trips a full NoteDocument including strokes and images', () => {
    const note = {
      ...createEmptyNote('Physics Lecture', {
        pattern: 'ruled-lines',
        theme: 'dark',
      }),
      strokes: [
        {
          id: 'st-1',
          tool: 'highlighter' as const,
          pointerType: 'pen' as const,
          simulatePressure: false,
          style: {
            color: '#eab308',
            size: 22,
            opacity: 0.36,
            thinning: 0.08,
            smoothing: 0.72,
            streamline: 0.58,
          },
          points: [
            { x: 10, y: 20, pressure: 0.4 },
            { x: 50, y: 22, pressure: 0.6 },
          ],
          bounds: { minX: -20, minY: -10, maxX: 80, maxY: 50 },
          createdAt: 1700000000000,
        },
        {
          id: 'st-2',
          tool: 'fountain' as const,
          pointerType: 'pen' as const,
          simulatePressure: true,
          style: {
            color: '#18181b',
            size: 5,
            opacity: 1,
            thinning: 0.65,
            smoothing: 0.72,
            streamline: 0.56,
          },
          points: [
            { x: 0, y: 0, pressure: 0.5 },
            { x: 40, y: 10, pressure: 0.5 },
          ],
          bounds: { minX: -10, minY: -10, maxX: 50, maxY: 20 },
          createdAt: 1700000000100,
        },
      ],
      images: [
        {
          id: 'img-1',
          assetFile: 'img-1.png',
          mimeType: 'image/png' as const,
          x: 100,
          y: 120,
          width: 320,
          height: 180,
          naturalWidth: 640,
          naturalHeight: 360,
          createdAt: 1700000000500,
        },
      ],
    };

    const json = serializeNoteDocument(note);
    const parsed = parseNoteDocument(json);

    expect(parsed).not.toBeNull();
    expect(parsed?.id).toBe(note.id);
    expect(parsed?.title).toBe('Physics Lecture');
    expect(parsed?.background).toEqual({
      pattern: 'ruled-lines',
      theme: 'dark',
      gridMode: 'dynamic',
      gridSize: 24,
    });
    expect(parsed?.strokes).toHaveLength(2);
    expect(parsed?.strokes[1]?.tool).toBe('fountain');
    expect(parsed?.strokes[1]?.simulatePressure).toBe(true);
    expect(parsed?.images).toHaveLength(1);
    expect(parsed?.images[0]?.assetFile).toBe('img-1.png');
    expect(parsed?.images[0]?.width).toBe(320);
  });

  it('remains backward-compatible with legacy JSON notes omitting images and simulatePressure', () => {
    const legacyJson = JSON.stringify({
      id: 'legacy-1',
      title: 'Old Note',
      createdAt: 100,
      updatedAt: 200,
      background: { pattern: 'dot-grid', theme: 'light' },
      strokes: [
        {
          id: 'legacy-st',
          tool: 'pen',
          pointerType: 'pen',
          style: { color: '#18181b', size: 4, opacity: 1, thinning: 0.55, smoothing: 0.68, streamline: 0.52 },
          points: [{ x: 1, y: 2, pressure: 0.5 }],
          bounds: { minX: -7, minY: -6, maxX: 9, maxY: 10 },
          createdAt: 100,
        },
      ],
    });

    const parsed = parseNoteDocument(legacyJson);
    expect(parsed).not.toBeNull();
    expect(parsed?.background).toEqual({
      pattern: 'dot-grid',
      theme: 'light',
      gridMode: 'dynamic',
      gridSize: 24,
    });
    expect(parsed?.images).toEqual([]);
    expect(parsed?.strokes[0]?.simulatePressure).toBe(false);
  });

  it('round-trips static gridMode and clamps custom gridSize per note', () => {
    const note = createEmptyNote('Graph Paper', {
      pattern: 'square-grid',
      theme: 'light',
      gridMode: 'static',
      gridSize: 48,
    });

    const parsed = parseNoteDocument(serializeNoteDocument(note));
    expect(parsed?.background).toEqual({
      pattern: 'square-grid',
      theme: 'light',
      gridMode: 'static',
      gridSize: 48,
    });

    const clamped = parseNoteDocument(
      JSON.stringify({
        ...note,
        background: {
          pattern: 'square-grid',
          theme: 'light',
          gridMode: 'static',
          gridSize: 999,
        },
      }),
    );
    expect(clamped?.background.gridSize).toBe(96);
  });

  it('rejects malformed JSON safely', () => {
    expect(parseNoteDocument('{bad json')).toBeNull();
    expect(parseNoteDocument('{}')).toBeNull();
  });

  it('lists, saves, loads, deletes notes and binary assets', async () => {
    const storage = new BrowserLocalNoteStorage(
      createMemoryStore(),
      createMemoryAssetStore(),
    );

    const older = {
      ...createEmptyNote('Older Note'),
      createdAt: 1000,
      updatedAt: 1000,
    };
    const newer = {
      ...createEmptyNote('Newer Note'),
      createdAt: 2000,
      updatedAt: 5000,
    };

    await storage.saveNote(older);
    await storage.saveNote(newer);

    const list = await storage.listNotes();
    expect(list.map((n) => n.title)).toEqual(['Newer Note', 'Older Note']);

    const loaded = await storage.loadNote(older.id);
    expect(loaded?.title).toBe('Older Note');

    const payload = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    await storage.saveAsset('test.png', payload);
    const loadedBytes = await storage.loadAsset('test.png');
    expect(loadedBytes).toEqual(payload);

    await storage.deleteAsset('test.png');
    expect(await storage.loadAsset('test.png')).toBeNull();

    await storage.deleteNote(newer.id);
    const afterDelete = await storage.listNotes();
    expect(afterDelete.map((n) => n.id)).toEqual([older.id]);

    // PDF binary storage round-trip
    const pdfPayload = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
    await storage.savePdf('lecture.pdf', pdfPayload);
    expect(await storage.loadPdf('lecture.pdf')).toEqual(pdfPayload);
    await storage.deletePdf('lecture.pdf');
    expect(await storage.loadPdf('lecture.pdf')).toBeNull();
  });

  it('round-trips notes with PDF metadata while keeping legacy notes without PDF compatible', () => {
    const pdfNote = {
      ...createEmptyNote('Algebra PDF'),
      pdf: {
        pdfFile: 'alg-1.pdf',
        originalName: 'Algebra.pdf',
        pageCount: 1,
        pageGap: 32,
        pages: [
          {
            pageNumber: 1,
            widthPt: 595.28,
            heightPt: 841.89,
            worldX: -396.85,
            worldY: 0,
            worldWidth: 793.71,
            worldHeight: 1122.52,
          },
        ],
      },
    };

    const parsed = parseNoteDocument(serializeNoteDocument(pdfNote));
    expect(parsed?.pdf?.pdfFile).toBe('alg-1.pdf');
    expect(parsed?.pdf?.originalName).toBe('Algebra.pdf');
    expect(parsed?.pdf?.pages).toHaveLength(1);

    const legacyParsed = parseNoteDocument(
      serializeNoteDocument(createEmptyNote('Plain Note')),
    );
    expect(legacyParsed?.pdf).toBeUndefined();
  });
});
