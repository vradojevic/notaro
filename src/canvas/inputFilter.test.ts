import { describe, expect, it } from 'vitest';
import { StrokeInputFilter } from './inputFilter.ts';

describe('StrokeInputFilter', () => {
  it('filters out sub-pixel jitter while keeping meaningful movement', () => {
    const filter = new StrokeInputFilter();
    const start = filter.reset({ x: 10, y: 10, pressure: 0.5 });
    expect(start).toEqual({ x: 10, y: 10, pressure: 0.5 });

    expect(filter.push({ x: 10.4, y: 10.3, pressure: 0.51 }, 1)).toBeNull();

    const next = filter.push({ x: 20, y: 10, pressure: 0.8 }, 1);
    expect(next).not.toBeNull();
    expect(next!.x).toBeGreaterThan(10);
    expect(next!.x).toBeLessThan(20);
    expect(next!.pressure).toBeGreaterThan(0.5);
    expect(next!.pressure).toBeLessThan(0.8);
  });

  it('scales minimum distance threshold accurately when zoomed in', () => {
    const filter = new StrokeInputFilter();
    filter.reset({ x: 0, y: 0, pressure: 0.5 });

    const acceptedAtHighZoom = filter.push({ x: 0.4, y: 0, pressure: 0.5 }, 5);
    expect(acceptedAtHighZoom).not.toBeNull();
  });

  it('preserves sharp pressure changes even at low movement distance', () => {
    const filter = new StrokeInputFilter();
    filter.reset({ x: 5, y: 5, pressure: 0.2 });

    const pressureSpike = filter.push({ x: 5.2, y: 5.1, pressure: 0.6 }, 1);
    expect(pressureSpike).not.toBeNull();
    expect(pressureSpike!.pressure).toBeGreaterThan(0.2);
  });

  it('prevents abrupt zero-pressure collapse on pointerup lift-off', () => {
    const filter = new StrokeInputFilter();
    filter.reset({ x: 0, y: 0, pressure: 0.7 });
    filter.push({ x: 15, y: 0, pressure: 0.7 }, 1);

    const endPt = filter.finish({ x: 22, y: 0, pressure: 0 }, 1);
    expect(endPt).not.toBeNull();
    expect(endPt!.pressure).toBeGreaterThan(0.4);
  });
});
