// ==========================================================================
// R2.1 — unit gates at kernel boundaries.
//
// FEM loads/materials plus CFD boundary conditions and electromagnetic source
// terms all funnel through `units.check`. Studies that declare no units keep
// the historical "numbers are SI" convention, so existing files still run.
// ==========================================================================

import type { BoundaryCondition, EngineeringStudy } from '../engineering/types';
import { checkUnit, UnitMismatchError, type UnitCheckResult } from './check';

/** Canonical expectations for the four priority FEM parameter families. */
export const FEM_PROPERTY_UNITS: Record<string, string> = {
  E: 'Pa',
  youngs_modulus: 'Pa',
  young_modulus: 'Pa',
  nu: '1',
  poisson_ratio: '1',
  rho: 'kg/m^3',
  density: 'kg/m^3',
  k: 'W/(m*K)',
  conductivity: 'W/(m*K)',
  cp: 'J/(kg*K)',
  heat_capacity: 'J/(kg*K)',
};

/** Canonical expectations for boundary condition families. */
export const BOUNDARY_KIND_UNITS: Record<string, string> = {
  force: 'N',
  traction: 'Pa',
  pressure: 'Pa',
  'heat-flux': 'W/m^2',
  temperature: 'K',
  displacement: 'm',
  velocity: 'm/s',
  massFlow: 'kg/s',
  turbulentIntensity: '1',
  'electric-potential': 'V',
};

export const CFD_BOUNDARY_UNITS: Record<string, string> = {
  velocity: 'm/s',
  pressure: 'Pa',
  massFlow: 'kg/s',
  turbulentIntensity: '1',
};

export const EM_SOURCE_UNITS: Record<string, string> = {
  currentDensity: 'A/m^2',
  chargeDensity: 'C/m^3',
  electricField: 'V/m',
  magneticFluxDensity: 'T',
  electricPotential: 'V',
};

/** Validate every *declared* unit in a study. Returns all findings. */
export function validateEngineeringUnits(study: EngineeringStudy): UnitCheckResult[] {
  const findings: UnitCheckResult[] = [];
  for (const material of study.materials) {
    for (const [key, unit] of Object.entries(material.propertyUnits ?? {})) {
      const value = material.properties[key];
      if (typeof value !== 'number') continue;
      const expected = FEM_PROPERTY_UNITS[key] ?? unit;
      findings.push(checkUnit({ value: { value, unit }, expected, label: `${material.name}.${key}` }));
    }
  }
  for (const bc of study.boundaryConditions) {
    findings.push(...validateBoundaryUnits(bc));
    // R2.1 second batch: CFD / EM gates live in the same execution path as
    // the FEM gate, so `assertEngineeringUnits` (called by the solver) rejects
    // a mismatched study before any assembly work begins.
    findings.push(...validateCfdBoundaryOnStudy(bc));
    findings.push(...validateEmSourceOnStudy(bc));
  }
  return findings;
}

/** CFD boundary kinds that the engineering solver can carry. */
const CFD_KINDS = new Set(['velocity', 'massFlow', 'turbulentIntensity']);

function validateCfdBoundaryOnStudy(bc: BoundaryCondition): UnitCheckResult[] {
  if (!CFD_KINDS.has(bc.kind) || !bc.componentUnits) return [];
  return Object.entries(bc.componentUnits).flatMap(([component, unit]) => {
    const value = bc.components[Number(component)];
    return value === undefined ? [] : checkCfdBoundary({ [bc.kind]: { value, unit } });
  });
}

function validateEmSourceOnStudy(bc: BoundaryCondition): UnitCheckResult[] {
  if (bc.kind !== 'electric-potential' || !bc.componentUnits) return [];
  return Object.entries(bc.componentUnits).flatMap(([component, unit]) => {
    const value = bc.components[Number(component)];
    return value === undefined ? [] : checkEmSource({ electricPotential: { value, unit } });
  });
}

export function validateBoundaryUnits(bc: BoundaryCondition): UnitCheckResult[] {
  const expected = BOUNDARY_KIND_UNITS[bc.kind];
  if (!expected || !bc.componentUnits) return [];
  return Object.entries(bc.componentUnits).flatMap(([component, unit]) => {
    const value = bc.components[Number(component)];
    return value === undefined
      ? []
      : [checkUnit({ value: { value, unit }, expected, label: `${bc.name}[${component}]` })];
  });
}

/** Reject a study whose declared units cannot be honoured by the solver. */
export function assertEngineeringUnits(study: EngineeringStudy): void {
  const failures = validateEngineeringUnits(study).filter((r) => !r.ok);
  if (failures.length === 0) return;
  const detail = failures[0]!;
  throw new UnitMismatchError({
    ...detail,
    error: failures.map((r) => r.error).join('; '),
  });
}

/** CFD boundary gate — called by `validateEngineeringUnits` (solver entry)
 *  and by the host-side plugin parameter gate. The one-off competition fluid
 *  solver itself is intentionally out of scope for v2.3. */
export function checkCfdBoundary(params: Record<string, { value: number; unit?: string }>): UnitCheckResult[] {
  return Object.entries(CFD_BOUNDARY_UNITS)
    .filter(([key]) => key in params)
    .map(([key, expected]) => checkUnit({ value: params[key]!, expected, label: `cfd.${key}` }));
}

/** Electromagnetic source gate — same execution paths as the CFD gate. */
export function checkEmSource(params: Record<string, { value: number; unit?: string }>): UnitCheckResult[] {
  return Object.entries(EM_SOURCE_UNITS)
    .filter(([key]) => key in params)
    .map(([key, expected]) => checkUnit({ value: params[key]!, expected, label: `em.${key}` }));
}
