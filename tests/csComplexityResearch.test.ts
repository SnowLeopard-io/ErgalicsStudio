import { describe, expect, it } from 'vitest';
import {
  masterTheorem,
  masterTheoremChecks,
  noiseRobustness,
} from '../packages/plugins/src/builtin/cs/complexity/kernel';

describe('cs-complexity · Master theorem', () => {
  it('classifies all three cases on canonical recurrences', () => {
    const rows = masterTheoremChecks();
    expect(rows).toHaveLength(7);
    for (const r of rows) expect(r.passed, r.detail).toBe(true);
  });

  it('uses log_b(a), not d, as the case-3 exponent', () => {
    // a=8 > b^d=2^(1/3)≈1.26 → case 3; exponent is log_2(8)=3, not d=1/3.
    const r = masterTheorem(8, 2, 1 / 3);
    expect(r.case).toBe(3);
    expect(r.exponent).toBeCloseTo(3, 12);
    expect(r.hasLogFactor).toBe(false);
  });

  it('handles floating-point equality (10^0.1 rounds imperfectly)', () => {
    const a = 10 ** 0.1;
    const r = masterTheorem(a, 10, 0.1);
    expect(r.case).toBe(2);
    expect(r.hasLogFactor).toBe(true);
  });

  it('rejects invalid parameters', () => {
    expect(() => masterTheorem(0, 2, 1)).toThrow();
    expect(() => masterTheorem(2, 1, 1)).toThrow();
    expect(() => masterTheorem(2, 2, -1)).toThrow();
  });
});

describe('cs-complexity · noise robustness', () => {
  it('recovers exponents within 0.05 under 8% noise', () => {
    const rows = noiseRobustness();
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r.passed, r.detail).toBe(true);
  });

  it('is seed-reproducible', () => {
    expect(noiseRobustness(42)).toEqual(noiseRobustness(42));
  });
});
