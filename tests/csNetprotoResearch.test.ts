import { describe, expect, it } from 'vitest';
import {
  linkConservationDiagnostics,
  linkMetrics,
} from '../packages/plugins/src/builtin/cs/netproto/kernel';

describe('cs-netproto · quantitative link metrics', () => {
  it('never exceeds bandwidth and keeps goodput ≤ throughput', () => {
    const rows = linkConservationDiagnostics();
    expect(rows).toHaveLength(6);
    for (const r of rows) expect(r.passed, `${r.id}: ${r.detail}`).toBe(true);
  });

  it('bandwidth-capped when the window is large', () => {
    const m = linkMetrics({ bandwidthMbps: 100, delayMs: 20, lossRate: 0.1, windowMss: 512 });
    expect(m.throughputMbps).toBe(100);
    expect(m.goodputMbps).toBeCloseTo(90, 9);
    expect(m.bandwidthUtilisation).toBeCloseTo(1, 9);
  });

  it('window-limited when the window is tiny', () => {
    const m = linkMetrics({ bandwidthMbps: 100, delayMs: 20, lossRate: 0, windowMss: 1 });
    expect(m.throughputMbps).toBeLessThan(100);
    expect(m.throughputMbps).toBeCloseTo((1 * 1500 * 8) / 40 / 1000, 9);
  });

  it('reports latency and jitter from RTT samples', () => {
    const m = linkMetrics({ bandwidthMbps: 10, delayMs: 20, lossRate: 0, windowMss: 64, rttSamples: [18, 22, 20] });
    expect(m.avgLatencyMs).toBeCloseTo(20, 9);
    expect(m.jitterMs).toBeGreaterThan(0);
  });

  it('clamps loss rate to [0,1]', () => {
    expect(linkMetrics({ bandwidthMbps: 10, delayMs: 20, lossRate: 2, windowMss: 64 }).goodputMbps).toBe(0);
    expect(linkMetrics({ bandwidthMbps: 10, delayMs: 20, lossRate: -1, windowMss: 64 }).packetLoss).toBe(0);
  });
});
