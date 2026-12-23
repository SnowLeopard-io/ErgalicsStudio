import { describe, it, expect } from 'vitest';
import {
  standardizeTestResult,
  meanConfidenceInterval,
  meanDifferenceCI,
  jarqueBera,
  leveneTest,
  durbinWatson,
  varianceInflationFactors,
  checkAssumptions,
  effectSizeCI,
} from '@ergalics/sci-kernels/stats/reporting';
import { tTestOneSample, tTestTwoSample, anovaOneWay } from '@ergalics/sci-kernels/stats/tests';
import { cohensD } from '@ergalics/sci-kernels/stats/effect';

function gaussian(n: number, seed = 1): number[] {
  let s = seed;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s + 0.5) / 4294967296;
  };
  const out: number[] = [];
  for (let i = 0; i < n; i += 2) {
    const u = Math.max(1e-12, rand());
    const v = rand();
    const r = Math.sqrt(-2 * Math.log(u));
    out.push(r * Math.cos(2 * Math.PI * v), r * Math.sin(2 * Math.PI * v));
  }
  return out;
}

describe('stats/reporting — standardized fields and assumption checks', () => {
  it('standardizeTestResult carries statistic, df, pValue, effect size, CI, n and alpha', () => {
    const a = [2, 4, 6, 8, 10];
    const b = [1, 3, 5, 7, 9];
    const raw = tTestTwoSample(a, b);
    const diff = meanDifferenceCI(a, b, 0.95);
    const out = standardizeTestResult(raw, {
      test: 'welch-t',
      method: 'two-sided Welch t-test',
      n: a.length + b.length,
      alpha: 0.05,
      effectSize: cohensD(a, b),
      effectSizeName: "Cohen's d",
      ci: diff.ci,
      assumptions: checkAssumptions({ samples: [a, b] }),
    });
    expect(out.test).toBe('welch-t');
    expect(out.statistic).toBeCloseTo(raw.statistic, 10);
    expect(out.df).toBeCloseTo(raw.df as number, 10);
    expect(out.pValue).toBeCloseTo(raw.pValue, 10);
    expect(out.n).toBe(10);
    expect(out.alpha).toBe(0.05);
    expect(out.effectSizeName).toBe("Cohen's d");
    expect(out.ciLow).toBeLessThan(out.ciHigh!);
    expect(out.ciLevel).toBe(0.95);
    expect(out.assumptions?.checks.length).toBeGreaterThan(0);
  });

  it('meanConfidenceInterval matches the exact Student-t interval', () => {
    const x = [1, 2, 3, 4, 5];
    const [lo, hi] = meanConfidenceInterval(x, 0.95);
    // mean=3, s=sqrt(2.5), se=sqrt(0.5), t_{0.975,4}=2.7764451051977987
    const half = 2.7764451051977987 * Math.sqrt(0.5);
    expect(lo).toBeCloseTo(3 - half, 8);
    expect(hi).toBeCloseTo(3 + half, 8);
  });

  it('meanDifferenceCI agrees with the Welch t-test', () => {
    const a = [3, 5, 7, 9];
    const b = [2, 4, 6, 8];
    const t = tTestTwoSample(a, b, false);
    const { ci, df } = meanDifferenceCI(a, b, 0.95);
    expect(df).toBeCloseTo(t.df as number, 10);
    expect(ci[0]).toBeLessThan(1);
    expect(ci[1]).toBeGreaterThan(1);
  });

  it('jarqueBera does not reject normal samples but rejects heavy tails', () => {
    const normal = gaussian(200, 7);
    const outlier = [...normal.slice(0, 199), 1000];
    expect(jarqueBera(normal).pValue).toBeGreaterThan(0.05);
    expect(jarqueBera(outlier).pValue).toBeLessThan(0.001);
  });

  it('leveneTest separates equal and unequal variances', () => {
    const g1 = gaussian(40, 11);
    const g2 = gaussian(40, 23).map((v) => v * 10);
    expect(leveneTest([g1, gaussian(40, 29)]).pValue).toBeGreaterThan(0.05);
    expect(leveneTest([g1, g2]).pValue).toBeLessThan(0.001);
  });

  it('durbinWatson detects positive serial correlation', () => {
    const independent = gaussian(80, 3);
    const autocorrelated = [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3];
    expect(durbinWatson(independent)).toBeGreaterThan(1.5);
    expect(durbinWatson(independent)).toBeLessThan(2.5);
    expect(durbinWatson(autocorrelated)).toBeLessThan(0.5);
  });

  it('varianceInflationFactors is 1 for orthogonal columns and large for collinear ones', () => {
    const x1 = [1, -1, 1, -1, 1, -1];
    const x2 = [1, 1, -1, -1, 1, 1];
    expect(varianceInflationFactors([x1, x2]).every((v) => Math.abs(v - 1) < 1e-9)).toBe(true);
    expect(varianceInflationFactors([x1, x1.map((v) => 2 * v)]).some((v) => v > 1e6)).toBe(true);
  });

  it('checkAssumptions aggregates explicit warnings', () => {
    const a = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 100];
    const b = Array.from({ length: 16 }, (_, i) => i * 10);
    const report = checkAssumptions({
      samples: [a, b],
      residuals: [1, 2, 3, 4, 5, 6, 7, 8],
      predictors: [a, a.map((v) => v + 1)],
    });
    expect(report.allPassed).toBe(false);
    expect(report.warnings.length).toBeGreaterThanOrEqual(3);
    expect(report.checks.map((c) => c.name)).toEqual(
      expect.arrayContaining(['normality', 'equalVariance', 'independence', 'noCollinearity']),
    );
  });

  it('effectSizeCI is symmetric around the estimate and widens with smaller n', () => {
    const [lo, hi] = effectSizeCI(0.8, 100);
    expect((lo + hi) / 2).toBeCloseTo(0.8, 8);
    expect(hi - lo).toBeGreaterThan(effectSizeCI(0.8, 400)[1] - effectSizeCI(0.8, 400)[0]);
  });

  it('anovaOneWay failures remain explicit when groups are empty', () => {
    expect(() => anovaOneWay([[1, 2], []])).toThrow(/non-empty groups/);
    expect(Number.isNaN(tTestOneSample([1]).statistic)).toBe(true);
  });
});
