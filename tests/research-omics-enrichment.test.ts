import { describe, expect, it } from 'vitest';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { sampleTable } from '../packages/plugins/src/builtin/shared/researchPlugin';

describe('omics enrichment', () => {
  const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.med-omics')!;

  function run(params: Record<string, number | string>) {
    const table = sampleTable(spec, 42);
    return spec.run({ params, header: table.header, rows: table.rows, seed: 42, zh: false });
  }

  it('computes one real p-value per pathway', () => {
    const out = run({ fcCut: 1, fdrAlpha: 0.05 });
    const table = out.table?.rows ?? [];
    // Six pathways in the sample data → six rows of evidence.
    expect(table.length).toBe(6);
    for (const row of table) {
      const p = Number(row[3]);
      expect(Number.isFinite(p)).toBe(true);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
  });

  it('the pathways are ranked, not a scaled copy of one tail', () => {
    const out = run({ fcCut: 1, fdrAlpha: 0.05 });
    const ps = (out.table?.rows ?? []).map((r) => Number(r[3]));
    // A fabricated p-value would be a constant multiple of one tail; real
    // per-pathway p-values take several distinct values.
    expect(new Set(ps).size).toBeGreaterThan(2);
    // The strongest pathway comes first.
    expect(ps[0]).toBeLessThanOrEqual(ps[ps.length - 1]!);
  });

  it('the q-values are never smaller than the p-values', () => {
    const out = run({ fcCut: 1, fdrAlpha: 0.05 });
    for (const row of out.table?.rows ?? []) {
      const p = Number(row[3]);
      const q = Number(row[4]);
      expect(q).toBeGreaterThanOrEqual(p - 1e-12);
      expect(q).toBeLessThanOrEqual(1);
    }
  });

  it('the FDR level decides which pathways are called significant', () => {
    const strict = run({ fcCut: 1, fdrAlpha: 0.001 });
    const loose = run({ fcCut: 1, fdrAlpha: 0.2 });
    const count = (out: ReturnType<typeof run>) =>
      Number(out.metrics?.find((m) => m.key === 'significant_pathways')?.value);
    expect(count(strict)).toBeLessThan(count(loose));
  });

  it('reports how many pathways and hits it saw', () => {
    const out = run({ fcCut: 1, fdrAlpha: 0.05 });
    const metric = (key: string) => out.metrics?.find((m) => m.key === key)?.value;
    expect(metric('pathways')).toBe(6);
    expect(metric('n_genes')).toBe(60);
    expect(metric('n_hits') as number).toBeGreaterThan(0);
  });
});
