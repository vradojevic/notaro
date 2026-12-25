import { describe, expect, it } from 'vitest';
import { computeBackingStoreSize } from './renderer.ts';

describe('computeBackingStoreSize HiDPI & supersampling', () => {
  it('applies 2x supersampling on standard 1080p 1x DPR displays for sharp antialiasing', () => {
    const result = computeBackingStoreSize(1920, 1080, 1);
    expect(result.width).toBe(3840);
    expect(result.height).toBe(2160);
    expect(result.effectiveDpr).toBeCloseTo(2, 4);
  });

  it('applies 2x supersampling on 125% and 150% Windows displays', () => {
    const result = computeBackingStoreSize(1280, 800, 1.25, 1600, 1000);
    expect(result.width).toBe(2560);
    expect(result.height).toBe(1600);
    expect(result.scaleX).toBeCloseTo(2, 4);
    expect(result.scaleY).toBeCloseTo(2, 4);
  });

  it('never drops below native physical resolution on HiDPI 4K monitors', () => {
    const result = computeBackingStoreSize(1920, 1080, 2.5, 4800, 2700);
    expect(result.width).toBe(4800);
    expect(result.height).toBe(2700);
    expect(result.effectiveDpr).toBeCloseTo(2.5, 4);
  });

  it('caps extra supersampling safely on large 1440p 1x monitors while staying above 1x', () => {
    const result = computeBackingStoreSize(2560, 1440, 1);
    expect(result.width).toBeGreaterThan(2560);
    expect(result.width).toBeLessThanOrEqual(4096);
    expect(result.effectiveDpr).toBeGreaterThan(1.5);
  });
});
