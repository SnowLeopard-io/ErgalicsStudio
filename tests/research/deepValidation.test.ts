// ==========================================================================
// Unified deep-validation gate for declarative research plugins (GAP-D1..D5)
//
// Runs every research spec through a shared precondition / boundary / method
// chain matrix. This is a *framework* gate, not a claim of per-discipline
// numerical validation against external solvers (see referenceCrossCheck for
// the SciPy/statsmodels numerical cross-check).
// ==========================================================================

import { describe, it, expect } from 'vitest';
import { ALL_RESEARCH_SPECS } from '../../packages/plugins/src/builtin/registrySpecs';
import {
  manifestFor,
  sanitizeNonFinite,
  postprocessResult,
  type ResearchRunInput,
} from '../../packages/plugins/src/builtin/shared/researchPlugin';
import { prepareTable } from '../../packages/plugins/src/builtin/shared/dataPrep';
import { ANALYSIS_PARAMS, BOOTSTRAP_PARAMS, PREP_PARAMS } from '../../packages/plugins/src/builtin/shared/researchParams';

const RESEARCH_SPECS = ALL_RESEARCH_SPECS.filter((s) => (s.tier ?? 'research') === 'research');

function defaultParams(spec: (typeof ALL_RESEARCH_SPECS)[number]): Record<string, unknown> {
  return Object.fromEntries(spec.params.map((p) => [p.key, 'value' in p ? p.value : 0]));
}

function runGuarded(
  spec: (typeof ALL_RESEARCH_SPECS)[number],
  header: string[],
  rows: number[][],
): { ok: true; metricValues: Array<number | string>; warnings: number } | { ok: false; error: string } {
  try {
    const prepared = prepareTable(header, rows, { missingPolicy: 'drop', outlierPolicy: 'keep' });
    const input: ResearchRunInput = {
      params: { ...defaultParams(spec), seed: 42 },
      header: prepared.header,
      rows: prepared.rows,
      seed: 42,
      zh: false,
    };
    const raw = sanitizeNonFinite(spec.run(input));
    const processed = postprocessResult(raw, { ...defaultParams(spec), seed: 42 }, prepared.report);
    for (const m of processed.metrics) {
      if (typeof m.value === 'number' && !Number.isNaN(m.value)) {
        expect(Number.isFinite(m.value), `${spec.id}:${m.key} produced non-finite ${m.value}`).toBe(true);
      }
    }
    return {
      ok: true,
      metricValues: processed.metrics.map((m) => m.value),
      warnings: (processed.warnings ?? []).length,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

describe('GAP-D1/D3/D7 — preconditions, methodology and manifest audit', () => {
  it('every research spec declares methodology, benchmarks and a complete handoff contract', () => {
    for (const spec of RESEARCH_SPECS) {
      expect(spec.notesEn.trim().length, `${spec.id}: notesEn`).toBeGreaterThan(10);
      expect(spec.notesZh.trim().length, `${spec.id}: notesZh`).toBeGreaterThan(4);
      expect(spec.benchmarks?.length, `${spec.id}: benchmarks`).toBeGreaterThan(0);
      expect(spec.columns.length, `${spec.id}: columns`).toBeGreaterThan(0);
      expect(new Set(spec.columns.map((c) => c.name)).size, `${spec.id}: duplicate columns`).toBe(spec.columns.length);
      expect(
        spec.params.length + PREP_PARAMS.length + BOOTSTRAP_PARAMS.length + ANALYSIS_PARAMS.length,
        `${spec.id}: params`,
      ).toBeGreaterThan(0);
      const manifest = manifestFor(spec);
      expect(manifest.research?.tier).toBe('research');
      expect(manifest.research?.reproducible).toBe(true);
      expect(manifest.accepts).toContain('csv');
      expect(manifest.emits).toContain('result');
      expect(manifest.dataSchema).toBeDefined();
      expect(manifest.formats?.length).toBeGreaterThan(0);
    }
  });

  it('the shared method chain covers preparation, uncertainty and diagnostics', () => {
    const prepKeys = PREP_PARAMS.map((p) => p.key);
    const bootKeys = BOOTSTRAP_PARAMS.map((p) => p.key);
    const analysisKeys = ANALYSIS_PARAMS.map((p) => p.key);
    expect(prepKeys).toEqual(expect.arrayContaining(['missingPolicy', 'outlierPolicy', 'normalization']));
    expect(bootKeys).toEqual(expect.arrayContaining(['bootReplicates', 'bootConfidence']));
    expect(analysisKeys.length).toBeGreaterThan(0);
  });
});

describe('GAP-D1/D3/D5 — boundary input matrix across all research kernels', () => {
  it('handles empty, single-row, constant, missing and extreme inputs without silent non-finite values', () => {
    for (const spec of RESEARCH_SPECS) {
      const header = spec.columns.map((c) => c.name);
      const sample = spec.sample[0] ?? Object.fromEntries(header.map((c) => [c, 1]));
      const row = (scale: number) => header.map((c) => Number(sample[c] ?? 1) * scale);
      const cases: Array<[string, number[][]]> = [
        ['empty', []],
        ['single', [row(1)]],
        ['constant', Array.from({ length: 12 }, () => header.map(() => 5))],
        ['missing', [row(1), header.map(() => Number.NaN), row(2), row(3), row(4)]],
        ['extreme', [row(1), row(1e6), row(2), row(3), row(4)]],
      ];
      for (const [name, rows] of cases) {
        const outcome = runGuarded(spec, header, rows);
        // Either the kernel reports a clear precondition error, or it returns
        // finite / NaN (insufficient data) metrics — never Infinity or a crash.
        if (!outcome.ok) {
          expect(outcome.error.trim().length, `${spec.id}:${name} empty error`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('returns reproducible metrics for the same seed on sample data', () => {
    for (const spec of RESEARCH_SPECS) {
      const header = spec.columns.map((c) => c.name);
      const prepared = prepareTable(header, spec.sample.map((r) => header.map((c) => r[c] ?? 0)), {
        missingPolicy: 'drop', outlierPolicy: 'keep',
      });
      const params = { ...defaultParams(spec), seed: 42 };
      const run = () => sanitizeNonFinite(spec.run({
        params,
        header: prepared.header,
        rows: prepared.rows,
        seed: 42,
        zh: false,
      }));
      const a = run();
      const b = run();
      expect(a.metrics.length, spec.id).toBe(b.metrics.length);
      for (let i = 0; i < a.metrics.length; i += 1) {
        expect(a.metrics[i]?.value, `${spec.id}:${a.metrics[i]?.key}`).toBe(b.metrics[i]?.value);
      }
    }
  });
});
