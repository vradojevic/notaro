import { describe, expect, it } from 'vitest';
import {
  BrowserLocalNoteStorage,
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

describe('note storage serialization and CRUD', () => {
  it('round-trips a full NoteDocument through JSON serialization', () => {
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
          style: {
            color: '#eab308',
            size: 22,
            opacity: 0.36,
            thinning: 0.12,
            smoothing: 0.6,
            streamline: 0.45,
          },
          points: [
            { x: 10, y: 20, pressure: 0.4 },
            { x: 50, y: 22, pressure: 0.6 },
          ],
          bounds: { minX: -20, minY: -10, maxX: 80, maxY: 50 },
          createdAt: 1700000000000,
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
    });
    expect(parsed?.strokes).toHaveLength(1);
    expect(parsed?.strokes[0]?.tool).toBe('highlighter');
    expect(parsed?.strokes[0]?.points).toHaveLength(2);
  });

  it('rejects malformed JSON safely', () => {
    expect(parseNoteDocument('{bad json')).toBeNull();
    expect(parseNoteDocument('{}')).toBeNull();
  });

  it('lists, saves, loads, and deletes notes sorted by updatedAt descending', async () => {
    const storage = new BrowserLocalNoteStorage(createMemoryStore());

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

    await storage.deleteNote(newer.id);
    const afterDelete = await storage.listNotes();
    expect(afterDelete.map((n) => n.id)).toEqual([older.id]);
  });
});
