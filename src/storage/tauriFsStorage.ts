import {
  BaseDirectory,
  exists,
  mkdir,
  readDir,
  readTextFile,
  remove,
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

function noteFilePath(id: string): string {
  // Sanitize id so only flat filenames inside Documents/Notaro/ can ever be accessed
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${NOTES_DIR}/${safeId}.json`;
}

/**
 * Tauri 2 local filesystem adapter saving each note as a JSON file in Documents/Notaro/.
 */
export class TauriFsNoteStorage implements NoteStorage {
  readonly kind = 'tauri-fs' as const;
  readonly locationLabel = 'Documents/Notaro';

  private async ensureNotesDir(): Promise<void> {
    const dirExists = await exists(NOTES_DIR, {
      baseDir: BaseDirectory.Document,
    });
    if (!dirExists) {
      await mkdir(NOTES_DIR, {
        baseDir: BaseDirectory.Document,
        recursive: true,
      });
    }
  }

  async listNotes(): Promise<NoteSummary[]> {
    await this.ensureNotesDir();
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
    await this.ensureNotesDir();
    const path = noteFilePath(id);
    const fileExists = await exists(path, { baseDir: BaseDirectory.Document });
    if (!fileExists) {
      return null;
    }

    const text = await readTextFile(path, { baseDir: BaseDirectory.Document });
    return parseNoteDocument(text);
  }

  async saveNote(note: NoteDocument): Promise<void> {
    await this.ensureNotesDir();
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
}
