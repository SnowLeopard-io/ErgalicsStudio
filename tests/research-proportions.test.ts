import { describe, expect, it } from 'vitest';
import {
  hanleyMcNeilAucSe,
  normalInterval,
  predictiveValues,
  wilsonInterval,
} from '../packages/plugins/src/builtin/shared/proportions';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { sampleTable } from '../packages/plugins/src/builtin/shared/researchPlugin';

describe('proportion intervals', () => {
  it('the Wilson interval stays inside [0, 1] for extreme proportions', () => {
    const zero = wilsonInterval(0, 10);
    expect(zero.lower).toBe(0);
    expect(zero.upper).toBeGreaterThan(0);
    expect(zero.upper).toBeLessThan(1);
    const all = wilsonInterval(10, 10);
    expect(all.upper).toBe(1);
    expect(all.lower).toBeLessThan(1);
  });

  it('brackets the estimate and shrinks with n', () => {
    const small = wilsonInterval(8, 10);
    const large = wilsonInterval(800, 1000);
    expect(small.lower).toBeLessThan(small.estimate);
    expect(small.upper).toBeGreaterThan(small.estimate);
    expect(large.upper - large.lower).toBeLessThan(small.upper - small.lower);
  });

  it('matches a known reference (8/10 at 95% gives about 0.490–0.943)', () => {
    const interval = wilsonInterval(8, 10, 0.95);
    expect(interval.lower).toBeCloseTo(0.4901, 3);
    expect(interval.upper).toBeCloseTo(0.9433, 3);
  });

  it('a wider confidence level gives a wider interval', () => {
    const narrow = wilsonInterval(30, 50, 0.8);
    const wide = wilsonInterval(30, 50, 0.99);
    expect(wide.upper - wide.lower).toBeGreaterThan(narrow.upper - narrow.lower);
  });

  it('an empty sample is degenerate, not a fake interval', () => {
    const empty = wilsonInterval(0, 0);
    expect(empty.degenerate).toBe(true);
    expect(empty.lower).toBeNaN();
  });

  it('the Hanley–McNeil AUC standard error shrinks with n', () => {
    const small = hanleyMcNeilAucSe(0.8, 20, 20);
    const large = hanleyMcNeilAucSe(0.8, 200, 200);
    expect(small).toBeGreaterThan(large);
    expect(large).toBeGreaterThan(0);
  });

  it('a normal interval brackets its estimate', () => {
    const interval = normalInterval(2.5, 0.2, 0.95);
    expect(interval.lower).toBeLessThan(2.5);
    expect(interval.upper).toBeGreaterThan(2.5);
  });

  it('predictive values follow from Se, Sp and prevalence', () => {
    // A rare disease with a good test: most positives are still false.
    const { ppv, npv } = predictiveValues(0.9, 0.9, 0.05);
    expect(ppv).toBeCloseTo(0.3214, 3);
    expect(npv).toBeGreaterThan(0.9);
    const high = predictiveValues(0.9, 0.9, 0.5);
    expect(high.ppv).toBeGreaterThan(ppv);
  });
});

describe('diagnostic test plugin', () => {
  const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.med-diagnostic')!;

  it('reports intervals for the AUC, sensitivity and specificity', () => {
    const table = sampleTable(spec, 42);
    const out = spec.run({
      params: { confidence: 0.95, thresholdRule: 'youden', calibrationBins: 5 },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    });
    const metric = (key: string) => out.metrics?.find((m) => m.key === key)?.value;
    expect(metric('auc_ci_low') as number).toBeLessThan(metric('auc') as number);
    expect(metric('auc_ci_high') as number).toBeGreaterThan(metric('auc') as number);
    expect(metric('sensitivity_ci_low') as number).toBeLessThanOrEqual(metric('sensitivity') as number);
    expect(metric('specificity_ci_high') as number).toBeGreaterThanOrEqual(metric('specificity') as number);
    expect(metric('ppv') as number).toBeGreaterThan(0);
    expect(metric('npv') as number).toBeGreaterThan(0);
  });

  it('the threshold rule changes the reported operating point', () => {
    const table = sampleTable(spec, 42);
    const run = (rule: string) => spec.run({
      params: { confidence: 0.95, thresholdRule: rule, calibrationBins: 5 },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    }).metrics?.find((m) => m.key === 'threshold')?.value;
    expect(run('youden')).not.toBe(run('sensitivity'));
  });

  it('the calibration bin count changes the calibration curve', () => {
    const table = sampleTable(spec, 42);
    const run = (bins: number) => spec.run({
      params: { confidence: 0.95, thresholdRule: 'youden', calibrationBins: bins },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    }).series?.find((s) => s.key === 'calib')?.points.length;
    expect(run(2)).not.toBe(run(10));
  });
});
