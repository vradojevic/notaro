import type {
  BoundingBox,
  EraserMode,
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

export interface StrokeCapsule {
  readonly x0: number;
  readonly y0: number;
  readonly r0: number;
  readonly x1: number;
  readonly y1: number;
  readonly r1: number;
}

export const COLOR_PRESETS: readonly ColorPreset[] = [
  { name: 'Sumi Ink', value: '#1c1917' },
  { name: 'Chalk White', value: '#f2efe9' },
  { name: 'Prussian Blue', value: '#1d4ed8' },
  { name: 'Terracotta', value: '#c8552e' },
  { name: 'Forest Ink', value: '#1e6b52' },
  { name: 'Ochre', value: '#b87a14' },
];

export const PEN_SIZE_PRESETS = [2, 4, 9] as const;
export const FOUNTAIN_SIZE_PRESETS = PEN_SIZE_PRESETS;
export const HIGHLIGHTER_SIZE_PRESETS = [14, 22, 34] as const;
export const ERASER_SIZE_PRESETS = [6, 16, 36] as const;

export const PEN_SIZE_RANGE = { min: 1, max: 24, step: 0.5 } as const;
export const FOUNTAIN_SIZE_RANGE = PEN_SIZE_RANGE;
export const HIGHLIGHTER_SIZE_RANGE = { min: 8, max: 48, step: 1 } as const;
export const ERASER_SIZE_RANGE = { min: 6, max: 64, step: 2 } as const;

export const DEFAULT_PEN_COLOR = '#1c1917';
export const DEFAULT_FOUNTAIN_COLOR = '#1c1917';
export const DEFAULT_HIGHLIGHTER_COLOR = '#eab308';
export const DEFAULT_PEN_SIZE = 4;
export const DEFAULT_FOUNTAIN_SIZE = DEFAULT_PEN_SIZE;
export const DEFAULT_HIGHLIGHTER_SIZE = 22;
export const DEFAULT_ERASER_SIZE = 6;
export const DEFAULT_ERASER_MODE: EraserMode = 'stroke';
export const HIGHLIGHTER_OPACITY = 0.36;
export const CONSTANT_NO_PRESSURE_VALUE = 0.5;

/**
 * Asymmetric pressure-to-width multipliers for the `pen` tool, applied strictly
 * at render time so stored raw `event.pressure` values in JSON are never mutated:
 * - pressure = 0.0 -> `PEN_PRESSURE_MIN_FACTOR * size` (0.15x)
 * - pressure = 0.5 -> `PEN_PRESSURE_MID_FACTOR * size` (1.0x)
 * - pressure = 1.0 -> `PEN_PRESSURE_MAX_FACTOR * size` (1.08x)
 * Adjust these three constants to fine-tune pen pressure sensitivity.
 */
export const PEN_PRESSURE_MIN_FACTOR = 0.15;
export const PEN_PRESSURE_MID_FACTOR = 1.0;
export const PEN_PRESSURE_MAX_FACTOR = 1.08;

/**
 * Centralized tuning table for the Inkodo-inspired oblique Fountain Pen tool:
 * - Sweeps a crisp, slanted flat chisel nib (`nibAngleDeg: -38°`, classic `/` angle,
 *   ~4.5:1 aspect ratio) so downstrokes (`↘`, `↓`) are broad and bold while up-right
 *   cross-strokes (`↗`) are razor-thin, with sharp slightly slanted start/end edges.
 * - `thinning: 0.35` adds graceful pressure flex (`0.65x..1.35x`) on top of directional variation.
 */
export const FOUNTAIN_PEN_CONFIG = {
  thinning: 0.35,
  smoothing: 0.25,
  streamline: 0,
  nibAngleDeg: -38,
  nibWidthScale: 1.15,
  nibAspectRatio: 0.22,
} as const;

/**
 * Faithful pen parameters:
 * - When Pen Pressure is enabled (`thinning > 0`), rendering maps pressure
 *   asymmetrically via `mapPenPressureFactor` (`0.2x -> 1.0x -> 2.0x`).
 * - When Pen Pressure is disabled (`thinning === 0`), width is strictly `1.0x size`.
 * - `streamline: 0` eliminates pointer lag and lift-off jumps.
 */
export const DEFAULT_PEN_STYLE: StrokeStyle = {
  color: DEFAULT_PEN_COLOR,
  size: DEFAULT_PEN_SIZE,
  opacity: 1,
  thinning: 0.8,
  smoothing: 0.25,
  streamline: 0,
};

const EMPTY_BOUNDS: BoundingBox = {
  minX: 0,
  minY: 0,
  maxX: 0,
  maxY: 0,
};

/**
 * Corner dot-product threshold below which a vertex is treated as an intentional
 * crisp corner (e.g. 'V', 'M', 'W', 'L', '7', or a sudden 180-degree flick)
 * rather than rounded with a wide Bezier arc.
 */
const SHARP_CORNER_DOT_THRESHOLD = 0.05;

/**
 * Resolves the effective `simulatePressure` flag for a new stroke based on the
 * active ink tool, hardware pointer type, and user's Pen Pressure toggle:
 * - Pen / Highlighter with Pen Pressure OFF -> `false` (paired with `thinning: 0` for uniform width).
 * - Fountain Pen with Pen Pressure ON + hardware pen -> `false` (real stylus pressure).
 * - Fountain Pen with Pen Pressure OFF OR mouse/touch -> `true` (velocity-driven calligraphy).
 */
export function resolveSimulatePressure(
  tool: InkTool,
  pointerType: InputPointerType,
  penPressureEnabled: boolean,
): boolean {
  if (tool === 'fountain') {
    return !penPressureEnabled || pointerType !== 'pen';
  }
  if (!penPressureEnabled) {
    return false;
  }
  return pointerType !== 'pen';
}

/**
 * Resolves the effective pressure value recorded for an incoming pointer sample.
 * When Pen Pressure is disabled, hardware pressure is ignored and treated as a constant 0.5.
 */
export function resolveInputPressure(
  rawPressure: number,
  penPressureEnabled: boolean,
): number {
  if (!penPressureEnabled) {
    return CONSTANT_NO_PRESSURE_VALUE;
  }
  return clampPressure(rawPressure);
}

/**
 * Builds a StrokeStyle tailored for Pen, Fountain Pen, or Highlighter.
 * When `penPressureEnabled` is false for Pen (or Highlighter), `thinning` is locked
 * to `0` so strokes render with completely uniform width.
 */
export function createStrokeStyle(
  tool: InkTool,
  color: string,
  size: number,
  penPressureEnabled: boolean = true,
): StrokeStyle {
  if (tool === 'highlighter') {
    return {
      color,
      size,
      opacity: HIGHLIGHTER_OPACITY,
      thinning: penPressureEnabled ? 0.08 : 0,
      smoothing: 0.25,
      streamline: 0,
    };
  }

  if (tool === 'fountain') {
    return {
      color,
      size,
      opacity: 1,
      thinning: FOUNTAIN_PEN_CONFIG.thinning,
      smoothing: FOUNTAIN_PEN_CONFIG.smoothing,
      streamline: FOUNTAIN_PEN_CONFIG.streamline,
    };
  }

  return {
    color,
    size,
    opacity: 1,
    thinning: penPressureEnabled ? DEFAULT_PEN_STYLE.thinning : 0,
    smoothing: DEFAULT_PEN_STYLE.smoothing,
    streamline: DEFAULT_PEN_STYLE.streamline,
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
 * Maps a raw hardware pressure in [0, 1] to the asymmetric `pen` width factor:
 * - [0.0, 0.5] -> linear [PEN_PRESSURE_MIN_FACTOR, PEN_PRESSURE_MID_FACTOR] (0.2x..1.0x)
 * - (0.5, 1.0] -> linear [PEN_PRESSURE_MID_FACTOR, PEN_PRESSURE_MAX_FACTOR] (1.0x..2.0x)
 *
 * Applied strictly at render time so stored raw JSON `event.pressure` stays untouched.
 */
export function mapPenPressureFactor(pressure: number): number {
  const p = clampPressure(pressure);
  if (p <= 0.5) {
    const t = p / 0.5;
    return (
      PEN_PRESSURE_MIN_FACTOR +
      (PEN_PRESSURE_MID_FACTOR - PEN_PRESSURE_MIN_FACTOR) * t
    );
  }
  const t = (p - 0.5) / 0.5;
  return (
    PEN_PRESSURE_MID_FACTOR +
    (PEN_PRESSURE_MAX_FACTOR - PEN_PRESSURE_MID_FACTOR) * t
  );
}

/**
 * Computes the symmetric stroke radius for a given pressure in [0, 1]:
 * `diameter = size * (1 - thinning + 2 * thinning * pressure)`
 * - At pressure = 0.5, diameter is strictly `size`.
 * - At thinning = 0, diameter is strictly `size` for all pressures.
 */
export function computeRadiusForPressure(
  size: number,
  thinning: number,
  pressure: number,
): number {
  const safeSize = Math.max(0.25, size);
  const clampedThinning = Math.max(0, Math.min(0.9, thinning));
  if (clampedThinning === 0) {
    return safeSize * 0.5;
  }
  const p = clampPressure(pressure);
  const scale = 1 - clampedThinning + 2 * clampedThinning * p;
  return Math.max(0.15, safeSize * 0.5 * scale);
}

/**
 * Computes the effective render-time radius for a given tool and stroke style:
 * - When `style.thinning === 0` (Pen Pressure OFF), returns strictly `size / 2` (`1.0x size`).
 * - For `pen` with pressure enabled, uses the asymmetric `0.2x -> 1.0x -> 2.0x` mapping.
 * - For `fountain` and `highlighter`, keeps their own symmetric `computeRadiusForPressure` curve.
 */
export function computeToolRadiusForPressure(
  tool: InkTool,
  size: number,
  thinning: number,
  pressure: number,
): number {
  const safeSize = Math.max(0.25, size);
  if (thinning === 0) {
    return safeSize * 0.5;
  }
  if (tool === 'pen') {
    const factor = mapPenPressureFactor(pressure);
    return Math.max(0.15, safeSize * 0.5 * factor);
  }
  return computeRadiusForPressure(safeSize, thinning, pressure);
}

/**
 * Resolves per-point radii from real hardware pressure (`simulatePressure: false`)
 * or smooth velocity-based pressure (`simulatePressure: true`, for mouse or Fountain OFF).
 */
function resolvePointRadii(
  points: readonly StrokePoint[],
  style: StrokeStyle,
  simulatePressure: boolean,
  tool: InkTool,
): number[] {
  const count = points.length;
  const radii = new Array<number>(count);
  if (count === 0) {
    return radii;
  }

  if (style.thinning === 0) {
    const constantRadius = computeToolRadiusForPressure(tool, style.size, 0, 0.5);
    radii.fill(constantRadius);
    return radii;
  }

  if (!simulatePressure) {
    for (let i = 0; i < count; i += 1) {
      const pt = points[i];
      radii[i] = computeToolRadiusForPressure(
        tool,
        style.size,
        style.thinning,
        pt ? pt.pressure : 0.5,
      );
    }
    return radii;
  }

  // Smooth velocity-driven pressure simulation for mouse / non-pressure fountain mode
  const speedScale = style.size * 6 + 14;
  let simPressure = 0.5;
  radii[0] = computeToolRadiusForPressure(
    tool,
    style.size,
    style.thinning,
    simPressure,
  );

  for (let i = 1; i < count; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    if (!prev || !curr) {
      radii[i] = radii[i - 1] ?? style.size * 0.5;
      continue;
    }
    const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const target = Math.max(0.15, Math.min(0.85, 1 - dist / speedScale));
    simPressure = simPressure + (target - simPressure) * 0.28;
    radii[i] = computeToolRadiusForPressure(
      tool,
      style.size,
      style.thinning,
      simPressure,
    );
  }

  return radii;
}

/**
 * Converts world-space stroke points into a sequence of exact bi-tangent capsules
 * following an adaptive C1 midpoint quadratic Bezier centerline:
 * - Smooth curves subdivide adaptively so fast strokes never look polygonal or choppy.
 * - Sharp corners (dot < 0.05, e.g. 'V', 'M', 'Z', hairpin turns) anchor right at the
 *   recorded pen vertex with a circular join — zero self-intersections, zero bow-ties.
 * - Live preview and committed strokes produce identical capsules — zero lift-off jump.
 */
export function computeStrokeCapsules(
  points: readonly StrokePoint[],
  style: StrokeStyle,
  simulatePressure: boolean,
  tool: InkTool = 'pen',
): StrokeCapsule[] {
  const count = points.length;
  if (count === 0) {
    return [];
  }

  const radii = resolvePointRadii(points, style, simulatePressure, tool);
  const first = points[0];
  const r0 = radii[0] ?? style.size * 0.5;
  if (!first) {
    return [];
  }

  if (count === 1) {
    return [{ x0: first.x, y0: first.y, r0, x1: first.x, y1: first.y, r1: r0 }];
  }

  if (count === 2) {
    const second = points[1];
    const r1 = radii[1] ?? r0;
    if (!second) {
      return [{ x0: first.x, y0: first.y, r0, x1: first.x, y1: first.y, r1: r0 }];
    }
    return [{ x0: first.x, y0: first.y, r0, x1: second.x, y1: second.y, r1 }];
  }

  const capsules: StrokeCapsule[] = [];
  let curX = first.x;
  let curY = first.y;
  let curR = r0;

  for (let i = 1; i < count - 1; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];
    if (!prev || !curr || !next) {
      continue;
    }

    const rCurr = radii[i] ?? curR;
    const rNext = radii[i + 1] ?? rCurr;
    const midX = (curr.x + next.x) * 0.5;
    const midY = (curr.y + next.y) * 0.5;
    const midR = (rCurr + rNext) * 0.5;

    const inX = curr.x - prev.x;
    const inY = curr.y - prev.y;
    const outX = next.x - curr.x;
    const outY = next.y - curr.y;
    const lenIn = Math.hypot(inX, inY);
    const lenOut = Math.hypot(outX, outY);

    let isSharpCorner = false;
    if (lenIn > 1e-4 && lenOut > 1e-4) {
      const dot = (inX * outX + inY * outY) / (lenIn * lenOut);
      if (dot < SHARP_CORNER_DOT_THRESHOLD) {
        isSharpCorner = true;
      }
    }

    if (isSharpCorner) {
      capsules.push({
        x0: curX,
        y0: curY,
        r0: curR,
        x1: curr.x,
        y1: curr.y,
        r1: rCurr,
      });
      curX = curr.x;
      curY = curr.y;
      curR = rCurr;
      continue;
    }

    // Smooth bend: evaluate quadratic Bezier (cur -> curr -> mid) adaptively
    const chord = Math.hypot(midX - curX, midY - curY);
    const dev = Math.hypot(
      curr.x - (curX + midX) * 0.5,
      curr.y - (curY + midY) * 0.5,
    );
    const steps = Math.max(
      1,
      Math.min(20, Math.ceil(Math.max(dev / 0.08, chord / 2))),
    );

    let segX = curX;
    let segY = curY;
    let segR = curR;

    for (let s = 1; s <= steps; s += 1) {
      const t = s / steps;
      const omt = 1 - t;
      const omt2 = omt * omt;
      const twoOmtT = 2 * omt * t;
      const t2 = t * t;

      const nextX = omt2 * curX + twoOmtT * curr.x + t2 * midX;
      const nextY = omt2 * curY + twoOmtT * curr.y + t2 * midY;
      const nextR = omt2 * curR + twoOmtT * rCurr + t2 * midR;

      capsules.push({
        x0: segX,
        y0: segY,
        r0: segR,
        x1: nextX,
        y1: nextY,
        r1: nextR,
      });

      segX = nextX;
      segY = nextY;
      segR = nextR;
    }

    curX = midX;
    curY = midY;
    curR = midR;
  }

  const last = points[count - 1];
  const rLast = radii[count - 1] ?? curR;
  if (last) {
    capsules.push({
      x0: curX,
      y0: curY,
      r0: curR,
      x1: last.x,
      y1: last.y,
      r1: rLast,
    });
  }

  return capsules;
}

/**
 * Appends one convex, consistently clockwise-wound external bi-tangent capsule
 * between circles (x0, y0, r0) and (x1, y1, r1) onto a Path2D.
 * Consistent clockwise winding guarantees winding >= +1 everywhere inside the
 * stroke union under nonzero fill — mathematically impossible to self-intersect
 * or create bow-tie holes on sharp turns.
 */
function appendCapsuleToPath2D(path: Path2D, c: StrokeCapsule): void {
  const safeR0 = Math.max(0.15, c.r0);
  const safeR1 = Math.max(0.15, c.r1);
  const dx = c.x1 - c.x0;
  const dy = c.y1 - c.y0;
  const dist = Math.hypot(dx, dy);

  if (dist <= Math.abs(safeR0 - safeR1) + 1e-4) {
    const cx = safeR0 >= safeR1 ? c.x0 : c.x1;
    const cy = safeR0 >= safeR1 ? c.y0 : c.y1;
    const r = Math.max(safeR0, safeR1);
    path.moveTo(cx + r, cy);
    path.arc(cx, cy, r, 0, Math.PI * 2, false);
    path.closePath();
    return;
  }

  const cosAlpha = Math.max(-1, Math.min(1, (safeR0 - safeR1) / dist));
  const alpha = Math.acos(cosAlpha);
  const theta = Math.atan2(dy, dx);
  const aStart = theta + alpha;
  const aEnd = theta - alpha;

  path.moveTo(c.x0 + safeR0 * Math.cos(aStart), c.y0 + safeR0 * Math.sin(aStart));
  path.arc(c.x0, c.y0, safeR0, aStart, aEnd, false);
  path.arc(c.x1, c.y1, safeR1, aEnd, aStart, false);
  path.closePath();
}

function formatCapsuleSvg(c: StrokeCapsule): string {
  const safeR0 = Math.max(0.15, c.r0);
  const safeR1 = Math.max(0.15, c.r1);
  const dx = c.x1 - c.x0;
  const dy = c.y1 - c.y0;
  const dist = Math.hypot(dx, dy);

  if (dist <= Math.abs(safeR0 - safeR1) + 1e-4) {
    const cx = safeR0 >= safeR1 ? c.x0 : c.x1;
    const cy = safeR0 >= safeR1 ? c.y0 : c.y1;
    const r = Math.max(safeR0, safeR1);
    return `M ${(cx + r).toFixed(2)} ${cy.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 1 1 ${(cx - r).toFixed(2)} ${cy.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 1 1 ${(cx + r).toFixed(2)} ${cy.toFixed(2)} Z`;
  }

  const cosAlpha = Math.max(-1, Math.min(1, (safeR0 - safeR1) / dist));
  const alpha = Math.acos(cosAlpha);
  const theta = Math.atan2(dy, dx);
  const aStart = theta + alpha;
  const aEnd = theta - alpha;

  const ax0 = c.x0 + safeR0 * Math.cos(aStart);
  const ay0 = c.y0 + safeR0 * Math.sin(aStart);
  const ax1 = c.x0 + safeR0 * Math.cos(aEnd);
  const ay1 = c.y0 + safeR0 * Math.sin(aEnd);
  const bx0 = c.x1 + safeR1 * Math.cos(aEnd);
  const by0 = c.y1 + safeR1 * Math.sin(aEnd);
  const bx1 = c.x1 + safeR1 * Math.cos(aStart);
  const by1 = c.y1 + safeR1 * Math.sin(aStart);

  // Clockwise arc sweep on A is (2*PI - 2*alpha); large-arc if > PI (i.e. alpha < PI/2)
  const largeArcA = alpha < Math.PI * 0.5 ? 1 : 0;
  const largeArcB = alpha > Math.PI * 0.5 ? 1 : 0;

  return `M ${ax0.toFixed(2)} ${ay0.toFixed(2)} A ${safeR0.toFixed(2)} ${safeR0.toFixed(2)} 0 ${largeArcA} 1 ${ax1.toFixed(2)} ${ay1.toFixed(2)} L ${bx0.toFixed(2)} ${by0.toFixed(2)} A ${safeR1.toFixed(2)} ${safeR1.toFixed(2)} 0 ${largeArcB} 1 ${bx1.toFixed(2)} ${by1.toFixed(2)} Z`;
}

/**
 * Builds a closed SVG path string for a world-space stroke.
 */
export function buildStrokeSvgPath(
  points: readonly StrokePoint[],
  pointerType: InputPointerType,
  style: StrokeStyle,
  _isComplete: boolean,
  simulatePressure: boolean = pointerType !== 'pen',
  tool: InkTool = 'pen',
): string {
  if (points.length === 0) {
    return '';
  }
  if (tool === 'fountain') {
    const subpaths = computeFountainNibSubpaths(points, style, simulatePressure);
    return formatFountainSubpathsSvg(subpaths);
  }
  const capsules = computeStrokeCapsules(points, style, simulatePressure, tool);
  if (capsules.length === 0) {
    return '';
  }
  return capsules.map(formatCapsuleSvg).join(' ');
}

interface SmoothRibbonRun {
  readonly points: readonly {
    readonly x: number;
    readonly y: number;
    readonly r: number;
  }[];
}

/**
 * Samples a smooth run's centerline along its C1 midpoint quadratic Bezier curve
 * (preserving sharp corners at run boundaries).
 */
function sampleSmoothRunCenterline(
  run: readonly { readonly x: number; readonly y: number; readonly r: number }[],
): { x: number; y: number; r: number }[] {
  const n = run.length;
  const first = run[0];
  if (!first || n === 0) return [];
  if (n === 1) return [{ x: first.x, y: first.y, r: first.r }];
  if (n === 2) {
    const second = run[1]!;
    return [
      { x: first.x, y: first.y, r: first.r },
      { x: second.x, y: second.y, r: second.r },
    ];
  }

  const samples: { x: number; y: number; r: number }[] = [
    { x: first.x, y: first.y, r: first.r },
  ];
  let curX = first.x;
  let curY = first.y;
  let curR = first.r;

  for (let i = 1; i < n - 1; i += 1) {
    const curr = run[i]!;
    const next = run[i + 1]!;
    const midX = (curr.x + next.x) * 0.5;
    const midY = (curr.y + next.y) * 0.5;
    const midR = (curr.r + next.r) * 0.5;

    const chord = Math.hypot(midX - curX, midY - curY);
    const dev = Math.hypot(
      curr.x - (curX + midX) * 0.5,
      curr.y - (curY + midY) * 0.5,
    );
    const steps = Math.max(
      1,
      Math.min(14, Math.ceil(Math.max(dev / 0.12, chord / 3.0))),
    );

    for (let s = 1; s <= steps; s += 1) {
      const t = s / steps;
      const omt = 1 - t;
      const omt2 = omt * omt;
      const twoOmtT = 2 * omt * t;
      const t2 = t * t;
      const px = omt2 * curX + twoOmtT * curr.x + t2 * midX;
      const py = omt2 * curY + twoOmtT * curr.y + t2 * midY;
      const pr = omt2 * curR + twoOmtT * curr.r + t2 * midR;
      const prev = samples[samples.length - 1]!;
      if (Math.hypot(px - prev.x, py - prev.y) > 0.05) {
        samples.push({ x: px, y: py, r: pr });
      }
    }

    curX = midX;
    curY = midY;
    curR = midR;
  }

  const last = run[n - 1]!;
  const prev = samples[samples.length - 1]!;
  if (Math.hypot(last.x - prev.x, last.y - prev.y) > 0.05) {
    samples.push({ x: last.x, y: last.y, r: last.r });
  }
  return samples;
}

/**
 * Splits world-space stroke points into smooth runs separated only at intentional
 * sharp corners (dot < SHARP_CORNER_DOT_THRESHOLD), sharing corner vertices exactly.
 */
function splitIntoSmoothRuns(
  points: readonly StrokePoint[],
  radii: readonly number[],
): SmoothRibbonRun[] {
  const count = points.length;
  if (count === 0) return [];
  const first = points[0]!;
  const firstR = radii[0] ?? 1;

  if (count === 1) {
    return [{ points: [{ x: first.x, y: first.y, r: firstR }] }];
  }
  if (count === 2) {
    const second = points[1]!;
    return [
      {
        points: [
          { x: first.x, y: first.y, r: firstR },
          { x: second.x, y: second.y, r: radii[1] ?? firstR },
        ],
      },
    ];
  }

  const runs: SmoothRibbonRun[] = [];
  let current: { x: number; y: number; r: number }[] = [
    { x: first.x, y: first.y, r: firstR },
  ];

  for (let i = 1; i < count - 1; i += 1) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    const next = points[i + 1]!;
    const rCurr = radii[i] ?? firstR;

    const inX = curr.x - prev.x;
    const inY = curr.y - prev.y;
    const outX = next.x - curr.x;
    const outY = next.y - curr.y;
    const lenIn = Math.hypot(inX, inY);
    const lenOut = Math.hypot(outX, outY);

    let isSharpCorner = false;
    if (lenIn > 1e-4 && lenOut > 1e-4) {
      const dot = (inX * outX + inY * outY) / (lenIn * lenOut);
      if (dot < SHARP_CORNER_DOT_THRESHOLD) {
        isSharpCorner = true;
      }
    }

    current.push({ x: curr.x, y: curr.y, r: rCurr });
    if (isSharpCorner) {
      runs.push({ points: current });
      current = [{ x: curr.x, y: curr.y, r: rCurr }];
    }
  }

  const last = points[count - 1]!;
  current.push({ x: last.x, y: last.y, r: radii[count - 1] ?? firstR });
  runs.push({ points: current });
  return runs;
}

/**
 * Traces a single simple, clockwise-wound ribbon subpath onto a Path2D using
 * C1 midpoint quadratic Bezier curves along both left & right edges with
 * exact circular start/end caps.
 */
function traceRibbonSubpathToPath2D(
  path: Path2D,
  left: readonly { readonly x: number; readonly y: number }[],
  right: readonly { readonly x: number; readonly y: number }[],
  startCenter: { readonly x: number; readonly y: number; readonly r: number },
  endCenter: { readonly x: number; readonly y: number; readonly r: number },
  startTheta: number,
  endTheta: number,
): void {
  const n = left.length;
  if (n < 2 || right.length !== n) return;

  const l0 = left[0]!;
  path.moveTo(l0.x, l0.y);

  // Forward left edge (C1 quadratic Bezier midpoint curve)
  for (let i = 1; i < n - 1; i += 1) {
    const curr = left[i]!;
    const next = left[i + 1]!;
    path.quadraticCurveTo(
      curr.x,
      curr.y,
      (curr.x + next.x) * 0.5,
      (curr.y + next.y) * 0.5,
    );
  }
  const lLast = left[n - 1]!;
  path.lineTo(lLast.x, lLast.y);

  // Exact outer clockwise end cap (angle sweeps from endTheta - PI/2 to endTheta + PI/2)
  path.arc(
    endCenter.x,
    endCenter.y,
    endCenter.r,
    endTheta - Math.PI * 0.5,
    endTheta + Math.PI * 0.5,
    false,
  );

  // Reversed right edge (C1 quadratic Bezier midpoint curve)
  for (let i = n - 2; i >= 1; i -= 1) {
    const curr = right[i]!;
    const next = right[i - 1]!;
    path.quadraticCurveTo(
      curr.x,
      curr.y,
      (curr.x + next.x) * 0.5,
      (curr.y + next.y) * 0.5,
    );
  }
  const r0 = right[0]!;
  path.lineTo(r0.x, r0.y);

  // Exact outer clockwise start cap (angle sweeps from startTheta + PI/2 to startTheta + 3*PI/2)
  path.arc(
    startCenter.x,
    startCenter.y,
    startCenter.r,
    startTheta + Math.PI * 0.5,
    startTheta + Math.PI * 1.5,
    false,
  );

  path.closePath();
}

/**
 * Converts a stroke into clean, non-overlapping single-contour C1 quadratic Bezier
 * ribbons (one subpath per smooth run, automatically splitting only at sharp corners
 * or ultra-tight inner-curvature fold-backs). Eliminating overlapping capsule subpaths
 * lets Skia rasterize edges with pure 256-level analytic anti-aliasing.
 */
function appendSmoothRibbonsToPath2D(
  path: Path2D,
  points: readonly StrokePoint[],
  style: StrokeStyle,
  simulatePressure: boolean,
  tool: InkTool,
): void {
  const count = points.length;
  if (count === 0) return;

  const radii = resolvePointRadii(points, style, simulatePressure, tool);
  const runs = splitIntoSmoothRuns(points, radii);

  for (let rIdx = 0; rIdx < runs.length; rIdx += 1) {
    const run = runs[rIdx];
    if (!run) continue;
    const samples = sampleSmoothRunCenterline(run.points);
    const m = samples.length;
    if (m === 0) continue;

    if (m === 1) {
      const s = samples[0]!;
      const safeR = Math.max(0.15, s.r);
      path.moveTo(s.x + safeR, s.y);
      path.arc(s.x, s.y, safeR, 0, Math.PI * 2, false);
      path.closePath();
      continue;
    }

    if (m === 2) {
      const a = samples[0]!;
      const b = samples[1]!;
      appendCapsuleToPath2D(path, {
        x0: a.x,
        y0: a.y,
        r0: a.r,
        x1: b.x,
        y1: b.y,
        r1: b.r,
      });
      continue;
    }

    // Compute smooth unit tangent angles and left/right edge rails
    const thetas: number[] = new Array<number>(m);
    const left: { x: number; y: number }[] = new Array(m);
    const right: { x: number; y: number }[] = new Array(m);

    for (let i = 0; i < m; i += 1) {
      const prev = samples[Math.max(0, i - 1)]!;
      const curr = samples[i]!;
      const next = samples[Math.min(m - 1, i + 1)]!;
      const tx = next.x - prev.x;
      const ty = next.y - prev.y;
      const len = Math.hypot(tx, ty);
      const theta = len > 1e-6 ? Math.atan2(ty, tx) : (thetas[i - 1] ?? 0);
      thetas[i] = theta;

      const ux = Math.cos(theta);
      const uy = Math.sin(theta);
      // In y-down screen coordinates: left normal = (uy, -ux), right normal = (-uy, ux)
      const r = Math.max(0.15, curr.r);
      left[i] = { x: curr.x + uy * r, y: curr.y - ux * r };
      right[i] = { x: curr.x - uy * r, y: curr.y + ux * r };
    }

    // Split only if local curvature is tighter than stroke radius (inner rail folds back)
    // or if radius changes faster than arc step (steep taper engulfment).
    let segStart = 0;
    for (let i = 1; i < m; i += 1) {
      const prevP = samples[i - 1]!;
      const currP = samples[i]!;
      const dpx = currP.x - prevP.x;
      const dpy = currP.y - prevP.y;
      const dpLen = Math.hypot(dpx, dpy);

      const prevL = left[i - 1]!;
      const currL = left[i]!;
      const prevR = right[i - 1]!;
      const currR = right[i]!;

      const dlDot = (currL.x - prevL.x) * dpx + (currL.y - prevL.y) * dpy;
      const drDot = (currR.x - prevR.x) * dpx + (currR.y - prevR.y) * dpy;
      const steepTaper = dpLen <= Math.abs(currP.r - prevP.r) + 0.01;

      if (dlDot < 0 || drDot < 0 || steepTaper) {
        if (i - 1 > segStart) {
          traceRibbonSubpathToPath2D(
            path,
            left.slice(segStart, i),
            right.slice(segStart, i),
            {
              x: samples[segStart]!.x,
              y: samples[segStart]!.y,
              r: Math.max(0.15, samples[segStart]!.r),
            },
            {
              x: samples[i - 1]!.x,
              y: samples[i - 1]!.y,
              r: Math.max(0.15, samples[i - 1]!.r),
            },
            thetas[segStart] ?? 0,
            thetas[i - 1] ?? 0,
          );
        }
        // Bridge the tight step cleanly with a single convex capsule
        appendCapsuleToPath2D(path, {
          x0: prevP.x,
          y0: prevP.y,
          r0: prevP.r,
          x1: currP.x,
          y1: currP.y,
          r1: currP.r,
        });
        segStart = i;
      }
    }

    if (m - 1 > segStart) {
      traceRibbonSubpathToPath2D(
        path,
        left.slice(segStart),
        right.slice(segStart),
        {
          x: samples[segStart]!.x,
          y: samples[segStart]!.y,
          r: Math.max(0.15, samples[segStart]!.r),
        },
        {
          x: samples[m - 1]!.x,
          y: samples[m - 1]!.y,
          r: Math.max(0.15, samples[m - 1]!.r),
        },
        thetas[segStart] ?? 0,
        thetas[m - 1] ?? 0,
      );
    }
  }
}

/**
 * Per-tool Taubin zero-shrinkage geometric curve smoothing passes applied strictly
 * at render time (never mutating stored JSON points, and identical between live
 * preview and committed strokes so there is zero jump on pointerup).
 */
export const TOOL_TAUBIN_PASSES: Record<InkTool, number> = {
  pen: 3,
  fountain: 3,
  highlighter: 4,
};

const TAUBIN_LAMBDA = 0.45;
const TAUBIN_MU = -0.41;
const TAUBIN_CORNER_DOT_THRESHOLD = 0.35;

/**
 * Corner-preserving Taubin (lambda / mu) zero-shrinkage low-pass geometric filter:
 * - Eliminates high-frequency hand wobble & micro-kinks for Samsung Notes / Inkodo smoothness.
 * - Preserves small circular loops ('o', 'a', 'e', '8') with <0.6% shrinkage (unlike standard Gaussian blur).
 * - Pins endpoints and multi-scale verified sharp corners (V, M, W, Z, L, 7) with 0px distortion.
 * - Leaves pressure values untouched and never mutates input arrays.
 */
export function smoothStrokePoints(
  points: readonly StrokePoint[],
  tool: InkTool = 'pen',
): StrokePoint[] {
  const n = points.length;
  if (n < 4) {
    return points.slice();
  }

  const passes = TOOL_TAUBIN_PASSES[tool];
  if (passes <= 0) {
    return points.slice();
  }

  // Detect endpoints and genuine multi-scale sharp corners (not 1-step micro-tremor)
  const pinned = new Uint8Array(n);
  pinned[0] = 1;
  pinned[n - 1] = 1;

  for (let i = 1; i < n - 1; i += 1) {
    const p1 = points[i - 1]!;
    const curr = points[i]!;
    const n1 = points[i + 1]!;
    const ax = curr.x - p1.x;
    const ay = curr.y - p1.y;
    const bx = n1.x - curr.x;
    const by = n1.y - curr.y;
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    if (la <= 1e-4 || lb <= 1e-4) continue;
    if ((ax * bx + ay * by) / (la * lb) >= TAUBIN_CORNER_DOT_THRESHOLD) continue;

    // Confirm real corner across 2-step macro span so oscillating tremor is NOT pinned
    const p2 = points[Math.max(0, i - 2)]!;
    const n2 = points[Math.min(n - 1, i + 2)]!;
    const max = curr.x - p2.x;
    const may = curr.y - p2.y;
    const mbx = n2.x - curr.x;
    const mby = n2.y - curr.y;
    const mla = Math.hypot(max, may);
    const mlb = Math.hypot(mbx, mby);
    if (
      mla > 1e-4 &&
      mlb > 1e-4 &&
      (max * mbx + may * mby) / (mla * mlb) < TAUBIN_CORNER_DOT_THRESHOLD
    ) {
      pinned[i] = 1;
    }
  }

  let cur: StrokePoint[] = points.map((p) => ({
    x: p.x,
    y: p.y,
    pressure: p.pressure,
  }));

  const runPass = (factor: number) => {
    const next: StrokePoint[] = new Array<StrokePoint>(n);
    next[0] = cur[0]!;
    next[n - 1] = cur[n - 1]!;
    for (let i = 1; i < n - 1; i += 1) {
      const c = cur[i]!;
      if (pinned[i]) {
        next[i] = c;
        continue;
      }
      const prev = cur[i - 1]!;
      const after = cur[i + 1]!;
      next[i] = {
        x: c.x + factor * (0.5 * (prev.x + after.x) - c.x),
        y: c.y + factor * (0.5 * (prev.y + after.y) - c.y),
        pressure: c.pressure,
      };
    }
    cur = next;
  };

  for (let p = 0; p < passes; p += 1) {
    runPass(TAUBIN_LAMBDA);
    runPass(TAUBIN_MU);
  }

  return cur;
}

interface NibPoint {
  readonly x: number;
  readonly y: number;
}

export type FountainNibSubpath =
  | {
      readonly kind: 'polygon';
      readonly vertices: readonly NibPoint[];
    }
  | {
      readonly kind: 'ribbon';
      readonly left: readonly NibPoint[];
      readonly right: readonly NibPoint[];
      readonly frontCorner: NibPoint;
      readonly backCorner: NibPoint;
    };

const FOUNTAIN_NIB_ANGLE_RAD = (FOUNTAIN_PEN_CONFIG.nibAngleDeg * Math.PI) / 180;
const FOUNTAIN_UX = Math.cos(FOUNTAIN_NIB_ANGLE_RAD);
const FOUNTAIN_UY = Math.sin(FOUNTAIN_NIB_ANGLE_RAD);
// 90° clockwise perpendicular in y-down screen coordinates
const FOUNTAIN_VX = -FOUNTAIN_UY;
const FOUNTAIN_VY = FOUNTAIN_UX;

/**
 * Returns the 4 clockwise-ordered corners of the oblique rectangular fountain nib
 * centered at `(px, py)` with base radius `r`.
 */
function computeObliqueNibCorners(
  px: number,
  py: number,
  r: number,
): readonly [NibPoint, NibPoint, NibPoint, NibPoint] {
  const hw = Math.max(0.25, r * FOUNTAIN_PEN_CONFIG.nibWidthScale);
  const ht = Math.max(0.15, hw * FOUNTAIN_PEN_CONFIG.nibAspectRatio);
  const ux = FOUNTAIN_UX * hw;
  const uy = FOUNTAIN_UY * hw;
  const vx = FOUNTAIN_VX * ht;
  const vy = FOUNTAIN_VY * ht;
  return [
    { x: px + ux - vx, y: py + uy - vy }, // 0
    { x: px + ux + vx, y: py + uy + vy }, // 1
    { x: px - ux + vx, y: py - uy + vy }, // 2
    { x: px - ux - vx, y: py - uy - vy }, // 3
  ];
}

function selectNibLeftCornerIndex(tx: number, ty: number): number {
  const nlx = ty;
  const nly = -tx;
  const hw = 1;
  const ht = FOUNTAIN_PEN_CONFIG.nibAspectRatio;
  const ux = FOUNTAIN_UX * hw;
  const uy = FOUNTAIN_UY * hw;
  const vx = FOUNTAIN_VX * ht;
  const vy = FOUNTAIN_VY * ht;
  const rel: readonly [number, number][] = [
    [ux - vx, uy - vy],
    [ux + vx, uy + vy],
    [-ux + vx, -uy + vy],
    [-ux - vx, -uy - vy],
  ];

  let bestIdx = 0;
  let bestScore = -Infinity;
  for (let k = 0; k < 4; k += 1) {
    const corner = rel[k]!;
    const leftDot = corner[0] * nlx + corner[1] * nly;
    const frontDot = corner[0] * tx + corner[1] * ty;
    const score = leftDot + frontDot * 1e-6;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = k;
    }
  }
  return bestIdx;
}

