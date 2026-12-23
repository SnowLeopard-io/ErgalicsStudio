// ==========================================================================
// GAP-D1/D3/D5 — exhaustive per-spec validation matrix
// Every research spec gets an explicit tolerance tier, a documented known
// failure boundary matrix, numeric invariants and a ±10% parameter probe.
// ==========================================================================

import { describe, it, expect } from 'vitest';
import { ALL_RESEARCH_SPECS } from '../../packages/plugins/src/builtin/registrySpecs';
import { auditSpec } from '../../packages/plugins/src/builtin/shared/validationMatrix';
import { metricUnitFor } from '../../packages/plugins/src/builtin/shared/researchPlugin';

const RESEARCH_SPECS = ALL_RESEARCH_SPECS.filter((s) => (s.tier ?? 'research') === 'research');

describe('validation matrix across all research specs', () => {
  it('covers every research spec with tolerances, invariants and boundary outcomes', () => {
    expect(RESEARCH_SPECS.length).toBeGreaterThan(40);
    const crashPattern = /TypeError|RangeError|ReferenceError|is not a function|Cannot read/i;
    const audits = RESEARCH_SPECS.map((spec) => auditSpec(spec));
    expect(audits.length).toBe(RESEARCH_SPECS.length);
    for (const audit of audits) {
      expect(audit.tolerance, `${audit.id}: tolerance`).toBeGreaterThan(0);
      expect(audit.toleranceReason.length, `${audit.id}: tolerance reason`).toBeGreaterThan(0);
      for (const [name, outcome] of Object.entries(audit.boundaries)) {
        expect(['reject', 'finite', 'nan'], `${audit.id}:${name}:${outcome}`).toContain(outcome);
      }
      // A boundary may be rejected with a clear precondition error, but never
      // with an internal JavaScript crash.
      expect(audit.violations.some((v) => crashPattern.test(v)), `${audit.id}: internal crash`).toBe(false);
      expect(audit.violations, `${audit.id}: invariant / perturbation violations`).toEqual([]);
    }
  });

  it('documents an explicit precondition boundary or warning per spec', () => {
    for (const spec of RESEARCH_SPECS) {
      const audit = auditSpec(spec);
      expect(audit.hasExplicitPrecondition, `${spec.id}: no explicit precondition boundary`).toBe(true);
    }
  });

  it('carries determinate units on published metrics without guessing', () => {
    let total = 0;
    let withUnit = 0;
    for (const spec of RESEARCH_SPECS) {
      const header = spec.columns.map((c) => c.name);
      const rows = spec.generate
        ? spec.generate(42).rows
        : spec.sample.map((r) => header.map((c) => r[c] ?? 0));
      const out = spec.run({
        params: Object.fromEntries(spec.params.map((p) => [p.key, 'value' in p ? p.value : 0])),
        header,
        rows,
        seed: 42,
        zh: false,
      });
      for (const m of out.metrics) {
        total += 1;
        if (metricUnitFor(spec, m.key, m.unit)) withUnit += 1;
      }
    }
    expect(withUnit / total).toBeGreaterThan(0.25);
    expect(metricUnitFor(RESEARCH_SPECS[0]!, 'p_value', 'custom')).toBe('custom');
    expect(metricUnitFor(RESEARCH_SPECS[0]!, 'unknown_metric_key')).toBeUndefined();
  });
});
