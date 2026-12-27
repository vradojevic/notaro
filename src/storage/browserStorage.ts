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
const ASSET_DB_NAME = 'notaro-assets';
const ASSET_STORE_NAME = 'blobs';

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(index: number): string | null;
}

export interface BinaryAssetStore {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}

function createIndexedDbAssetStore(): BinaryAssetStore {
  let dbPromise: Promise<IDBDatabase> | null = null;

  const openDb = (): Promise<IDBDatabase> => {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(ASSET_DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(ASSET_STORE_NAME)) {
            db.createObjectStore(ASSET_STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
      });
    }
    return dbPromise;
  };

  return {
    async put(key: string, bytes: Uint8Array): Promise<void> {
      const db = await openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(ASSET_STORE_NAME, 'readwrite');
        tx.objectStore(ASSET_STORE_NAME).put(bytes, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB put failed'));
      });
    },
    async get(key: string): Promise<Uint8Array | null> {
      const db = await openDb();
      return new Promise<Uint8Array | null>((resolve, reject) => {
        const tx = db.transaction(ASSET_STORE_NAME, 'readonly');
        const req = tx.objectStore(ASSET_STORE_NAME).get(key);
        req.onsuccess = () => {
          const result: unknown = req.result;
          if (result instanceof Uint8Array) {
            resolve(result);
          } else if (result instanceof ArrayBuffer) {
            resolve(new Uint8Array(result));
          } else {
            resolve(null);
          }
        };
        req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
      });
    },
    async delete(key: string): Promise<void> {
      const db = await openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(ASSET_STORE_NAME, 'readwrite');
        tx.objectStore(ASSET_STORE_NAME).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
      });
    },
  };
}

export function createMemoryAssetStore(): BinaryAssetStore {
  const map = new Map<string, Uint8Array>();
  return {
    async put(key: string, bytes: Uint8Array): Promise<void> {
      map.set(key, bytes.slice());
    },
    async get(key: string): Promise<Uint8Array | null> {
      const found = map.get(key);
      return found ? found.slice() : null;
    },
    async delete(key: string): Promise<void> {
      map.delete(key);
    },
  };
}

/**
 * Browser fallback used when running via `npm run dev` outside Tauri.
 * Persists note JSON in localStorage and binary image assets in IndexedDB
 * (avoiding the 5 MB localStorage quota).
 */
export class BrowserLocalNoteStorage implements NoteStorage {
  readonly kind = 'browser-local' as const;
  readonly locationLabel = 'Browser Storage';
  private readonly store: KeyValueStore;
  private readonly assetStore: BinaryAssetStore;

  constructor(
    store: KeyValueStore = window.localStorage,
    assetStore?: BinaryAssetStore,
  ) {
    this.store = store;
    this.assetStore =
      assetStore ??
      (typeof indexedDB !== 'undefined'
        ? createIndexedDbAssetStore()
        : createMemoryAssetStore());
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

  async saveAsset(assetFile: string, bytes: Uint8Array): Promise<void> {
    await this.assetStore.put(assetFile, bytes);
  }

  async loadAsset(assetFile: string): Promise<Uint8Array | null> {
    return this.assetStore.get(assetFile);
  }

  async deleteAsset(assetFile: string): Promise<void> {
    await this.assetStore.delete(assetFile);
  }

  async savePdf(pdfFile: string, bytes: Uint8Array): Promise<void> {
    await this.assetStore.put(`pdf:${pdfFile}`, bytes);
  }

  async loadPdf(pdfFile: string): Promise<Uint8Array | null> {
    return this.assetStore.get(`pdf:${pdfFile}`);
  }

  async deletePdf(pdfFile: string): Promise<void> {
    await this.assetStore.delete(`pdf:${pdfFile}`);
  }
}