/**
 * Computes clean single-contour clockwise oblique-nib subpaths for an Inkodo-style
 * Fountain Pen stroke. Splitting cleanly only when the stroke crosses a nib axis
 * quadrant or sharp corner guarantees razor-sharp oblique edges, authentic directional
 * thick/thin calligraphy, zero self-intersections, and full 256-level Skia AA.
 */
export function computeFountainNibSubpaths(
  points: readonly StrokePoint[],
  style: StrokeStyle,
  simulatePressure: boolean,
): FountainNibSubpath[] {
  const subpaths: FountainNibSubpath[] = [];
  if (points.length === 0) return subpaths;

  const smoothed = smoothStrokePoints(points, 'fountain');
  const radii = resolvePointRadii(smoothed, style, simulatePressure, 'fountain');
  const runs = splitIntoSmoothRuns(smoothed, radii);

  for (let rIdx = 0; rIdx < runs.length; rIdx += 1) {
    const run = runs[rIdx];
    if (!run) continue;
    const samples = sampleSmoothRunCenterline(run.points);
    const m = samples.length;
    if (m === 0) continue;

    if (m === 1) {
      const s = samples[0]!;
      subpaths.push({
        kind: 'polygon',
        vertices: computeObliqueNibCorners(s.x, s.y, s.r),
      });
      continue;
    }

    const corners: (readonly [NibPoint, NibPoint, NibPoint, NibPoint])[] =
      new Array(m);
    for (let i = 0; i < m; i += 1) {
      const s = samples[i]!;
      corners[i] = computeObliqueNibCorners(s.x, s.y, s.r);
    }

    const segLeftIdx = new Array<number>(m - 1);
    for (let i = 0; i < m - 1; i += 1) {
      const a = samples[i]!;
      const b = samples[i + 1]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-6) {
        segLeftIdx[i] = selectNibLeftCornerIndex(dx / len, dy / len);
      } else {
        segLeftIdx[i] = segLeftIdx[i - 1] ?? 0;
      }
    }

    let segStart = 0;
    let activeIdxL = segLeftIdx[0] ?? 0;

    const flushSegmentRange = (startIdx: number, endIdx: number, idxL: number) => {
      if (endIdx <= startIdx) return;
      const idxF = (idxL + 1) % 4;
      const idxR = (idxL + 2) % 4;
      const idxB = (idxL + 3) % 4;

      if (endIdx === startIdx + 1) {
        const cA = corners[startIdx]!;
        const cB = corners[endIdx]!;
        subpaths.push({
          kind: 'polygon',
          vertices: [cA[idxL]!, cB[idxL]!, cB[idxF]!, cB[idxR]!, cA[idxR]!, cA[idxB]!],
        });
        return;
      }

      const left: NibPoint[] = [];
      const right: NibPoint[] = [];
      for (let k = startIdx; k <= endIdx; k += 1) {
        const ck = corners[k]!;
        left.push(ck[idxL]!);
        right.push(ck[idxR]!);
      }

      subpaths.push({
        kind: 'ribbon',
        left,
        right,
        frontCorner: corners[endIdx]![idxF]!,
        backCorner: corners[startIdx]![idxB]!,
      });
    };

    for (let i = 1; i < m - 1; i += 1) {
      const nextIdxL = segLeftIdx[i] ?? activeIdxL;
      const a = samples[i]!;
      const b = samples[i + 1]!;
      const dpx = b.x - a.x;
      const dpy = b.y - a.y;

      const idxR = (activeIdxL + 2) % 4;
      const cPrev = corners[i]!;
      const cNext = corners[i + 1]!;
      const dlDot =
        (cNext[activeIdxL]!.x - cPrev[activeIdxL]!.x) * dpx +
        (cNext[activeIdxL]!.y - cPrev[activeIdxL]!.y) * dpy;
      const drDot =
        (cNext[idxR]!.x - cPrev[idxR]!.x) * dpx +
        (cNext[idxR]!.y - cPrev[idxR]!.y) * dpy;

      if (nextIdxL !== activeIdxL || dlDot < 0 || drDot < 0) {
        flushSegmentRange(segStart, i, activeIdxL);
        segStart = i;
        activeIdxL = nextIdxL;
      }
    }

    flushSegmentRange(segStart, m - 1, activeIdxL);
  }

  return subpaths;
}

