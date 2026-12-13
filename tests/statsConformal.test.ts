// stats-conformal — split conformal prediction kernel checks.
import { describe, it, expect } from 'vitest';
import {
  conformalQuantile,
  conformalSelfCheck,
  conformalVariant,
  coverageSimulation,
  exchangeabilityPValue,
  generateDataset,
  normInv,
  runConformal,
  type ConformalConfig,
} from '../packages/plugins/src/builtin/stats/conformal/kernel';

describe('conformal primitives', () => {
  it('returns the finite-sample order statistic', () => {
    const scores = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    // n = 10, alpha = 0.2 -> k = ceil(11 * 0.8) = 9 -> 9th smallest.
    expect(conformalQuantile(scores, 0.2)).toBe(9);
    expect(conformalQuantile(scores, 0.1)).toBe(10);
    // Too few calibration points for 90% coverage: honestly infinite.
    expect(conformalQuantile([1, 2, 3], 0.1)).toBe(Infinity);
    expect(conformalQuantile([], 0.1)).toBe(Infinity);
  });

  it('inverse normal CDF matches known quantiles', () => {
    expect(normInv(0.5)).toBeCloseTo(0, 9);
    expect(normInv(0.975)).toBeCloseTo(1.959964, 5);
    expect(normInv(0.95)).toBeCloseTo(1.644854, 5);
    expect(normInv(0.025)).toBeCloseTo(-1.959964, 5);
    expect(conformalSelfCheck().ok).toBe(true);
  });

  it('generates a deterministic dataset of the requested size', () => {
    const a = generateDataset('hetero', 120, 0.3, 9);
    const b = generateDataset('hetero', 120, 0.3, 9);
    expect(a).toHaveLength(120);
    expect(a).toEqual(b);
    expect(a.every((p) => p.x >= 0 && p.x <= 1 && Number.isFinite(p.y))).toBe(true);
  });
});

describe('split conformal coverage', () => {
  const cfg = {
    kind: 'hetero' as const,
    n: 1500,
    noise: 0.22,
    degree: 4,
    alpha: 0.1,
    seed: 42,
  };

  it('hits the nominal marginal rate under heteroscedastic noise', () => {
    const r = runConformal({ ...cfg, method: 'absolute' });
    expect(r.coverage).toBeGreaterThan(0.86);
    expect(r.coverage).toBeLessThanOrEqual(0.99);
    expect(r.nCal).toBe(300);
    expect(r.nTest).toBe(300);
  });

  it('keeps its marginal rate while the Gaussian band loses the high-x tail', () => {
    const r = runConformal({ ...cfg, method: 'absolute' });
    // Marginal coverage is close to nominal for both. The failure of a single
    // global sigma-hat is conditional: the high-variance tercile under-covers.
    expect(Math.abs(r.coverage - r.target)).toBeLessThan(Math.abs(r.coverageNaive - r.target));
    expect(r.covHighNaive).toBeLessThan(r.target - 0.1);
    expect(r.covLowNaive).toBeGreaterThan(0.95);
  });

  it('local normalisation adapts the width and repairs the high-x coverage', () => {
    const abs = runConformal({ ...cfg, method: 'absolute' });
    const norm = runConformal({ ...cfg, method: 'normalized' });
    const widthAt = (r: typeof abs, x: number) => {
      let best = r.band[0]!;
      for (const b of r.band) if (Math.abs(b.x - x) < Math.abs(best.x - x)) best = b;
      return best.hi - best.lo;
    };
    // The normalised band grows with x; the absolute band is flat.
    expect(widthAt(norm, 0.95) / widthAt(norm, 0.05)).toBeGreaterThan(2);
    expect(Math.abs(widthAt(abs, 0.95) / widthAt(abs, 0.05) - 1)).toBeLessThan(0.05);
    expect(norm.coverage).toBeGreaterThan(0.88);
    expect(norm.covHigh).toBeGreaterThan(norm.covHighNaive + 0.1);
  });

  it('is deterministic for a fixed seed and agrees with its self-check', () => {
    const cfg = { kind: 'homo' as const, n: 400, noise: 0.2, degree: 3, alpha: 0.2, method: 'absolute' as const, seed: 3 };
    const a = runConformal(cfg);
    const b = runConformal(cfg);
    expect(a.coverage).toBe(b.coverage);
    expect(a.qhat).toBe(b.qhat);
    expect(a.band.map((p) => p.hi)).toEqual(b.band.map((p) => p.hi));
    expect(a.sweep).toHaveLength(19);
  });
});

describe('stats-conformal variants & finite-sample diagnostics', () => {
  const base: ConformalConfig = { kind: 'homo', n: 300, noise: 0.3, degree: 2, alpha: 0.1, method: 'absolute', seed: 4242 };

  it('split / full / cv+ variants keep single-run coverage near 1−alpha', () => {
    for (const v of ['split', 'full', 'cv+'] as const) {
      const r = conformalVariant(base, v);
      expect(r.variant).toBe(v);
      // A single split's test set has only ~60 points (one point ≈ 1.7%);
      // the 3% nominal tolerance is verified on the 40-run average below.
      expect(Math.abs(r.coverage - 0.9)).toBeLessThan(0.06);
      expect(r.meanWidth).toBeGreaterThan(0);
      expect(r.nCal).toBeGreaterThan(0);
    }
  });

  it('coverage simulation matches the 1−alpha target within tolerance', () => {
    const sim = coverageSimulation(base, 40);
    expect(sim.target).toBe(0.9);
    expect(sim.repeats).toBe(40);
    expect(sim.withinTolerance).toBe(true);
    expect(Math.abs(sim.meanCoverage - 0.9)).toBeLessThan(0.03);
    expect(sim.sdCoverage).toBeGreaterThan(0);
  });

  it('exchangeability permutation test separates exchangeable from shifted groups', () => {
    const gA = [1.0, 1.1, 0.9, 1.05, 0.95, 1.02, 0.98, 1.01];
    const gB = [1.02, 0.97, 1.03, 0.99, 1.01, 0.98, 1.0, 1.04];
    const gShift = [5, 5.2, 4.9, 5.1, 5.05, 4.95, 5.1, 5.0];
    const labels = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1];
    expect(exchangeabilityPValue([...gA, ...gB], labels, 500, 1)).toBeGreaterThan(0.05);
    expect(exchangeabilityPValue([...gA, ...gShift], labels, 500, 1)).toBeLessThan(0.05);
    expect(Number.isNaN(exchangeabilityPValue([1, 2], [0, 1]))).toBe(true);
  });

  it('variants and simulation are reproducible for a fixed seed', () => {
    expect(conformalVariant(base, 'cv+').coverage).toBe(conformalVariant(base, 'cv+').coverage);
    expect(coverageSimulation(base, 10).meanCoverage).toBe(coverageSimulation(base, 10).meanCoverage);
  });
});
