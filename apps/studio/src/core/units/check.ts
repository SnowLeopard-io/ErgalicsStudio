// ==========================================================================
// units.check — dimension gate shared by kernel APIs, plugins and agents.
//
// A bare number is dimensionless by default (legacy behaviour); once a unit
// is declared, the value is checked against the expected dimension and
// converted to SI before it reaches a solver.
// ==========================================================================

import { conversionFactor, dimsMatch, parseUnitExpr, type Dims } from './quantity';

// `rad` is the platform's dimensionless unit expression (dims all zero, scale 1).
const DIMENSIONLESS = parseUnitExpr('rad').dims;

export interface UnitCheckInput {
  value: number | string | { value: number; unit?: string };
  expected: string | Dims;
  /** Parameter name used in error messages. */
  label?: string;
}

export interface UnitCheckResult {
  ok: boolean;
  /** Value converted to the expected unit's SI-coherent scale. */
  value?: number;
  expected: string;
  actual: string;
  /** Human-readable suggestion: "multiply by 1000 (kN → N)" or similar. */
  suggestion?: string;
  error?: string;
}

export class UnitMismatchError extends Error {
  readonly detail: UnitCheckResult;
  constructor(detail: UnitCheckResult) {
    super(detail.error ?? 'unit mismatch');
    this.name = 'UnitMismatchError';
    this.detail = detail;
  }
}

function dimsOf(unit: string | Dims): { dims: Dims; label: string } {
  if (typeof unit !== 'string') return { dims: unit, label: '[dimension vector]' };
  if (unit === '1' || unit === '') return { dims: DIMENSIONLESS, label: '1' };
  const parsed = parseUnitExpr(unit);
  return { dims: parsed.dims, label: unit };
}

function describeActual(input: UnitCheckInput['value']): { value: number; unit: string } {
  if (typeof input === 'number') return { value: input, unit: '' };
  if (typeof input === 'string') {
    const m = /^\s*(-?[\d.eE+-]+)\s*(.*)$/.exec(input);
    if (!m) return { value: NaN, unit: input };
    return { value: Number(m[1]), unit: m[2]!.trim() };
  }
  return { value: input.value, unit: input.unit ?? '' };
}

/** Check one declared value against an expected dimension. */
export function checkUnit(input: UnitCheckInput): UnitCheckResult {
  const expected = dimsOf(input.expected);
  const actual = describeActual(input.value);
  const label = input.label ?? 'value';
  const base: UnitCheckResult = {
    ok: false, expected: expected.label, actual: actual.unit || '(dimensionless)',
  };

  if (!Number.isFinite(actual.value)) {
    return { ...base, error: `${label}: value is not a finite number` };
  }
  if (!actual.unit) {
    // A bare number is legal for dimensionless parameters only.
    if (dimsMatch(expected.dims, DIMENSIONLESS)) {
      return { ...base, ok: true, value: actual.value };
    }
    return {
      ...base,
      error: `${label}: bare number is dimensionless but ${expected.label} was expected`,
      suggestion: `declare a unit, e.g. { value: ${actual.value}, unit: "${expected.label}" }`,
    };
  }

  let parsed;
  try { parsed = parseUnitExpr(actual.unit); } catch {
    return { ...base, error: `${label}: unknown unit "${actual.unit}"` };
  }
  if (!dimsMatch(expected.dims, parsed.dims)) {
    return {
      ...base,
      error: `${label}: unit mismatch — expected ${expected.label}, got ${actual.unit}`,
      suggestion: 'use a dimensionally compatible unit (e.g. kN → N, MPa → Pa)',
    };
  }
  const factor = typeof input.expected === 'string'
    ? conversionFactor(actual.unit, input.expected)
    : 1; // dimension vectors are already SI-coherent
  return { ...base, ok: true, value: actual.value * factor, suggestion: `converted ${actual.unit} → ${expected.label} (×${factor})` };
}

/** Throwing variant used at kernel entry points. */
export function requireUnit(input: UnitCheckInput): number {
  const result = checkUnit(input);
  if (!result.ok) throw new UnitMismatchError(result);
  return result.value!;
}

/** Validate a record of declared parameters against expected units. */
export function checkUnits(
  values: Record<string, number | string | { value: number; unit?: string }>,
  expected: Record<string, string>,
): UnitCheckResult[] {
  return Object.entries(expected)
    .filter(([key]) => key in values)
    .map(([key, unit]) => checkUnit({ value: values[key]!, expected: unit, label: key }));
}
