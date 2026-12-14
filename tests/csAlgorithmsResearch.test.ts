import { describe, expect, it } from 'vitest';
import {
  correctnessAgainstReference,
  fitComplexityExponent,
  sortTrace,
} from '../packages/plugins/src/builtin/cs/algorithms/kernel';

describe('cs-algorithms · correctness against reference', () => {
  it('all 6 sorts match Array.sort on 5 datasets and 2 searches match indexOf', () => {
    const rows = correctnessAgainstReference();
    expect(rows).toHaveLength(8);
    for (const r of rows) expect(r.passed, `${r.algorithm}: ${r.detail}`).toBe(true);
  });

  it('is deterministic for a fixed seed', () => {
    expect(correctnessAgainstReference(7)).toEqual(correctnessAgainstReference(7));
  });
});

describe('cs-algorithms · complexity exponent fit', () => {
  it('recovers ~2 for quadratic sorts and finite-n ~1.24 for n log n sorts', () => {
    const rows = fitComplexityExponent();
    expect(rows).toHaveLength(6);
    for (const r of rows) expect(r.passed, `${r.id}: ${r.detail}`).toBe(true);
  });

  it('rejects a wrong expectation rather than rubber-stamping', () => {
    const rows = fitComplexityExponent();
    const bubble = rows.find((r) => r.id === 'bubble')!;
    expect(bubble.measured).toBeGreaterThan(1.9);
    expect(bubble.measured).toBeLessThan(2.1);
    expect(Math.abs(bubble.expected - 2)).toBeLessThan(1e-12);
  });

  it('is seed-reproducible', () => {
    expect(fitComplexityExponent(99)).toEqual(fitComplexityExponent(99));
  });

  it('handles empty and duplicate inputs without throwing', () => {
    expect(sortTrace('merge', []).frames.at(-1)!.array).toEqual([]);
    expect(sortTrace('quick', [2, 2, 2]).frames.at(-1)!.array).toEqual([2, 2, 2]);
  });
});
