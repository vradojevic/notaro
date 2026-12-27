import {
  BaseDirectory,
  exists,
  mkdir,
  readDir,
  readFile,
  readTextFile,
  remove,
  writeFile,
  writeTextFile,
} from '@tauri-apps/plugin-fs';
import {
  parseNoteDocument,
  serializeNoteDocument,
  sortNoteSummaries,
  toNoteSummary,
  type NoteDocument,
  type NoteStorage,
  type NoteSummary,
} from './types.ts';

const NOTES_DIR = 'Notaro';
const ASSETS_DIR = 'Notaro/assets';
const PDFS_DIR = 'Notaro/pdfs';

function noteFilePath(id: string): string {
  // Sanitize id so only flat filenames inside Documents/Notaro/ can ever be accessed
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${NOTES_DIR}/${safeId}.json`;
}

function assetFilePath(assetFile: string): string {
  const safeName = assetFile.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${ASSETS_DIR}/${safeName}`;
}

function pdfFilePath(pdfFile: string): string {
  const safeName = pdfFile.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${PDFS_DIR}/${safeName}`;
}

/**
 * Tauri 2 local filesystem adapter saving notes to Documents/Notaro/*.json
 * and binary image assets to Documents/Notaro/assets/*.
 */
export class TauriFsNoteStorage implements NoteStorage {
  readonly kind = 'tauri-fs' as const;
  readonly locationLabel = 'Documents/Notaro';

  private async ensureDir(dir: string): Promise<void> {
    const dirExists = await exists(dir, {
      baseDir: BaseDirectory.Document,
    });
    if (!dirExists) {
      await mkdir(dir, {
        baseDir: BaseDirectory.Document,
        recursive: true,
      });
    }
  }

  async listNotes(): Promise<NoteSummary[]> {
    await this.ensureDir(NOTES_DIR);
    const entries = await readDir(NOTES_DIR, {
      baseDir: BaseDirectory.Document,
    });

    const summaries: NoteSummary[] = [];
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if (!entry || !entry.isFile || !entry.name.endsWith('.json')) {
        continue;
      }
      try {
        const text = await readTextFile(`${NOTES_DIR}/${entry.name}`, {
          baseDir: BaseDirectory.Document,
        });
        const note = parseNoteDocument(text);
        if (note) {
          summaries.push(toNoteSummary(note));
        }
      } catch {
        // Ignore unreadable or corrupted files rather than crashing startup
      }
    }

    return sortNoteSummaries(summaries);
  }

  async loadNote(id: string): Promise<NoteDocument | null> {
    await this.ensureDir(NOTES_DIR);
    const path = noteFilePath(id);
    const fileExists = await exists(path, { baseDir: BaseDirectory.Document });
    if (!fileExists) {
      return null;
    }

    const text = await readTextFile(path, { baseDir: BaseDirectory.Document });
    return parseNoteDocument(text);
  }

  async saveNote(note: NoteDocument): Promise<void> {
    await this.ensureDir(NOTES_DIR);
    const path = noteFilePath(note.id);
    await writeTextFile(path, serializeNoteDocument(note), {
      baseDir: BaseDirectory.Document,
    });
  }

  async deleteNote(id: string): Promise<void> {
    const path = noteFilePath(id);
    const fileExists = await exists(path, { baseDir: BaseDirectory.Document });
    if (fileExists) {
      await remove(path, { baseDir: BaseDirectory.Document });
    }
  }

  async saveAsset(assetFile: string, bytes: Uint8Array): Promise<void> {
    await this.ensureDir(ASSETS_DIR);
    await writeFile(assetFilePath(assetFile), bytes, {
      baseDir: BaseDirectory.Document,
    });
  }

  async loadAsset(assetFile: string): Promise<Uint8Array | null> {
    const path = assetFilePath(assetFile);
    const fileExists = await exists(path, { baseDir: BaseDirectory.Document });
    if (!fileExists) {
      return null;
    }
    return readFile(path, { baseDir: BaseDirectory.Document });
  }

  async deleteAsset(assetFile: string): Promise<void> {
    const path = assetFilePath(assetFile);
    const fileExists = await exists(path, { baseDir: BaseDirectory.Document });
    if (fileExists) {
      await remove(path, { baseDir: BaseDirectory.Document });
    }
  }

  async savePdf(pdfFile: string, bytes: Uint8Array): Promise<void> {
    await this.ensureDir(PDFS_DIR);
    await writeFile(pdfFilePath(pdfFile), bytes, {
      baseDir: BaseDirectory.Document,
    });
  }

  async loadPdf(pdfFile: string): Promise<Uint8Array | null> {
    const path = pdfFilePath(pdfFile);
    const fileExists = await exists(path, { baseDir: BaseDirectory.Document });
    if (!fileExists) {
      return null;
    }
    return readFile(path, { baseDir: BaseDirectory.Document });
  }

  async deletePdf(pdfFile: string): Promise<void> {
    const path = pdfFilePath(pdfFile);
    const fileExists = await exists(path, { baseDir: BaseDirectory.Document });
    if (fileExists) {
      await remove(path, { baseDir: BaseDirectory.Document });
    }
  }
}
