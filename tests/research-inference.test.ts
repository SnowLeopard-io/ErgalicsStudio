import { describe, expect, it } from 'vitest';
import {
  conditionNumber,
  crossProduct,
  durbinWatson,
  fitLine,
  fitLinearModel,
  incompleteBeta,
  invertSymmetric,
  normalCdf,
  studentTTwoSidedCritical,
  studentTTwoSidedP,
} from '../packages/plugins/src/builtin/shared/inference';

describe('student-t distribution', () => {
  it('matches known two-sided p-values', () => {
    // t = 2.228 with 10 df → p ≈ 0.0500 (a classic t-table entry).
    expect(studentTTwoSidedP(2.228, 10)).toBeCloseTo(0.05, 3);
    // t = 1.96 with a huge df approaches the normal value.
    expect(studentTTwoSidedP(1.96, 100000)).toBeCloseTo(0.05, 3);
    expect(studentTTwoSidedP(0, 10)).toBeCloseTo(1, 6);
  });

  it('critical values match the t-table', () => {
    expect(studentTTwoSidedCritical(0.05, 10)).toBeCloseTo(2.228, 2);
    expect(studentTTwoSidedCritical(0.05, 30)).toBeCloseTo(2.042, 2);
    expect(studentTTwoSidedCritical(0.01, 10)).toBeCloseTo(3.169, 2);
  });

  it('the incomplete beta function stays inside [0, 1]', () => {
    expect(incompleteBeta(0.5, 2, 3)).toBeGreaterThan(0);
    expect(incompleteBeta(0.5, 2, 3)).toBeLessThan(1);
    expect(incompleteBeta(0, 2, 3)).toBe(0);
    expect(incompleteBeta(1, 2, 3)).toBe(1);
  });

  it('the normal CDF matches known values', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(normalCdf(-1.96)).toBeCloseTo(0.025, 3);
  });
});

