// ==========================================================================
// Ergalics Studio — cross-plugin pipeline engine
//
// Validates port contracts, orders steps topologically, executes each step
// against bound ResearchArtifacts, and mints a deterministic SHA-256
// fingerprint over the canonical spec + source/output payloads. Re-running a
// saved spec on the same inputs yields the same fingerprint.
// ==========================================================================

import {
  checkArtifactCompatibility,
  type ResearchArtifact,
} from '@ergalics/plugin-sdk/types';
import { canonicalJSON } from '@/core/result/canonical';
import { sha256Text } from '@/core/result/hash';
import type {
  PipelineEdge,
  PipelineFailure,
  PipelinePrimitive,
  PipelineRegistry,
  PipelineRunResult,
  PipelineSpec,
  PipelineSweep,
  PipelineSweepPoint,
} from './types';

export const PIPELINE_FINGERPRINT_SCHEMA = 'ergalics.pipeline-fingerprint/1';

export function portKey(step: string, port: string): string {
  return `${step}.${port}`;
}

/** Semantic fingerprint of an artifact, excluding non-semantic id/timestamp. */
export function artifactFingerprint(artifact: ResearchArtifact): string {
  return sha256Text(canonicalJSON({
    kind: artifact.kind,
    title: artifact.title,
    payload: artifact.payload,
    warnings: artifact.warnings,
    provenance: {
      producerId: artifact.provenance.producerId,
      dataHash: artifact.provenance.dataHash,
      seed: artifact.provenance.seed,
      params: artifact.provenance.params,
      upstream: artifact.provenance.upstream,
    },
  }));
}

/** Strip executor functions so a spec can be stored/replayed as pure JSON. */
export function serializableSpec(spec: PipelineSpec): PipelineSpec {
  return {
    id: spec.id,
    ...(spec.name ? { name: spec.name } : {}),
    version: spec.version ?? 1,
    steps: spec.steps.map((s) => ({
      id: s.id,
      pluginId: s.pluginId,
      executorId: s.executorId,
      ...(s.params ? { params: { ...s.params } } : {}),
    })),
    edges: spec.edges.map((e) => ({
      from: { step: e.from.step, port: e.from.port },
      to: { step: e.to.step, port: e.to.port },
    })),
  };
}

export function serializePipeline(spec: PipelineSpec): string {
  return JSON.stringify(serializableSpec(spec), null, 2);
}

export function deserializePipeline(raw: string): PipelineSpec {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') throw new Error('invalid pipeline JSON');
  const spec = parsed as PipelineSpec;
  if (typeof spec.id !== 'string' || !Array.isArray(spec.steps) || !Array.isArray(spec.edges)) {
    throw new Error('pipeline JSON is missing id, steps or edges');
  }
  return serializableSpec(spec);
}

function findPort(
  registry: PipelineRegistry,
  stepId: string,
  portId: string,
  side: 'accepts' | 'emits',
) {
  const step = registry[stepId];
  if (!step) return undefined;
  return step[side].find((p) => p.id === portId);
}

