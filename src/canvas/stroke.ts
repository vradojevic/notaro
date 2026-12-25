import { getStroke, type StrokeOptions } from 'perfect-freehand';
import type {
  BoundingBox,
  InkTool,
  InputPointerType,
  PaperTheme,
  RenderStroke,
  StrokeData,
  StrokePoint,
  StrokeStyle,
} from './types.ts';

export interface ColorPreset {
  readonly name: string;
  readonly value: string;
}

export const COLOR_PRESETS: readonly ColorPreset[] = [
  { name: 'Ink Black', value: '#18181b' },
  { name: 'Chalk White', value: '#f4f4f5' },
  { name: 'Cobalt Blue', value: '#2563eb' },
  { name: 'Crimson Red', value: '#dc2626' },
  { name: 'Forest Green', value: '#16a34a' },
  { name: 'Amber Yellow', value: '#eab308' },
];

export const PEN_SIZE_PRESETS = [2, 4, 8] as const;
export const HIGHLIGHTER_SIZE_PRESETS = [14, 22, 34] as const;

export const PEN_SIZE_RANGE = { min: 1, max: 20, step: 0.5 } as const;
export const HIGHLIGHTER_SIZE_RANGE = { min: 8, max: 48, step: 1 } as const;

export const DEFAULT_PEN_COLOR = '#18181b';
export const DEFAULT_HIGHLIGHTER_COLOR = '#eab308';
export const DEFAULT_PEN_SIZE = 4;
export const DEFAULT_HIGHLIGHTER_SIZE = 22;
export const HIGHLIGHTER_OPACITY = 0.36;

/**
 * Inkodo-inspired tuned pen parameters: fluid curves, smooth rounded caps,
 * natural pressure thinning, and zero jaggedness during rapid handwriting.
 */
export const DEFAULT_PEN_STYLE: StrokeStyle = {
  color: DEFAULT_PEN_COLOR,
  size: DEFAULT_PEN_SIZE,
  opacity: 1,
  thinning: 0.55,
  smoothing: 0.68,
  streamline: 0.52,
};

const EMPTY_BOUNDS: BoundingBox = {
  minX: 0,
  minY: 0,
  maxX: 0,
  maxY: 0,
};

/**
 * Builds a StrokeStyle tailored for either Pen or Highlighter.
 */
export function createStrokeStyle(
  tool: InkTool,
  color: string,
  size: number,
): StrokeStyle {
  if (tool === 'highlighter') {
    return {
      color,
      size,
      opacity: HIGHLIGHTER_OPACITY,
      thinning: 0.08,
      smoothing: 0.72,
      streamline: 0.58,
    };
  }

  return {
    color,
    size,
    opacity: 1,
    thinning: 0.55,
    smoothing: 0.68,
    streamline: 0.52,
  };
}

/**
 * Clamps incoming pointer pressure into [0, 1].
 */
export function clampPressure(pressure: number): number {
  if (!Number.isFinite(pressure)) {
    return 0;
  }
  return Math.min(1, Math.max(0, pressure));
}

/**
 * Normalizes a DOM PointerEvent.pointerType string to a strongly typed value.
 */
export function normalizePointerType(pointerType: string): InputPointerType {
  switch (pointerType) {
    case 'pen':
    case 'mouse':
    case 'touch':
      return pointerType;
    default:
      return 'unknown';
  }
}

/**
 * Gentle pressure easing curve with a small floor so light touch-downs and fast
 * lift-offs always form smooth rounded tips rather than collapsed sharp shards.
 */
function easePenPressure(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 0.08 + 0.92 * Math.pow(clamped, 0.85);
}

/**
 * Builds perfect-freehand stroke options.
 * - Uses hardware pressure directly (`simulatePressure: false`) for pen input.
 * - Uses `cap: true` and `taper: false` on both start and end so fast lifts
 *   always finish with smooth semicircular rounded caps instead of sharp cut-offs.
 */
export function createStrokeOptions(
  pointerType: InputPointerType,
  style: StrokeStyle,
  isComplete: boolean,
): StrokeOptions {
  return {
    size: style.size,
    thinning: style.thinning,
    smoothing: style.smoothing,
    streamline: style.streamline,
    easing: easePenPressure,
    simulatePressure: pointerType !== 'pen',
    last: isComplete,
    start: {
      cap: true,
      taper: false,
    },
    end: {
      cap: true,
      taper: false,
    },
  };
}