describe('linear model', () => {
  // y = 3 + 2x exactly, plus a tiny wobble that is orthogonal to x (so the
  // OLS solution stays exactly 3 + 2x).
  const xs = [1, 2, 3, 4, 5, 6, 7, 8];
  const wobble = [0.05, -0.05, -0.05, 0.05, 0.05, -0.05, -0.05, 0.05];
  const ys = xs.map((x, i) => 3 + 2 * x + wobble[i]!);

  it('recovers the intercept and slope', () => {
    const fit = fitLine(xs, ys)!;
    expect(fit).toBeTruthy();
    expect(fit.coefficients[0]!.estimate).toBeCloseTo(3, 6);
    expect(fit.coefficients[1]!.estimate).toBeCloseTo(2, 6);
    expect(fit.r2).toBeGreaterThan(0.999);
  });

  it('reports standard errors, t-statistics and p-values', () => {
    const fit = fitLine(xs, ys)!;
    const slope = fit.coefficients[1]!;
    expect(slope.stdError).toBeGreaterThan(0);
    expect(Number.isFinite(slope.stdError)).toBe(true);
    expect(Math.abs(slope.tStatistic)).toBeGreaterThan(10);
    expect(slope.pValue).toBeLessThan(0.01);
    expect(slope.ciLower).toBeLessThan(slope.estimate);
    expect(slope.ciUpper).toBeGreaterThan(slope.estimate);
  });

  it('the confidence level widens and narrows the interval', () => {
    const wide = fitLine(xs, ys, { confidenceLevel: 0.99 })!;
    const narrow = fitLine(xs, ys, { confidenceLevel: 0.8 })!;
    const wideWidth = wide.coefficients[1]!.ciUpper - wide.coefficients[1]!.ciLower;
    const narrowWidth = narrow.coefficients[1]!.ciUpper - narrow.coefficients[1]!.ciLower;
    expect(wideWidth).toBeGreaterThan(narrowWidth);
  });

  it('the covariance type changes the standard errors', () => {
    const classical = fitLine(xs, ys, { covariance: 'classical' })!;
    const robust = fitLine(xs, ys, { covariance: 'hc3' })!;
    expect(Math.abs(robust.coefficients[1]!.stdError - classical.coefficients[1]!.stdError))
      .toBeGreaterThan(0);
  });

  it('ridge shrinks the slopes towards zero', () => {
    const collinearX = [1, 2, 3, 4, 5, 6, 7, 8];
    const collinearY = [2.1, 3.9, 6.2, 7.8, 10.1, 12.2, 13.9, 16.1];
    const plain = fitLinearModel(collinearY, [collinearX, collinearX.map((v) => v * 1.0001)], {
      termNames: ['const', 'x1', 'x2'],
    })!;
    const ridged = fitLinearModel(collinearY, [collinearX, collinearX.map((v) => v * 1.0001)], {
      termNames: ['const', 'x1', 'x2'],
      ridgeLambda: 5,
    })!;
    const plainSpread = Math.abs(plain.coefficients[1]!.estimate - plain.coefficients[2]!.estimate);
    const ridgedSpread = Math.abs(ridged.coefficients[1]!.estimate - ridged.coefficients[2]!.estimate);
    // Ridge stabilises collinear designs: the two slopes move closer together.
    expect(ridgedSpread).toBeLessThan(plainSpread);
  });

  it('reports diagnostics: condition number, leverage, Durbin–Watson, AIC/BIC', () => {
    const fit = fitLine(xs, ys)!;
    expect(fit.conditionNumber).toBeGreaterThan(0);
    expect(fit.leverage).toHaveLength(xs.length);
    expect(Number.isFinite(fit.durbinWatson)).toBe(true);
    expect(Number.isFinite(fit.aic)).toBe(true);
    expect(Number.isFinite(fit.bic)).toBe(true);
    expect(fit.bic).toBeGreaterThan(fit.aic - 1);
  });

  it('warns about collinearity instead of reporting silently unstable numbers', () => {
    const x = [1, 2, 3, 4, 5, 6, 7, 8];
    const fit = fitLinearModel([1, 2, 3, 4, 5, 6, 7, 9], [x, x.map((v) => v * 1 + 1e-9)], {
      termNames: ['const', 'x1', 'x2'],
    })!;
    expect(fit.warnings.some((w) => w.en.includes('ill-conditioned'))).toBe(true);
  });

  it('rejects an unusable design instead of returning nonsense', () => {
    expect(fitLinearModel([], [], {})).toBeNull();
    expect(fitLinearModel([1, 2], [[1], [2], [3]], {})).toBeNull();
  });
});

describe('linear algebra helpers', () => {
  it('cross product matches the direct computation', () => {
    const A = [[1, 2], [3, 4]];
    expect(crossProduct(A)).toEqual([[10, 14], [14, 20]]);
  });

  it('invertSymmetric inverts a 2×2 matrix', () => {
    const inv = invertSymmetric([[4, 7], [7, 11]])!;
    expect(inv[0]![0]).toBeCloseTo(11 / (44 - 49), 6);
    expect(inv[0]![1]).toBeCloseTo(-7 / (44 - 49), 6);
  });

  it('invertSymmetric returns null for a singular matrix', () => {
    expect(invertSymmetric([[1, 2], [2, 4]])).toBeNull();
  });

  it('condition number grows with collinearity', () => {
    const well = conditionNumber([[4, 1], [1, 4]]);
    const ill = conditionNumber([[4, 4], [4, 4.000001]]);
    expect(well).toBeLessThan(ill);
  });

  it('Durbin–Watson separates alternating from trending residuals', () => {
    // Alternating residuals: every difference is −2 → DW = 5·4 / 6 = 3.33.
    expect(durbinWatson([1, -1, 1, -1, 1, -1])).toBeCloseTo(10 / 3, 5);
    // A trending sequence has small differences relative to its size.
    expect(durbinWatson([1, 2, 3, 4])).toBeLessThan(1);
  });
});
