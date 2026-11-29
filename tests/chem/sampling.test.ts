import { describe, it, expect } from 'vitest';
import { fnv1a, sampleForAudit } from '@ergalics/sci-kernels/chem/solutions/sample';
import type { SolutionCase } from '@ergalics/sci-kernels/chem/solutions/types';

const make = (n: number): SolutionCase[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `case-${i}`,
    cationId: 'Ca^2+',
    anionId: 'CO3^2-',
    equation: 'Ca^2+ + CO3^2- → CaCO3',
    precipitate: 'CaCO3',
    q: 0.01,
    ksp: 1e-9,
    outcome: i % 3 === 0 ? 'no-reaction' : 'precipitate',
    source: 'rule',
    verified: false,
  }));

describe('fnv1a', () => {
  it('is stable and differs on distinct input', () => {
    expect(fnv1a('abc')).toBe(fnv1a('abc'));
    expect(fnv1a('abc')).not.toBe(fnv1a('abd'));
  });
});

describe('sampleForAudit', () => {
  const cases = make(4514);

  it('takes the requested share', () => {
    expect(sampleForAudit(cases, 0.2)).toHaveLength(Math.round(4514 * 0.2));
  });

  it('is deterministic across runs', () => {
    const a = sampleForAudit(cases, 0.2).map((c) => c.id);
    const b = sampleForAudit(cases, 0.2).map((c) => c.id);
    expect(a).toEqual(b);
  });

  it('returns distinct cases and covers both outcomes', () => {
    const s = sampleForAudit(cases, 0.2);
    expect(new Set(s.map((c) => c.id)).size).toBe(s.length);
    expect(s.some((c) => c.outcome === 'precipitate')).toBe(true);
    expect(s.some((c) => c.outcome === 'no-reaction')).toBe(true);
  });

  it('changes the batch when the salt changes', () => {
    const a = sampleForAudit(cases, 0.2, 1).map((c) => c.id);
    const b = sampleForAudit(cases, 0.2, 2).map((c) => c.id);
    expect(a).not.toEqual(b);
  });

  it('rejects ratios that would mean nothing to review', () => {
    expect(() => sampleForAudit(cases, 0)).toThrow();
    expect(() => sampleForAudit(cases, 1)).toThrow();
    expect(() => sampleForAudit(cases, -0.1)).toThrow();
  });
});
