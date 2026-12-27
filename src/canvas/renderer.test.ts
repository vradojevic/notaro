import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GRID_SIZE,
  computeBackingStoreSize,
  resolveGridSpacing,
} from './renderer.ts';

describe('computeBackingStoreSize exact integer physical SSAA', () => {
  it('applies exact 2x physical SSAA on 1080p 1x DPR displays (true 2x2 bilinear box filter)', () => {
    const result = computeBackingStoreSize(1920, 1080, 1, 1920, 1080);
    expect(result.width).toBe(3840);
    expect(result.height).toBe(2160);
    expect(result.ssaaMultiplier).toBe(2);
    expect(result.effectiveDpr).toBeCloseTo(2, 4);
  });

  it('applies exact 2x physical SSAA on 125% Windows scaling (no fractional blur)', () => {
    // 1080p at 125% scaling -> CSS 1536x864, physical 1920x1080 -> 2x physical = 3840x2160
    const result = computeBackingStoreSize(1536, 864, 1.25, 1920, 1080);
    expect(result.width).toBe(3840);
    expect(result.height).toBe(2160);
    expect(result.ssaaMultiplier).toBe(2);
    expect(result.scaleX).toBeCloseTo(2.5, 4);
    expect(result.scaleY).toBeCloseTo(2.5, 4);
  });

  it('applies exact 2x physical SSAA on 1440p 1x displays (5120x2880)', () => {
    const result = computeBackingStoreSize(2560, 1440, 1, 2560, 1440);
    expect(result.width).toBe(5120);
    expect(result.height).toBe(2880);
    expect(result.ssaaMultiplier).toBe(2);
    expect(result.effectiveDpr).toBeCloseTo(2, 4);
  });

  it('uses exact 1x native physical resolution on full-screen HiDPI 4K monitors (dpr >= 2)', () => {
    const result = computeBackingStoreSize(1920, 1080, 2, 3840, 2160);
    expect(result.width).toBe(3840);
    expect(result.height).toBe(2160);
    expect(result.ssaaMultiplier).toBe(1);
    expect(result.effectiveDpr).toBeCloseTo(2, 4);
  });
});

describe('resolveGridSpacing dynamic vs static grid modes', () => {
  it('adapts world spacing by powers of 2 in dynamic mode', () => {
    const dynamicBg = {
      pattern: 'square-grid' as const,
      theme: 'light' as const,
      gridMode: 'dynamic' as const,
      gridSize: 48,
    };

    const at1x = resolveGridSpacing(1, dynamicBg);
    const at4x = resolveGridSpacing(4, dynamicBg);
    const atQuarter = resolveGridSpacing(0.25, dynamicBg);

    expect(at1x).toEqual({ spacing: DEFAULT_GRID_SIZE, opacity: 1 });
    expect(at4x.spacing).toBeLessThan(at1x.spacing);
    expect(at4x.opacity).toBe(1);
    expect(atQuarter.spacing).toBeGreaterThan(at1x.spacing);
    expect(atQuarter.opacity).toBe(1);
  });

  it('keeps fixed world-space cell size across zooms in static mode', () => {
    const staticBg = {
      pattern: 'square-grid' as const,
      theme: 'light' as const,
      gridMode: 'static' as const,
      gridSize: 40,
    };

    expect(resolveGridSpacing(0.5, staticBg)).toEqual({
      spacing: 40,
      opacity: 1,
    });
    expect(resolveGridSpacing(1, staticBg)).toEqual({
      spacing: 40,
      opacity: 1,
    });
    expect(resolveGridSpacing(4, staticBg)).toEqual({
      spacing: 40,
      opacity: 1,
    });
  });

  it('smoothly fades out and hides static grid at extreme zoom-out', () => {
    const staticBg = {
      pattern: 'dot-grid' as const,
      theme: 'dark' as const,
      gridMode: 'static' as const,
      gridSize: 20,
    };

    // screenSpacing = 20 * 0.4 = 8px (midway between 4px and 12px)
    const midFade = resolveGridSpacing(0.4, staticBg);
    expect(midFade.spacing).toBe(20);
    expect(midFade.opacity).toBeCloseTo(0.5, 4);

    // screenSpacing = 20 * 0.2 = 4px -> hidden
    const hidden = resolveGridSpacing(0.2, staticBg);
    expect(hidden.spacing).toBe(20);
    expect(hidden.opacity).toBe(0);
  });

  it('clamps out-of-range static gridSize values safely', () => {
    expect(
      resolveGridSpacing(1, {
        pattern: 'ruled-lines',
        theme: 'light',
        gridMode: 'static',
        gridSize: 4,
      }).spacing,
    ).toBe(16);

    expect(
      resolveGridSpacing(1, {
        pattern: 'ruled-lines',
        theme: 'light',
        gridMode: 'static',
        gridSize: 200,
      }).spacing,
    ).toBe(96);
  });
});
