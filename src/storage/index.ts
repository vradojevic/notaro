import { BrowserLocalNoteStorage } from './browserStorage.ts';
import { TauriFsNoteStorage } from './tauriFsStorage.ts';
import type { NoteStorage } from './types.ts';

export {
  DEFAULT_NOTE_BACKGROUND,
  createEmptyNote,
  createNoteId,
  parseNoteDocument,
  serializeNoteDocument,
  sortNoteSummaries,
  toNoteSummary,
  type NoteDocument,
  type NoteStorage,
  type NoteSummary,
} from './types.ts';

export function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    '__TAURI_INTERNALS__' in window
  );
}

/**
 * Creates the active NoteStorage implementation for the current runtime:
 * - Tauri 2 desktop: saves JSON files in Documents/Notaro/ via @tauri-apps/plugin-fs
 * - Browser dev mode: saves identical JSON records in window.localStorage
 */
export function createNoteStorage(): NoteStorage {
  if (isTauriRuntime()) {
    return new TauriFsNoteStorage();
  }
  return new BrowserLocalNoteStorage();
}
