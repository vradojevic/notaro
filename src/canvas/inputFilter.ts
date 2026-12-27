import type { InkTool, InputPointerType, StrokePoint } from './types.ts';

/**
 * Corner-aware One-Euro (1€) real-time stabilization parameters tuned per ink tool.
 * Operates in screen-pixel velocity space so hand feel stays identical at any zoom.
 * - `minCutoff` (Hz): low-speed tremor cutoff (lower = smoother slow strokes)
 * - `beta`: speed responsiveness (higher = lower lag during fast writing)
 * - `dCutoff` (Hz): low-pass cutoff for velocity estimation
 * - `cornerDotThreshold`: direction dot-product below which smoothing releases for sharp corners
 * - `cornerMinScreenDistPx`: minimum screen excursion before corner release triggers (avoids tremor false positives)
 */
export interface ToolStabilizationProfile {
  readonly minCutoff: number;
  readonly beta: number;
  readonly dCutoff: number;
  readonly cornerDotThreshold: number;
  readonly cornerMinScreenDistPx: number;
}

/**
 * Centralized per-tool stabilization tuning table (Samsung Notes / Inkodo feel):
 * - `pen`: silky hand-tremor suppression on slow/normal handwriting with <2.2px lag when writing fast
 * - `fountain`: slightly silkier calligraphic arcs
 * - `highlighter`: steadier straight underlining strokes
 */
export const TOOL_STABILIZATION_PROFILES: Record<
  InkTool,
  ToolStabilizationProfile
> = {
  pen: {
    minCutoff: 4.5,
    beta: 0.08,
    dCutoff: 5.5,
    cornerDotThreshold: 0.25,
    cornerMinScreenDistPx: 3.5,
  },
  fountain: {
    minCutoff: 3.6,
    beta: 0.065,
    dCutoff: 5.0,
    cornerDotThreshold: 0.2,
    cornerMinScreenDistPx: 3.8,
  },
  highlighter: {
    minCutoff: 2.5,
    beta: 0.045,
    dCutoff: 4.0,
    cornerDotThreshold: 0.15,
    cornerMinScreenDistPx: 4.5,
  },
};

export interface InputFilterOptions {
  /** Minimum screen-pixel movement before accepting a new sample (duplicate rejection only) */
  readonly minScreenStepPx: number;
  /** Minimum screen-pixel movement required to accept a final pointerup sample */
  readonly minEndScreenStepPx: number;
  /** Exponential moving average factor for pen pressure (0..1; higher = less smoothing) */
  readonly pressureAlpha: number;
  /** Pressure delta threshold that bypasses min-distance rejection */
  readonly pressureDeltaThreshold: number;
}

export interface FinishSampleOptions {
  /** True when the active pointer is a hardware stylus/pen */
  readonly isPen?: boolean;
  /** PointerEvent.buttons bitmask at pointerup (0 means pointer is already lifted) */
  readonly buttons?: number;
}

export const DEFAULT_INPUT_FILTER_OPTIONS: InputFilterOptions = {
  // Eliminates sub-pixel quantization micro-kinks while preserving tiny handwriting detail
  minScreenStepPx: 1.0,
  // Require meaningful movement (> 1.5px) before ever appending a pointerup sample
  minEndScreenStepPx: 1.5,
  // Exact 1:1 hardware pressure (zero lag/damping so 100% pressure peaks are never clipped)
  pressureAlpha: 1,
  // Responsive 1% pressure change threshold (no deadzone on gentle press/release)
  pressureDeltaThreshold: 0.01,
};

const DEFAULT_SAMPLE_DT_SEC = 0.008; // 125 Hz fallback when timestamps coincide or are omitted
const MIN_DT_SEC = 0.001; // 1 ms lower bound
const MAX_DT_SEC = 0.05; // 50 ms upper bound (prevents jumps after pausing motionless)

/**
 * Standard One-Euro filter smoothing factor:
 * `alpha = 1 / (1 + tau / dt)` where `tau = 1 / (2 * PI * cutoff)`.
 */
export function computeOneEuroAlpha(cutoffHz: number, dtSec: number): number {
  const safeCutoff = Math.max(0.1, cutoffHz);
  const safeDt = Math.max(MIN_DT_SEC, dtSec);
  const tau = 1 / (2 * Math.PI * safeCutoff);
  return 1 / (1 + tau / safeDt);
}

