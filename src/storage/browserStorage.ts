import {
  parseNoteDocument,
  serializeNoteDocument,
  sortNoteSummaries,
  toNoteSummary,
  type NoteDocument,
  type NoteStorage,
  type NoteSummary,
} from './types.ts';

const STORAGE_PREFIX = 'notaro:note:';

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(index: number): string | null;
}

/**
 * Browser localStorage fallback used when running via `npm run dev` outside Tauri.
 * Persists the exact same NoteDocument JSON structure for seamless browser testing.
 */
export class BrowserLocalNoteStorage implements NoteStorage {
  readonly kind = 'browser-local' as const;
  readonly locationLabel = 'Browser Storage';
  private readonly store: KeyValueStore;

  constructor(store: KeyValueStore = window.localStorage) {
    this.store = store;
  }

  async listNotes(): Promise<NoteSummary[]> {
    const summaries: NoteSummary[] = [];

    for (let i = 0; i < this.store.length; i += 1) {
      const k = this.store.key(i);
      if (!k || !k.startsWith(STORAGE_PREFIX)) {
        continue;
      }
      const raw = this.store.getItem(k);
      if (!raw) continue;
      const note = parseNoteDocument(raw);
      if (note) {
        summaries.push(toNoteSummary(note));
      }
    }

    return sortNoteSummaries(summaries);
  }

  async loadNote(id: string): Promise<NoteDocument | null> {
    const raw = this.store.getItem(`${STORAGE_PREFIX}${id}`);
    if (!raw) {
      return null;
    }
    return parseNoteDocument(raw);
  }

  async saveNote(note: NoteDocument): Promise<void> {
    this.store.setItem(`${STORAGE_PREFIX}${note.id}`, serializeNoteDocument(note));
  }

  async deleteNote(id: string): Promise<void> {
    this.store.removeItem(`${STORAGE_PREFIX}${id}`);
  }
}