/**
 * Removes consecutive duplicate/near-duplicate outline vertices emitted by
 * perfect-freehand around caps so quadratic Bezier midpoint curves remain
 * strictly C1-smooth without sharp C0 pinch corners.
 */
export function cleanOutlineVertices(
  outline: readonly number[][],
): readonly [number, number][] {
  const cleaned: [number, number][] = [];
  const epsSq = 1e-4;

  for (let i = 0; i < outline.length; i += 1) {
    const pt = outline[i];
    if (!pt || pt.length < 2) continue;
    const x = pt[0] ?? 0;
    const y = pt[1] ?? 0;
    const prev = cleaned[cleaned.length - 1];
    if (prev) {
      const dx = x - prev[0];
      const dy = y - prev[1];
      if (dx * dx + dy * dy < epsSq) {
        continue;
      }
    }
    cleaned.push([x, y]);
  }

  // Also deduplicate wrap-around seam between last and first vertex
  while (cleaned.length > 2) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (!first || !last) break;
    const dx = last[0] - first[0];
    const dy = last[1] - first[1];
    if (dx * dx + dy * dy < epsSq) {
      cleaned.pop();
    } else {
      break;
    }
  }

  return cleaned;
}

/**
 * Converts a polygon outline from perfect-freehand into a C1-continuous closed
 * SVG path using quadratic Bezier midpoint curves (zero straight L segments).
 */
export function getSvgPathFromStroke(outline: readonly number[][]): string {
  const pts = cleanOutlineVertices(outline);
  const len = pts.length;
  if (len === 0) {
    return '';
  }

  const first = pts[0];
  const last = pts[len - 1];
  if (!first || !last) {
    return '';
  }

  const startX = (last[0] + first[0]) / 2;
  const startY = (last[1] + first[1]) / 2;
  const commands: string[] = [`M ${startX.toFixed(2)} ${startY.toFixed(2)}`];

  for (let i = 0; i < len; i += 1) {
    const curr = pts[i];
    const next = pts[(i + 1) % len];
    if (!curr || !next) continue;

    const midX = (curr[0] + next[0]) / 2;
    const midY = (curr[1] + next[1]) / 2;
    commands.push(
      `Q ${curr[0].toFixed(2)} ${curr[1].toFixed(2)}, ${midX.toFixed(2)} ${midY.toFixed(2)}`,
    );
  }

  commands.push('Z');
  return commands.join(' ');
}

/**
 * Imperatively builds a C1-continuous closed Path2D directly via quadraticCurveTo
 * (avoids SVG string allocation/parsing in the hot drawing loop and guarantees
 * smooth rounded ends without sharp seam corners).
 */
export function buildPath2DFromOutline(outline: readonly number[][]): Path2D {
  const path = new Path2D();
  const pts = cleanOutlineVertices(outline);
  const len = pts.length;
  if (len === 0) {
    return path;
  }

  const first = pts[0];
  const last = pts[len - 1];
  if (!first || !last) {
    return path;
  }

  const startX = (last[0] + first[0]) / 2;
  const startY = (last[1] + first[1]) / 2;
  path.moveTo(startX, startY);

  for (let i = 0; i < len; i += 1) {
    const curr = pts[i];
    const next = pts[(i + 1) % len];
    if (!curr || !next) continue;

    path.quadraticCurveTo(
      curr[0],
      curr[1],
      (curr[0] + next[0]) / 2,
      (curr[1] + next[1]) / 2,
    );
  }

  path.closePath();
  return path;
}

/**
 * Builds a closed SVG path string for a world-space stroke.
 */
export function buildStrokeSvgPath(
  points: readonly StrokePoint[],
  pointerType: InputPointerType,
  style: StrokeStyle,
  isComplete: boolean,
): string {
  if (points.length === 0) {
    return '';
  }

  const inputPoints: [number, number, number][] = points.map((p) => [
    p.x,
    p.y,
    p.pressure,
  ]);
  const options = createStrokeOptions(pointerType, style, isComplete);
  const outline = getStroke(inputPoints, options);
  return getSvgPathFromStroke(outline);
}

