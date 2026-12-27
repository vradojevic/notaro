import type { ColorPreset } from '../canvas/stroke.ts';

export interface PaletteGroup {
  readonly label: string;
  readonly colors: readonly ColorPreset[];
}

/**
 * Curated 5-color Atelier Ink Wells directly in the bottom Studio Dock.
 * Sumi Ink (#1c1917) automatically adapts to warm off-white (#f2efe9) on Dark paper.
 */
export const QUICK_TOOLBAR_COLORS: readonly ColorPreset[] = [
  { name: 'Sumi Ink (Auto Light/Dark)', value: '#1c1917' },
  { name: 'Prussian Blue', value: '#1d4ed8' },
  { name: 'Terracotta', value: '#c8552e' },
  { name: 'Forest Ink', value: '#1e6b52' },
  { name: 'Ochre', value: '#b87a14' },
];

/**
 * Curated 28-color note-taking palette (4 groups x 7 colors):
 * Neutrals, Blues/Teals, Reds/Oranges/Purples, and Greens/Highlighter Pastels.
 */
export const NOTE_COLOR_PALETTE: readonly PaletteGroup[] = [
  {
    label: 'Neutrals',
    colors: [
      { name: 'Sumi Ink (Auto)', value: '#1c1917' },
      { name: 'Warm Charcoal', value: '#44403c' },
      { name: 'Stone Grey', value: '#64748b' },
      { name: 'Ash Grey', value: '#9ca3af' },
      { name: 'Silver Mist', value: '#d6d3d1' },
      { name: 'Raw Umber', value: '#78350f' },
      { name: 'Archival White', value: '#ffffff' },
    ],
  },
  {
    label: 'Blues & Teals',
    colors: [
      { name: 'Deep Indigo', value: '#1e3a8a' },
      { name: 'Prussian Blue', value: '#1d4ed8' },
      { name: 'Cerulean', value: '#0284c7' },
      { name: 'Cyan Ink', value: '#0891b2' },
      { name: 'Deep Teal', value: '#0f766e' },
      { name: 'Sky Tint', value: '#60a5fa' },
      { name: 'Seafoam', value: '#2dd4bf' },
    ],
  },
  {
    label: 'Terracotta, Reds & Purples',
    colors: [
      { name: 'Terracotta', value: '#c8552e' },
      { name: 'Crimson', value: '#dc2626' },
      { name: 'Rose Ink', value: '#be123c' },
      { name: 'Ochre', value: '#b87a14' },
      { name: 'Burnt Amber', value: '#d97706' },
      { name: 'Royal Plum', value: '#7c3aed' },
      { name: 'Orchid', value: '#a21caf' },
    ],
  },
  {
    label: 'Greens & Highlighter Pastels',
    colors: [
      { name: 'Forest Ink', value: '#1e6b52' },
      { name: 'Olive Moss', value: '#4d7c0f' },
      { name: 'Golden Yellow', value: '#eab308' },
      { name: 'Pastel Lemon', value: '#fde047' },
      { name: 'Pastel Apricot', value: '#fdba74' },
      { name: 'Pastel Blush', value: '#f9a8d4' },
      { name: 'Pastel Sage', value: '#86efac' },
    ],
  },
];

const RECENT_COLORS_KEY = 'notaro:recent-colors:v1';
export const MAX_RECENT_COLORS = 7;

export interface SimpleColorStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Validates and normalizes a user-entered HEX color string into lowercase `#rrggbb`.
 * Accepts `#RGB`, `RGB`, `#RRGGBB`, or `RRGGBB`. Returns null if invalid.
 */
export function normalizeHexColor(input: string): string | null {
  const trimmed = input.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(trimmed)) {
    const r = trimmed[0] ?? '0';
    const g = trimmed[1] ?? '0';
    const b = trimmed[2] ?? '0';
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  if (/^[0-9a-f]{6}$/i.test(trimmed)) {
    return `#${trimmed.toLowerCase()}`;
  }
  return null;
}

/**
 * Prepends a color to the recent-colors list (deduplicated, capped at MAX_RECENT_COLORS).
 */
export function pushRecentColor(
  recent: readonly string[],
  color: string,
): string[] {
  const normalized = normalizeHexColor(color);
  if (!normalized) {
    return recent.slice();
  }
  const filtered = recent.filter((c) => c.toLowerCase() !== normalized);
  return [normalized, ...filtered].slice(0, MAX_RECENT_COLORS);
}

export function loadRecentColors(
  store: SimpleColorStorage | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : undefined,
): string[] {
  if (!store) {
    return [];
  }
  try {
    const raw = store.getItem(RECENT_COLORS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: string[] = [];
    for (let i = 0; i < parsed.length && valid.length < MAX_RECENT_COLORS; i += 1) {
      const item = parsed[i];
      if (typeof item === 'string') {
        const normalized = normalizeHexColor(item);
        if (normalized && !valid.includes(normalized)) {
          valid.push(normalized);
        }
      }
    }
    return valid;
  } catch {
    return [];
  }
}

export function saveRecentColors(
  colors: readonly string[],
  store: SimpleColorStorage | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : undefined,
): void {
  if (!store) {
    return;
  }
  try {
    store.setItem(RECENT_COLORS_KEY, JSON.stringify(colors.slice(0, MAX_RECENT_COLORS)));
  } catch {
    // Ignore storage quota errors
  }
}
