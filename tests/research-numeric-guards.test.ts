import { describe, expect, it } from 'vitest';
import {
  clamp,
  completeRows,
  countNonFinite,
  finiteValues,
  imputeColumn,
  isConstant,
  mad,
  median,
  minmax,
  outlierFraction,
  quantile,
  robustSigma,
  robustZscores,
  safeDiv,
  sd,
  summarizeColumn,
  vectorHash,
  winsorize,
  zscores,
} from '../packages/plugins/src/builtin/shared/numericGuards';

describe('numericGuards', () => {
  it('safeDiv never yields Infinity', () => {
    expect(safeDiv(1, 0)).toBeNaN();
    expect(safeDiv(1, 0, -1)).toBe(-1);
    expect(safeDiv(10, 4)).toBe(2.5);
    expect(safeDiv(Infinity, 2, 0)).toBe(0);
  });

  it('clamp keeps values inside the range and collapses NaN to lo', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-5, 0, 3)).toBe(0);
    expect(clamp(NaN, 2, 3)).toBe(2);
    expect(clamp(1, 3, 0)).toBe(3);
  });

  it('finite filtering and non-finite counting agree', () => {
    const values = [1, NaN, 3, Infinity, -Infinity, 2];
    expect(finiteValues(values)).toEqual([1, 3, 2]);
    expect(countNonFinite(values)).toBe(3);
  });

  it('median, mad and quantile behave on even and odd samples', () => {
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([1, 2, 3])).toBe(2);
    expect(median([])).toBeNaN();
    expect(mad([1, 2, 3, 4, 100])).toBe(1);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([1, 2, 3, 4], 0)).toBe(1);
    expect(quantile([1, 2, 3, 4], 1)).toBe(4);
  });

  it('robustSigma scales MAD like a normal sigma', () => {
    // MAD of a symmetric sample is 1 → sigma ≈ 1.4826.
    expect(robustSigma([1, 2, 3, 4, 5])).toBeCloseTo(1.4826, 3);
  });

  it('sd uses the n-1 denominator', () => {
    expect(sd([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.13809, 4);
    expect(sd([1])).toBeNaN();
  });

  it('z-scores map a constant column to zeros instead of NaN', () => {
    expect(zscores([3, 3, 3])).toEqual([0, 0, 0]);
    expect(robustZscores([3, 3, 3])).toEqual([0, 0, 0]);
    const z = zscores([1, 2, 3]);
    // Sample σ (n-1) is used, so the extremes sit at ±1.
    expect(Math.round(z[0]! * 1000) / 1000).toBe(-1);
    expect(Math.round(z[2]! * 1000) / 1000).toBe(1);
  });

  it('minmax maps a constant column to 0.5', () => {
    expect(minmax([5, 5, 5])).toEqual([0.5, 0.5, 0.5]);
    expect(minmax([0, 5, 10])).toEqual([0, 0.5, 1]);
  });

  it('winsorize clips extreme values to the robust band', () => {
    const out = winsorize([1, 2, 3, 4, 5, 100], 2);
    expect(out[5]).toBeLessThan(100);
    expect(out[0]).toBe(1);
  });

  it('imputeColumn honours every policy', () => {
    expect(imputeColumn([1, NaN, 3], 'zero')).toEqual([1, 0, 3]);
    expect(imputeColumn([1, NaN, 3], 'mean')).toEqual([1, 2, 3]);
    expect(imputeColumn([1, NaN, 3], 'median')).toEqual([1, 2, 3]);
    expect(imputeColumn([NaN, 2, NaN, 4], 'interpolate')).toEqual([2, 2, 2, 4]);
    expect(imputeColumn([NaN, NaN], 'mean').every((v) => Number.isNaN(v))).toBe(true);
  });

  it('completeRows drops rows with any non-finite cell', () => {
    const { kept, dropped } = completeRows([[1, 2], [1, NaN], [3, 4]]);
    expect(kept).toHaveLength(2);
    expect(dropped).toBe(1);
  });

  it('summarizeColumn reports n, missing and dispersion', () => {
    const s = summarizeColumn([1, 2, 2, NaN, 3]);
    expect(s.n).toBe(4);
    expect(s.missing).toBe(1);
    expect(s.mean).toBe(2);
    expect(s.unique).toBe(3);
    expect(s.min).toBe(1);
    expect(s.max).toBe(3);
  });

  it('constant detection and outlier pressure', () => {
    expect(isConstant([2, 2, 2])).toBe(true);
    expect(isConstant([2, 2.5])).toBe(false);
    // A median-heavy sample: one extreme point is flagged at k = 3.
    expect(outlierFraction([1, 2, 2, 3, 3, 3, 4, 4, 100], 3)).toBeGreaterThan(0);
    expect(outlierFraction([1, 2, 2, 3, 3, 3, 4, 4, 5], 3)).toBe(0);
  });

  it('robustSigma survives a degenerate MAD by falling back', () => {
    // More than half the sample is identical → MAD = 0. The estimator must
    // not collapse to zero, otherwise every outlier check disables itself.
    const sigma = robustSigma([1, 1, 1, 1, 1, 1, 1, 2, 3]);
    expect(sigma).toBeGreaterThan(0);
    expect(Number.isFinite(sigma)).toBe(true);
  });

  it('vectorHash is stable and distinguishes different vectors', () => {
    expect(vectorHash([1, 2, 3])).toBe(vectorHash([1, 2, 3]));
    expect(vectorHash([1, 2, 3])).not.toBe(vectorHash([1, 2, 4]));
    expect(vectorHash([NaN])).toBe(vectorHash([NaN]));
  });
});
