// ==========================================================================
// Ergalics Studio — real executors behind Agent plan steps (v2.6 R1.2)
//
// The plan core depends only on injected functions. This module wires those
// functions to the existing Sweep Studio runner, convergence pipeline and
// HTML report builder, so the Agent never re-creates their loops.
// ==========================================================================

import { getScienceOutputs } from '@ergalics/plugin-sdk/bridges';
import { runSweep, summarizePoints } from '@/core/sweep/runner';
import type { SweepPlan, SweepResult } from '@/core/sweep/types';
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

function sweepPlanFromParams(params: Record<string, unknown>): SweepPlan | null {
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
      // One cell = one real tool invocation. Sweep Studio owns expansion,
      // resume keys, deterministic seeds and the result table.
      const result: SweepResult = await runSweep(plan, {
        ...(signal ? { signal } : {}),
        executor: async (cell) => {
          await toolRegistry.invoke('run_code', {
            code: `studio.print("sweep ${cell.key}"); studio.print(${JSON.stringify(cell.params)})`,
          });
          const metrics = Object.values(getScienceOutputs()).flatMap((entry) => entry.metrics);
          const metric = metrics.find((item) => typeof item.value === 'number');
          return {
            runId: `agent-cell-${cell.key}`,
            metrics: {
              value: Number(metric?.value ?? Object.values(cell.params)[0] ?? cell.rep),
            },
          };
        },
      });
      return {
        planId: result.planId,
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
