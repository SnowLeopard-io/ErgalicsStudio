// ==========================================================================
// Ergalics Studio — cross-plugin pipeline contracts
//
// Pure-data, JSON-serializable pipeline specification. Executors are looked up
// by `executorId` in a registry at run time, so a PipelineSpec can be saved,
// reloaded and re-run without embedding functions. Compatibility builds on the
// existing ResearchArtifact / ArtifactKind / column-role contract.
// ==========================================================================

import type {
  ArtifactColumnRole,
  ArtifactKind,
  ResearchArtifact,
} from '@ergalics/plugin-sdk/types';

export type PipelinePrimitive = string | number | boolean;

/** Port contract declared by a pipeline executor. */
export interface PipelinePortContract {
  id: string;
  kind: ArtifactKind;
  /** Column roles required on a table artifact (checked with checkArtifactCompatibility). */
  requiredRoles?: ArtifactColumnRole[];
  minRows?: number;
  /** Declared physical unit; carried as metadata for UI hints and validation. */
  unit?: string;
  /** Input ports without an incoming edge must be supplied via `sources` unless false. */
  required?: boolean;
}

export interface PipelineStepSpec {
  id: string;
  /** Producing/consuming plugin id, recorded in artifact provenance. */
  pluginId: string;
  /** Key in the PipelineRegistry. */
  executorId: string;
  params?: Record<string, PipelinePrimitive>;
}

export interface PipelineEndpoint {
  step: string;
  port: string;
}

export interface PipelineEdge {
  from: PipelineEndpoint;
  to: PipelineEndpoint;
}

/** Serializable, storable pipeline definition. */
export interface PipelineSpec {
  id: string;
  name?: string;
  steps: PipelineStepSpec[];
  edges: PipelineEdge[];
  version?: number;
}

export interface PipelineStepContext {
  readonly stepId: string;
  readonly pluginId: string;
  readonly params: Readonly<Record<string, PipelinePrimitive>>;
  /** Bound input artifacts keyed by input port id. */
  readonly inputs: Readonly<Record<string, ResearchArtifact>>;
  readonly signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

/** Executor definition registered under a stable `executorId`. */
export interface PipelineExecutorDefinition {
  accepts: PipelinePortContract[];
  emits: PipelinePortContract[];
  /** Returns one ResearchArtifact per declared output port. */
  run(ctx: PipelineStepContext):
    | Promise<Record<string, ResearchArtifact>>
    | Record<string, ResearchArtifact>;
}

export type PipelineRegistry = Readonly<Record<string, PipelineExecutorDefinition>>;

export type PipelineFailurePhase =
  | 'spec'
  | 'cycle'
  | 'missing-input'
  | 'contract'
  | 'execution'
  | 'output';

/** Failure always identifies the step and, when relevant, the port. */
export interface PipelineFailure {
  stepId: string;
  port?: string;
  phase: PipelineFailurePhase;
  message: string;
  reasons?: Array<{ en: string; zh: string }>;
}

export interface PipelineRunResult {
  ok: boolean;
  /** SHA-256 over canonical spec + source/output artifact fingerprints. */
  fingerprint: string;
  /** All emitted artifacts keyed as `${stepId}.${port}`. */
  outputs: Record<string, ResearchArtifact>;
  stepOutputs: Record<string, Record<string, ResearchArtifact>>;
  failures: PipelineFailure[];
  durationMs: number;
}

export interface PipelineSweep {
  stepId: string;
  param: string;
  values: PipelinePrimitive[];
}

export interface PipelineSweepPoint {
  value: PipelinePrimitive;
  ok: boolean;
  fingerprint: string;
  outputs: Record<string, ResearchArtifact>;
  failures: PipelineFailure[];
}
