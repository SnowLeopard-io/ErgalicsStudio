import { describe, it, expect } from 'vitest';
import { ANION_IONS, CATION_IONS, IONS } from '@ergalics/sci-kernels/chem/solutions/ions';
import { solubilityRule } from '@ergalics/sci-kernels/chem/solutions/rules';

const cation = (id: string) => IONS.find((i) => i.kind === 'cation' && i.id === id)!;
const anion = (id: string) => IONS.find((i) => i.kind === 'anion' && i.id === id)!;

describe('离子表', () => {
  it('has unique ids and correct charge signs', () => {
    expect(new Set(IONS.map((i) => i.id)).size).toBe(IONS.length);
    expect(CATION_IONS.every((i) => i.charge > 0)).toBe(true);
    expect(ANION_IONS.every((i) => i.charge < 0)).toBe(true);
  });

  it('classifies every ion into a family', () => {
    expect(IONS.every((i) => !!i.family)).toBe(true);
    // 阴离子若留在 other，规则会返回 unknown——出现即说明没归类
    expect(ANION_IONS.filter((i) => i.family === 'other')).toEqual([]);
  });

  it('covers the intended scale', () => {
    expect(CATION_IONS.length).toBeGreaterThanOrEqual(70);
    expect(ANION_IONS.length).toBeGreaterThanOrEqual(55);
    expect(CATION_IONS.length * ANION_IONS.length).toBeGreaterThanOrEqual(4500);
  });
});

describe('溶解性规则', () => {
  it('treats nitrates and acetates as always soluble', () => {
    expect(solubilityRule(cation('Ag^+'), anion('NO3^-'))).toBe('soluble');
    expect(solubilityRule(cation('Ba^2+'), anion('CH3COO^-'))).toBe('soluble');
  });

  it('precipitates halides of Ag, Pb, Hg2 and Cu(I)', () => {
    expect(solubilityRule(cation('Ag^+'), anion('Cl^-'))).toBe('insoluble');
    expect(solubilityRule(cation('Pb^2+'), anion('I^-'))).toBe('insoluble');
    expect(solubilityRule(cation('Na^+'), anion('Cl^-'))).toBe('soluble');
  });

  it('precipitates sulfate of Ba and Pb, but not of Mg', () => {
    expect(solubilityRule(cation('Ba^2+'), anion('SO4^2-'))).toBe('insoluble');
    expect(solubilityRule(cation('Pb^2+'), anion('SO4^2-'))).toBe('insoluble');
    expect(solubilityRule(cation('Mg^2+'), anion('SO4^2-'))).toBe('soluble');
  });

  it('keeps carbonates and phosphates insoluble except for alkali and ammonium', () => {
    expect(solubilityRule(cation('Ca^2+'), anion('CO3^2-'))).toBe('insoluble');
    expect(solubilityRule(cation('NH4^+'), anion('CO3^2-'))).toBe('soluble');
    expect(solubilityRule(cation('K^+'), anion('PO4^3-'))).toBe('soluble');
  });

  it('distinguishes magnesium, calcium and barium hydroxides', () => {
    expect(solubilityRule(cation('Mg^2+'), anion('OH^-'))).toBe('insoluble');
    expect(solubilityRule(cation('Ca^2+'), anion('OH^-'))).toBe('slightly-soluble');
    expect(solubilityRule(cation('Ba^2+'), anion('OH^-'))).toBe('soluble');
    expect(solubilityRule(cation('Fe^3+'), anion('OH^-'))).toBe('insoluble');
  });

  it('does not treat a proton as a salt-forming cation', () => {
    // H⁺ + OH⁻ 是中和反应，不是沉淀；早先的实现会生成 HOH 这种假沉淀。
    expect(solubilityRule(cation('H^+'), anion('OH^-'))).toBe('soluble');
  });
});
