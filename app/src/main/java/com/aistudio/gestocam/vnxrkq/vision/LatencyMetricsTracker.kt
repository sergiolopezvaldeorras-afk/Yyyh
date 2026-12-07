package com.aistudio.gestocam.vnxrkq.vision

import kotlin.math.ceil
import kotlin.math.roundToInt

data class LatencyPercentiles(
  val sampleCount: Int = 0,
  val p50Ms: Float = 0f,
  val p95Ms: Float = 0f,
  val p99Ms: Float = 0f,
)

/**
 * Fixed-capacity thread-safe rolling latency tracker computing nearest-rank
 * p50 / p95 / p99 percentiles in milliseconds without allocations on snapshot reset.
 */
class LatencyMetricsTracker(capacity: Int = DEFAULT_CAPACITY) {
  companion object {
    const val DEFAULT_CAPACITY = 120
  }

  private val maxSamples = capacity.coerceAtLeast(1)
  private val samples = FloatArray(maxSamples)
  private var count = 0
  private var writeIdx = 0

  private fun quantile(sorted: FloatArray, q: Float): Float {
    val n = sorted.size
    if (n == 0) return 0f
    val rank = ceil(q * n.toDouble()).toInt() - 1
    val idx = rank.coerceIn(0, n - 1)
    return (sorted[idx] * 10f).roundToInt() / 10f
  }

  @Synchronized
  fun record(latencyMs: Float) {
    if (!latencyMs.isFinite() || latencyMs < 0f) return
    samples[writeIdx] = latencyMs
    writeIdx = (writeIdx + 1) % maxSamples
    if (count < maxSamples) {
      count++
    }
  }

  @Synchronized
  fun snapshot(): LatencyPercentiles {
    if (count == 0) return LatencyPercentiles()
    val sorted = FloatArray(count)
    System.arraycopy(samples, 0, sorted, 0, count)
    sorted.sort()
    return LatencyPercentiles(
      sampleCount = count,
      p50Ms = quantile(sorted, 0.50f),
      p95Ms = quantile(sorted, 0.95f),
      p99Ms = quantile(sorted, 0.99f),
    )
  }

  @Synchronized
  fun reset() {
    count = 0
    writeIdx = 0
  }
}
