import { describe, expect, it } from 'vitest';
import { computeBackingStoreSize } from './renderer.ts';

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
