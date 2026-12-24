// ==========================================================================
// Rust-backed pipeline execution (RS-10.2 / RS-10.3 / RS-10.4 / RS-10.7)
//
// Compiles a PipelineSpec into a Rust DagSpec and executes native-supported
// kernels inside Rust (full DAG when all kernels are native, hybrid otherwise).
// Unsupported kernels, cancellation or errors fall back to the TS executor
// with an explicit `fallbackReason` — never silently.
// ==========================================================================

import type { ArtifactKind, ResearchArtifact } from '@ergalics/plugin-sdk/types';
import { canonicalJSON } from '@/core/result/canonical';
import { sha256Text } from '@/core/result/hash';
import {
  executeDagNative,
  executeKernelNative,
  kernelManifestHash,
  nativeKernelList,
  type NativeDagReport,
  type NativeDagSpec,
  type NativeExecutionRecord,
} from '@/core/nativeKernel';
import { getRuntimeConfig, recordExecution, type ComputeBackend } from '@/core/runtimeRouter';
import { artifactFingerprint, executePipeline, portKey, serializableSpec, validatePipeline } from './engine';
import type {
  PipelineFailure,
  PipelineRegistry,
  PipelineRunResult,
  PipelineSpec,
} from './types';

export interface NativePipelineRunResult extends PipelineRunResult {
  backend: ComputeBackend;
  fallbackReason?: string;
  manifestHash?: string;
  executionRecord?: NativeExecutionRecord;
  cacheHits?: number;
}

interface ArtifactEnvelope {
  kind: ArtifactKind;
  payload: unknown;
}

function envelopeOf(artifact: ResearchArtifact): ArtifactEnvelope {
  return { kind: artifact.kind, payload: artifact.payload };
}

function hydrateArtifact(
  raw: string,
  stepId: string,
  pluginId: string,
  params: Record<string, unknown>,
  upstream: string[],
  dataHash: string,
): ResearchArtifact | null {
  try {
    const parsed = JSON.parse(raw) as Partial<ArtifactEnvelope>;
    if (!parsed.kind || parsed.payload === undefined) return null;
    return {
      id: `rust:${stepId}:${sha256Text(raw).slice(0, 12)}`,
      kind: parsed.kind as ArtifactKind,
      payload: parsed.payload as ResearchArtifact['payload'],
      provenance: {
        producerId: pluginId,
        dataHash,
        seed: 42,
        params: Object.fromEntries(
          Object.entries(params).filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'),
        ) as Record<string, string | number | boolean>,
        upstream,
      },
    };
  } catch {
    return null;
  }
}

function compileDagSpec(
  spec: PipelineSpec,
  registry: PipelineRegistry,
  sources: Readonly<Record<string, ResearchArtifact>>,
  order: string[],
): NativeDagSpec {
  const clean = serializableSpec(spec);
  const byId = new Map(clean.steps.map((s) => [s.id, s]));
  const incoming = new Map<string, { from: string; port: string }>();
  for (const edge of clean.edges) incoming.set(portKey(edge.to.step, edge.to.port), { from: edge.from.step, port: edge.from.port });
  const usedSources = new Map<string, ResearchArtifact>();
  const nodes: NativeDagSpec['nodes'] = [];

  for (const stepId of order) {
    const step = byId.get(stepId)!;
    const def = registry[step.executorId]!;
    const inputs: Array<{ port: string; from_node: string; from_port: string }> = [];
    for (const port of def.accepts) {
      const key = portKey(stepId, port.id);
      const edge = incoming.get(key);
      if (edge) {
        inputs.push({ port: port.id, from_node: edge.from, from_port: edge.port });
      } else if (sources[key]) {
        const srcNode = `src:${key}`;
        if (!usedSources.has(key)) usedSources.set(key, sources[key]!);
        inputs.push({ port: port.id, from_node: srcNode, from_port: 'out' });
      }
    }
    nodes.push({
      id: stepId,
      kind: step.executorId,
      params: step.params ?? {},
      inputs,
      outputs: def.emits.map((p) => p.id),
    });
  }
  for (const [key, artifact] of usedSources) {
    nodes.unshift({
      id: `src:${key}`,
      kind: 'source',
      payload: JSON.stringify(envelopeOf(artifact)),
      outputs: ['out'],
    });
  }
  return { nodes, outputs: order };
}

function baseFailed(spec: PipelineSpec, failures: PipelineFailure[], started: number): NativePipelineRunResult {
  return {
    ok: false,
    fingerprint: sha256Text(canonicalJSON(serializableSpec(spec))),
    outputs: {},
    stepOutputs: {},
    failures,
    durationMs: Date.now() - started,
    backend: 'ts',
  };
}