/**
 * Builds a world-space Path2D object ready for crisp Canvas 2D rendering.
 */
export function buildStrokePath2D(
  points: readonly StrokePoint[],
  pointerType: InputPointerType,
  style: StrokeStyle,
  isComplete: boolean,
): Path2D {
  if (points.length === 0) {
    return new Path2D();
  }

  const inputPoints: [number, number, number][] = points.map((p) => [
    p.x,
    p.y,
    p.pressure,
  ]);
  const options = createStrokeOptions(pointerType, style, isComplete);
  const outline = getStroke(inputPoints, options);
  return buildPath2DFromOutline(outline);
}

/**
 * Computes the world-space axis-aligned bounding box for a stroke with padding.
 */
export function computeStrokeBounds(
  points: readonly StrokePoint[],
  padding: number,
): BoundingBox {
  const first = points[0];
  if (!first) {
    return EMPTY_BOUNDS;
  }

  let minX = first.x;
  let minY = first.y;
  let maxX = first.x;
  let maxY = first.y;

  for (let i = 1; i < points.length; i += 1) {
    const point = points[i];
    if (!point) {
      continue;
    }
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }

  return {
    minX: minX - padding,
    minY: minY - padding,
    maxX: maxX + padding,
    maxY: maxY + padding,
  };
}

/**
 * Hydrates a pure serialized StrokeData object into a RenderStroke with a cached
 * world-space Path2D. Called once on note load so zoom/pan never recomputes paths.
 */
export function hydrateRenderStroke(data: StrokeData): RenderStroke {
  return {
    ...data,
    path2d: buildStrokePath2D(data.points, data.pointerType, data.style, true),
  };
}

export const DARK_MODE_INK_COLOR = '#f5f5f5';

/**
 * Parses a 3-digit or 6-digit hex color string into RGB channels [0..255].
 * Returns null for non-hex formats.
 */
function parseHexRgb(hex: string): readonly [number, number, number] | null {
  const trimmed = hex.trim();
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (!match || !match[1]) {
    return null;
  }
  const raw = match[1];
  if (raw.length === 3) {
    const r = Number.parseInt(`${raw[0]}${raw[0]}`, 16);
    const g = Number.parseInt(`${raw[1]}${raw[1]}`, 16);
    const b = Number.parseInt(`${raw[2]}${raw[2]}`, 16);
    return [r, g, b];
  }
  const r = Number.parseInt(raw.slice(0, 2), 16);
  const g = Number.parseInt(raw.slice(2, 4), 16);
  const b = Number.parseInt(raw.slice(4, 6), 16);
  return [r, g, b];
}

/**
 * Returns true if the color is black or a very dark neutral grey (e.g. #000000, #18181b).
 */
export function isDarkNeutralColor(color: string): boolean {
  const rgb = parseHexRgb(color);
  if (!rgb) {
    return false;
  }
  const [r, g, b] = rgb;
  const maxChannel = Math.max(r, g, b);
  const minChannel = Math.min(r, g, b);
  return maxChannel <= 48 && maxChannel - minChannel <= 18;
}

/**
 * Maps stored ink color to its render-time display color for the active paper theme.
 * Never mutates persisted JSON data or Undo/Redo history:
 * - On Dark paper, black/very-dark neutral strokes render as soft white (`#f5f5f5`).
 * - On Light paper, the exact stored color is rendered as-is.
 * - Chromatic colors (blue, red, green, yellow, etc.) are left unchanged.
 */
export function resolveInkDisplayColor(
  storedColor: string,
  theme: PaperTheme,
): string {
  if (theme === 'dark' && isDarkNeutralColor(storedColor)) {
    return DARK_MODE_INK_COLOR;
  }
  return storedColor;
}

/**
 * Strips runtime-only Path2D handles from RenderStroke entries for clean JSON persistence.
 */
export function toSerializableStrokes(
  strokes: readonly RenderStroke[],
): StrokeData[] {
  return strokes.map(({ path2d: _ignored, ...serializable }) => serializable);
}