/**
 * Returns false for lift-off / hover samples that must never be appended to an
 * active stroke (e.g., Windows Ink emitting buttons === 0 or pen pressure === 0
 * inside pointermove / getCoalescedEvents as the stylus leaves the screen).
 */
export function isActiveDrawingSample(
  pointerType: InputPointerType,
  buttons: number,
  pressure: number,
  useHardwarePressure: boolean,
): boolean {
  if (buttons === 0) {
    return false;
  }
  if (useHardwarePressure && pointerType === 'pen' && pressure <= 0) {
    return false;
  }
  return true;
}

/**
 * Corner-aware One-Euro (1€) real-time streaming filter for graphics-tablet input:
 * - Suppresses slow hand tremor and sub-pixel digitizer wobble automatically.
 * - Releases smoothing dynamically at fast handwriting speeds so ink never trails behind.
 * - Immediately releases smoothing on sharp intentional corners (V, M, Z, L) so tips stay crisp.
 * - Zero post-lift jump: committed strokes use the exact same real-time filtered points.
 */
export class StrokeInputFilter {
  private readonly options: InputFilterOptions;
  private profile: ToolStabilizationProfile = TOOL_STABILIZATION_PROFILES.pen;
  private lastAccepted: StrokePoint | null = null;
  private prevDirection: { x: number; y: number } | null = null;
  private emaX = 0;
  private emaY = 0;
  private emaPressure = 0;
  private lastRawX = 0;
  private lastRawY = 0;
  private lastTimestampMs: number | null = null;
  private filteredVx = 0;
  private filteredVy = 0;

  constructor(options: InputFilterOptions = DEFAULT_INPUT_FILTER_OPTIONS) {
    this.options = options;
  }

  reset(
    initialPoint: StrokePoint,
    tool: InkTool = 'pen',
    timestampMs?: number,
  ): StrokePoint {
    this.profile = TOOL_STABILIZATION_PROFILES[tool];
    this.emaX = initialPoint.x;
    this.emaY = initialPoint.y;
    this.emaPressure = initialPoint.pressure;
    this.lastRawX = initialPoint.x;
    this.lastRawY = initialPoint.y;
    this.lastTimestampMs =
      typeof timestampMs === 'number' && Number.isFinite(timestampMs)
        ? timestampMs
        : null;
    this.filteredVx = 0;
    this.filteredVy = 0;
    this.lastAccepted = initialPoint;
    this.prevDirection = null;
    return initialPoint;
  }

