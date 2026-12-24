import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PEN_STYLE,
  HIGHLIGHTER_OPACITY,
  buildStrokeSvgPath,
  clampPressure,
  computeStrokeBounds,
  createStrokeOptions,
  createStrokeStyle,
  getSvgPathFromStroke,
  normalizePointerType,
} from './stroke.ts';

describe('stroke generation and pressure handling', () => {
  it('disables pressure simulation for pen input and enables it for mouse', () => {
    const penOptions = createStrokeOptions('pen', DEFAULT_PEN_STYLE, true);
    const mouseOptions = createStrokeOptions('mouse', DEFAULT_PEN_STYLE, true);
    const touchOptions = createStrokeOptions('touch', DEFAULT_PEN_STYLE, false);

    expect(penOptions.simulatePressure).toBe(false);
    expect(penOptions.last).toBe(true);
    expect(mouseOptions.simulatePressure).toBe(true);
    expect(touchOptions.simulatePressure).toBe(true);
    expect(touchOptions.last).toBe(false);
  });

  it('creates distinct styles for pen and semi-transparent highlighter', () => {
    const penStyle = createStrokeStyle('pen', '#2563eb', 6);
    const hlStyle = createStrokeStyle('highlighter', '#eab308', 24);

    expect(penStyle.opacity).toBe(1);
    expect(penStyle.color).toBe('#2563eb');
    expect(penStyle.size).toBe(6);

    expect(hlStyle.opacity).toBe(HIGHLIGHTER_OPACITY);
    expect(hlStyle.thinning).toBeLessThan(penStyle.thinning);
    expect(hlStyle.size).toBe(24);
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

  it('builds a closed quadratic Bezier SVG path for strokes and single taps', () => {
    expect(getSvgPathFromStroke([])).toBe('');

    const path = buildStrokeSvgPath(
      [
        { x: 0, y: 0, pressure: 0.2 },
        { x: 10, y: 4, pressure: 0.5 },
        { x: 24, y: 12, pressure: 0.8 },
      ],
      'pen',
      DEFAULT_PEN_STYLE,
      true,
    );

    expect(path.startsWith('M ')).toBe(true);
    expect(path).toContain(' Q ');
    expect(path.endsWith(' Z')).toBe(true);

    const singleDotPath = buildStrokeSvgPath(
      [{ x: 12, y: 18, pressure: 0.5 }],
      'pen',
      DEFAULT_PEN_STYLE,
      true,
    );
    expect(singleDotPath.startsWith('M ')).toBe(true);
    expect(singleDotPath.endsWith(' Z')).toBe(true);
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
});
