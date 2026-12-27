import {
  DEFAULT_ERASER_MODE,
  DEFAULT_ERASER_SIZE,
  ERASER_SIZE_RANGE,
} from '../canvas/stroke.ts';
import type { EraserMode, PaperTheme } from '../canvas/types.ts';

export interface AppPreferences {
  readonly penPressureEnabled: boolean;
  readonly eraserSize: number;
  readonly eraserMode: EraserMode;
  readonly eraserMatchCursor: boolean;
  readonly syncAppThemeWithPaper: boolean;
  readonly appTheme: PaperTheme;
}

export const DEFAULT_PREFERENCES: AppPreferences = {
  penPressureEnabled: true,
  eraserSize: DEFAULT_ERASER_SIZE,
  eraserMode: DEFAULT_ERASER_MODE,
  eraserMatchCursor: true,
  syncAppThemeWithPaper: true,
  appTheme: 'light',
};

const PREFERENCES_STORAGE_KEY = 'notaro:preferences:v1';

export interface SimplePreferencesStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function normalizeEraserSize(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_PREFERENCES.eraserSize;
  }
  return Math.min(
    ERASER_SIZE_RANGE.max,
    Math.max(ERASER_SIZE_RANGE.min, Math.round(value)),
  );
}

function normalizeEraserMode(value: unknown): EraserMode {
  return value === 'area' || value === 'stroke'
    ? value
    : DEFAULT_PREFERENCES.eraserMode;
}

function normalizePaperTheme(value: unknown): PaperTheme {
  return value === 'dark' || value === 'light'
    ? value
    : DEFAULT_PREFERENCES.appTheme;
}

export function loadPreferences(
  store: SimplePreferencesStorage | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : undefined,
): AppPreferences {
  if (!store) {
    return { ...DEFAULT_PREFERENCES };
  }

  try {
    const raw = store.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_PREFERENCES };
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_PREFERENCES };
    }
    const obj = parsed as Record<string, unknown>;
    return {
      penPressureEnabled:
        typeof obj.penPressureEnabled === 'boolean'
          ? obj.penPressureEnabled
          : DEFAULT_PREFERENCES.penPressureEnabled,
      eraserSize: normalizeEraserSize(obj.eraserSize),
      eraserMode: normalizeEraserMode(obj.eraserMode),
      eraserMatchCursor:
        typeof obj.eraserMatchCursor === 'boolean'
          ? obj.eraserMatchCursor
          : DEFAULT_PREFERENCES.eraserMatchCursor,
      syncAppThemeWithPaper:
        typeof obj.syncAppThemeWithPaper === 'boolean'
          ? obj.syncAppThemeWithPaper
          : DEFAULT_PREFERENCES.syncAppThemeWithPaper,
      appTheme: normalizePaperTheme(obj.appTheme),
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(
  prefs: AppPreferences,
  store: SimplePreferencesStorage | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : undefined,
): void {
  if (!store) {
    return;
  }
  try {
    store.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}
