import { describe, it, expect } from 'vitest';
import {
  bonferroni,
  holm,
  benjaminiHochberg,
  benjaminiYekutieli,
  adjustPValues,
} from '@ergalics/sci-kernels/stats/correction';

const close = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

describe('stats/correction — multiple-comparison control', () => {
  it('Bonferroni multiplies by m (capped at 1)', () => {
    const r = bonferroni([0.01, 0.04], 0.05);
    expect(close(r.adjusted[0]!, 0.02, 1e-9)).toBe(true);
    expect(close(r.adjusted[1]!, 0.08, 1e-9)).toBe(true);
    expect(r.significant).toEqual([true, false]);
  });

  it('Benjamini-Hochberg yields q = 0.05 across the board for evenly spaced p', () => {
    const p = [0.01, 0.02, 0.03, 0.04, 0.05];
    const r = benjaminiHochberg(p, 0.05);
    for (const q of r.adjusted) expect(close(q, 0.05, 1e-9)).toBe(true);
    expect(r.significant.every(Boolean)).toBe(true);
    expect(r.errorRate).toBe('FDR');
  });

  it('Holm step-down dominates Bonferroni while preserving monotonicity', () => {
    const p = [0.01, 0.02, 0.04, 0.20];
    const h = holm(p, 0.05);
    const b = bonferroni(p, 0.05);
    // Sorted: 4*0.01=0.04, 3*0.02=0.06, 2*0.04=0.08, 1*0.20=0.20 -> running max
    expect(h.adjusted.map((v) => Number(v.toFixed(6)))).toEqual([0.04, 0.06, 0.08, 0.2]);
    expect(h.significant).toEqual([true, false, false, false]);
    expect(h.errorRate).toBe('FWER');
    for (let i = 0; i < p.length; i += 1) expect(h.adjusted[i]!).toBeLessThanOrEqual(b.adjusted[i]!);
  });

  it('Benjamini-Yekutieli scales BH by the harmonic number H_m', () => {
    const p = [0.01, 0.02, 0.04, 0.20];
    const bh = benjaminiHochberg(p, 0.05);
    const by = benjaminiYekutieli(p, 0.05);
    const hm = 1 + 1 / 2 + 1 / 3 + 1 / 4;
    for (let i = 0; i < p.length; i += 1) {
      expect(close(by.adjusted[i]!, Math.min(1, bh.adjusted[i]! * hm), 1e-9)).toBe(true);
    }
    expect(by.errorRate).toBe('FDR');
  });

  it('adjustPValues dispatches to all four methods and sanitizes invalid p-values', () => {
    const p = [0.01, Number.NaN, -0.2, 1.4];
    for (const method of ['bonferroni', 'holm', 'bh', 'by'] as const) {
      const r = adjustPValues(p, method, 0.05);
      expect(r.method).toBe(method);
      expect(r.adjusted).toHaveLength(p.length);
      expect(r.adjusted.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true);
    }
    const empty = adjustPValues([], 'holm');
    expect(empty.adjusted).toEqual([]);
  });
});
