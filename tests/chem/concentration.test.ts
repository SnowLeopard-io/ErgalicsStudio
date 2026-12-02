import { describe, it, expect } from 'vitest';
import {
  massConcentrationFromMolarity,
  molarityFromMassConcentration,
  molarityFromPpm,
  ppmFromMolarity,
} from '@ergalics/sci-kernels/chem/concentration';

// NaCl 摩尔质量 58.44 g/mol
const M = 58.44;

describe('质量浓度 ↔ 摩尔浓度', () => {
  it('converts both ways without drift', () => {
    // 5.844 mg/mL NaCl = 0.1 mol/L
    expect(molarityFromMassConcentration(5.844, M)).toBeCloseTo(0.1, 9);
    expect(massConcentrationFromMolarity(0.1, M)).toBeCloseTo(5.844, 6);
  });

  it('round-trips a non-round value', () => {
    const c = molarityFromMassConcentration(12.34, M);
    // 浓度按 1e-6 取整，再乘 58.44 的摩尔质量会把误差放大到 ~6e-5，只能要求 4 位
    expect(massConcentrationFromMolarity(c, M)).toBeCloseTo(12.34, 4);
  });
});

describe('摩尔浓度 ↔ ppm', () => {
  it('treats 1 ppm as 1 mg/L', () => {
    // 0.001 mol/L NaCl = 58.44 mg/L = 58.44 ppm
    expect(ppmFromMolarity(0.001, M)).toBeCloseTo(58.44, 6);
    expect(molarityFromPpm(58.44, M)).toBeCloseTo(0.001, 9);
  });

  it('round-trips ppm', () => {
    const ppm = ppmFromMolarity(0.0123, M);
    expect(molarityFromPpm(ppm, M)).toBeCloseTo(0.0123, 9);
  });
});

describe('输入校验', () => {
  it('rejects a non-positive molar mass', () => {
    expect(() => molarityFromMassConcentration(1, 0)).toThrow();
    expect(() => massConcentrationFromMolarity(1, -5)).toThrow();
    expect(() => ppmFromMolarity(1, 0)).toThrow();
    expect(() => molarityFromPpm(1, 0)).toThrow();
  });

  it('rejects negative concentrations', () => {
    expect(() => molarityFromMassConcentration(-1, M)).toThrow();
    expect(() => massConcentrationFromMolarity(-1, M)).toThrow();
    expect(() => ppmFromMolarity(-1, M)).toThrow();
    expect(() => molarityFromPpm(-1, M)).toThrow();
  });
});
