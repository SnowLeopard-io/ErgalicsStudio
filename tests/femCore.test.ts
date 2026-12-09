import { describe, it, expect } from 'vitest';
import { defaultCase, ensureCase } from '@/core/engineering/cases';
import { emptyMesh, makeStudy } from '@/core/engineering/types';
import { publishFemResult } from '@/core/result/femRecord';
import { useResultStore } from '@/stores/resultStore';
import { resolveFemStep } from '@/core/capabilities/femCore';
import { ensureSuiteCapabilities } from '@/core/capabilities/suites';
import { capabilityRegistry } from '@/core/capabilities/registry';

const makeResult = (stepId: string) => ({
  schema: 'ergalics.engineering-result/v1' as const,
  stepId,
  stepName: 'Static structural',
  kind: 'static-structural' as const,
  solvedAt: Date.now(),
  fields: [],
  metrics: { maxDisplacement: 0.0012, residual: 1e-9 },
  iterations: 7,
  residual: 1e-9,
  solver: { name: 'ergalics-fem', version: '1.0.0', algorithm: 'cg', tolerance: 1e-8 },
});

describe('v2.8 R2 FEM core and result chain', () => {
  it('resolves the same step the Solve page selects', () => {
    const study = makeStudy('demo', 'json', emptyMesh(), { cases: [defaultCase()] });
    const step = ensureCase(study.cases)[0]!.steps[0]!;
    expect(resolveFemStep(study).id).toBe(step.id);
    expect(resolveFemStep(study, step.id).id).toBe(step.id);
  });

  it('publishes one fingerprinted record per solve, with parent linkage', () => {
    const study = makeStudy('demo', 'json', emptyMesh(), { cases: [defaultCase()] });
    const step = ensureCase(study.cases)[0]!.steps[0]!;
    const first = publishFemResult(makeResult(step.id), study, step);
    const second = publishFemResult(makeResult(step.id), study, step, {
      parentResultId: first.resultId,
    });
    expect(first.resultId).not.toBe(second.resultId);
    expect(second.parentResultId).toBe(first.resultId);
    expect(second.pluginId).toBe('engineering.fem');
    expect(second.input.dataHash).toContain(':');
    expect(second.metrics.map((m) => m.key)).toContain('iterations');
    expect(useResultStore.getState().getResult(second.resultId)).toBe(second);
  });

  it('registers fem.solve as a callable capability', () => {
    ensureSuiteCapabilities();
    const desc = capabilityRegistry.get('fem.solve');
    expect(desc?.source).toBe('suite');
    expect(desc?.invoke?.effect).toBe('read');
    expect(desc?.invoke?.timeout).toBeGreaterThan(0);
    expect(desc?.handoff?.emits).toContain('result');
  });
});
