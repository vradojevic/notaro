import { describe, expect, it } from 'vitest';
import {
  MAX_RECENT_COLORS,
  loadRecentColors,
  normalizeHexColor,
  pushRecentColor,
  saveRecentColors,
  type SimpleColorStorage,
} from './colors.ts';

function createMemoryStorage(): SimpleColorStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

describe('color palette normalization and recent colors storage', () => {
  it('normalizes 3-digit and 6-digit hex inputs and rejects invalid strings', () => {
    expect(normalizeHexColor('#ABC')).toBe('#aabbcc');
    expect(normalizeHexColor('2563EB')).toBe('#2563eb');
    expect(normalizeHexColor(' #18181b ')).toBe('#18181b');
    expect(normalizeHexColor('#12345')).toBeNull();
    expect(normalizeHexColor('not-a-color')).toBeNull();
  });

  it('deduplicates and caps recent colors while preserving recency order', () => {
    let recent: string[] = [];
    const colors = [
      '#111111',
      '#222222',
      '#333333',
      '#444444',
      '#555555',
      '#666666',
      '#777777',
      '#888888',
    ];
    for (const c of colors) {
      recent = pushRecentColor(recent, c);
    }

    expect(recent).toHaveLength(MAX_RECENT_COLORS);
    expect(recent[0]).toBe('#888888');
    expect(recent).not.toContain('#111111');

    // Re-selecting an existing color moves it to the front without duplicating
    recent = pushRecentColor(recent, '#444444');
    expect(recent[0]).toBe('#444444');
    expect(recent.filter((c) => c === '#444444')).toHaveLength(1);
  });

  it('persists and reloads recent colors from local storage', () => {
    const store = createMemoryStorage();
    saveRecentColors(['#7c3aed', '#0d9488'], store);
    expect(loadRecentColors(store)).toEqual(['#7c3aed', '#0d9488']);
  });
});
