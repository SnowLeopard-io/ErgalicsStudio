import { describe, it, expect } from 'vitest';
import { atomEconomy, percentYield, recovery, theoreticalYield } from '@ergalics/sci-kernels/chem/yield';

describe('theoreticalYield', () => {
  it('applies the stoichiometric ratio', () => {
    // 10 mmol 限量试剂 × 2 mol 产物/mol × 100 g/mol = 2000 mg
    expect(theoreticalYield(10, 2, 100)).toBe(2000);
  });

  it('rejects non-positive inputs', () => {
    expect(() => theoreticalYield(0, 1, 100)).toThrow();
    expect(() => theoreticalYield(10, 0, 100)).toThrow();
    expect(() => theoreticalYield(10, 1, 0)).toThrow();
  });
});

describe('percentYield', () => {
  it('computes the usual share', () => {
    expect(percentYield(800, 1000)).toBe(80);
    expect(percentYield(1000, 1000)).toBe(100);
  });

  it('refuses to report more than 100%', () => {
    // 超过理论值说明限量试剂或计量比算错了，不能当成"超额完成"
    expect(() => percentYield(1001, 1000)).toThrow(/超过理论产量/);
  });

  it('rejects a zero theoretical yield', () => {
    expect(() => percentYield(10, 0)).toThrow();
  });
});

describe('atomEconomy', () => {
  it('measures reaction design, not bench skill', () => {
    expect(atomEconomy(100, 200)).toBe(50);
  });

  it('rejects impossible data', () => {
    expect(() => atomEconomy(201, 200)).toThrow(/不可能超过/);
  });
});

describe('recovery', () => {
  it('subtracts the background before dividing', () => {
    // 实测 120，本底 20，加标 100 → 100%
    expect(recovery(120, 20, 100)).toBe(100);
  });

  it('rejects a non-positive spike', () => {
    expect(() => recovery(120, 20, 0)).toThrow();
  });
});
