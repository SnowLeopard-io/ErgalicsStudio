import { describe, expect, it } from 'vitest';
import { checkUnit, requireUnit, UnitMismatchError } from '../../apps/studio/src/core/units/check';
import { assertEngineeringUnits, checkCfdBoundary, checkEmSource, validateEngineeringUnits } from '../../apps/studio/src/core/units/engineering';
import { assertPluginParamUnits, checkPluginParamUnits } from '../../apps/studio/src/core/units/plugin-gate';
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import type { EngineeringStudy } from '../../apps/studio/src/core/engineering/types';

describe('units.check', () => {
  it('accepts compatible units and converts to SI', () => {
    const out = checkUnit({ value: { value: 5, unit: 'kN' }, expected: 'N', label: 'load' });
    expect(out.ok).toBe(true);
    expect(out.value).toBeCloseTo(5000);
    expect(out.suggestion).toContain('kN → N');
  });

  it('rejects dimension mismatch with expected vs actual and a suggestion', () => {
    const out = checkUnit({ value: { value: 5, unit: 'N' }, expected: 'Pa', label: 'pressure' });
    expect(out.ok).toBe(false);
    expect(out.error).toContain('expected Pa, got N');
    expect(out.suggestion).toContain('MPa');
    expect(() => requireUnit({ value: { value: 5, unit: 'N' }, expected: 'Pa' })).toThrow(UnitMismatchError);
  });

  it('treats bare numbers as dimensionless and warns for dimensioned slots', () => {
    expect(checkUnit({ value: 2, expected: 'N' }).ok).toBe(false);
    expect(checkUnit({ value: 2, expected: '1' }).ok).toBe(true);
  });
});

describe('kernel unit gates', () => {
  const base: EngineeringStudy = {
    schema: 'ergalics.engineering/v1' as EngineeringStudy['schema'],
    name: 'unit test', sourceFormat: 'gmsh',
    mesh: { nodes: [], elements: [], groups: [] } as EngineeringStudy['mesh'],
    materials: [{ name: 'steel', properties: { E: 200000 } }],
    boundaryConditions: [], fields: [], metadata: {},
  };

  it('rejects a study whose declared modulus unit is incompatible', () => {
    const study: EngineeringStudy = {
      ...base,
      materials: [{ name: 'steel', properties: { E: 200 }, propertyUnits: { E: 'N' } }],
    };
    expect(() => assertEngineeringUnits(study)).toThrow(/expected Pa, got N/);
  });

  it('accepts legacy studies without declared units', () => {
    expect(() => assertEngineeringUnits(base)).not.toThrow();
  });

  it('gates CFD boundaries and EM sources', () => {
    expect(checkCfdBoundary({ velocity: { value: 3, unit: 'km/h' } })[0]!.ok).toBe(true);
    expect(checkEmSource({ electricField: { value: 3, unit: 'N' } })[0]!.ok).toBe(false);
  });
});

describe('R2.1 second batch — wired into execution paths', () => {
  const base: EngineeringStudy = {
    schema: 'ergalics.engineering/v1' as EngineeringStudy['schema'],
    name: 'cfd/em unit test', sourceFormat: 'gmsh',
    mesh: { nodes: [], elements: [], groups: [] } as EngineeringStudy['mesh'],
    materials: [], boundaryConditions: [], fields: [], metadata: {},
  };

  it('routes CFD boundary units through the solver gate', () => {
    const study: EngineeringStudy = {
      ...base,
      boundaryConditions: [{
        name: 'inlet', kind: 'velocity', target: { dimension: 2, tag: 1 },
        components: { 0: 3 }, componentUnits: { 0: 'Pa' },
      }],
    };
    const findings = validateEngineeringUnits(study);
    expect(findings.some((f) => !f.ok && f.error?.includes('cfd.velocity'))).toBe(true);
    expect(() => assertEngineeringUnits(study)).toThrow(/expected m\/s, got Pa/);
  });

  it('routes EM source units through the solver gate', () => {
    const study: EngineeringStudy = {
      ...base,
      boundaryConditions: [{
        name: 'electrode', kind: 'electric-potential', target: { dimension: 2, tag: 2 },
        components: { 0: 5 }, componentUnits: { 0: 'N' },
      }],
    };
    expect(validateEngineeringUnits(study).some((f) => !f.ok && f.error?.includes('em.electricPotential'))).toBe(true);
    expect(() => assertEngineeringUnits(study)).toThrow(/expected V, got N/);
  });

  const defs = [
    { key: 'v', type: 'number', value: 3, unit: 'm/s' },
    { key: 'B', type: 'number', value: 1, unit: 'T' },
  ] as ParamDefinition[];

  it('validates plugin parameters before updateParams', () => {
    // Bare numbers are interpreted in the declared unit — legacy plugins do
    // not break merely because their param now declares one.
    expect(checkPluginParamUnits(defs, { v: 3, B: 1 }).length).toBe(2);
    expect(checkPluginParamUnits(defs, { v: 3, B: 1 }).every((r) => r.ok)).toBe(true);
    expect(checkPluginParamUnits(defs, { v: { value: 3, unit: 'km/h' } })[0]!.ok).toBe(true);
    const bad = checkPluginParamUnits(defs, { v: { value: 3, unit: 'Pa' } });
    expect(bad[0]!.error).toContain('cfd.velocity');
    expect(bad[0]!.ok).toBe(false);
    expect(() => assertPluginParamUnits(defs, { B: { value: 1, unit: 'N' } })).toThrow(UnitMismatchError);
    // No declared unit → legacy behaviour, no gate.
    expect(checkPluginParamUnits([{ key: 'v', type: 'number', value: 3 }] as ParamDefinition[], { v: 3 })).toEqual([]);
  });
});
