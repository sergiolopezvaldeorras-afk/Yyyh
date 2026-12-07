import type { NormalizedPoint } from '../model/gestureModels';

/**
 * Adaptive 1€ (One-Euro) low-pass filter for real-time vision landmarks.
 * Smooths high-frequency jitter when the hand is steady while preserving
 * near-zero lag during fast intentional swipe gestures.
 */
export class OneEuroFilter {
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;
  private initialized = false;
  private lastTimeSec = 0;
  private prevRaw = 0;
  private prevFiltered = 0;
  private prevDeriv = 0;

  constructor(minCutoff = 1.4, beta = 3.5, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  filter(value: number, timestampMs: number): number {
    const timeSec = timestampMs / 1000.0;
    if (!this.initialized) {
      this.initialized = true;
      this.lastTimeSec = timeSec;
      this.prevRaw = value;
      this.prevFiltered = value;
      this.prevDeriv = 0;
      return value;
    }

    const rawDt = timeSec - this.lastTimeSec;
    const dt = Math.min(0.25, Math.max(0.004, rawDt));
    this.lastTimeSec = Math.max(this.lastTimeSec, timeSec);

    const rawDeriv = (value - this.prevRaw) / dt;
    this.prevRaw = value;

    const alphaD = this.smoothingFactor(dt, this.dCutoff);
    const filteredDeriv = this.exponentialSmooth(alphaD, rawDeriv, this.prevDeriv);
    this.prevDeriv = filteredDeriv;

    const cutoff = this.minCutoff + this.beta * Math.abs(filteredDeriv);
    const alpha = this.smoothingFactor(dt, cutoff);
    const filtered = this.exponentialSmooth(alpha, value, this.prevFiltered);
    this.prevFiltered = filtered;
    return filtered;
  }

  reset(): void {
    this.initialized = false;
    this.prevRaw = 0;
    this.prevFiltered = 0;
    this.prevDeriv = 0;
  }

  private smoothingFactor(dt: number, cutoff: number): number {
    const r = 2.0 * Math.PI * cutoff * dt;
    return r / (r + 1);
  }

  private exponentialSmooth(alpha: number, current: number, previous: number): number {
    return alpha * current + (1 - alpha) * previous;
  }
}

export class HandSkeletonSmoother {
  private readonly xFilters: OneEuroFilter[];
  private readonly yFilters: OneEuroFilter[];

  constructor(minCutoff = 2.2, beta = 6.5) {
    this.xFilters = Array.from({ length: 21 }, () => new OneEuroFilter(minCutoff, beta));
    this.yFilters = Array.from({ length: 21 }, () => new OneEuroFilter(minCutoff, beta));
  }

  smooth(points: NormalizedPoint[], nowMs: number): NormalizedPoint[] {
    if (points.length !== 21) return points;
    return points.map((p, i) => ({
      x: Math.min(1, Math.max(0, this.xFilters[i].filter(p.x, nowMs))),
      y: Math.min(1, Math.max(0, this.yFilters[i].filter(p.y, nowMs))),
    }));
  }

  reset(): void {
    for (let i = 0; i < 21; i++) {
      this.xFilters[i].reset();
      this.yFilters[i].reset();
    }
  }
}
