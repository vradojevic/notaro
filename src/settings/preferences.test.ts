import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCES,
  loadPreferences,
  savePreferences,
  type SimplePreferencesStorage,
} from './preferences.ts';

function createMemoryStorage(): SimplePreferencesStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

describe('app preferences storage', () => {
  it('defaults to penPressureEnabled: true, eraserSize: 6, eraserMode: stroke, eraserMatchCursor: true when empty or malformed', () => {
    const store = createMemoryStorage();
    expect(loadPreferences(store)).toEqual(DEFAULT_PREFERENCES);

    store.setItem('notaro:preferences:v1', '{invalid');
    expect(loadPreferences(store)).toEqual(DEFAULT_PREFERENCES);

    store.setItem(
      'notaro:preferences:v1',
      JSON.stringify({ eraserSize: 999, eraserMode: 'invalid' }),
    );
    expect(loadPreferences(store)).toEqual({
      penPressureEnabled: true,
      eraserSize: 64,
      eraserMode: 'stroke',
      eraserMatchCursor: true,
      syncAppThemeWithPaper: true,
      appTheme: 'light',
    });
  });

  it('persists and reloads preferences including syncAppThemeWithPaper and appTheme', () => {
    const store = createMemoryStorage();
    savePreferences(
      {
        penPressureEnabled: false,
        eraserSize: 24,
        eraserMode: 'area',
        eraserMatchCursor: false,
        syncAppThemeWithPaper: false,
        appTheme: 'dark',
      },
      store,
    );
    expect(loadPreferences(store)).toEqual({
      penPressureEnabled: false,
      eraserSize: 24,
      eraserMode: 'area',
      eraserMatchCursor: false,
      syncAppThemeWithPaper: false,
      appTheme: 'dark',
    });

    savePreferences(
      {
        penPressureEnabled: true,
        eraserSize: 24,
        eraserMode: 'stroke',
        eraserMatchCursor: true,
        syncAppThemeWithPaper: true,
        appTheme: 'light',
      },
      store,
    );
    expect(loadPreferences(store)).toEqual({
      penPressureEnabled: true,
      eraserSize: 24,
      eraserMode: 'stroke',
      eraserMatchCursor: true,
      syncAppThemeWithPaper: true,
      appTheme: 'light',
    });
  });
});