/** Static validation: unique ids, known executors, valid ports, acyclic graph. */
export function validatePipeline(
  spec: PipelineSpec,
  registry: PipelineRegistry,
): { failures: PipelineFailure[]; order: string[] } {
  const failures: PipelineFailure[] = [];
  const steps = new Map<string, PipelineSpec['steps'][number]>();
  if (spec.steps.length === 0) {
    failures.push({ stepId: '', phase: 'spec', message: 'pipeline has no steps' });
    return { failures, order: [] };
  }
  for (const step of spec.steps) {
    if (steps.has(step.id)) {
      failures.push({ stepId: step.id, phase: 'spec', message: `duplicate step id "${step.id}"` });
      continue;
    }
    steps.set(step.id, step);
    const def = registry[step.executorId];
    if (!def) {
      failures.push({
        stepId: step.id,
        phase: 'spec',
        message: `unknown executor "${step.executorId}"`,
      });
      continue;
    }
    for (const side of ['accepts', 'emits'] as const) {
      const seen = new Set<string>();
      for (const port of def[side]) {
        if (seen.has(port.id)) {
          failures.push({
            stepId: step.id,
            port: port.id,
            phase: 'spec',
            message: `duplicate ${side} port "${port.id}"`,
          });
        }
        seen.add(port.id);
      }
    }
  }

  const indegree = new Map<string, number>([...steps.keys()].map((id) => [id, 0]));
  const adjacency = new Map<string, string[]>([...steps.keys()].map((id) => [id, []]));
  const boundInputs = new Set<string>();

  for (const edge of spec.edges) {
    if (!steps.has(edge.from.step)) {
      failures.push({ stepId: edge.to.step, phase: 'spec', message: `unknown source step "${edge.from.step}"` });
      continue;
    }
    if (!steps.has(edge.to.step)) {
      failures.push({ stepId: edge.from.step, phase: 'spec', message: `unknown target step "${edge.to.step}"` });
      continue;
    }
    const outPort = findPort(registry, steps.get(edge.from.step)!.executorId, edge.from.port, 'emits');
    const inPort = findPort(registry, steps.get(edge.to.step)!.executorId, edge.to.port, 'accepts');
    if (!outPort) {
      failures.push({
        stepId: edge.from.step,
        port: edge.from.port,
        phase: 'spec',
        message: `unknown output port "${edge.from.port}"`,
      });
      continue;
    }
    if (!inPort) {
      failures.push({
        stepId: edge.to.step,
        port: edge.to.port,
        phase: 'spec',
        message: `unknown input port "${edge.to.port}"`,
      });
      continue;
    }
    if (outPort.kind !== inPort.kind) {
      failures.push({
        stepId: edge.to.step,
        port: edge.to.port,
        phase: 'contract',
        message: `port kind mismatch: ${edge.from.step}.${edge.from.port} emits ${outPort.kind}, ${edge.to.step}.${edge.to.port} accepts ${inPort.kind}`,
      });
    }
    const targetKey = portKey(edge.to.step, edge.to.port);
    if (boundInputs.has(targetKey)) {
      failures.push({
        stepId: edge.to.step,
        port: edge.to.port,
        phase: 'spec',
        message: `input port "${targetKey}" has more than one incoming edge`,
      });
      continue;
    }
    boundInputs.add(targetKey);
    adjacency.get(edge.from.step)!.push(edge.to.step);
    indegree.set(edge.to.step, indegree.get(edge.to.step)! + 1);
  }

  // Kahn topological sort; a non-empty remainder means a cycle.
  const queue = [...indegree.entries()].filter(([, d]) => d === 0).map(([id]) => id);
  const order: string[] = [];
  for (let head = 0; head < queue.length; head += 1) {
    const id = queue[head]!;
    order.push(id);
    for (const next of adjacency.get(id) ?? []) {
      const d = indegree.get(next)! - 1;
      indegree.set(next, d);
      if (d === 0) queue.push(next);
    }
  }
  if (order.length < steps.size) {
    const cyclic = [...steps.keys()].filter((id) => !order.includes(id));
    for (const stepId of cyclic) {
      failures.push({ stepId, phase: 'cycle', message: `step "${stepId}" is part of a dependency cycle` });
    }
  }
  return { failures, order };
}

