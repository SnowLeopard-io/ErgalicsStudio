// ==========================================================================
// Ergalics Studio — UI wiring helpers for cross-plugin pipelines
//
// Derive the source binding and sweep target from the *actual* spec being
// run, so loading a saved custom pipeline never silently falls back to the
// built-in chain's hard-coded step ids and port names.
// ==========================================================================

import { portKey } from './engine';
import type { PipelineRegistry, PipelineSpec, PipelineSweep } from './types';

export interface PipelineSourcePort {
  /** Full source key expected by executePipeline, e.g. `clean.raw`. */
  key: string;
  stepId: string;
  portId: string;
  requiredRoles: readonly string[];
}

/**
 * Find the first unbound required table input of a spec. The workbench's
 * source picker produces a TablePayload, so only table ports are eligible.
 */
export function inferSourcePort(
  spec: PipelineSpec,
  registry: PipelineRegistry,
): PipelineSourcePort | null {
  const bound = new Set(spec.edges.map((e) => portKey(e.to.step, e.to.port)));
  for (const step of spec.steps) {
    const def = registry[step.executorId];
    if (!def) continue;
    for (const port of def.accepts) {
      if (port.kind !== 'table' || port.required === false) continue;
      const key = portKey(step.id, port.id);
      if (bound.has(key)) continue;
      return {
        key,
        stepId: step.id,
        portId: port.id,
        requiredRoles: port.requiredRoles ?? [],
      };
    }
  }
  return null;
}

/** Choose a sweep target that exists on the spec's own steps. */
export function inferSweepTarget(
  spec: PipelineSpec,
  registry: PipelineRegistry,
): PipelineSweep | null {
  const byExecutor = (executorId: string, param: string, values: (number | boolean | string)[]) => {
    const step = spec.steps.find((s) => s.executorId === executorId);
    return step ? { stepId: step.id, param, values } : null;
  };

  // Reference chains have known control parameters with meaningful grids.
  const dropInvalid = byExecutor('clean-table', 'dropInvalid', [0, 1]);
  if (dropInvalid) return dropInvalid;
  const iterations = byExecutor('poisson-solve', 'iterations', [1, 10, 40]);
  if (iterations) return iterations;

  // Custom specs: sweep the first boolean or positive integer parameter.
  for (const step of spec.steps) {
    if (!registry[step.executorId]) continue;
    for (const [param, value] of Object.entries(step.params ?? {})) {
      if (typeof value === 'boolean') return { stepId: step.id, param, values: [false, true] };
      if (
        typeof value === 'number'
        && Number.isInteger(value)
        && value > 0
        && value <= 1000
      ) {
        const low = Math.max(1, Math.round(value / 2));
        const high = Math.min(2000, value * 2);
        return { stepId: step.id, param, values: [low, value, high] };
      }
    }
  }
  return null;
}
