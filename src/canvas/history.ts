import type { HistoryStatus } from './types.ts';

export interface RemovedEntry<T> {
  readonly index: number;
  readonly item: T;
}

export type HistoryCommand<T> =
  | { readonly type: 'add'; readonly item: T }
  | { readonly type: 'erase'; readonly removed: readonly RemovedEntry<T>[] }
  | { readonly type: 'clear'; readonly previous: readonly T[] };

export const DEFAULT_MAX_HISTORY = 100;

/**
 * Command-based Undo/Redo stack decoupled from React and Canvas DOM types.
 * Keeps O(1) memory per stroke and preserves exact z-order when undoing erasures.
 */
export class StrokeHistory<T extends { readonly id: string }> {
  private undoStack: HistoryCommand<T>[] = [];
  private redoStack: HistoryCommand<T>[] = [];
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

  push(command: HistoryCommand<T>): void {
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

  undo(items: T[]): boolean {
    const command = this.undoStack.pop();
    if (!command) {
      return false;
    }

    switch (command.type) {
      case 'add': {
        for (let i = items.length - 1; i >= 0; i -= 1) {
          if (items[i]?.id === command.item.id) {
            items.splice(i, 1);
            break;
          }
        }
        break;
      }
      case 'erase': {
        // Entries are stored sorted ascending by original index so splicing restores exact z-order
        for (let i = 0; i < command.removed.length; i += 1) {
          const entry = command.removed[i];
          if (!entry) continue;
          const insertAt = Math.min(entry.index, items.length);
          items.splice(insertAt, 0, entry.item);
        }
        break;
      }
      case 'clear': {
        items.length = 0;
        items.push(...command.previous);
        break;
      }
    }

    this.redoStack.push(command);
    return true;
  }

  redo(items: T[]): boolean {
    const command = this.redoStack.pop();
    if (!command) {
      return false;
    }

    switch (command.type) {
      case 'add': {
        items.push(command.item);
        break;
      }
      case 'erase': {
        const removedIds = new Set(command.removed.map((entry) => entry.item.id));
        for (let i = items.length - 1; i >= 0; i -= 1) {
          const current = items[i];
          if (current && removedIds.has(current.id)) {
            items.splice(i, 1);
          }
        }
        break;
      }
      case 'clear': {
        items.length = 0;
        break;
      }
    }

    this.undoStack.push(command);
    return true;
  }
}