function appendFountainSubpathsToPath2D(
  path: Path2D,
  subpaths: readonly FountainNibSubpath[],
): void {
  for (let s = 0; s < subpaths.length; s += 1) {
    const sub = subpaths[s];
    if (!sub) continue;

    if (sub.kind === 'polygon') {
      const v = sub.vertices;
      if (v.length < 3) continue;
      path.moveTo(v[0]!.x, v[0]!.y);
      for (let i = 1; i < v.length; i += 1) {
        path.lineTo(v[i]!.x, v[i]!.y);
      }
      path.closePath();
      continue;
    }

    const { left, right, frontCorner, backCorner } = sub;
    const n = left.length;
    if (n < 2) continue;

    path.moveTo(left[0]!.x, left[0]!.y);
    for (let i = 1; i < n - 1; i += 1) {
      const curr = left[i]!;
      const next = left[i + 1]!;
      path.quadraticCurveTo(
        curr.x,
        curr.y,
        (curr.x + next.x) * 0.5,
        (curr.y + next.y) * 0.5,
      );
    }
    path.lineTo(left[n - 1]!.x, left[n - 1]!.y);

    // Sharp slanted oblique end chisel cap
    path.lineTo(frontCorner.x, frontCorner.y);
    path.lineTo(right[n - 1]!.x, right[n - 1]!.y);

    for (let i = n - 2; i >= 1; i -= 1) {
      const curr = right[i]!;
      const next = right[i - 1]!;
      path.quadraticCurveTo(
        curr.x,
        curr.y,
        (curr.x + next.x) * 0.5,
        (curr.y + next.y) * 0.5,
      );
    }
    path.lineTo(right[0]!.x, right[0]!.y);

    // Sharp slanted oblique start chisel cap
    path.lineTo(backCorner.x, backCorner.y);
    path.closePath();
  }
}

