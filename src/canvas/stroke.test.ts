import { describe, expect, it } from 'vitest';
import {
  CONSTANT_NO_PRESSURE_VALUE,
  DARK_MODE_INK_COLOR,
  LIGHT_MODE_INK_COLOR,
  DEFAULT_PEN_STYLE,
  FOUNTAIN_PEN_CONFIG,
  HIGHLIGHTER_OPACITY,
  PEN_PRESSURE_MAX_FACTOR,
  PEN_PRESSURE_MID_FACTOR,
  PEN_PRESSURE_MIN_FACTOR,
  buildStrokeSvgPath,
  clampPressure,
  computeFountainNibSubpaths,
  computeRadiusForPressure,
  computeStrokeBounds,
  computeStrokeCapsules,
  computeToolRadiusForPressure,
  createStrokeStyle,
  mapPenPressureFactor,
  normalizePointerType,
  resolveInkDisplayColor,
  resolveInputPressure,
  resolveSimulatePressure,
  smoothStrokePoints,
} from './stroke.ts';

describe('stroke generation, capsule Bezier sweep, pressure range, and fountain pen', () => {
  it('resolves simulatePressure and thinning accurately for Pen and Fountain Pen', () => {
    // Pen Pressure ON: pen uses real stylus pressure, mouse simulates
    expect(resolveSimulatePressure('pen', 'pen', true)).toBe(false);
    expect(resolveSimulatePressure('pen', 'mouse', true)).toBe(true);
    expect(createStrokeStyle('pen', '#18181b', 4, true).thinning).toBe(
      DEFAULT_PEN_STYLE.thinning,
    );

    // Pen Pressure OFF: pen uses uniform width (thinning: 0, simulatePressure: false, constant 0.5 pressure)
    expect(resolveSimulatePressure('pen', 'pen', false)).toBe(false);
    expect(resolveSimulatePressure('pen', 'mouse', false)).toBe(false);
    expect(createStrokeStyle('pen', '#18181b', 4, false).thinning).toBe(0);
    expect(resolveInputPressure(0.92, false)).toBe(CONSTANT_NO_PRESSURE_VALUE);
    expect(resolveInputPressure(0.92, true)).toBe(0.92);

    // Fountain Pen: real pressure when ON + pen; velocity simulation when OFF or mouse
    expect(resolveSimulatePressure('fountain', 'pen', true)).toBe(false);
    expect(resolveSimulatePressure('fountain', 'pen', false)).toBe(true);
    expect(resolveSimulatePressure('fountain', 'mouse', true)).toBe(true);
    expect(resolveSimulatePressure('fountain', 'mouse', false)).toBe(true);

    const fountainStyle = createStrokeStyle('fountain', '#18181b', 5, false);
    expect(fountainStyle.thinning).toBe(FOUNTAIN_PEN_CONFIG.thinning);
    expect(fountainStyle.smoothing).toBe(FOUNTAIN_PEN_CONFIG.smoothing);
    expect(fountainStyle.streamline).toBe(FOUNTAIN_PEN_CONFIG.streamline);
  });

  it('maps pen pressure asymmetrically from 0.15x to 1.08x centered at 1.0x (0.3..2.16 for size=2)', () => {
    expect(PEN_PRESSURE_MIN_FACTOR).toBe(0.15);
    expect(PEN_PRESSURE_MID_FACTOR).toBe(1.0);
    expect(PEN_PRESSURE_MAX_FACTOR).toBe(1.08);

    expect(mapPenPressureFactor(-0.5)).toBeCloseTo(0.15, 5);
    expect(mapPenPressureFactor(0.0)).toBeCloseTo(0.15, 5);
    expect(mapPenPressureFactor(0.25)).toBeCloseTo(0.575, 5);
    expect(mapPenPressureFactor(0.5)).toBeCloseTo(1.0, 5);
    expect(mapPenPressureFactor(0.75)).toBeCloseTo(1.04, 5);
    expect(mapPenPressureFactor(1.0)).toBeCloseTo(1.08, 5);
    expect(mapPenPressureFactor(1.5)).toBeCloseTo(1.08, 5);

    // Pen with pressure enabled at size = 2: 0.3, 1.15, 2.0, 2.08, 2.16
    const penStyle = createStrokeStyle('pen', '#1c1917', 2, true);
    const penSamples: readonly [number, number][] = [
      [0.0, 0.3],
      [0.25, 1.15],
      [0.5, 2.0],
      [0.75, 2.08],
      [1.0, 2.16],
    ];
    for (const [pressure, expectedWidth] of penSamples) {
      const diameter =
        computeToolRadiusForPressure('pen', 2, penStyle.thinning, pressure) * 2;
      expect(diameter).toBeCloseTo(expectedWidth, 3);

      const capsules = computeStrokeCapsules(
        [
          { x: 0, y: 0, pressure },
          { x: 20, y: 0, pressure },
        ],
        penStyle,
        false,
        'pen',
      );
      expect(capsules[0]!.r0 * 2).toBeCloseTo(expectedWidth, 3);
      expect(capsules[0]!.r1 * 2).toBeCloseTo(expectedWidth, 3);
    }

    // Pen with Pen Pressure OFF at size = 2: strictly 2.0 across all pressures
    const uniformStyle = createStrokeStyle('pen', '#1c1917', 2, false);
    for (const pressure of [0.0, 0.25, 0.5, 0.75, 1.0]) {
      const diameter =
        computeToolRadiusForPressure('pen', 2, uniformStyle.thinning, pressure) * 2;
      expect(diameter).toBeCloseTo(2.0, 3);
    }

    // Fountain pen pressure flex: 0.65x..1.35x around size (1.3px..2.7px for size = 2)
    const fountainStyle = createStrokeStyle('fountain', '#1c1917', 2, true);
    expect(
      computeToolRadiusForPressure('fountain', 2, fountainStyle.thinning, 0) * 2,
    ).toBeCloseTo(1.3, 3);
    expect(
      computeToolRadiusForPressure('fountain', 2, fountainStyle.thinning, 0.5) * 2,
    ).toBeCloseTo(2.0, 3);
    expect(
      computeToolRadiusForPressure('fountain', 2, fountainStyle.thinning, 1) * 2,
    ).toBeCloseTo(2.7, 3);

    // Highlighter keeps its own symmetric subtle thinning
    const hlStyle = createStrokeStyle('highlighter', '#eab308', 22, true);
    expect(
      computeToolRadiusForPressure('highlighter', 22, hlStyle.thinning, 0) * 2,
    ).toBeCloseTo(computeRadiusForPressure(22, hlStyle.thinning, 0) * 2, 3);
  });

  it('smoothly subdivides fast curves and anchors crisp sharp corners without self-intersection', () => {
    const style = createStrokeStyle('pen', '#1c1917', 4, true);

    // Fast smooth curve with sparse points should adaptively subdivide into multiple capsules
    const curveCapsules = computeStrokeCapsules(
      [
        { x: 0, y: 0, pressure: 0.5 },
        { x: 20, y: 2, pressure: 0.5 },
        { x: 38, y: 16, pressure: 0.5 },
      ],
      style,
      false,
    );
    expect(curveCapsules.length).toBeGreaterThan(3);

    // Sharp 90-degree corner ('L') must hit the exact vertex (0, 40) cleanly
    const cornerCapsules = computeStrokeCapsules(
      [
        { x: 0, y: 0, pressure: 0.5 },
        { x: 0, y: 40, pressure: 0.5 },
        { x: 40, y: 40, pressure: 0.5 },
      ],
      style,
      false,
    );
    expect(cornerCapsules).toHaveLength(2);
    expect(cornerCapsules[0]!.x1).toBe(0);
    expect(cornerCapsules[0]!.y1).toBe(40);
    expect(cornerCapsules[1]!.x0).toBe(0);
    expect(cornerCapsules[1]!.y0).toBe(40);

    // Preview (isComplete=false) and committed stroke (isComplete=true) are 100% identical
    const pts = [
      { x: 0, y: 0, pressure: 0.4 },
      { x: 12, y: 4, pressure: 0.5 },
      { x: 25, y: 12, pressure: 0.3 },
    ];
    expect(buildStrokeSvgPath(pts, 'pen', style, false, false, 'pen')).toBe(
      buildStrokeSvgPath(pts, 'pen', style, true, false, 'pen'),
    );
  });

  it('creates distinct styles for pen and semi-transparent highlighter', () => {
    const penStyle = createStrokeStyle('pen', '#2563eb', 6, true);
    const hlStyle = createStrokeStyle('highlighter', '#eab308', 24, true);

    expect(penStyle.opacity).toBe(1);
    expect(penStyle.color).toBe('#2563eb');
    expect(penStyle.size).toBe(6);
    expect(penStyle.streamline).toBe(0);
    expect(DEFAULT_PEN_STYLE.thinning).toBe(0.8);

    expect(hlStyle.opacity).toBe(HIGHLIGHTER_OPACITY);
    expect(hlStyle.thinning).toBeLessThan(penStyle.thinning);
    expect(hlStyle.size).toBe(24);
    expect(hlStyle.streamline).toBe(0);
  });

  it('normalizes pointerType and clamps pressure safely', () => {
    expect(normalizePointerType('pen')).toBe('pen');
    expect(normalizePointerType('mouse')).toBe('mouse');
    expect(normalizePointerType('touch')).toBe('touch');
    expect(normalizePointerType('stylus')).toBe('unknown');

    expect(clampPressure(-0.2)).toBe(0);
    expect(clampPressure(0.45)).toBe(0.45);
    expect(clampPressure(1.5)).toBe(1);
    expect(clampPressure(Number.NaN)).toBe(0);
  });

  it('smooths shaky tremor with Taubin zero-shrinkage filter while preserving sharp corners and small loops', () => {
    // 1. Shaky diagonal line (±1.5px tremor) should be strongly smoothed
    const shaky = Array.from({ length: 30 }, (_, i) => ({
      x: i * 3,
      y: i * 1.5 + (i > 0 && i < 29 ? (i % 2 === 0 ? 1.5 : -1.5) : 0),
      pressure: 0.5,
    }));
    const smoothedShaky = smoothStrokePoints(shaky, 'pen');
    const maxErrAfter = Math.max(
      ...smoothedShaky.map((p, i) => Math.abs(p.y - i * 1.5)),
    );
    expect(maxErrAfter).toBeLessThan(0.5);
    // Endpoints stay pinned at exact coordinates
    expect(smoothedShaky[0]).toEqual(shaky[0]);
    expect(smoothedShaky[smoothedShaky.length - 1]).toEqual(
      shaky[shaky.length - 1],
    );

    // 2. Small 16px circle ('o', r = 8) preserves > 98% of its radius (zero shrinkage)
    const circle = Array.from({ length: 24 }, (_, i) => {
      const a = (i / 23) * Math.PI * 2;
      return { x: 8 * Math.cos(a), y: 8 * Math.sin(a), pressure: 0.5 };
    });
    const smoothedCircle = smoothStrokePoints(circle, 'pen');
    const avgRadius =
      smoothedCircle.reduce((acc, p) => acc + Math.hypot(p.x, p.y), 0) /
      smoothedCircle.length;
    expect(avgRadius).toBeGreaterThan(7.85);

    // 3. Sharp 'M' vertices stay pinned with zero corner rounding
    const sharpM = [
      { x: 0, y: 30, pressure: 0.5 },
      { x: 5, y: 15, pressure: 0.5 },
      { x: 10, y: 0, pressure: 0.5 },
      { x: 15, y: 15, pressure: 0.5 },
      { x: 20, y: 30, pressure: 0.5 },
      { x: 25, y: 15, pressure: 0.5 },
      { x: 30, y: 0, pressure: 0.5 },
    ];
    const smoothedM = smoothStrokePoints(sharpM, 'pen');
    expect(smoothedM[2]).toEqual({ x: 10, y: 0, pressure: 0.5 });
    expect(smoothedM[4]).toEqual({ x: 20, y: 30, pressure: 0.5 });
  });

  it('sweeps an oblique chisel nib for Fountain Pen (broad down-right strokes, razor-thin up-right strokes)', () => {
    const style = createStrokeStyle('fountain', '#1c1917', 8, true);

    const measureRibbonWidth = (dx: number, dy: number) => {
      const subpaths = computeFountainNibSubpaths(
        [
          { x: 0, y: 0, pressure: 0.5 },
          { x: dx * 40, y: dy * 40, pressure: 0.5 },
        ],
        style,
        false,
      );
      expect(subpaths).toHaveLength(1);
      const sub = subpaths[0]!;
      const verts =
        sub.kind === 'polygon'
          ? sub.vertices
          : [...sub.left, sub.frontCorner, ...sub.right, sub.backCorner];
      // Project vertices onto perpendicular normal (-dy, dx)
      const len = Math.hypot(dx, dy);
      const nx = -dy / len;
      const ny = dx / len;
      const projs = verts.map((v) => v.x * nx + v.y * ny);
      return Math.max(...projs) - Math.min(...projs);
    };

    // Down-right (↘) is perpendicular to the -38° '/' nib -> broad calligraphic stroke
    const broadWidth = measureRibbonWidth(1, 1);
    // Up-right (↗) is nearly parallel to the -38° '/' nib -> razor-thin hairline stroke
    const thinWidth = measureRibbonWidth(1, -1);
    expect(broadWidth).toBeGreaterThan(thinWidth * 2.2);

    // Single dot produces a 4-vertex oblique slanted rectangle
    const dotSubs = computeFountainNibSubpaths(
      [{ x: 10, y: 10, pressure: 0.5 }],
      style,
      false,
    );
    expect(dotSubs).toHaveLength(1);
    expect(dotSubs[0]!.kind).toBe('polygon');
    if (dotSubs[0]!.kind === 'polygon') {
      expect(dotSubs[0]!.vertices).toHaveLength(4);
    }
  });

  it('builds closed SVG paths for pen, oblique fountain pen, and single-dot taps', () => {
    expect(
      buildStrokeSvgPath([], 'pen', DEFAULT_PEN_STYLE, true, false, 'pen'),
    ).toBe('');

    // Single dot (e.g. dot on 'i')
    const dotPath = buildStrokeSvgPath(
      [{ x: 10, y: 10, pressure: 0.5 }],
      'pen',
      DEFAULT_PEN_STYLE,
      true,
      false,
      'pen',
    );
    expect(dotPath.startsWith('M ')).toBe(true);
    expect(dotPath).toContain(' A ');
    expect(dotPath.endsWith(' Z')).toBe(true);

    const fountainStyle = createStrokeStyle('fountain', '#18181b', 5, true);
    const path = buildStrokeSvgPath(
      [
        { x: 0, y: 0, pressure: 0.2 },
        { x: 10, y: 4, pressure: 0.5 },
        { x: 24, y: 12, pressure: 0.8 },
      ],
      'pen',
      fountainStyle,
      true,
      false,
      'fountain',
    );

    expect(path.startsWith('M ')).toBe(true);
    expect(path).toContain(' L ');
    expect(path.endsWith(' Z')).toBe(true);
  });

  it('computes padded world-space stroke bounding boxes', () => {
    const bounds = computeStrokeBounds(
      [
        { x: 10, y: 20, pressure: 0.5 },
        { x: -5, y: 40, pressure: 0.7 },
        { x: 30, y: 5, pressure: 0.3 },
      ],
      6,
    );

    expect(bounds).toEqual({
      minX: -11,
      minY: -1,
      maxX: 36,
      maxY: 46,
    });
  });

  it('adapts black/white neutral ink per note paper without altering other colors', () => {
    expect(resolveInkDisplayColor('#000000', 'dark')).toBe(DARK_MODE_INK_COLOR);
    expect(resolveInkDisplayColor('#18181b', 'dark')).toBe(DARK_MODE_INK_COLOR);
    expect(resolveInkDisplayColor('#18181b', 'light')).toBe('#18181b');
    expect(resolveInkDisplayColor('#000', 'dark')).toBe(DARK_MODE_INK_COLOR);

    expect(resolveInkDisplayColor('#ffffff', 'light')).toBe(LIGHT_MODE_INK_COLOR);
    expect(resolveInkDisplayColor('#f2efe9', 'light')).toBe(LIGHT_MODE_INK_COLOR);
    expect(resolveInkDisplayColor('#ffffff', 'dark')).toBe('#ffffff');
    expect(resolveInkDisplayColor('#d6d3d1', 'light')).toBe('#d6d3d1');

    expect(resolveInkDisplayColor('#2563eb', 'dark')).toBe('#2563eb');
    expect(resolveInkDisplayColor('#dc2626', 'dark')).toBe('#dc2626');
    expect(resolveInkDisplayColor('#16a34a', 'dark')).toBe('#16a34a');
    expect(resolveInkDisplayColor('#eab308', 'dark')).toBe('#eab308');
  });
});
