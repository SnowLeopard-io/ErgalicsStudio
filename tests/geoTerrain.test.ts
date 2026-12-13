import { describe, expect, it } from 'vitest';
import {
  ANALYTIC_BENCH_TAG,
  analyticParaboloidDem,
  d8FlowDirections,
  fillDepressions,
  flowAccumulation,
  hornSlopeAspect,
  runAnalyticSurfaceBenchmark,
  zevenbergenThorneSlope,
} from '../packages/plugins/src/builtin/geo/terrain/kernel';

describe('geo-terrain · analytic DEM', () => {
  it('paraboloid slope matches the analytic gradient to machine precision', () => {
    const n = 61;
    const dem = analyticParaboloidDem(n);
    const { slope } = hornSlopeAspect(dem, n, n, 1);
    const c = (n - 1) / 2;
    let worst = 0;
    for (let y = 1; y + 1 < n; y += 1) {
      for (let x = 1; x + 1 < n; x += 1) {
        const r = Math.hypot(x - c, y - c);
        const analytic = (Math.atan(0.1 * r) * 180) / Math.PI;
        worst = Math.max(worst, Math.abs(slope[y * n + x]! - analytic));
      }
    }
    expect(worst).toBeLessThan(1e-9);
  });

  it('Zevenbergen–Thorne slope is finite on the interior', () => {
    const n = 41;
    const s = zevenbergenThorneSlope(analyticParaboloidDem(n), n, n, 1);
    expect(Number.isFinite(s[20 * n + 20]!)).toBe(true);
  });

  it('depression filling and D8 flow accumulation produce finite fields', () => {
    const n = 21;
    const dem = analyticParaboloidDem(n);
    const filled = fillDepressions(dem, n, n);
    const dir = d8FlowDirections(filled, n, n, 1);
    const acc = flowAccumulation(filled, dir);
    expect(acc.length).toBe(n * n);
    expect(acc.some((v) => v > 1)).toBe(true);
  });
});

describe('geo-terrain · validation benchmark', () => {
  it('analytic surface benchmark reports tagged, precise results', () => {
    const b = runAnalyticSurfaceBenchmark()!;
    expect(b.tag).toBe(ANALYTIC_BENCH_TAG);
    expect(b.cells).toBe(61 * 61);
    expect(b.slopeMedianErrDeg).toBeLessThan(1e-9);
    expect(b.slopeMaxErrDeg).toBeLessThan(1e-9);
    expect(b.flowAgreementPct).toBeGreaterThan(0);
    expect(b.flowAgreementPct).toBeLessThanOrEqual(100);
  });
});