/** Execute a pipeline through the Rust kernel path with explicit fallback. */
export async function executePipelineWithBackend(
  spec: PipelineSpec,
  registry: PipelineRegistry,
  sources: Readonly<Record<string, ResearchArtifact>> = {},
  options: {
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
    preference?: 'auto' | 'native' | 'ts';
  } = {},
): Promise<NativePipelineRunResult> {
  const started = Date.now();
  const clean = serializableSpec(spec);
  const { failures, order } = validatePipeline(clean, registry);
  if (failures.length > 0) return baseFailed(clean, failures, started);

  const cfg = getRuntimeConfig();
  const nativeKinds = new Set(nativeKernelList());
  const tsFallback = async (reason: string): Promise<NativePipelineRunResult> => {
    recordExecution({ at: Date.now(), kernel: clean.id, decision: {
      backend: 'ts', precision: 'f64', refine_steps: 0, reason: 'fallback', fallback_reason: reason,
    }, durationMs: Date.now() - started, ok: true, fallbackReason: reason });
    const result = await executePipeline(clean, registry, sources, options);
    return { ...result, backend: 'ts', fallbackReason: reason };
  };

  if (cfg.killSwitch || options.preference === 'ts' || nativeKinds.size === 0) {
    return await tsFallback(cfg.killSwitch ? 'runtime kill switch enabled' : 'native kernel unavailable');
  }

  const byId = new Map(clean.steps.map((s) => [s.id, s]));
  const allNative = order.every((id) => nativeKinds.has(byId.get(id)!.executorId));
  try {
    const dagSpec = compileDagSpec(clean, registry, sources, order);
    const manifestHash = kernelManifestHash() ?? undefined;
    const stepOutputs: Record<string, Record<string, ResearchArtifact>> = {};
    let cacheHits = 0;
    let executionRecord: NativeExecutionRecord | undefined;

    if (allNative) {
      const report: NativeDagReport | null = executeDagNative(dagSpec);
      if (!report) return await tsFallback('Rust DAG executor returned no report');
      cacheHits = report.resumed;
      executionRecord = report.record;
      for (const stepId of order) {
        const step = byId.get(stepId)!;
        const def = registry[step.executorId]!;
        const produced: Record<string, ResearchArtifact> = {};
        for (const port of def.emits) {
          const raw = report.artifacts[`${stepId}:${port.id}`];
          if (!raw) return await tsFallback(`missing Rust output ${stepId}.${port.id}`);
          const artifact = hydrateArtifact(raw, stepId, step.pluginId, step.params ?? {}, [], '');
          if (!artifact) return await tsFallback(`invalid Rust output ${stepId}.${port.id}`);
          produced[port.id] = artifact;
        }
        stepOutputs[stepId] = produced;
        options.onProgress?.(order.indexOf(stepId) + 1, order.length);
      }
    } else {
      // Hybrid: Rust executes native kernels, TS executes the remaining ones.
      const incoming = new Map<string, { step: string; port: string }>();
      for (const edge of clean.edges) incoming.set(portKey(edge.to.step, edge.to.port), edge.from);
      const cache = new Map<string, Record<string, ResearchArtifact>>();
      for (let idx = 0; idx < order.length; idx += 1) {
        const stepId = order[idx]!;
        if (options.signal?.aborted) return await tsFallback('pipeline cancelled');
        const step = byId.get(stepId)!;
        const def = registry[step.executorId]!;
        const inputs: Record<string, ResearchArtifact> = {};
        for (const port of def.accepts) {
          const key = portKey(stepId, port.id);
          const from = incoming.get(key);
          const artifact = from ? stepOutputs[from.step]?.[from.port] : sources[key];
          if (artifact) inputs[port.id] = artifact;
        }
        const cacheKey = sha256Text(canonicalJSON({
          executor: step.executorId,
          params: step.params ?? {},
          inputs: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, artifactFingerprint(v)])),
        }));
        const cached = cache.get(cacheKey);
        if (cached) {
          cacheHits += 1;
          stepOutputs[stepId] = cached;
          options.onProgress?.(idx + 1, order.length);
          continue;
        }
        let produced: Record<string, ResearchArtifact>;
        if (nativeKinds.has(step.executorId)) {
          const inputsJson = Object.fromEntries(
            Object.entries(inputs).map(([port, artifact]) => [port, JSON.stringify(envelopeOf(artifact))]),
          );
          const out = executeKernelNative(step.executorId, step.params ?? {}, inputsJson);
          if (!out) return await tsFallback(`Rust kernel failed: ${step.executorId}`);
          produced = {};
          for (const port of def.emits) {
            const raw = out[port.id];
            if (typeof raw !== 'string') return await tsFallback(`Rust kernel missing port ${stepId}.${port.id}`);
            const artifact = hydrateArtifact(raw, stepId, step.pluginId, step.params ?? {}, Object.values(inputs).map((a) => a.id), '');
            if (!artifact) return await tsFallback(`invalid Rust output ${stepId}.${port.id}`);
            produced[port.id] = artifact;
          }
        } else {
          produced = await def.run({
            stepId,
            pluginId: step.pluginId,
            params: step.params ?? {},
            inputs,
            signal: options.signal,
            onProgress: (done, total) => options.onProgress?.(idx + done / Math.max(1, total), order.length),
          });
        }
        cache.set(cacheKey, produced);
        stepOutputs[stepId] = produced;
        options.onProgress?.(idx + 1, order.length);
      }
    }

    const outputs: Record<string, ResearchArtifact> = {};
    for (const [stepId, produced] of Object.entries(stepOutputs)) {
      for (const [port, artifact] of Object.entries(produced)) outputs[portKey(stepId, port)] = artifact;
    }
    const fingerprint = sha256Text(canonicalJSON({
      schema: 'ergalics.pipeline-fingerprint/1',
      spec: clean,
      sources: Object.keys(sources).sort().map((k) => [k, artifactFingerprint(sources[k]!)]),
      outputs: Object.keys(outputs).sort().map((k) => [k, artifactFingerprint(outputs[k]!)]),
    }));
    const backend: ComputeBackend = allNative ? (manifestHash ? 'wasm' : 'native') : 'wasm';
    recordExecution({
      at: Date.now(),
      kernel: clean.id,
      decision: { backend, precision: 'f64', refine_steps: 0, reason: allNative ? 'full-rust-dag' : 'hybrid-rust-kernels', fallback_reason: null },
      durationMs: Date.now() - started,
      ok: true,
      manifestHash,
    });
    return {
      ok: true,
      fingerprint,
      outputs,
      stepOutputs,
      failures: [],
      durationMs: Date.now() - started,
      backend,
      manifestHash,
      executionRecord,
      cacheHits,
    };
  } catch (err) {
    return await tsFallback(err instanceof Error ? err.message : String(err));
  }
}
