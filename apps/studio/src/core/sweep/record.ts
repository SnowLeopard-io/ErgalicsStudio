// ==========================================================================
// Ergalics Studio — shared sweep evaluation and result-record shape (v2.6 R1.2)
//
// Sweep Studio (manual UI) and Agent plans must produce *comparable* result
// fingerprints for the same design. The cell evaluator and the record payload
// therefore live here, outside React and outside the Agent, so both paths use
// one implementation. IDs, names, timestamps and per-plan cell seeds are
// deliberately excluded from the design fingerprint: they identify a run,
// not the scientific design being compared.
// ==========================================================================

import { canonicalJSON } from '@/core/result/canonical';
import { sha256Text } from '@/core/result/hash';
import type { CreateResultRecordArgs } from '@/core/result/record';
import type { SweepPlan, SweepResult } from './types';

export function compileExpressionEvaluator(expression: string): (params: Record<string, unknown>) => number {
  const fn = new Function('p', `"use strict"; return (${expression});`) as (
    params: Record<string, unknown>,
  ) => unknown;
  return (params) => Number(fn(params));
}

/** Publish the single evaluator value under the plan's configured metric path. */
export function expressionMetrics(plan: SweepPlan, value: number): Record<string, number> {
  const tail = plan.metric.split('.').pop()?.trim() || 'value';
  const metrics: Record<string, number> = { value };
  if (tail !== 'value') metrics[tail] = value;
  return metrics;
}

/** SHA-256 over the scientific design only — safe to compare across instances. */
export function sweepDesignFingerprint(plan: SweepPlan): string {
  return sha256Text(canonicalJSON({
    schema: 'ergalics.sweep-design/1',
    axes: plan.axes,
    metric: plan.metric,
    expression: plan.expression ?? 'p.a',
    repeats: plan.repeats,
    baseParams: plan.baseParams ?? {},
  }));
}

/**
 * Canonical record payload for a finished sweep. Both the manual runner and
 * the Agent executor feed this to `createResultRecord`, so identical designs
 * with identical cell values yield identical SHA-256 fingerprints.
 */
export function buildSweepResultRecordArgs(
  plan: SweepPlan,
  result: SweepResult,
  opts: { parentResultId?: string } = {},
): CreateResultRecordArgs {
  const values = result.cells.map((cell) => cell.value).filter(Number.isFinite);
  const mean = values.length > 0
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : 0;
  return {
    pluginId: 'sweep.study',
    pluginVersion: '1',
    params: {
      designFingerprint: sweepDesignFingerprint(plan),
      axes: plan.axes,
      expression: plan.expression ?? 'p.a',
      metric: plan.metric,
      repeats: plan.repeats,
    },
    metrics: [
      { key: 'cells', label: 'Sweep cells', value: values.length, display: String(values.length) },
      {
        key: 'mean',
        label: 'Mean of evaluated cells',
        value: mean,
        display: String(Number(mean.toPrecision(6))),
        ...(plan.expression ? { formula: plan.expression } : {}),
      },
      { key: 'min', label: 'Minimum cell value', value: Math.min(...values), display: String(Math.min(...values)) },
      { key: 'max', label: 'Maximum cell value', value: Math.max(...values), display: String(Math.max(...values)) },
    ],
    ...(opts.parentResultId ? { parentResultId: opts.parentResultId } : {}),
  };
}
