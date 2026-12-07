export interface LatencyPercentilesSnapshot {
  sampleCount: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
}

const roundTenth = (value: number): number => Math.round(value * 10) / 10;

/**
 * Fixed-capacity ring buffer that computes exact p50 / p95 / p99 inference latency
 * percentiles without unbounded heap growth.
 */
export class LatencyMetricsTracker {
  private readonly samples: Float64Array;
  private writeIndex = 0;
  private filled = 0;

  constructor(private readonly capacity = 120) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError('LatencyMetricsTracker capacity must be a positive integer');
    }
    this.samples = new Float64Array(capacity);
  }

  record(latencyMs: number): void {
    if (!Number.isFinite(latencyMs) || latencyMs < 0) return;
    this.samples[this.writeIndex] = latencyMs;
    this.writeIndex = (this.writeIndex + 1) % this.capacity;
    if (this.filled < this.capacity) {
      this.filled += 1;
    }
  }

  getSnapshot(): LatencyPercentilesSnapshot {
    if (this.filled === 0) {
      return {
        sampleCount: 0,
        p50Ms: 0,
        p95Ms: 0,
        p99Ms: 0,
      };
    }

    const sorted = Array.from(this.samples.subarray(0, this.filled)).sort((a, b) => a - b);
    const pick = (quantile: number): number => {
      const rank = Math.ceil(quantile * sorted.length) - 1;
      const clampedIndex = Math.min(sorted.length - 1, Math.max(0, rank));
      return roundTenth(sorted[clampedIndex]);
    };

    return {
      sampleCount: this.filled,
      p50Ms: pick(0.5),
      p95Ms: pick(0.95),
      p99Ms: pick(0.99),
    };
  }

  reset(): void {
    this.writeIndex = 0;
    this.filled = 0;
  }
}
