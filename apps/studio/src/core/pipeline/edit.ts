// ==========================================================================
// Ergalics Studio — pure edits for visual pipeline composition
//
// All functions return a new serializable PipelineSpec and leave the input
// untouched. They enforce the same port/contract/acyclicity rules as
// validatePipeline, so a graph edited by dragging stays executable and keeps
// deterministic fingerprints.
// ==========================================================================

import type {
  PipelineEndpoint,
  PipelineRegistry,
  PipelineSpec,
  PipelineStepSpec,
} from './types';
import { serializableSpec } from './engine';

export interface ConnectionCheck {
  ok: boolean;
  reason?: 'unknown-step' | 'unknown-port' | 'kind-mismatch' | 'bound-input' | 'cycle' | 'duplicate';
  detail?: string;
}

function stepOf(spec: PipelineSpec, stepId: string): PipelineStepSpec | undefined {
  return spec.steps.find((s) => s.id === stepId);
}

function portOf(registry: PipelineRegistry, step: PipelineStepSpec, portId: string, side: 'accepts' | 'emits') {
  return registry[step.executorId]?.[side].find((p) => p.id === portId);
}

/** Check whether a new edge can be added without breaking port contracts or acyclicity. */
export function canConnectPipelinePorts(
  spec: PipelineSpec,
  from: PipelineEndpoint,
  to: PipelineEndpoint,
  registry: PipelineRegistry,
): ConnectionCheck {
  const src = stepOf(spec, from.step);
  const dst = stepOf(spec, to.step);
  if (!src || !dst) return { ok: false, reason: 'unknown-step', detail: 'Unknown step' };

  const outPort = portOf(registry, src, from.port, 'emits');
  const inPort = portOf(registry, dst, to.port, 'accepts');
  if (!outPort || !inPort) return { ok: false, reason: 'unknown-port', detail: 'Unknown port' };
  if (outPort.kind !== inPort.kind) {
    return {
      ok: false,
      reason: 'kind-mismatch',
      detail: `${outPort.kind} -> ${inPort.kind}`,
    };
  }

  const duplicate = spec.edges.some((e) =>
    e.from.step === from.step && e.from.port === from.port &&
    e.to.step === to.step && e.to.port === to.port);
  if (duplicate) return { ok: false, reason: 'duplicate', detail: 'Already connected' };
  if (spec.edges.some((e) => e.to.step === to.step && e.to.port === to.port)) {
    return { ok: false, reason: 'bound-input', detail: 'Input port already bound' };
  }

  if (from.step === to.step) return { ok: false, reason: 'cycle', detail: 'Self-loop' };
  const stack = [to.step];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (id === from.step) return { ok: false, reason: 'cycle', detail: 'Would create a cycle' };
    if (seen.has(id)) continue;
    seen.add(id);
    for (const edge of spec.edges) {
      if (edge.from.step === id) stack.push(edge.to.step);
    }
  }
  return { ok: true };
}

/** Add a typed edge; returns the unchanged spec when the connection is invalid. */
export function connectPipelinePorts(
  spec: PipelineSpec,
  from: PipelineEndpoint,
  to: PipelineEndpoint,
  registry: PipelineRegistry,
): { spec: PipelineSpec; check: ConnectionCheck } {
  const check = canConnectPipelinePorts(spec, from, to, registry);
  if (!check.ok) return { spec, check };
  return {
    spec: serializableSpec({
      ...spec,
      edges: [...spec.edges, { from, to }],
    }),
    check,
  };
}

/** Remove a single edge identified by its two endpoints. */
export function disconnectPipelinePorts(spec: PipelineSpec, from: PipelineEndpoint, to: PipelineEndpoint): PipelineSpec {
  return serializableSpec({
    ...spec,
    edges: spec.edges.filter((e) =>
      !(e.from.step === from.step && e.from.port === from.port &&
        e.to.step === to.step && e.to.port === to.port)),
  });
}

/** Add a step with a unique id derived from its executorId. */
export function addPipelineStep(
  spec: PipelineSpec,
  executorId: string,
  registry: PipelineRegistry,
): { spec: PipelineSpec; stepId: string | null } {
  if (!registry[executorId]) return { spec, stepId: null };
  const used = new Set(spec.steps.map((s) => s.id));
  const base = executorId.replace(/[^a-zA-Z0-9_-]/g, '_');
  let id = base;
  let n = 2;
  while (used.has(id)) {
    id = `${base}_${n}`;
    n += 1;
  }
  return {
    spec: serializableSpec({
      ...spec,
      steps: [...spec.steps, { id, pluginId: `example.${executorId}`, executorId }],
    }),
    stepId: id,
  };
}

/** Remove a step together with every incident edge. */
export function removePipelineStep(spec: PipelineSpec, stepId: string): PipelineSpec {
  return serializableSpec({
    ...spec,
    steps: spec.steps.filter((s) => s.id !== stepId),
    edges: spec.edges.filter((e) => e.from.step !== stepId && e.to.step !== stepId),
  });
}

/** Update a step's primitive parameters by merging (undefined removes a key). */
export function setPipelineStepParam(
  spec: PipelineSpec,
  stepId: string,
  key: string,
  value: string | number | boolean | undefined,
): PipelineSpec {
  return serializableSpec({
    ...spec,
    steps: spec.steps.map((s) => {
      if (s.id !== stepId) return s;
      const params = { ...(s.params ?? {}) };
      if (value === undefined) delete params[key];
      else params[key] = value;
      return { ...s, params };
    }),
  });
}
