import { describe, expect, it } from 'vitest';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { sampleTable } from '../packages/plugins/src/builtin/shared/researchPlugin';

function run(spec: (typeof ALL_RESEARCH_SPECS)[number], params: Record<string, number | string>) {
  const t = sampleTable(spec, 42);
  return spec.run({ params, header: t.header, rows: t.rows, seed: 42, zh: false });
}

function signature(out: ReturnType<typeof run>) {
  return JSON.stringify({
    metrics: out.metrics?.map((m) => [m.key, m.value]),
    series: out.series?.map((s) => [s.key, s.points.length, s.points[0], s.points[s.points.length - 1]]),
    table: out.table?.rows?.slice(0, 3),
    csv: out.csv?.rows?.slice(0, 3),
    // A warning is a user-visible effect too: a parameter that only changes
    // the disclosure still does something.
    warnings: out.warnings,
  });
}

describe('param effect probe', () => {
  it('finance parameters move the optimum and the VaR estimate', () => {
    const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.econ-finance')!;
    const metric = (out: ReturnType<typeof run>, key: string) =>
      out.metrics?.find((m) => m.key === key)?.value;
    const lowRisk = run(spec, { riskAversion: 0.1, alpha: 0.05 });
    const highRisk = run(spec, { riskAversion: 12, alpha: 0.05 });
    expect(metric(lowRisk, 'opt_weight_a')).not.toBe(metric(highRisk, 'opt_weight_a'));
    expect(metric(lowRisk, 'utility')).not.toBe(metric(highRisk, 'utility'));
    const lowAlpha = run(spec, { riskAversion: 3.5, alpha: 0.01 });
    const highAlpha = run(spec, { riskAversion: 3.5, alpha: 0.2 });
    expect(metric(lowAlpha, 'var')).not.toBe(metric(highAlpha, 'var'));
    expect(lowAlpha.metrics?.find((m) => m.key === 'var')?.en).toContain('99%');
    expect(highAlpha.metrics?.find((m) => m.key === 'var')?.en).toContain('80%');
  });

  it('all dead params full-output audit', () => {
    const problems: string[] = [];
    for (const spec of ALL_RESEARCH_SPECS) {
      for (const p of spec.params) {
        const base = run(spec, {});
        const probe = (side: 'lo' | 'hi'): number | string | boolean => {
          if (p.type === 'select' && p.options?.length) {
            return p.options[side === 'lo' ? 0 : p.options.length - 1]!.value;
          }
          // A boolean control has no numeric bounds: its two states are the
          // only two legal values.
          if (p.type === 'checkbox' || p.type === 'toggle') return side === 'lo';
          return side === 'lo' ? (p.min ?? 0) : (p.max ?? 1);
        };
        const lo = run(spec, { [p.key]: probe('lo') });
        const hi = run(spec, { [p.key]: probe('hi') });
        const s0 = signature(base);
        if (signature(lo) === s0 && signature(hi) === s0) {
          problems.push(`${spec.id}:${p.key} (${p.label}) ${p.min}-${p.max} default=${p.value}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
