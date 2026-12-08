// ==========================================================================
// Host-side unit gate for plugin parameters (R2.1 second batch).
//
// A plugin that declares `unit` on a CFD boundary / EM source parameter is
// checked before `updateParams` runs. Bare numbers are interpreted in the
// declared unit (the historical SI convention); an explicit {value, unit}
// object is checked as declared. Mismatches abort the update instead of
// feeding a wrong dimension into a solver.
// ==========================================================================

import type { ParamDefinition } from '@ergalics/plugin-sdk';
import {
  checkCfdBoundary,
  checkEmSource,
  CFD_BOUNDARY_UNITS,
  EM_SOURCE_UNITS,
} from './engineering';
import { UnitMismatchError, type UnitCheckResult } from './check';

type CfdKey = keyof typeof CFD_BOUNDARY_UNITS;
type EmKey = keyof typeof EM_SOURCE_UNITS;

/** Plugin parameter keys mapped to the canonical CFD boundary families. */
export const CFD_PARAM_ALIASES: Record<string, CfdKey> = {
  velocity: 'velocity', u0: 'velocity', v: 'velocity', v1: 'velocity',
  uInf: 'velocity', uFree: 'velocity', inflow: 'velocity',
  pressure: 'pressure', p: 'pressure', p1: 'pressure',
  massFlow: 'massFlow', mdot: 'massFlow',
  turbulentIntensity: 'turbulentIntensity', turbulence: 'turbulentIntensity',
};

/** Plugin parameter keys mapped to the canonical EM source families. */
export const EM_PARAM_ALIASES: Record<string, EmKey> = {
  currentDensity: 'currentDensity', J: 'currentDensity',
  chargeDensity: 'chargeDensity',
  electricField: 'electricField', E: 'electricField',
  magneticFluxDensity: 'magneticFluxDensity', B: 'magneticFluxDensity',
  electricPotential: 'electricPotential', phi: 'electricPotential',
};

/** Validate the declared-unit parameters of one plugin update. */
export function checkPluginParamUnits(
  defs: readonly ParamDefinition[],
  params: Record<string, unknown>,
): UnitCheckResult[] {
  const byKey = new Map(defs.map((def) => [def.key, def]));
  const cfd: Record<string, { value: number; unit?: string }> = {};
  const em: Record<string, { value: number; unit?: string }> = {};

  for (const [key, raw] of Object.entries(params)) {
    const declared = byKey.get(key)?.unit;
    if (!declared) continue; // legacy parameters stay untouched
    const value = typeof raw === 'number' ? raw
      : raw && typeof raw === 'object' && typeof (raw as { value?: unknown }).value === 'number'
        ? (raw as { value: number }).value
        : undefined;
    if (value === undefined) continue;
    const unit = raw && typeof raw === 'object' && typeof (raw as { unit?: unknown }).unit === 'string'
      ? (raw as { unit: string }).unit
      : declared; // bare number = value already in the declared unit
    const cfdKey = CFD_PARAM_ALIASES[key];
    if (cfdKey) cfd[cfdKey] = { value, unit };
    const emKey = EM_PARAM_ALIASES[key];
    if (emKey) em[emKey] = { value, unit };
  }

  return [...checkCfdBoundary(cfd), ...checkEmSource(em)];
}

/** Reject a plugin update whose declared units cannot be honoured. */
export function assertPluginParamUnits(
  defs: readonly ParamDefinition[],
  params: Record<string, unknown>,
): void {
  const failures = checkPluginParamUnits(defs, params).filter((r) => !r.ok);
  if (failures.length === 0) return;
  throw new UnitMismatchError({
    ...failures[0]!,
    error: failures.map((r) => r.error).join('; '),
  });
}
