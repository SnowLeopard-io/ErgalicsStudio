import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  normalCdf,
  studentTCdf,
  studentTInv,
  chiSquareCdf,
  chiSquareInv,
  fCdf,
  fInv,
} from '@ergalics/sci-kernels/stats/special';
import {
  tTestOneSample,
  tTestTwoSample,
  tTestPaired,
  anovaOneWay,
  chiSquareIndependence,
} from '@ergalics/sci-kernels/stats/tests';
import { mannWhitney } from '@ergalics/sci-kernels/stats/tests';
import { pearson, spearman, cohensD } from '@ergalics/sci-kernels/stats/effect';
import { tukeyHSD } from '@ergalics/sci-kernels/stats/posthoc';
import { jarqueBera, leveneTest, durbinWatson } from '@ergalics/sci-kernels/stats/reporting';
import { adjustPValues } from '@ergalics/sci-kernels/stats/correction';

// Shared fixtures with scripts/check-stats-reference.py.
const A = [2.3, 4.1, 3.7, 5.2, 4.8, 3.1, 6.0, 4.4, 2.9, 5.5];
const B = [1.8, 2.6, 3.2, 2.1, 4.0, 2.9, 3.5, 2.4, 3.0, 2.7];
const C = [6.1, 7.3, 5.9, 8.2, 7.0, 6.5, 7.8, 6.8, 7.5, 6.2];
const OBS = [[12, 8, 5], [7, 13, 9], [6, 9, 14]];
const PVALS = [0.01, 0.02, 0.04, 0.20];

const close = (actual: number, expected: number, tol = 1e-6) =>
  Number.isFinite(actual) && Math.abs(actual - expected) <= tol;

interface ScipyReference {
  source: string;
  special: Record<string, number>;
  tests: Record<string, { statistic: number; pValue: number }>;
  nonparametric: { mannWhitney: { u: number; pValue: number } };
  effect: Record<string, number>;
  reporting: Record<string, { statistic: number; pValue: number } | number>;
  correction: Record<string, number[]>;
  posthoc: { tukey: Array<{ a: string; b: string; pValue: number }> };
}

function loadScipyReference(): ScipyReference | null {
  const path = fileURLToPath(new URL('./fixtures/scipy-reference.json', import.meta.url));
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as ScipyReference) : null;
}

describe('stats reference cross-check — closed-form / published statistical values', () => {
  it('special functions match analytic closed forms', () => {
    // Cauchy (df=1): F(t) = 1/2 + atan(t)/pi
    for (const t of [0.3, 1.0, 2.7, -1.4]) {
      expect(studentTCdf(t, 1)).toBeCloseTo(0.5 + Math.atan(t) / Math.PI, 10);
    }
    // df=2: F(t) = 1/2 + t / (2 sqrt(2 + t^2))
    for (const t of [0.3, 1.0, 2.7, -1.4]) {
      expect(studentTCdf(t, 2)).toBeCloseTo(0.5 + t / (2 * Math.sqrt(2 + t ** 2)), 10);
    }
    // chi-square df=2: survival = exp(-x/2)
    for (const x of [0.2, 1.5, 3.0]) {
      expect(1 - chiSquareCdf(x, 2)).toBeCloseTo(Math.exp(-x / 2), 10);
    }
    // F(2, d2): survival = (d2 / (d2 + 2x))^(d2/2)
    for (const [x, d2] of [[0.5, 4], [2.0, 10], [4.3, 20]] as const) {
      expect(1 - fCdf(x, 2, d2)).toBeCloseTo((d2 / (d2 + 2 * x)) ** (d2 / 2), 10);
    }
    // Published critical values (NIST / standard t and chi-square tables).
    expect(normalCdf(1.96)).toBeCloseTo(0.9750021048517795, 10);
    expect(studentTInv(0.975, 9)).toBeCloseTo(2.2621571627409915, 8);
    expect(chiSquareInv(0.95, 1)).toBeCloseTo(3.841458820694124, 8);
    expect(fInv(0.95, 3, 20)).toBeCloseTo(3.098390298056831, 5);
  });

  it('multiple-comparison corrections match hand-computed reference values', () => {
    // m=4, H_4 = 25/12; BH raw ratios = [0.04, 0.04, 0.0533.., 0.20] -> suffix min
    expect(adjustPValues(PVALS, 'bonferroni').adjusted).toEqual([0.04, 0.08, 0.16, 0.8]);
    expect(adjustPValues(PVALS, 'holm').adjusted).toEqual([0.04, 0.06, 0.08, 0.2]);
    expect(adjustPValues(PVALS, 'bh').adjusted.map((v) => Number(v.toFixed(6))))
      .toEqual([0.04, 0.04, 0.053333, 0.2]);
    expect(adjustPValues(PVALS, 'by').adjusted.map((v) => Number(v.toFixed(6))))
      .toEqual([0.083333, 0.083333, 0.111111, 0.416667]);
  });

  it('two-sample t-test and Cohen d agree with exact algebra on a linear pair', () => {
    const x = [1, 2, 3, 4, 5];
    const y = x.map((v) => v + 2);
    // Pooled sd = sqrt(2.5), SE = sqrt(2.5 * 2/5), mean diff = -2.
    expect(tTestTwoSample(x, y, true).statistic).toBeCloseTo(-2 / Math.sqrt(2.5 * (2 / 5)), 10);
    // [1,2,3] vs [2,4,6]: mean diff = -2, pooled sd = sqrt((2*1 + 2*4)/4) = sqrt(2.5)
    expect(cohensD([1, 2, 3], [2, 4, 6])).toBeCloseTo(-2 / Math.sqrt(2.5), 10);
  });
});