function formatFountainSubpathsSvg(
  subpaths: readonly FountainNibSubpath[],
): string {
  const parts: string[] = [];
  for (let s = 0; s < subpaths.length; s += 1) {
    const sub = subpaths[s];
    if (!sub) continue;

    if (sub.kind === 'polygon') {
      const v = sub.vertices;
      if (v.length < 3) continue;
      const cmds = [`M ${v[0]!.x.toFixed(2)} ${v[0]!.y.toFixed(2)}`];
      for (let i = 1; i < v.length; i += 1) {
        cmds.push(`L ${v[i]!.x.toFixed(2)} ${v[i]!.y.toFixed(2)}`);
      }
      cmds.push('Z');
      parts.push(cmds.join(' '));
      continue;
    }

    const { left, right, frontCorner, backCorner } = sub;
    const n = left.length;
    if (n < 2) continue;
    const cmds = [`M ${left[0]!.x.toFixed(2)} ${left[0]!.y.toFixed(2)}`];
    for (let i = 1; i < n - 1; i += 1) {
      const curr = left[i]!;
      const next = left[i + 1]!;
      cmds.push(
        `Q ${curr.x.toFixed(2)} ${curr.y.toFixed(2)} ${((curr.x + next.x) * 0.5).toFixed(2)} ${((curr.y + next.y) * 0.5).toFixed(2)}`,
      );
    }
    cmds.push(`L ${left[n - 1]!.x.toFixed(2)} ${left[n - 1]!.y.toFixed(2)}`);
    cmds.push(`L ${frontCorner.x.toFixed(2)} ${frontCorner.y.toFixed(2)}`);
    cmds.push(`L ${right[n - 1]!.x.toFixed(2)} ${right[n - 1]!.y.toFixed(2)}`);
    for (let i = n - 2; i >= 1; i -= 1) {
      const curr = right[i]!;
      const next = right[i - 1]!;
      cmds.push(
        `Q ${curr.x.toFixed(2)} ${curr.y.toFixed(2)} ${((curr.x + next.x) * 0.5).toFixed(2)} ${((curr.y + next.y) * 0.5).toFixed(2)}`,
      );
    }
    cmds.push(`L ${right[0]!.x.toFixed(2)} ${right[0]!.y.toFixed(2)}`);
    cmds.push(`L ${backCorner.x.toFixed(2)} ${backCorner.y.toFixed(2)} Z`);
    parts.push(cmds.join(' '));
  }
  return parts.join(' ');
}

