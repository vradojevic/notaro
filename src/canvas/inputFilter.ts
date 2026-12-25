import type { StrokePoint } from './types.ts';

export interface InputFilterOptions {
  /** Minimum screen-pixel movement before accepting a new sample */
  readonly minScreenStepPx: number;
  /** Exponential moving average factor for coordinates (0..1; higher = less smoothing) */
  readonly positionAlpha: number;
  /** Exponential moving average factor for pen pressure (0..1; higher = less smoothing) */
  readonly pressureAlpha: number;
  /** Pressure delta threshold that bypasses min-distance rejection */
  readonly pressureDeltaThreshold: number;
}

export const DEFAULT_INPUT_FILTER_OPTIONS: InputFilterOptions = {
  minScreenStepPx: 1.25,
  positionAlpha: 0.62,
  pressureAlpha: 0.45,
  pressureDeltaThreshold: 0.08,
};

/**
 * Lightweight streaming filter for raw graphics-tablet pointer events.
 * Suppresses sub-pixel digitizer jitter via zoom-aware minimum distance
 * and applies gentle EMA smoothing to coordinates and pressure for fluid handwriting.
 */
export class StrokeInputFilter {
  private readonly options: InputFilterOptions;
  private lastAccepted: StrokePoint | null = null;
  private emaX = 0;
  private emaY = 0;
  private emaPressure = 0;

  constructor(options: InputFilterOptions = DEFAULT_INPUT_FILTER_OPTIONS) {
    this.options = options;
  }

  reset(initialPoint: StrokePoint): StrokePoint {
    this.emaX = initialPoint.x;
    this.emaY = initialPoint.y;
    this.emaPressure = initialPoint.pressure;
    this.lastAccepted = initialPoint;
    return initialPoint;
  }

  /**
   * Filters a raw world-space sample. Returns a smoothed StrokePoint if accepted,
   * or null if the sample is sub-threshold digitizer jitter.
   */
  push(rawPoint: StrokePoint, zoom: number): StrokePoint | null {
    if (!this.lastAccepted) {
      return this.reset(rawPoint);
    }

    const minWorldDist = this.options.minScreenStepPx / Math.max(0.05, zoom);
    const dx = rawPoint.x - this.lastAccepted.x;
    const dy = rawPoint.y - this.lastAccepted.y;
    const distSq = dx * dx + dy * dy;
    const dp = Math.abs(rawPoint.pressure - this.lastAccepted.pressure);

    if (
      distSq < minWorldDist * minWorldDist &&
      dp < this.options.pressureDeltaThreshold
    ) {
      return null;
    }

    const posAlpha = this.options.positionAlpha;
    const presAlpha = this.options.pressureAlpha;

    this.emaX = this.emaX + (rawPoint.x - this.emaX) * posAlpha;
    this.emaY = this.emaY + (rawPoint.y - this.emaY) * posAlpha;
    this.emaPressure =
      this.emaPressure + (rawPoint.pressure - this.emaPressure) * presAlpha;

    const filtered: StrokePoint = {
      x: this.emaX,
      y: this.emaY,
      pressure: this.emaPressure,
    };
    this.lastAccepted = filtered;
    return filtered;
  }

  /**
   * Commits the final pointerup sample cleanly without introducing a sudden
   * zero-pressure collapse or backwards lift-off kink that causes chopped stroke ends.
   */
  finish(rawPoint: StrokePoint, zoom: number): StrokePoint | null {
    if (!this.lastAccepted) {
      return this.reset(rawPoint);
    }
    const minEndWorldDist = 0.85 / Math.max(0.05, zoom);
    const dx = rawPoint.x - this.lastAccepted.x;
    const dy = rawPoint.y - this.lastAccepted.y;
    if (dx * dx + dy * dy < minEndWorldDist * minEndWorldDist) {
      return null;
    }

    // Windows Ink often delivers pressure === 0 on pointerup; ease it down smoothly
    // so perfect-freehand renders a rounded cap instead of a sharp chopped tip.
    const smoothEndPressure =
      rawPoint.pressure < 0.05 && this.emaPressure > 0.1
        ? this.emaPressure * 0.72
        : this.emaPressure + (rawPoint.pressure - this.emaPressure) * 0.5;

    const finalPoint: StrokePoint = {
      x: this.emaX + (rawPoint.x - this.emaX) * 0.75,
      y: this.emaY + (rawPoint.y - this.emaY) * 0.75,
      pressure: smoothEndPressure,
    };
    this.lastAccepted = finalPoint;
    return finalPoint;
  }
}
