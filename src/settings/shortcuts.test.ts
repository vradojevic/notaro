import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SHORTCUTS,
  assignShortcut,
  eventToShortcutString,
  loadShortcuts,
  matchesShortcut,
  saveShortcuts,
  type SimpleStorage,
} from './shortcuts.ts';

function createMemoryStorage(): SimpleStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

describe('customizable keyboard shortcuts', () => {
  it('normalizes keyboard events and matches bindings accurately', () => {
    const keyP = {
      key: 'p',
      code: 'KeyP',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    };
    const ctrlShiftZ = {
      key: 'Z',
      code: 'KeyZ',
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: true,
    };
    const modOnly = {
      key: 'Control',
      code: 'ControlLeft',
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    };

    expect(eventToShortcutString(keyP)).toBe('P');
    expect(eventToShortcutString(ctrlShiftZ)).toBe('Ctrl+Shift+Z');
    expect(eventToShortcutString(modOnly)).toBeNull();
    expect(matchesShortcut(keyP, 'P')).toBe(true);
    expect(matchesShortcut(ctrlShiftZ, 'Ctrl+Shift+Z')).toBe(true);
    expect(matchesShortcut(ctrlShiftZ, 'Ctrl+Z')).toBe(false);
  });

  it('swaps conflicting bindings automatically and rejects reserved keys', () => {
    const res = assignShortcut(DEFAULT_SHORTCUTS, 'tool.eraser', 'S');
    expect(res.error).toBeNull();
    expect(res.swappedWithAction).toBe('tool.shape');
    expect(res.swappedBinding).toBe('E');
    expect(res.shortcuts['tool.eraser']).toBe('S');
    expect(res.shortcuts['tool.shape']).toBe('E');

    const spaceRes = assignShortcut(DEFAULT_SHORTCUTS, 'tool.pan', 'Space');
    expect(spaceRes.error).not.toBeNull();
    expect(spaceRes.shortcuts['tool.pan']).toBe('H');
  });

  it('persists and restores customized shortcuts from local storage', () => {
    const store = createMemoryStorage();
    const updated = assignShortcut(DEFAULT_SHORTCUTS, 'tool.pan', 'V').shortcuts;
    saveShortcuts(updated, store);

    const reloaded = loadShortcuts(store);
    expect(reloaded['tool.pan']).toBe('V');
    expect(reloaded['tool.pen']).toBe('P');
    expect(reloaded['tool.fountain']).toBe('F');
  });
});
