import { describe, expect, it } from 'vitest';
import {
  StrokeInputFilter,
  TOOL_STABILIZATION_PROFILES,
  computeOneEuroAlpha,
  isActiveDrawingSample,
} from './inputFilter.ts';

describe('StrokeInputFilter (corner-aware One-Euro stabilization)', () => {
  it('damps slow hand tremor while keeping fast handwriting close to the stylus with minimal lag', () => {
    const slowFilter = new StrokeInputFilter();
    slowFilter.reset({ x: 0, y: 0, pressure: 0.5 }, 'pen', 0);

    // Slow horizontal movement (~60 px/s) with alternating ±1.2px hand tremor in Y
    let maxSlowYDeviation = 0;
    for (let i = 1; i <= 20; i += 1) {
      const rawY = i % 2 === 0 ? 1.2 : -1.2;
      const pt = slowFilter.push({ x: i * 1.0, y: rawY, pressure: 0.5 }, 1, i * 16);
      if (pt) {
        maxSlowYDeviation = Math.max(maxSlowYDeviation, Math.abs(pt.y));
      }
    }
    // Tremor amplitude should be noticeably reduced below raw ±1.2px
    expect(maxSlowYDeviation).toBeLessThan(0.85);

    // Fast horizontal movement (~1250 px/s at 240Hz -> 5px per 4ms): lag stays very small (< 2.5px)
    const fastFilter = new StrokeInputFilter();
    fastFilter.reset({ x: 0, y: 0, pressure: 0.5 }, 'pen', 0);
    let lastFastX = 0;
    for (let i = 1; i <= 20; i += 1) {
      const pt = fastFilter.push({ x: i * 5, y: 0, pressure: 0.5 }, 1, i * 4);
      if (pt) lastFastX = pt.x;
    }
    expect(100 - lastFastX).toBeLessThan(2.5);
  });

  it('releases smoothing on sharp intentional corners so letters like V/M/L stay crisp', () => {
    const filter = new StrokeInputFilter();
    filter.reset({ x: 0, y: 0, pressure: 0.5 }, 'pen', 0);

    // Move smoothly downward to (0, 30)
    for (let i = 1; i <= 10; i += 1) {
      filter.push({ x: 0, y: i * 3, pressure: 0.5 }, 1, i * 10);
    }

    // Sudden 90-degree turn right at (0, 30) -> (6, 30)
    const afterCorner = filter.push({ x: 6, y: 30, pressure: 0.5 }, 1, 110);
    expect(afterCorner).not.toBeNull();
    // Corner protection should track closely into the new direction instead of sluggishly lagging
    expect(afterCorner!.x).toBeGreaterThan(4.5);
  });

  it('applies progressively steadier per-tool profiles (pen -> fountain -> highlighter)', () => {
    expect(TOOL_STABILIZATION_PROFILES.pen.minCutoff).toBeGreaterThan(
      TOOL_STABILIZATION_PROFILES.fountain.minCutoff,
    );
    expect(TOOL_STABILIZATION_PROFILES.fountain.minCutoff).toBeGreaterThan(
      TOOL_STABILIZATION_PROFILES.highlighter.minCutoff,
    );
    expect(computeOneEuroAlpha(6.5, 0.008)).toBeGreaterThan(
      computeOneEuroAlpha(3.2, 0.008),
    );
  });

  it('filters sub-pixel quantization noise (< 1.0px) and scales threshold accurately when zoomed in', () => {
    const filter = new StrokeInputFilter();
    const start = filter.reset({ x: 10, y: 10, pressure: 0.5 }, 'pen', 0);
    expect(start).toEqual({ x: 10, y: 10, pressure: 0.5 });

    // Sub-1.0px digitizer jitter is dropped
    expect(filter.push({ x: 10.4, y: 10.4, pressure: 0.5 }, 1, 8)).toBeNull();

    // Zoomed in 5x: 0.4 world units = 2.0 screen px -> accepted immediately
    const zoomFilter = new StrokeInputFilter();
    zoomFilter.reset({ x: 0, y: 0, pressure: 0.5 }, 'pen', 0);
    const acceptedAtHighZoom = zoomFilter.push(
      { x: 0.4, y: 0, pressure: 0.5 },
      5,
      8,
    );
    expect(acceptedAtHighZoom).not.toBeNull();
  });

  it('preserves exact 100% hardware pressure peaks and small pressure changes without deadzone', () => {
    const filter = new StrokeInputFilter();
    filter.reset({ x: 5, y: 5, pressure: 0.2 }, 'pen', 0);

    // Small 2% pressure change at low movement distance is accepted immediately (no 8% deadzone)
    const subtlePress = filter.push({ x: 5.1, y: 5.1, pressure: 0.22 }, 1, 8);
    expect(subtlePress).not.toBeNull();
    expect(subtlePress!.pressure).toBeCloseTo(0.22, 5);

    // Full 1.0 pressure peak is preserved 1:1 with zero EMA damping
    const fullPress = filter.push({ x: 10, y: 5, pressure: 1.0 }, 1, 16);
    expect(fullPress).not.toBeNull();
    expect(fullPress!.pressure).toBe(1.0);
  });

  it('drops pen pointerup with pressure 0 without inflating pressure or adding duplicates', () => {
    const filter = new StrokeInputFilter();
    const points = [filter.reset({ x: 0, y: 0, pressure: 0.6 }, 'pen', 0)];

    const moveSamples = [
      { x: 10, y: 10, pressure: 0.4, t: 8 },
      { x: 20, y: 20, pressure: 0.15, t: 16 },
      { x: 30, y: 30, pressure: 0.05, t: 24 },
    ];
    for (const sample of moveSamples) {
      const accepted = filter.push(
        { x: sample.x, y: sample.y, pressure: sample.pressure },
        1,
        sample.t,
      );
      if (accepted) points.push(accepted);
    }

    const lastMove = points[points.length - 1]!;
    const lastMovePressure = lastMove.pressure;

    // Pen pointerup with pressure: 0 at a new coordinate must be ignored (no 0.5 or EMA spike)
    expect(
      filter.finish({ x: lastMove.x + 4, y: lastMove.y + 4, pressure: 0 }, 1, {
        isPen: true,
        buttons: 0,
      }),
    ).toBeNull();

    // Pen pointerup with buttons === 0 must be ignored even if pressure is non-zero
    expect(
      filter.finish(
        { x: lastMove.x + 4, y: lastMove.y + 4, pressure: 0.04 },
        1,
        {
          isPen: true,
          buttons: 0,
        },
      ),
    ).toBeNull();

    // Pen pointerup at distance <= 1.5px must be ignored (prevents in-place end blob)
    expect(
      filter.finish(
        { x: lastMove.x + 0.8, y: lastMove.y + 0.8, pressure: 0.04 },
        1,
        {
          isPen: true,
          buttons: 1,
        },
      ),
    ).toBeNull();

    // Pen pointerup at the exact same coordinate with pressure: 0 must also be ignored
    expect(
      filter.finish({ x: lastMove.x, y: lastMove.y, pressure: 0 }, 1, {
        isPen: true,
        buttons: 0,
      }),
    ).toBeNull();

    // Pen pointerup with distance > 1.5px and a higher pressure than last accepted must be clamped down
    const clampedEnd = filter.finish(
      { x: lastMove.x + 6, y: lastMove.y + 6, pressure: 0.5 },
      1,
      { isPen: true, buttons: 1 },
    );
    expect(clampedEnd).not.toBeNull();
    expect(clampedEnd!.pressure).toBeLessThanOrEqual(lastMovePressure);

    // Backwards lift-off recoil must be rejected
    expect(
      filter.finish(
        { x: lastMove.x + 2, y: lastMove.y + 2, pressure: 0.02 },
        1,
        {
          isPen: true,
          buttons: 1,
        },
      ),
    ).toBeNull();
  });

  it('rejects lift-off samples with buttons === 0 or pen pressure === 0 during moves', () => {
    expect(isActiveDrawingSample('pen', 0, 0.4, true)).toBe(false);
    expect(isActiveDrawingSample('pen', 1, 0, true)).toBe(false);
    expect(isActiveDrawingSample('pen', 1, 0.25, true)).toBe(true);
    // Mouse continues to work even if pressure is 0 while button is held down
    expect(isActiveDrawingSample('mouse', 1, 0, true)).toBe(true);
    expect(isActiveDrawingSample('mouse', 0, 0.5, true)).toBe(false);
    // When hardware pressure is disabled, pen only skips buttons === 0
    expect(isActiveDrawingSample('pen', 1, 0, false)).toBe(true);
    expect(isActiveDrawingSample('pen', 0, 0.5, false)).toBe(false);
  });
});