/**
 * Builds a world-space Path2D object ready for silky-smooth anti-aliased Canvas 2D rendering.
 * - `fountain`: Inkodo-style oblique flat chisel nib (`-38°`) with sharp slanted edges and
 *   natural directional thick/thin calligraphy.
 * - `pen` / `highlighter`: Taubin zero-shrinkage smoothing + clean single-contour C1 Bezier ribbons.
 */
export function buildStrokePath2D(
  points: readonly StrokePoint[],
  pointerType: InputPointerType,
  style: StrokeStyle,
  _isComplete: boolean,
  simulatePressure: boolean = pointerType !== 'pen',
  tool: InkTool = 'pen',
): Path2D {
  const path = new Path2D();
  if (tool === 'fountain') {
    const subpaths = computeFountainNibSubpaths(points, style, simulatePressure);
    appendFountainSubpathsToPath2D(path, subpaths);
    return path;
  }
  const smoothed =
    style.smoothing === 0 ? points : smoothStrokePoints(points, tool);
  appendSmoothRibbonsToPath2D(path, smoothed, style, simulatePressure, tool);
  return path;
}

/**
 * Builds a single continuous C1 quadratic Bezier centerline Path2D matching the
 * exact smoothed centerline of `buildStrokePath2D` (including crisp sharp corners).
 * Used by the renderer for smooth pre-filtered anti-aliasing when zoomed out.
 */
