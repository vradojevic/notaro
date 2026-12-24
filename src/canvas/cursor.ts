import type { ToolMode } from './types.ts';

function toCursorDataUri(svg: string, hotX: number, hotY: number, fallback: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotX} ${hotY}, ${fallback}`;
}

/**
 * High-contrast dual-ring cursor for Pen: dark inner ring + thin bright outer border
 * plus crisp center dot so it stays clearly visible on both Light and Dark paper.
 */
const PEN_CURSOR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20">
  <circle cx="10" cy="10" r="6.5" fill="none" stroke="#ffffff" stroke-width="3" stroke-opacity="0.95"/>
  <circle cx="10" cy="10" r="6.5" fill="none" stroke="#111827" stroke-width="1.5"/>
  <circle cx="10" cy="10" r="1.8" fill="#ffffff"/>
  <circle cx="10" cy="10" r="1.15" fill="#111827"/>
</svg>`;

/**
 * High-contrast dual-ring cursor for Highlighter: slightly wider reticle with a crisp center mark.
 */
const HIGHLIGHTER_CURSOR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22">
  <circle cx="11" cy="11" r="8" fill="none" stroke="#ffffff" stroke-width="3" stroke-opacity="0.95"/>
  <circle cx="11" cy="11" r="8" fill="none" stroke="#111827" stroke-width="1.5"/>
  <rect x="8.5" y="10.25" width="5" height="1.5" rx="0.75" fill="#111827" stroke="#ffffff" stroke-width="0.5"/>
</svg>`;

/**
 * High-contrast hollow dual-ring cursor for Stroke Eraser.
 */
const ERASER_CURSOR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
  <circle cx="12" cy="12" r="8.5" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-opacity="0.95"/>
  <circle cx="12" cy="12" r="8.5" fill="none" stroke="#111827" stroke-width="1.6"/>
  <line x1="8.5" y1="15.5" x2="15.5" y2="8.5" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/>
  <line x1="8.5" y1="15.5" x2="15.5" y2="8.5" stroke="#111827" stroke-width="1.2" stroke-linecap="round"/>
</svg>`;

export const PEN_CURSOR = toCursorDataUri(PEN_CURSOR_SVG, 10, 10, 'crosshair');
export const HIGHLIGHTER_CURSOR = toCursorDataUri(
  HIGHLIGHTER_CURSOR_SVG,
  11,
  11,
  'crosshair',
);
export const ERASER_CURSOR = toCursorDataUri(ERASER_CURSOR_SVG, 12, 12, 'cell');

/**
 * Resolves the CSS cursor string for the current tool and pan interaction state.
 */
export function getViewportCursor(
  tool: ToolMode,
  isSpacePanning: boolean,
  isPanning: boolean,
): string {
  if (isPanning) {
    return 'grabbing';
  }
  if (isSpacePanning || tool === 'pan') {
    return 'grab';
  }
  switch (tool) {
    case 'pen':
      return PEN_CURSOR;
    case 'highlighter':
      return HIGHLIGHTER_CURSOR;
    case 'eraser':
      return ERASER_CURSOR;
  }
}
