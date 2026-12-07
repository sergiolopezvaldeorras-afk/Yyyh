import test from 'node:test';
import assert from 'node:assert/strict';
import { LatencyMetricsTracker } from './latencyMetrics';

test('LatencyMetricsTracker returns zeros when empty and ignores non-finite/negative samples', () => {
  const tracker = new LatencyMetricsTracker(10);
  assert.deepEqual(tracker.getSnapshot(), {
    sampleCount: 0,
    p50Ms: 0,
    p95Ms: 0,
    p99Ms: 0,
  });

  tracker.record(-5);
  tracker.record(Number.NaN);
  tracker.record(Number.POSITIVE_INFINITY);
  assert.equal(tracker.getSnapshot().sampleCount, 0);
});

test('LatencyMetricsTracker computes accurate p50/p95/p99 over bounded rolling window', () => {
  const tracker = new LatencyMetricsTracker(100);
  for (let i = 1; i <= 100; i += 1) {
    tracker.record(i);
  }
  assert.deepEqual(tracker.getSnapshot(), {
    sampleCount: 100,
    p50Ms: 50,
    p95Ms: 95,
    p99Ms: 99,
  });

  // Ring buffer eviction: push 100 fast 2ms frames, evicting all 1..100 values
  for (let i = 0; i < 100; i += 1) {
    tracker.record(2.34);
  }
  assert.deepEqual(tracker.getSnapshot(), {
    sampleCount: 100,
    p50Ms: 2.3,
    p95Ms: 2.3,
    p99Ms: 2.3,
  });

  tracker.reset();
  assert.equal(tracker.getSnapshot().sampleCount, 0);
});
