import { describe, it, expect } from 'vitest';
import { planDilution, serialDilution, totalVolume } from '@ergalics/sci-kernels/chem/dilution';

describe('planDilution', () => {
  it('satisfies C1V1 = C2V2', () => {
    const p = planDilution(10, 1, 100); // 10 mM → 1 mM，配 100 mL
    expect(p.stockVolumeMl).toBe(10);
    expect(p.diluentVolumeMl).toBe(90);
    expect(p.dilutionFactor).toBe(10);
    // 守恒：取出的母液所含物质的量 = 最终体系中的物质的量
    expect(p.stockVolumeMl * 10).toBeCloseTo(p.finalConcentration * 100, 9);
  });

  it('handles a non-round ratio without losing the volume budget', () => {
    const p = planDilution(3, 1, 100);
    // 接口本身按 1e-6 mL 取整，所以体积守恒只能要求到 6 位
    expect(p.stockVolumeMl + p.diluentVolumeMl).toBeCloseTo(100, 6);
    // 取液量按 1e-6 取整，再乘 3 最多偏 3e-6，所以这里只要求 5 位
    expect(p.stockVolumeMl * 3).toBeCloseTo(100, 5);
  });

  it('refuses to concentrate', () => {
    expect(() => planDilution(1, 10, 100)).toThrow(/浓缩/);
  });

  it('rejects non-positive inputs', () => {
    expect(() => planDilution(0, 1, 10)).toThrow();
    expect(() => planDilution(10, 0, 10)).toThrow();
    expect(() => planDilution(10, 1, 0)).toThrow();
  });
});

describe('serialDilution', () => {
  it('halves the concentration each step and keeps every tube full', () => {
    const steps = serialDilution(1000, 2, 5, 1);
    expect(steps).toHaveLength(5);
    expect(steps.map((s) => s.concentration)).toEqual([500, 250, 125, 62.5, 31.25]);
    for (const s of steps) {
      expect(s.transferVolumeMl + s.diluentVolumeMl).toBeCloseTo(1, 9);
    }
  });

  it('keeps each step consistent with C1V1 = C2V2', () => {
    const factor = 5;
    const steps = serialDilution(100, factor, 3, 10);
    let previous = 100;
    for (const s of steps) {
      expect(s.transferVolumeMl * previous).toBeCloseTo(s.concentration * 10, 6);
      previous = s.concentration;
    }
  });

  it('rejects a factor of 1 or less', () => {
    expect(() => serialDilution(100, 1, 3, 1)).toThrow(/倍数/);
    expect(() => serialDilution(100, 0.5, 3, 1)).toThrow(/倍数/);
  });

  it('rejects a non-integer step count', () => {
    expect(() => serialDilution(100, 2, 2.5, 1)).toThrow(/整数/);
  });
});

describe('totalVolume', () => {
  it('adds stock and diluent without drift', () => {
    const plans = Array.from({ length: 1000 }, () => planDilution(10, 1, 10));
    expect(totalVolume(plans)).toBeCloseTo(1000 * 10, 6);
  });
});
