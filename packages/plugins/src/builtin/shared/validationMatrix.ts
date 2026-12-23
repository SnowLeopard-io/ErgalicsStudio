// ==========================================================================
// Auditable validation matrix for declarative research plugins (GAP-D1/D3/D5)
//
// Single source of truth used by both the CI gate and the generated
// `apps/docs/guide/validation-matrix.md`: for every research spec it records
// explicit numeric tolerances, benchmark-derived invariants, a known-failure
// boundary matrix and a ±10% parameter-perturbation check.
// ==========================================================================

import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { prepareTable } from './dataPrep';
import {
  postprocessResult,
  sanitizeNonFinite,
  type ResearchRunInput,
  type ResearchSpec,
} from './researchPlugin';

export type BoundaryCase = 'empty' | 'single' | 'constant' | 'missing' | 'extreme';
export type BoundaryOutcome = 'reject' | 'finite' | 'nan';

export interface SpecAudit {
  id: string;
  discipline: string;
  benchmarks: string[];
  tolerance: number;
  toleranceReason: string;
  parametersTested: number;
  boundaries: Record<BoundaryCase, BoundaryOutcome>;
  /** Boundary cases that emitted an explicit bilingual precondition warning. */
  warnedBoundaries: BoundaryCase[];
  hasExplicitPrecondition: boolean;
  violations: string[];
}

const BOUNDARY_CASES: BoundaryCase[] = ['empty', 'single', 'constant', 'missing', 'extreme'];
const DEFAULT_TOLERANCE = 1e-6;

/** Explicit tolerance tiers: stochastic / iterative methods need wider bounds. */
export function toleranceFor(benchmarks: string[]): { value: number; reason: string } {
  const tags = benchmarks.join(' ').toLowerCase();
  if (/bootstrap|monte-carlo|mcmc|permutation|random|stochastic/.test(tags)) {
    return { value: 1e-2, reason: 'fixed-seed stochastic / resampling' };
  }
  if (/ode|pde|iterative|convergence|newton|optim|lanczos|eigen|fem|cfd/.test(tags)) {
    return { value: 1e-4, reason: 'iterative numerical solver' };
  }
  return { value: DEFAULT_TOLERANCE, reason: 'closed-form / analytic reference' };
}

type NumericParam = Extract<ParamDefinition, { type: 'range' | 'number' }>;

function defaultParams(spec: ResearchSpec): Record<string, string | number | boolean> {
  return Object.fromEntries(
    spec.params.map((p) => [p.key, 'value' in p && p.value !== null ? p.value : 0]),
  );
}

function numericParams(spec: ResearchSpec): NumericParam[] {
  return spec.params.filter((p): p is NumericParam =>
    (p.type === 'range' || p.type === 'number') && Number.isFinite(p.value),
  );
}