describe('stats reference cross-check — SciPy / statsmodels (CI-generated fixtures)', () => {
  const ref = loadScipyReference();

  it('matches SciPy special, hypothesis tests, effect sizes and diagnostics', () => {
    if (!ref) return; // Local offline runs fall back to the closed-form suite above.
    const tol = 1e-5;

    expect(close(normalCdf(1.96), ref.special['normalCdf_1_96']!, tol)).toBe(true);
    expect(close(studentTCdf(2.262, 9), ref.special['studentTCdf_2_262_9']!, tol)).toBe(true);
    expect(close(1 - chiSquareCdf(3.841, 1), ref.special['chiSquareSf_3_841_1']!, tol)).toBe(true);
    expect(close(1 - fCdf(3.10, 3, 20), ref.special['fSf_3_10_3_20']!, tol)).toBe(true);
    expect(close(studentTInv(0.975, 9), ref.special['studentTInv_0_975_9']!, tol)).toBe(true);

    const cases: Array<[string, { statistic: number; pValue: number }]> = [
      ['tTestOneSample', tTestOneSample(A, 4.0)],
      ['tTestWelch', tTestTwoSample(A, B, false)],
      ['tTestPooled', tTestTwoSample(A, B, true)],
      ['tTestPaired', tTestPaired(A, B)],
      ['anovaOneWay', anovaOneWay([A, B, C])],
      ['chiSquareIndependence', chiSquareIndependence(OBS)],
    ];
    for (const [name, actual] of cases) {
      const expected = ref.tests[name]!;
      expect(close(actual.statistic, expected.statistic, tol), `${name} statistic`).toBe(true);
      expect(close(actual.pValue, expected.pValue, tol), `${name} pValue`).toBe(true);
    }

    const mw = mannWhitney(A, B);
    expect(close(mw.u, ref.nonparametric.mannWhitney.u, 1e-6)).toBe(true);
    expect(close(mw.pValue, ref.nonparametric.mannWhitney.pValue, tol)).toBe(true);

    expect(close(pearson(A, B), ref.effect['pearson']!, tol)).toBe(true);
    expect(close(spearman(A, B), ref.effect['spearman']!, tol)).toBe(true);

    const jb = jarqueBera(A);
    expect(close(jb.statistic, (ref.reporting['jarqueBera'] as { statistic: number }).statistic, tol)).toBe(true);
    expect(close(jb.pValue, (ref.reporting['jarqueBera'] as { pValue: number }).pValue, tol)).toBe(true);
    const lev = leveneTest([A, B]);
    expect(close(lev.statistic, (ref.reporting['leveneMedian'] as { statistic: number }).statistic, tol)).toBe(true);
    expect(close(lev.pValue, (ref.reporting['leveneMedian'] as { pValue: number }).pValue, tol)).toBe(true);
    if (typeof ref.reporting['durbinWatson'] === 'number') {
      expect(close(durbinWatson(A), ref.reporting['durbinWatson'], tol)).toBe(true);
    }

    for (const [method, expected] of Object.entries(ref.correction)) {
      const actual = adjustPValues(PVALS, method as 'bonferroni' | 'holm' | 'bh' | 'by').adjusted;
      for (let i = 0; i < expected.length; i += 1) {
        expect(close(actual[i]!, expected[i]!, tol), `${method}[${i}]`).toBe(true);
      }
    }

    const tukey = tukeyHSD([A, B, C], undefined, 0.05);
    for (const pair of ref.posthoc.tukey) {
      const actual = tukey.comparisons.find((c) => c.groupA === pair.a && c.groupB === pair.b);
      expect(actual, `tukey ${pair.a} vs ${pair.b}`).toBeDefined();
      expect(close(actual!.pValue, pair.pValue, 1e-4), `tukey ${pair.a} vs ${pair.b} pValue`).toBe(true);
    }
  });
});
