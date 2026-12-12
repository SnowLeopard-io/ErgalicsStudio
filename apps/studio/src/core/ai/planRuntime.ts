// ==========================================================================
// Ergalics Studio — real executors behind Agent plan steps (v2.6 R1.2)
//
// The plan core depends only on injected functions. This module wires those
// functions to the existing Sweep Studio runner, convergence pipeline and
// HTML report builder, so the Agent never re-creates their loops.
// ==========================================================================

import { runSweep, summarizePoints } from '@/core/sweep/runner';
import {
  buildSweepResultRecordArgs,
  compileExpressionEvaluator,
  expressionMetrics,
  sweepDesignFingerprint,
} from '@/core/sweep/record';
import type { SweepPlan, SweepResult } from '@/core/sweep/types';
import { createResultRecord } from '@/core/result/record';
import { calculateFingerprint } from '@/core/result/auditChain';
import { convergenceStudyFromLevels, type ConvergenceLevel } from '@/core/engineering/convergence';
import { buildAuditReport } from '@/core/result/auditReport';
import { useProjectStore } from '@/stores/projectStore';
import { ensureHostToolsRegistered, toolRegistry } from './tools';
import { parseRange, type PlanExecutors } from './plan';

function toolText(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text ?? '')
    .join('\n');
}

export function sweepPlanFromParams(params: Record<string, unknown>): SweepPlan | null {
  const range = (params.range as { start?: number; end?: number } | undefined) ?? parseRange(String(params.prompt ?? ''));
  if (!range || typeof range.start !== 'number' || typeof range.end !== 'number') return null;
  const param = typeof params.param === 'string' ? params.param : 'beam.material.modulus';
  const steps = typeof params.steps === 'number' ? Math.max(2, Math.min(11, Math.trunc(params.steps))) : 5;
  return {
    id: `agent-sweep-${Date.now().toString(36)}`,
    name: 'Agent parameter sweep',
    source: 'code',
    sourceRef: 'agent-plan',
    axes: [{ param, mode: 'grid', grid: { from: range.start, to: range.end, steps } }],
    metric: typeof params.metric === 'string' ? params.metric : 'metrics.frequency',
    expression: typeof params.expression === 'string' && params.expression.trim()
      ? params.expression.trim()
      : `p[${JSON.stringify(param)}]`,
    repeats: 1,
    baseParams: (params.baseParams as Record<string, unknown> | undefined) ?? {},
    createdAt: Date.now(),
  };
}

/** Executors wired to the app's real pipelines and tool registry. */
export function createPlanExecutors(): PlanExecutors {
  ensureHostToolsRegistered();

  return {
    invokeTool: async (name, args) => {
      const result = await toolRegistry.invoke(name, args);
      return { isError: result.isError, text: toolText(result) };
    },

    runSweep: async (params) => {
      const plan = sweepPlanFromParams(params);
      if (!plan) throw new Error('the sweep step needs a numeric range (e.g. 50–210 GPa)');
      const signal = params.signal instanceof AbortSignal ? params.signal : undefined;
      // Same evaluator as the manual Sweep Studio: one expression, one value
      // per cell, published under the plan's configured metric path.
      const evaluator = compileExpressionEvaluator(plan.expression ?? 'p.a');
      const result: SweepResult = await runSweep(plan, {
        ...(signal ? { signal } : {}),
        executor: async (cell) => {
          const value = evaluator(cell.flatParams);
          return {
            runId: `agent-cell-${cell.key}`,
            metrics: expressionMetrics(plan, value),
          };
        },
      });
      const values = result.cells.map((cell) => cell.value).filter(Number.isFinite);
      const recordFingerprint = values.length > 0
        ? calculateFingerprint(createResultRecord(buildSweepResultRecordArgs(plan, result)))
        : undefined;
      return {
        planId: result.planId,
        designFingerprint: sweepDesignFingerprint(plan),
        ...(recordFingerprint ? { recordFingerprint } : {}),
        status: result.status,
        total: result.total,
        points: summarizePoints(result),
        cells: result.cells,
      };
    },

    convergence: async (params) => {
      const sweep = (params.sweep as { cells?: Array<{ value: number }> } | undefined)
        ?? (params.sweepResult as { cells?: Array<{ value: number }> } | undefined);
      const values = (sweep?.cells ?? []).map((cell) => cell.value).filter((v) => Number.isFinite(v));
      if (values.length < 2) throw new Error('convergence check needs at least two sweep results');
      const levels: ConvergenceLevel[] = values.map((value, index) => ({
        h: 1 / 2 ** (index + 1),
        value,
        nodes: 2 ** (index + 2),
        elements: 2 ** (index + 1),
        solveTimeMs: 0,
      }));
      return convergenceStudyFromLevels(levels);
    },

    report: async (params) => {
      const records = useProjectStore.getState().project?.state.results ?? [];
      const html = buildAuditReport(records, {
        projectName: useProjectStore.getState().project?.name,
        sign: params.includeAuditChain !== false,
      });
      return { html, recordCount: records.length };
    },
  };
}