function runSpec(
  spec: ResearchSpec,
  header: string[],
  rows: number[][],
  params: Record<string, string | number | boolean>,
  seed = 42,
): { metrics: Array<{ key: string; value: number | string }>; warnings: number; error?: string } {
  try {
    const prepared = prepareTable(header, rows, { missing: 'drop-row', outlier: 'none' });
    const input: ResearchRunInput = {
      params: { ...params, seed },
      header: prepared.header,
      rows: prepared.rows,
      seed,
      zh: false,
    };
    const output = sanitizeNonFinite(spec.run(input));
    const processed = postprocessResult(output, { ...params, seed }, prepared.report);
    return {
      metrics: processed.metrics.map((m) => ({ key: m.key, value: m.value })),
      warnings: (processed.warnings ?? []).length,
    };
  } catch (err) {
    return { metrics: [], warnings: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

function sampleRows(spec: ResearchSpec, seed = 42): { header: string[]; rows: number[][] } {
  if (spec.generate) {
    const g = spec.generate(seed);
    return { header: g.header, rows: g.rows };
  }
  const header = spec.columns.map((c) => c.name);
  return { header, rows: spec.sample.map((r) => header.map((c) => r[c] ?? 0)) };
}

/** Benchmark-derived numeric invariants that must hold on the sample input. */
export function checkInvariants(
  metrics: Array<{ key: string; value: number | string }>,
  tolerance: number,
): string[] {
  const violations: string[] = [];
  const byKey = new Map(metrics.map((m) => [m.key, m.value]));
  for (const m of metrics) {
    if (typeof m.value !== 'number') continue;
    if (!Number.isFinite(m.value) && !Number.isNaN(m.value)) {
      violations.push(`${m.key}: non-finite ${m.value}`);
    }
    const key = m.key.toLowerCase();
    if (/pvalue|p_adj|pvalue_adj|significance/.test(key)) {
      if (m.value < -tolerance || m.value > 1 + tolerance) {
        violations.push(`${m.key}: probability ${m.value} outside [0, 1]`);
      }
    }
    if (/r2|r-squared|rsquared/.test(key) && (m.value < -tolerance || m.value > 1 + tolerance)) {
      violations.push(`${m.key}: R² ${m.value} outside [0, 1]`);
    }
    if (/(^|_)r$|correlation|pearson|spearman/.test(key) && Math.abs(m.value) > 1 + 1e-4) {
      violations.push(`${m.key}: correlation ${m.value} outside [-1, 1]`);
    }
    if (/^(n|count|rows|missing|outliers|duplicates)$/.test(key) && (m.value < 0 || !Number.isInteger(m.value))) {
      violations.push(`${m.key}: count ${m.value} is not a non-negative integer`);
    }
  }
  for (const [key, value] of byKey) {
    if (!key.toLowerCase().endsWith('cilow') || typeof value !== 'number') continue;
    const highKey = key.slice(0, -5) + 'ciHigh';
    const high = byKey.get(highKey);
    if (typeof high === 'number' && Number.isFinite(value) && Number.isFinite(high) && value > high + tolerance) {
      violations.push(`${key} (${value}) > ${highKey} (${high})`);
    }
  }
  return violations;
}

export function auditSpec(spec: ResearchSpec, seed = 42): SpecAudit {
  const { value: tolerance, reason: toleranceReason } = toleranceFor(spec.benchmarks ?? []);
  const header = spec.columns.map((c) => c.name);
  const base = defaultParams(spec);
  const sample = spec.sample[0] ?? Object.fromEntries(header.map((c) => [c, 1]));
  const row = (scale: number) => header.map((c) => Number(sample[c] ?? 1) * scale);
  const boundaryInputs: Record<BoundaryCase, number[][]> = {
    empty: [],
    single: [row(1)],
    constant: Array.from({ length: 12 }, () => header.map(() => 5)),
    missing: [row(1), header.map(() => Number.NaN), row(2), row(3), row(4)],
    extreme: [row(1), row(1e6), row(2), row(3), row(4)],
  };
  const boundaries = {} as Record<BoundaryCase, BoundaryOutcome>;
  const warnedBoundaries: BoundaryCase[] = [];
  for (const name of BOUNDARY_CASES) {
    const outcome = runSpec(spec, header, boundaryInputs[name], base, seed);
    if (outcome.error) {
      boundaries[name] = 'reject';
    } else if (outcome.metrics.some((m) => typeof m.value === 'number' && Number.isNaN(m.value))) {
      boundaries[name] = 'nan';
    } else {
      boundaries[name] = 'finite';
    }
    if (outcome.warnings > 0) warnedBoundaries.push(name);
  }

  const { header: genHeader, rows: genRows } = sampleRows(spec, seed);
  const sampleOutcome = runSpec(spec, genHeader, genRows, base, seed);
  const violations = checkInvariants(sampleOutcome.metrics, tolerance);
  if (sampleOutcome.error) violations.push(`sample: ${sampleOutcome.error}`);

  // ±10% perturbation of every numeric parameter on the deterministic sample.
  for (const p of numericParams(spec)) {
    const range = p.type === 'range' ? { min: p.min, max: p.max } : undefined;
    const clamp = (v: number) =>
      range ? Math.min(range.max, Math.max(range.min, v)) : v;
    for (const factor of [0.9, 1.1]) {
      const perturbed = clamp(Number((p.value * factor).toFixed(8)));
      if (perturbed === p.value) continue;
      const out = runSpec(spec, genHeader, genRows, { ...base, [p.key]: perturbed }, seed);
      if (out.error) violations.push(`${p.key}=${perturbed}: ${out.error}`);
      for (const m of out.metrics) {
        if (typeof m.value === 'number' && m.value === Infinity) {
          violations.push(`${p.key}=${perturbed}:${m.key} = Infinity`);
        }
      }
    }
  }

  return {
    id: spec.id,
    discipline: spec.discipline,
    benchmarks: spec.benchmarks ?? [],
    tolerance,
    toleranceReason,
    parametersTested: numericParams(spec).length,
    boundaries,
    warnedBoundaries,
    hasExplicitPrecondition:
      warnedBoundaries.length > 0 ||
      Object.values(boundaries).some((v) => v !== 'finite'),
    violations,
  };
}
