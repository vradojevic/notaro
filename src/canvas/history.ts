import type { HistoryStatus } from './types.ts';

export interface RemovedEntry<T> {
  readonly index: number;
  readonly item: T;
}

export interface ReplacedEntry<T> {
  readonly before: T;
  readonly after: T;
}

export interface CanvasStateRef<S, I> {
  strokes: S[];
  images: I[];
}

export type CanvasHistoryCommand<S, I> =
  | { readonly type: 'add-stroke'; readonly stroke: S }
  | {
      readonly type: 'erase-strokes';
      readonly removed: readonly RemovedEntry<S>[];
      readonly added?: readonly RemovedEntry<S>[];
    }
  | { readonly type: 'add-image'; readonly image: I }
  | {
      readonly type: 'delete-selection';
      readonly removedStrokes: readonly RemovedEntry<S>[];
      readonly removedImages: readonly RemovedEntry<I>[];
    }
  | {
      readonly type: 'duplicate-selection';
      readonly addedStrokes: readonly S[];
      readonly addedImages: readonly I[];
    }
  | {
      readonly type: 'transform-selection';
      readonly strokes: readonly ReplacedEntry<S>[];
      readonly images: readonly ReplacedEntry<I>[];
    }
  | {
      readonly type: 'recolor-selection';
      readonly strokes: readonly ReplacedEntry<S>[];
    }
  | {
      readonly type: 'clear';
      readonly previousStrokes: readonly S[];
      readonly previousImages: readonly I[];
    };

export const DEFAULT_MAX_HISTORY = 100;

function removeByIds<T extends { readonly id: string }>(
  list: T[],
  ids: ReadonlySet<string>,
): void {
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const item = list[i];
    if (item && ids.has(item.id)) {
      list.splice(i, 1);
    }
  }
}

function restoreRemovedEntries<T>(
  list: T[],
  entries: readonly RemovedEntry<T>[],
): void {
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry) continue;
    const insertAt = Math.min(entry.index, list.length);
    list.splice(insertAt, 0, entry.item);
  }
}

function replaceById<T extends { readonly id: string }>(
  list: T[],
  replacements: readonly ReplacedEntry<T>[],
  useAfter: boolean,
): void {
  const byId = new Map<string, T>();
  for (let i = 0; i < replacements.length; i += 1) {
    const entry = replacements[i];
    if (!entry) continue;
    const value = useAfter ? entry.after : entry.before;
    byId.set(value.id, value);
  }
  for (let i = 0; i < list.length; i += 1) {
    const current = list[i];
    if (!current) continue;
    const replacement = byId.get(current.id);
    if (replacement) {
      list[i] = replacement;
    }
  }
}

/**
 * Unified command-based Undo/Redo stack for both vector strokes and canvas images.
 * Supports drawing, erasing, lasso move/scale/recolor/duplicate/delete, image insertion, and clear.
 */
export class CanvasHistory<
  S extends { readonly id: string },
  I extends { readonly id: string },
> {
  private undoStack: CanvasHistoryCommand<S, I>[] = [];
  private redoStack: CanvasHistoryCommand<S, I>[] = [];
  private readonly maxDepth: number;

  constructor(maxDepth: number = DEFAULT_MAX_HISTORY) {
    this.maxDepth = maxDepth;
  }

  getStatus(): HistoryStatus {
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    };
  }

  push(command: CanvasHistoryCommand<S, I>): void {
    this.undoStack.push(command);
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  reset(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  undo(state: CanvasStateRef<S, I>): boolean {
    const command = this.undoStack.pop();
    if (!command) {
      return false;
    }

    switch (command.type) {
      case 'add-stroke': {
        removeByIds(state.strokes, new Set([command.stroke.id]));
        break;
      }
      case 'erase-strokes': {
        if (command.added && command.added.length > 0) {
          removeByIds(
            state.strokes,
            new Set(command.added.map((entry) => entry.item.id)),
          );
        }
        restoreRemovedEntries(state.strokes, command.removed);
        break;
      }
      case 'add-image': {
        removeByIds(state.images, new Set([command.image.id]));
        break;
      }
      case 'delete-selection': {
        restoreRemovedEntries(state.strokes, command.removedStrokes);
        restoreRemovedEntries(state.images, command.removedImages);
        break;
      }
      case 'duplicate-selection': {
        removeByIds(
          state.strokes,
          new Set(command.addedStrokes.map((s) => s.id)),
        );
        removeByIds(
          state.images,
          new Set(command.addedImages.map((img) => img.id)),
        );
        break;
      }
      case 'transform-selection': {
        replaceById(state.strokes, command.strokes, false);
        replaceById(state.images, command.images, false);
        break;
      }
      case 'recolor-selection': {
        replaceById(state.strokes, command.strokes, false);
        break;
      }
      case 'clear': {
        state.strokes.length = 0;
        state.strokes.push(...command.previousStrokes);
        state.images.length = 0;
        state.images.push(...command.previousImages);
        break;
      }
    }

    this.redoStack.push(command);
    return true;
  }

  redo(state: CanvasStateRef<S, I>): boolean {
    const command = this.redoStack.pop();
    if (!command) {
      return false;
    }

    switch (command.type) {
      case 'add-stroke': {
        state.strokes.push(command.stroke);
        break;
      }
      case 'erase-strokes': {
        removeByIds(
          state.strokes,
          new Set(command.removed.map((entry) => entry.item.id)),
        );
        if (command.added && command.added.length > 0) {
          restoreRemovedEntries(state.strokes, command.added);
        }
        break;
      }
      case 'add-image': {
        state.images.push(command.image);
        break;
      }
      case 'delete-selection': {
        removeByIds(
          state.strokes,
          new Set(command.removedStrokes.map((entry) => entry.item.id)),
        );
        removeByIds(
          state.images,
          new Set(command.removedImages.map((entry) => entry.item.id)),
        );
        break;
      }
      case 'duplicate-selection': {
        state.strokes.push(...command.addedStrokes);
        state.images.push(...command.addedImages);
        break;
      }
      case 'transform-selection': {
        replaceById(state.strokes, command.strokes, true);
        replaceById(state.images, command.images, true);
        break;
      }
      case 'recolor-selection': {
        replaceById(state.strokes, command.strokes, true);
        break;
      }
      case 'clear': {
        state.strokes.length = 0;
        state.images.length = 0;
        break;
      }
    }

    this.undoStack.push(command);
    return true;
  }
}
