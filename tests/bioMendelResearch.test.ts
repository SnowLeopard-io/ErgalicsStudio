import { describe, expect, it } from 'vitest';
import {
  chiSquareGof,
  cramersV,
  gofAssumptionCheck,
  runMendelResearchBenchmarks,
  segregationEffectSize,
} from '../packages/plugins/src/builtin/bio/mendel/kernel';

describe('bio-mendel · research diagnostics', () => {
  it('passes the embedded research battery (R chisq.test references)', () => {
    const checks = runMendelResearchBenchmarks();
    expect(checks.length).toBe(7);
    for (const c of checks) {
      expect(c.pass, `${c.key}: ${c.label} (relErr=${c.relErr})`).toBe(true);
    }
  });

  it('computes Cramer’s V in [0,1] and reports zero for a perfect fit', () => {
    expect(cramersV(2.4, 20, 2)).toBeCloseTo(Math.sqrt(0.12), 12);
    expect(cramersV(0, 100, 4)).toBe(0);
    expect(cramersV(2.4, 20, 2)).toBeLessThanOrEqual(1);
    expect(Number.isNaN(cramersV(2.4, 0, 2))).toBe(true);
  });

  it('flags sparse cells but accepts Mendel’s sample sizes', () => {
    const sparse = gofAssumptionCheck([8, 2], [3, 1]);
    expect(sparse.expected).toEqual([7.5, 2.5]);
    expect(sparse.below5).toBe(1);
    expect(sparse.allAtLeast5).toBe(false);
    expect(sparse.valid).toBe(false);
    expect(gofAssumptionCheck([5474, 1850], [3, 1]).allAtLeast5).toBe(true);
  });

  it('rejects invalid tables without fabricating an effect size', () => {
    const bad = segregationEffectSize([12, -8], [3, 1]);
    expect(bad.assumption.valid).toBe(false);
    expect(Number.isNaN(bad.effectSize)).toBe(true);
    expect(segregationEffectSize([12, 8], [0, 0]).assumption.valid).toBe(false);
  });

  it('matches the hand-computed 3:1 effect size', () => {
    const r = segregationEffectSize([12, 8], [3, 1]);
    expect(r.n).toBe(20);
    expect(r.effectSize).toBeCloseTo(Math.sqrt(0.12), 12);
    expect(r.chi2).toBeCloseTo(2.4, 9);
  });
});