/** Execute a validated pipeline; stops at the first failing step/port. */
export async function executePipeline(
  spec: PipelineSpec,
  registry: PipelineRegistry,
  sources: Readonly<Record<string, ResearchArtifact>> = {},
  options: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<PipelineRunResult> {
  const started = Date.now();
  const clean = serializableSpec(spec);
  const specFingerprint = sha256Text(canonicalJSON(clean));
  const { failures, order } = validatePipeline(clean, registry);
  if (failures.length > 0) {
    return {
      ok: false,
      fingerprint: specFingerprint,
      outputs: {},
      stepOutputs: {},
      failures,
      durationMs: Date.now() - started,
    };
  }

  const byId = new Map(clean.steps.map((s) => [s.id, s]));
  const incoming = new Map<string, PipelineEdge>();
  for (const edge of clean.edges) incoming.set(portKey(edge.to.step, edge.to.port), edge);
  const stepOutputs: Record<string, Record<string, ResearchArtifact>> = {};
  const usedSources = new Set<string>();

  for (let index = 0; index < order.length; index += 1) {
    const stepId = order[index]!;
    const step = byId.get(stepId)!;
    const def = registry[step.executorId]!;
    const inputs: Record<string, ResearchArtifact> = {};
    let failed = false;

    for (const port of def.accepts) {
      const key = portKey(stepId, port.id);
      const edge = incoming.get(key);
      let artifact: ResearchArtifact | undefined;
      if (edge) {
        artifact = stepOutputs[edge.from.step]?.[edge.from.port];
      } else {
        artifact = sources[key];
        if (artifact) usedSources.add(key);
      }
      if (!artifact) {
        if (port.required !== false) {
          failures.push({
            stepId,
            port: port.id,
            phase: 'missing-input',
            message: `no input bound to "${key}"`,
          });
          failed = true;
        }
        continue;
      }
      const compat = checkArtifactCompatibility(artifact, {
        kinds: [port.kind],
        requiredRoles: port.requiredRoles,
        minRows: port.minRows,
      });
      if (!compat.compatible) {
        failures.push({
          stepId,
          port: port.id,
          phase: 'contract',
          message: `artifact "${artifact.id}" incompatible with "${key}"`,
          reasons: compat.reasons,
        });
        failed = true;
        continue;
      }
      inputs[port.id] = artifact;
    }
    if (failed) break;

    if (options.signal?.aborted) {
      failures.push({ stepId, phase: 'execution', message: 'pipeline cancelled' });
      break;
    }

    let produced: Record<string, ResearchArtifact>;
    try {
      produced = await def.run({
        stepId,
        pluginId: step.pluginId,
        params: step.params ?? {},
        inputs,
        signal: options.signal,
        onProgress: (done, total) => options.onProgress?.(index + done / Math.max(1, total), order.length),
      });
    } catch (err) {
      failures.push({
        stepId,
        phase: 'execution',
        message: err instanceof Error ? err.message : String(err),
      });
      break;
    }

    const declared = new Set(def.emits.map((p) => p.id));
    for (const key of Object.keys(produced)) {
      if (!declared.has(key)) {
        failures.push({
          stepId,
          port: key,
          phase: 'output',
          message: `undeclared output port "${key}"`,
        });
        failed = true;
      }
    }
    for (const port of def.emits) {
      const artifact = produced[port.id];
      if (!artifact) {
        failures.push({
          stepId,
          port: port.id,
          phase: 'output',
          message: `executor did not produce output "${port.id}"`,
        });
        failed = true;
        continue;
      }
      if (artifact.kind !== port.kind) {
        failures.push({
          stepId,
          port: port.id,
          phase: 'output',
          message: `output "${port.id}" is ${artifact.kind}, expected ${port.kind}`,
        });
        failed = true;
      }
    }
    if (failed) break;
    stepOutputs[stepId] = produced;
    options.onProgress?.(index + 1, order.length);
  }

  const outputs: Record<string, ResearchArtifact> = {};
  for (const [stepId, produced] of Object.entries(stepOutputs)) {
    for (const [port, artifact] of Object.entries(produced)) outputs[portKey(stepId, port)] = artifact;
  }

  const fingerprint = sha256Text(canonicalJSON({
    schema: PIPELINE_FINGERPRINT_SCHEMA,
    spec: clean,
    sources: Object.fromEntries(
      [...usedSources].sort().map((k) => [k, artifactFingerprint(sources[k]!)]),
    ),
    outputs: Object.fromEntries(
      Object.keys(outputs).sort().map((k) => [k, artifactFingerprint(outputs[k]!)]),
    ),
  }));

  return {
    ok: failures.length === 0,
    fingerprint,
    outputs,
    stepOutputs,
    failures,
    durationMs: Date.now() - started,
  };
}

/** Run the same pipeline across a parameter grid, collecting fingerprints. */
export async function runPipelineSweep(
  spec: PipelineSpec,
  registry: PipelineRegistry,
  sources: Readonly<Record<string, ResearchArtifact>>,
  sweep: PipelineSweep,
): Promise<PipelineSweepPoint[]> {
  const points: PipelineSweepPoint[] = [];
  for (const value of sweep.values) {
    const variant: PipelineSpec = {
      ...serializableSpec(spec),
      steps: spec.steps.map((s) => (s.id === sweep.stepId
        ? { ...s, params: { ...(s.params ?? {}), [sweep.param]: value } }
        : s)),
    };
    const result = await executePipeline(variant, registry, sources);
    points.push({
      value,
      ok: result.ok,
      fingerprint: result.fingerprint,
      outputs: result.outputs,
      failures: result.failures,
    });
  }
  return points;
}

export function primitiveOf(value: unknown, fallback: PipelinePrimitive = ''): PipelinePrimitive {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? value
    : fallback;
}
