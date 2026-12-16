import { describe, expect, it } from 'vitest';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { sampleTable } from '../packages/plugins/src/builtin/shared/researchPlugin';

describe('RNA-seq differential expression', () => {
  const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.bio-rnaseq')!;

  function run(params: Record<string, number | string>) {
    const table = sampleTable(spec, 42);
    return spec.run({ params, header: table.header, rows: table.rows, seed: 42, zh: false });
  }

  const base = { fcCut: 1, fdrAlpha: 0.05, minCount: 10, normalization: 'library-size' };

  it('finds differentially expressed genes in the sample data', () => {
    const out = run(base);
    const metric = (key: string) => out.metrics?.find((m) => m.key === key)?.value;
    expect(metric('de_genes') as number).toBeGreaterThan(0);
    expect(metric('min_q') as number).toBeLessThan(0.05);
  });

  it('the count floor removes genes and says so', () => {
    const permissive = run({ ...base, minCount: 1 });
    const strict = run({ ...base, minCount: 60 });
    const metric = (out: ReturnType<typeof run>, key: string) =>
      out.metrics?.find((m) => m.key === key)?.value;
    expect(metric(strict, 'filtered_genes') as number)
      .toBeGreaterThan(metric(permissive, 'filtered_genes') as number);
    expect(metric(strict, 'tested_genes') as number)
      .toBeLessThan(metric(permissive, 'tested_genes') as number);
  });

  it('the FDR level changes the number of called genes', () => {
    const strict = run({ ...base, fdrAlpha: 0.001 });
    const loose = run({ ...base, fdrAlpha: 0.2 });
    const count = (out: ReturnType<typeof run>) =>
      out.metrics?.find((m) => m.key === 'de_genes')?.value;
    expect(count(strict)).toBeLessThanOrEqual(count(loose));
  });

  it('the normalisation method changes the result', () => {
    const library = run({ ...base, normalization: 'library-size' });
    const median = run({ ...base, normalization: 'median-ratio' });
    const raw = run({ ...base, normalization: 'none' });
    // The two libraries differ in sequencing depth, so the normalisation
    // changes the per-gene statistics even when the calls agree.
    const medianQ = (out: ReturnType<typeof run>) =>
      out.metrics?.find((m) => m.key === 'median_q')?.value;
    expect(medianQ(library)).not.toBe(medianQ(raw));
    expect(medianQ(median)).not.toBe(medianQ(raw));
  });

  it('the fold-change cutoff moves the number of called genes', () => {
    const strict = run({ ...base, fcCut: 3 });
    const loose = run({ ...base, fcCut: 0.5 });
    const count = (out: ReturnType<typeof run>) =>
      out.metrics?.find((m) => m.key === 'de_genes')?.value;
    expect(count(strict)).toBeLessThan(count(loose));
  });
});