  /**
   * Filters a raw world-space sample using velocity-adaptive One-Euro smoothing
   * with sharp-corner protection. Returns a smoothed StrokePoint if accepted,
   * or null if the sample is sub-threshold digitizer jitter.
   */
  push(
    rawPoint: StrokePoint,
    zoom: number,
    timestampMs?: number,
  ): StrokePoint | null {
    if (!this.lastAccepted) {
      return this.reset(rawPoint, 'pen', timestampMs);
    }

    const safeZoom = Math.max(0.05, zoom);
    const minWorldDist = this.options.minScreenStepPx / safeZoom;
    const dxAccepted = rawPoint.x - this.lastAccepted.x;
    const dyAccepted = rawPoint.y - this.lastAccepted.y;
    const distAcceptedSq = dxAccepted * dxAccepted + dyAccepted * dyAccepted;
    const dp = Math.abs(rawPoint.pressure - this.lastAccepted.pressure);

    if (
      distAcceptedSq < minWorldDist * minWorldDist &&
      dp < this.options.pressureDeltaThreshold
    ) {
      return null;
    }

    let dtSec = DEFAULT_SAMPLE_DT_SEC;
    if (
      typeof timestampMs === 'number' &&
      Number.isFinite(timestampMs) &&
      this.lastTimestampMs !== null
    ) {
      const deltaMs = timestampMs - this.lastTimestampMs;
      if (deltaMs > 0.2) {
        dtSec = Math.min(MAX_DT_SEC, Math.max(MIN_DT_SEC, deltaMs / 1000));
      }
    }

    // Filter SIGNED screen-space velocity (vx, vy) first so oscillating hand tremor
    // cancels out toward 0 instead of falsely inflating speed and disabling smoothing.
    const rawTurnDx = rawPoint.x - this.lastRawX;
    const rawTurnDy = rawPoint.y - this.lastRawY;
    const rawVx = (rawTurnDx * safeZoom) / dtSec;
    const rawVy = (rawTurnDy * safeZoom) / dtSec;
    const speedAlpha = computeOneEuroAlpha(this.profile.dCutoff, dtSec);
    this.filteredVx = this.filteredVx + (rawVx - this.filteredVx) * speedAlpha;
    this.filteredVy = this.filteredVy + (rawVy - this.filteredVy) * speedAlpha;
    const filteredSpeed = Math.hypot(this.filteredVx, this.filteredVy);

    this.lastRawX = rawPoint.x;
    this.lastRawY = rawPoint.y;
    if (typeof timestampMs === 'number' && Number.isFinite(timestampMs)) {
      this.lastTimestampMs = timestampMs;
    }

    const adaptiveCutoff =
      this.profile.minCutoff + this.profile.beta * filteredSpeed;
    let posAlpha = computeOneEuroAlpha(adaptiveCutoff, dtSec);

    // Sharp-corner protection: measure the true physical pen turn angle against
    // the stabilized stroke direction (only once excursion >= cornerMinScreenDistPx
    // so micro-tremor never false-triggers).
    const rawTurnLen = Math.hypot(rawTurnDx, rawTurnDy);
    const screenTurnDist = rawTurnLen * safeZoom;
    if (
      this.prevDirection &&
      screenTurnDist >= this.profile.cornerMinScreenDistPx &&
      rawTurnLen > 1e-4
    ) {
      const dot =
        (rawTurnDx * this.prevDirection.x + rawTurnDy * this.prevDirection.y) /
        rawTurnLen;
      if (dot < this.profile.cornerDotThreshold) {
        const sharpness = Math.min(
          1,
          (this.profile.cornerDotThreshold - dot) /
            Math.max(0.05, this.profile.cornerDotThreshold),
        );
        const cornerAlpha = posAlpha + (0.92 - posAlpha) * sharpness;
        posAlpha = Math.max(posAlpha, cornerAlpha);
      }
    }

    const prevAccepted = this.lastAccepted;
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

    const stepX = filtered.x - prevAccepted.x;
    const stepY = filtered.y - prevAccepted.y;
    const stepLen = Math.hypot(stepX, stepY);
    if (stepLen * safeZoom >= 0.5) {
      this.prevDirection = { x: stepX / stepLen, y: stepY / stepLen };
    }

    this.lastAccepted = filtered;
    return filtered;
  }

  /**
   * Commits the final pointerup sample cleanly without introducing:
   * - inflated fallback/EMA pressure spikes that create "lollipop" end blobs,
   * - duplicate points at negligible lift-off distance, or
   * - backwards lift-off recoil kinks.
   */
  finish(
    rawPoint: StrokePoint,
    zoom: number,
    options: FinishSampleOptions = {},
  ): StrokePoint | null {
    if (!this.lastAccepted) {
      return this.reset(rawPoint);
    }

    // Never append a new point on pointerup when the pointer is already lifted
    // (buttons === 0 or pressure <= 0); just commit the stroke with last: true.
    if (options.buttons === 0 || rawPoint.pressure <= 0) {
      return null;
    }

    // Only accept a final point if it moved strictly further than 1.5px on screen
    const minEndWorldDist =
      this.options.minEndScreenStepPx / Math.max(0.05, zoom);
    const dx = rawPoint.x - this.lastAccepted.x;
    const dy = rawPoint.y - this.lastAccepted.y;
    const distSq = dx * dx + dy * dy;
    if (distSq <= minEndWorldDist * minEndWorldDist) {
      return null;
    }

    // Reject backwards lift-off recoil relative to stroke direction
    const dist = Math.sqrt(distSq);
    if (this.prevDirection) {
      const dot =
        (dx * this.prevDirection.x + dy * this.prevDirection.y) / dist;
      if (dot < 0) {
        return null;
      }
    }

    // Never allow the final lift-off sample to spike pressure upward above the last
    // accepted sample (prevents rounded blob/lollipop caps after a tapered stroke).
    const prevPressure = this.lastAccepted.pressure;
    const nextPressure = Math.min(prevPressure, rawPoint.pressure);

    const finalPoint: StrokePoint = {
      x: rawPoint.x,
      y: rawPoint.y,
      pressure: nextPressure,
    };

    const stepX = finalPoint.x - this.lastAccepted.x;
    const stepY = finalPoint.y - this.lastAccepted.y;
    const stepLen = Math.hypot(stepX, stepY);
    if (stepLen > 1e-4) {
      this.prevDirection = { x: stepX / stepLen, y: stepY / stepLen };
    }

    this.lastAccepted = finalPoint;
    return finalPoint;
  }
}