export function buildStrokeCenterPath2D(
  points: readonly StrokePoint[],
  tool: InkTool = 'pen',
  skipSmoothing: boolean = false,
): Path2D {
  const path = new Path2D();
  const smoothed = skipSmoothing ? points : smoothStrokePoints(points, tool);
  const count = smoothed.length;
  if (count === 0) {
    return path;
  }

  const first = smoothed[0];
  if (!first) {
    return path;
  }

  if (count === 1) {
    path.moveTo(first.x, first.y);
    path.lineTo(first.x + 1e-3, first.y);
    return path;
  }

  if (count === 2) {
    const second = smoothed[1];
    if (!second) {
      return path;
    }
    path.moveTo(first.x, first.y);
    path.lineTo(second.x, second.y);
    return path;
  }

  path.moveTo(first.x, first.y);

  for (let i = 1; i < count - 1; i += 1) {
    const prev = smoothed[i - 1];
    const curr = smoothed[i];
    const next = smoothed[i + 1];
    if (!prev || !curr || !next) {
      continue;
    }

    const inX = curr.x - prev.x;
    const inY = curr.y - prev.y;
    const outX = next.x - curr.x;
    const outY = next.y - curr.y;
    const lenIn = Math.hypot(inX, inY);
    const lenOut = Math.hypot(outX, outY);

    let isSharpCorner = false;
    if (lenIn > 1e-4 && lenOut > 1e-4) {
      const dot = (inX * outX + inY * outY) / (lenIn * lenOut);
      if (dot < SHARP_CORNER_DOT_THRESHOLD) {
        isSharpCorner = true;
      }
    }

    if (isSharpCorner) {
      path.lineTo(curr.x, curr.y);
    } else {
      path.quadraticCurveTo(
        curr.x,
        curr.y,
        (curr.x + next.x) * 0.5,
        (curr.y + next.y) * 0.5,
      );
    }
  }

  const last = smoothed[count - 1];
  if (last) {
    path.lineTo(last.x, last.y);
  }

  return path;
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
 * world-space Path2D using the stroke's own saved `simulatePressure` & `style`.
 */
export function hydrateRenderStroke(data: StrokeData): RenderStroke {
  return {
    ...data,
    path2d: buildStrokePath2D(
      data.points,
      data.pointerType,
      data.style,
      true,
      data.simulatePressure,
      data.tool,
    ),
    centerPath2d: buildStrokeCenterPath2D(
      data.points,
      data.tool,
      data.style.smoothing === 0,
    ),
  };
}

export const DARK_MODE_INK_COLOR = '#f2efe9';
export const LIGHT_MODE_INK_COLOR = '#1c1917';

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
 * Returns true if the color is pure white or a near-white neutral (e.g. #ffffff, #f2efe9).
 */
export function isLightNeutralColor(color: string): boolean {
  const rgb = parseHexRgb(color);
  if (!rgb) {
    return false;
  }
  const [r, g, b] = rgb;
  const maxChannel = Math.max(r, g, b);
  const minChannel = Math.min(r, g, b);
  return minChannel >= 218 && maxChannel - minChannel <= 18;
}

/**
 * Maps stored ink color to its render-time display color for the active note's paper:
 * - On dark paper: black/dark neutral ink displays as white (#f2efe9).
 * - On light paper: white/near-white neutral ink displays as dark ink (#1c1917).
 * Never mutates persisted JSON data or Undo/Redo history.
 */
export function resolveInkDisplayColor(
  storedColor: string,
  theme: PaperTheme,
): string {
  if (theme === 'dark' && isDarkNeutralColor(storedColor)) {
    return DARK_MODE_INK_COLOR;
  }
  if (theme === 'light' && isLightNeutralColor(storedColor)) {
    return LIGHT_MODE_INK_COLOR;
  }
  return storedColor;
}

/**
 * Strips runtime-only Path2D handles from RenderStroke entries for clean JSON persistence.
 */
export function toSerializableStrokes(
  strokes: readonly RenderStroke[],
): StrokeData[] {
  return strokes.map(
    ({ path2d: _ignored, centerPath2d: _ignoredCenter, ...serializable }) =>
      serializable,
  );
}
