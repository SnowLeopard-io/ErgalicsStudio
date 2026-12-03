import { describe, it, expect } from 'vitest';
import {
  bufferPh,
  concentrationFromPh,
  neutralizationPh,
  phFromConcentration,
  pohFromPh,
  strongAcidPh,
  strongBasePh,
} from '@ergalics/sci-kernels/chem/ph';

describe('phFromConcentration / concentrationFromPh', () => {
  it('rounds trips', () => {
    for (const c of [1, 0.1, 0.01, 0.001, 1e-7]) {
      expect(concentrationFromPh(phFromConcentration(c))).toBeCloseTo(c, 12);
    }
  });

  it('matches textbook values', () => {
    expect(strongAcidPh(0.01)).toBeCloseTo(2, 9);
    expect(strongBasePh(0.01)).toBeCloseTo(12, 9);
    expect(phFromConcentration(1e-7)).toBeCloseTo(7, 9);
  });

  it('rejects non-positive or non-finite input', () => {
    expect(() => phFromConcentration(0)).toThrow();
    expect(() => phFromConcentration(-1)).toThrow();
    expect(() => concentrationFromPh(Number.NaN)).toThrow();
  });

  it('reports pOH as 14 − pH', () => {
    expect(pohFromPh(3)).toBe(11);
  });
});

describe('neutralizationPh', () => {
  it('lands at neutrality when acid and base match exactly', () => {
    const r = neutralizationPh(5, 5, 100);
    expect(r.excess).toBe('none');
    expect(r.ph).toBeCloseTo(7, 9);
    expect(r.excessMmol).toBe(0);
  });

  it('follows the leftover acid', () => {
    // 10 mmol 酸 vs 4 mmol 碱，余 6 mmol 于 100 mL → 0.06 mol/L
    const r = neutralizationPh(10, 4, 100);
    expect(r.excess).toBe('acid');
    expect(r.excessMmol).toBe(6);
    expect(r.ph).toBeCloseTo(-Math.log10(0.06), 9);
  });

  it('follows the leftover base', () => {
    const r = neutralizationPh(2, 10, 100);
    expect(r.excess).toBe('base');
    expect(r.excessMmol).toBe(8);
    expect(r.ph).toBeCloseTo(14 + Math.log10(0.08), 9);
  });

  it('rejects negative amounts and zero volume', () => {
    expect(() => neutralizationPh(-1, 1, 10)).toThrow();
    expect(() => neutralizationPh(1, 1, 0)).toThrow();
  });
});

describe('bufferPh', () => {
  it('equals pKa at a 1:1 ratio', () => {
    expect(bufferPh(4.76, 0.1, 0.1)).toBeCloseTo(4.76, 9);
  });

  it('rises by one unit per decade of base excess', () => {
    expect(bufferPh(4.76, 0.1, 0.01)).toBeCloseTo(5.76, 9);
    expect(bufferPh(4.76, 0.01, 0.1)).toBeCloseTo(3.76, 9);
  });

  it('rejects invalid ratios', () => {
    expect(() => bufferPh(4.76, 0, 0.1)).toThrow();
    expect(() => bufferPh(4.76, 0.1, 0)).toThrow();
    expect(() => bufferPh(-1, 0.1, 0.1)).toThrow();
  });
});
