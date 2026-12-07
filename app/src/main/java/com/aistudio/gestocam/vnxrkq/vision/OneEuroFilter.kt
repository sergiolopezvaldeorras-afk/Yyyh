package com.aistudio.gestocam.vnxrkq.vision

import kotlin.math.PI
import kotlin.math.abs

/**
 * Adaptive 1€ (One-Euro) low-pass filter for real-time vision landmarks.
 * Smooths high-frequency jitter when the hand is steady while preserving
 * near-zero lag during fast intentional swipe gestures.
 */
class OneEuroFilter(
  private val minCutoff: Float = 1.4f,
  private val beta: Float = 3.5f,
  private val dCutoff: Float = 1.0f,
) {
  private var initialized = false
  private var lastTimeSec = 0.0
  private var prevRaw = 0f
  private var prevFiltered = 0f
  private var prevDeriv = 0f

  fun filter(value: Float, timestampMs: Long): Float {
    if (!value.isFinite()) {
      return if (initialized) prevFiltered else 0f
    }
    val timeSec = timestampMs / 1000.0
    if (!initialized) {
      initialized = true
      lastTimeSec = timeSec
      prevRaw = value
      prevFiltered = value
      prevDeriv = 0f
      return value
    }

    val rawDtSec = timeSec - lastTimeSec
    // Out-of-order or duplicate timestamps must not inject a 0.004s (250Hz) derivative spike;
    // advance with a nominal 60Hz interval while preserving monotonic filter progression.
    val dt =
      if (rawDtSec > 0.0) {
        rawDtSec.toFloat().coerceIn(0.004f, 0.25f)
      } else {
        0.016f
      }
    lastTimeSec = maxOf(lastTimeSec, timeSec)

    val rawDeriv = (value - prevRaw) / dt
    prevRaw = value

    val alphaD = smoothingFactor(dt, dCutoff)
    val filteredDeriv = exponentialSmooth(alphaD, rawDeriv, prevDeriv)
    prevDeriv = filteredDeriv

    val cutoff = minCutoff + beta * abs(filteredDeriv)
    val alpha = smoothingFactor(dt, cutoff)
    val filtered = exponentialSmooth(alpha, value, prevFiltered)
    prevFiltered = filtered
    return filtered
  }

  fun reset() {
    initialized = false
    prevRaw = 0f
    prevFiltered = 0f
    prevDeriv = 0f
  }

  private fun smoothingFactor(dt: Float, cutoff: Float): Float {
    val r = (2.0 * PI * cutoff * dt).toFloat()
    return r / (r + 1f)
  }

  private fun exponentialSmooth(alpha: Float, current: Float, previous: Float): Float {
    return alpha * current + (1f - alpha) * previous
  }
}
