// ==========================================================================
// v2.6 R1.2 acceptance: an Agent-orchestrated sweep and a manual Sweep Studio
// run of the same design must produce the same ResultRecord fingerprint.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { buildPlanDraft, emptyDraft } from '@/pages/sweeps/draft';
import { sweepPlanFromParams } from '@/core/ai/planRuntime';
import {
  buildSweepResultRecordArgs,
  compileExpressionEvaluator,
  expressionMetrics,
  runSweep,
  sweepDesignFingerprint,
} from '@/core/sweep';
import type { SweepPlan, SweepResult } from '@/core/sweep';
import { createResultRecord } from '@/core/result/record';
import { calculateFingerprint } from '@/core/result/auditChain';

function manualPlan(): SweepPlan {
  const draft = emptyDraft();
  draft.name = 'Manual sweep';
  draft.source = 'code';
  draft.metric = 'value';
  draft.expression = 'p.a * 2';
  draft.axes = [{
    param: 'a',
    mode: 'grid',
    from: '50',
    to: '210',
    steps: '5',
    list: '',
    n: '8',
    seed: '42',
  }];
  const built = buildPlanDraft(draft, { id: 'manual-1', createdAt: 1 });
  expect(built.issues).toEqual([]);
  return built.plan!;
}

function agentPlan(): SweepPlan {
  return sweepPlanFromParams({
    range: { start: 50, end: 210 },
    steps: 5,
    param: 'a',
    expression: 'p.a * 2',
    metric: 'value',
  })!;
}

/** The executor body shared by the UI hook and the Agent runtime. */
async function execute(plan: SweepPlan): Promise<SweepResult> {
  const evaluator = compileExpressionEvaluator(plan.expression ?? 'p.a');
  return runSweep(plan, {
    executor: async (cell) => ({
      runId: `cell-${cell.key}`,
      metrics: expressionMetrics(plan, evaluator(cell.flatParams)),
    }),
  });
}

function recordFingerprint(plan: SweepPlan, result: SweepResult): string {
  return calculateFingerprint(createResultRecord(buildSweepResultRecordArgs(plan, result)));
}

describe('Agent sweep / Sweep Studio parity', () => {
  it('derives the same design fingerprint and record fingerprint for one design', async () => {
    const manual = manualPlan();
    const agent = agentPlan();

    expect(sweepDesignFingerprint(manual)).toBe(sweepDesignFingerprint(agent));
    const manualResult = await execute(manual);
    const agentResult = await execute(agent);

    expect(manualResult.cells.map((c) => c.value)).toEqual(agentResult.cells.map((c) => c.value));
    expect(recordFingerprint(manual, manualResult)).toBe(recordFingerprint(agent, agentResult));
    expect(recordFingerprint(manual, manualResult)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('separates fingerprints when the scientific design changes', async () => {
    const base = manualPlan();
    const changed = { ...base, expression: 'p.a * 3' };
    const baseResult = await execute(base);
    const changedResult = await execute(changed);

    expect(sweepDesignFingerprint(changed)).not.toBe(sweepDesignFingerprint(base));
    expect(recordFingerprint(changed, changedResult)).not.toBe(recordFingerprint(base, baseResult));
  });
});
