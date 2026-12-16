import { describe, expect, it } from 'vitest';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import {
  manifestFor,
  sampleTable,
  type ResearchRunInput,
} from '../packages/plugins/src/builtin/shared/researchPlugin';
import { disciplineOf } from '../packages/plugins/src/categories';

describe('declarative research plugin specs', () => {
  it('registers ids uniquely and with valid research metadata', () => {
    const ids = ALL_RESEARCH_SPECS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const spec of ALL_RESEARCH_SPECS) {
      const manifest = manifestFor(spec);
      expect(manifest.id).toBe(spec.id);
      expect(manifest.research?.tier).toBeTruthy();
      expect(manifest.research?.benchmarks?.length).toBeGreaterThan(0);
      expect(manifest.accepts).toContain('csv');
      expect(manifest.emits).toContain('result');
      expect(manifest.dataSchema).toBeTruthy();
      expect(disciplineOf(spec.id)).not.toBe('charts');
    }
  });

  it('every kernel runs on its sample data and returns finite metrics', () => {
    for (const spec of ALL_RESEARCH_SPECS) {
      const table = sampleTable(spec, 42);
      const input: ResearchRunInput = {
        params: Object.fromEntries(spec.params.map((p) => [p.key, 'value' in p ? p.value : 0])),
        header: table.header,
        rows: table.rows,
        seed: 42,
        zh: false,
      };
      let result;
      expect(() => { result = spec.run(input); }, spec.id).not.toThrow();
      expect(result!.metrics.length, spec.id).toBeGreaterThan(0);
      for (const metric of result!.metrics) {
        if (typeof metric.value === 'number') {
          // NaN is allowed as "not enough data" but Infinity must be disclosed,
          // never silently produced as a finite-looking statistic.
          expect(Number.isNaN(metric.value) || Number.isFinite(metric.value), `${spec.id}:${metric.key}`).toBe(true);
        }
      }
    }
  });

  it('kernels are deterministic for a fixed seed', () => {
    for (const spec of ALL_RESEARCH_SPECS) {
      const table = sampleTable(spec, 42);
      const input: ResearchRunInput = {
        params: Object.fromEntries(spec.params.map((p) => [p.key, 'value' in p ? p.value : 0])),
        header: table.header,
        rows: table.rows,
        seed: 42,
        zh: false,
      };
      const a = spec.run(input);
      const b = spec.run(input);
      expect(JSON.stringify(a.metrics), spec.id).toBe(JSON.stringify(b.metrics));
    }
  });

  it('generated sample data is reproducible from the seed', () => {
    for (const spec of ALL_RESEARCH_SPECS.filter((s) => s.generate)) {
      const a = sampleTable(spec, 7);
      const b = sampleTable(spec, 7);
      expect(JSON.stringify(a.rows), spec.id).toBe(JSON.stringify(b.rows));
    }
  });
});
