import { getStroke, type StrokeOptions } from 'perfect-freehand';
import type {
  BoundingBox,
  InkTool,
  InputPointerType,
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

export const DEFAULT_PEN_STYLE: StrokeStyle = {
  color: DEFAULT_PEN_COLOR,
  size: DEFAULT_PEN_SIZE,
  opacity: 1,
  thinning: 0.6,
  smoothing: 0.5,
  streamline: 0.35,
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
      thinning: 0.12,
      smoothing: 0.6,
      streamline: 0.45,
    };
  }

  return {
    color,
    size,
    opacity: 1,
    thinning: 0.6,
    smoothing: 0.5,
    streamline: 0.35,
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
 * Builds perfect-freehand stroke options.
 * Uses hardware pressure directly (simulatePressure: false) for pen input.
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
    simulatePressure: pointerType !== 'pen',
    last: isComplete,
    start: {
      cap: true,
      taper: 0,
    },
    end: {
      cap: true,
      taper: 0,
    },
  };
}

/**
 * Converts a polygon outline from perfect-freehand into a smooth closed SVG path
 * using quadratic Bezier curves.
 */
export function getSvgPathFromStroke(outline: readonly number[][]): string {
  const first = outline[0];
  if (!first || first.length < 2) {
    return '';
  }

  const len = outline.length;
  const commands: string[] = [`M ${first[0]} ${first[1]}`];

  for (let i = 0; i < len; i += 1) {
    const curr = outline[i];
    const next = outline[(i + 1) % len];
    if (!curr || !next) {
      continue;
    }

    const x0 = curr[0] ?? 0;
    const y0 = curr[1] ?? 0;
    const x1 = next[0] ?? 0;
    const y1 = next[1] ?? 0;

    commands.push(`Q ${x0} ${y0}, ${(x0 + x1) / 2} ${(y0 + y1) / 2}`);
  }

  commands.push('Z');
  return commands.join(' ');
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
  const svgPath = buildStrokeSvgPath(points, pointerType, style, isComplete);
  return svgPath ? new Path2D(svgPath) : new Path2D();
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

/**
 * Strips runtime-only Path2D handles from RenderStroke entries for clean JSON persistence.
 */
export function toSerializableStrokes(
  strokes: readonly RenderStroke[],
): StrokeData[] {
  return strokes.map(({ path2d: _ignored, ...serializable }) => serializable);
}
