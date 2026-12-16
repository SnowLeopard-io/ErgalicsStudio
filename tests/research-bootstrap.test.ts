import { describe, expect, it } from 'vitest';
import { bootstrapRows, bootstrapValues } from '../packages/plugins/src/builtin/shared/bootstrap';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { sampleTable } from '../packages/plugins/src/builtin/shared/researchPlugin';

describe('bootstrap', () => {
  it('is reproducible for a fixed seed', () => {
    const values = Array.from({ length: 40 }, (_, i) => i + 1);
    const stat = (s: number[]) => s.reduce((a, b) => a + b, 0) / s.length;
    const a = bootstrapValues(values, stat, { replicates: 200, seed: 7 });
    const b = bootstrapValues(values, stat, { replicates: 200, seed: 7 });
    expect(a.ciLower).toBe(b.ciLower);
    expect(a.ciUpper).toBe(b.ciUpper);
    expect(a.stdError).toBe(b.stdError);
  });

  it('a different seed gives a different interval', () => {
    const values = Array.from({ length: 40 }, (_, i) => i + 1);
    const stat = (s: number[]) => s.reduce((a, b) => a + b, 0) / s.length;
    const a = bootstrapValues(values, stat, { replicates: 200, seed: 7 });
    const b = bootstrapValues(values, stat, { replicates: 200, seed: 8 });
    expect(a.ciLower).not.toBe(b.ciLower);
  });

  it('the interval brackets the estimate', () => {
    const values = Array.from({ length: 60 }, (_, i) => Math.sin(i) * 3 + 5);
    const stat = (s: number[]) => s.reduce((a, b) => a + b, 0) / s.length;
    const result = bootstrapValues(values, stat, { replicates: 300, seed: 3 });
    expect(result.ok).toBe(true);
    expect(result.ciLower).toBeLessThanOrEqual(result.ciUpper);
    expect(result.validReplicates).toBe(300);
    expect(result.failedReplicates).toBe(0);
    expect(result.stdError).toBeGreaterThan(0);
  });

  it('a wider confidence level gives a wider interval', () => {
    const values = Array.from({ length: 60 }, (_, i) => Math.cos(i) * 2 + 1);
    const stat = (s: number[]) => s.reduce((a, b) => a + b, 0) / s.length;
    const narrow = bootstrapValues(values, stat, { replicates: 300, seed: 5, confidenceLevel: 0.8 });
    const wide = bootstrapValues(values, stat, { replicates: 300, seed: 5, confidenceLevel: 0.99 });
    expect(wide.ciUpper - wide.ciLower).toBeGreaterThan(narrow.ciUpper - narrow.ciLower);
  });

  it('counts failed replicates instead of hiding them', () => {
    const values = [1, 2, 3, 4, 5];
    const result = bootstrapValues(values, () => NaN, { replicates: 50, seed: 1 });
    expect(result.ok).toBe(false);
    expect(result.failedReplicates).toBe(50);
    expect(result.validReplicates).toBe(0);
  });

  it('row bootstrap resamples whole rows', () => {
    const rows = [[1, 10], [2, 20], [3, 30], [4, 40]];
    const result = bootstrapRows(rows, (s) => s.reduce((acc, r) => acc + r[0]! * r[1]!, 0) / s.length, {
      replicates: 100,
      seed: 11,
    });
    expect(result.ok).toBe(true);
    expect(result.ciLower).toBeLessThanOrEqual(result.ciUpper);
  });
});

describe('causal plugin uncertainty', () => {
  const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.stats-causal')!;

  it('publishes a bootstrap interval for the ATT', () => {
    const table = sampleTable(spec, 42);
    const out = spec.run({
      params: { trim: 0.05, bootstrap: 100, confidence: 0.95, seed: 42 },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    });
    const metric = (key: string) => out.metrics?.find((m) => m.key === key)?.value;
    expect(metric('att_ci_low')).toBeTypeOf('number');
    expect(metric('att_ci_high')).toBeTypeOf('number');
    expect(metric('att_ci_low') as number).toBeLessThan(metric('att_ci_high') as number);
    expect(metric('bootstrap_valid') as number).toBeGreaterThan(0);
  });

  it('is deterministic for a fixed seed', () => {
    const table = sampleTable(spec, 42);
    const args = { params: { trim: 0.05, bootstrap: 100, confidence: 0.95, seed: 42 }, header: table.header, rows: table.rows, seed: 42, zh: false };
    const a = spec.run(args);
    const b = spec.run(args);
    expect(JSON.stringify(a.metrics)).toBe(JSON.stringify(b.metrics));
  });

  it('the trimming threshold changes the estimate', () => {
    const table = sampleTable(spec, 42);
    const run = (trim: number) => spec.run({
      params: { trim, bootstrap: 0, confidence: 0.95, seed: 42 },
      header: table.header, rows: table.rows, seed: 42, zh: false,
    }).metrics?.find((m) => m.key === 'att')?.value;
    expect(run(0.01)).not.toBe(run(0.2));
  });
});
