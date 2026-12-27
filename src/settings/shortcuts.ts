export type ShortcutActionId =
  | 'tool.pen'
  | 'tool.fountain'
  | 'tool.highlighter'
  | 'tool.shape'
  | 'tool.eraser'
  | 'tool.lasso'
  | 'tool.pan'
  | 'action.undo'
  | 'action.redo'
  | 'action.duplicate'
  | 'action.delete'
  | 'action.resetView';

export type ShortcutMap = Record<ShortcutActionId, string>;

export interface ShortcutDefinition {
  readonly id: ShortcutActionId;
  readonly label: string;
  readonly group: 'Tools' | 'Actions';
  readonly defaultBinding: string;
}

export const SHORTCUT_DEFINITIONS: readonly ShortcutDefinition[] = [
  { id: 'tool.pen', label: 'Pen', group: 'Tools', defaultBinding: 'P' },
  {
    id: 'tool.fountain',
    label: 'Fountain Pen',
    group: 'Tools',
    defaultBinding: 'F',
  },
  {
    id: 'tool.highlighter',
    label: 'Highlighter',
    group: 'Tools',
    defaultBinding: 'M',
  },
  { id: 'tool.shape', label: 'Shapes', group: 'Tools', defaultBinding: 'S' },
  { id: 'tool.eraser', label: 'Eraser', group: 'Tools', defaultBinding: 'E' },
  { id: 'tool.lasso', label: 'Lasso', group: 'Tools', defaultBinding: 'L' },
  { id: 'tool.pan', label: 'Pan', group: 'Tools', defaultBinding: 'H' },
  { id: 'action.undo', label: 'Undo', group: 'Actions', defaultBinding: 'Ctrl+Z' },
  { id: 'action.redo', label: 'Redo', group: 'Actions', defaultBinding: 'Ctrl+Y' },
  {
    id: 'action.duplicate',
    label: 'Duplicate',
    group: 'Actions',
    defaultBinding: 'Ctrl+D',
  },
  {
    id: 'action.delete',
    label: 'Delete',
    group: 'Actions',
    defaultBinding: 'Delete',
  },
  {
    id: 'action.resetView',
    label: 'Reset View',
    group: 'Actions',
    defaultBinding: 'Ctrl+0',
  },
];

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  'tool.pen': 'P',
  'tool.fountain': 'F',
  'tool.highlighter': 'M',
  'tool.shape': 'S',
  'tool.eraser': 'E',
  'tool.lasso': 'L',
  'tool.pan': 'H',
  'action.undo': 'Ctrl+Z',
  'action.redo': 'Ctrl+Y',
  'action.duplicate': 'Ctrl+D',
  'action.delete': 'Delete',
  'action.resetView': 'Ctrl+0',
};

const STORAGE_KEY = 'notaro:shortcuts:v1';

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta']);

export interface SimpleStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface KeyEventLike {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

/**
 * Normalizes a DOM KeyboardEvent into a canonical shortcut string such as
 * `"P"`, `"Ctrl+Z"`, `"Ctrl+Shift+Z"`, `"Alt+E"`, or `"Delete"`.
 * Returns null for standalone modifier presses.
 */
export function eventToShortcutString(event: KeyEventLike): string | null {
  if (MODIFIER_KEYS.has(event.key)) {
    return null;
  }

  let baseKey: string;
  if (/^Key[A-Z]$/.test(event.code)) {
    baseKey = event.code.slice(3);
  } else if (/^Digit[0-9]$/.test(event.code)) {
    baseKey = event.code.slice(5);
  } else if (event.code === 'Space' || event.key === ' ') {
    baseKey = 'Space';
  } else if (event.key === 'Backspace' || event.key === 'Delete') {
    baseKey = event.key;
  } else if (event.key === 'Escape') {
    baseKey = 'Escape';
  } else if (/^F([1-9]|1[0-2])$/.test(event.key)) {
    baseKey = event.key;
  } else if (event.key.length === 1) {
    baseKey = event.key.toUpperCase();
  } else {
    baseKey = event.key;
  }

  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  parts.push(baseKey);
  return parts.join('+');
}

/**
 * Checks whether a KeyboardEvent matches a stored shortcut binding string.
 */
export function matchesShortcut(
  event: KeyEventLike,
  binding: string,
): boolean {
  if (!binding) {
    return false;
  }
  const actual = eventToShortcutString(event);
  return actual !== null && actual.toLowerCase() === binding.toLowerCase();
}

export interface AssignShortcutResult {
  readonly shortcuts: ShortcutMap;
  readonly swappedWithAction: ShortcutActionId | null;
  readonly swappedBinding: string;
  readonly error: string | null;
}

/**
 * Assigns a new shortcut binding to `actionId`, preventing duplicates:
 * - Rejects `Space` (reserved for hold-to-pan) and `Escape` (reserved to cancel).
 * - If another action already uses `binding`, automatically swaps it with `actionId`'s
 *   previous binding so neither action loses its shortcut.
 */
export function assignShortcut(
  current: ShortcutMap,
  actionId: ShortcutActionId,
  binding: string,
): AssignShortcutResult {
  const normalized = binding.trim();
  if (!normalized || normalized === 'Escape') {
    return {
      shortcuts: current,
      swappedWithAction: null,
      swappedBinding: '',
      error: 'Escape is reserved to cancel recording.',
    };
  }
  if (normalized === 'Space') {
    return {
      shortcuts: current,
      swappedWithAction: null,
      swappedBinding: '',
      error: 'Space is reserved for hold-to-pan navigation.',
    };
  }

  const previousBinding = current[actionId];
  let swappedWithAction: ShortcutActionId | null = null;
  const next: ShortcutMap = { ...current };

  for (let i = 0; i < SHORTCUT_DEFINITIONS.length; i += 1) {
    const def = SHORTCUT_DEFINITIONS[i];
    if (!def || def.id === actionId) continue;
    if (next[def.id].toLowerCase() === normalized.toLowerCase()) {
      next[def.id] = previousBinding;
      swappedWithAction = def.id;
    }
  }

  next[actionId] = normalized;
  return {
    shortcuts: next,
    swappedWithAction,
    swappedBinding: swappedWithAction ? previousBinding : '',
    error: null,
  };
}

/**
 * Returns true if any shortcut in the map already uses the given binding string.
 */
export function isBindingUsed(
  shortcuts: ShortcutMap,
  binding: string,
): boolean {
  const lower = binding.toLowerCase();
  return SHORTCUT_DEFINITIONS.some(
    (def) => shortcuts[def.id].toLowerCase() === lower,
  );
}

export function loadShortcuts(
  store: SimpleStorage | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : undefined,
): ShortcutMap {
  if (!store) {
    return { ...DEFAULT_SHORTCUTS };
  }

  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_SHORTCUTS };
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_SHORTCUTS };
    }
    const obj = parsed as Record<string, unknown>;
    const merged: ShortcutMap = { ...DEFAULT_SHORTCUTS };
    for (let i = 0; i < SHORTCUT_DEFINITIONS.length; i += 1) {
      const def = SHORTCUT_DEFINITIONS[i];
      if (!def) continue;
      const val = obj[def.id];
      if (typeof val === 'string') {
        merged[def.id] = val;
      }
    }
    return merged;
  } catch {
    return { ...DEFAULT_SHORTCUTS };
  }
}

export function saveShortcuts(
  shortcuts: ShortcutMap,
  store: SimpleStorage | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : undefined,
): void {
  if (!store) {
    return;
  }
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(shortcuts));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function formatShortcutLabel(binding: string): string {
  if (!binding) {
    return 'Unassigned';
  }
  return binding;
}
