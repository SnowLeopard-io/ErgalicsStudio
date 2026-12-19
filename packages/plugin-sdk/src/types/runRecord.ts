// ==========================================================================
// Experiment tracking — run record model (pure TS, data layer)
//
// A RunRecord is the durable snapshot of one execution (Flow pipeline run,
// Block program run, Code run, or Notebook cell execution). Records live in
// the IndexedDB `runs` store (NOT inside the `.clproj`) so project files stay
// small; they are keyed by projectId and cleaned up when the project is
// deleted. Content hashing reuses the repro kernel's FNV-1a `hashString`.
// ==========================================================================

/** Which workbench surface produced the run. */
export type RunSource = 'flow' | 'block' | 'code' | 'notebook' | 'sweep' | 'model' | 'uncertainty' | 'sql' | 'inference' | 'analysis' | 'industrial' | 'wet';

/**
 * Bench (wet-lab) context for a run executed outside the browser.
 *
 * Kept beside params rather than inside it: params is the input snapshot that
 * diffRuns compares, and bench metadata changes between two otherwise identical
 * computational runs — embedding it there would report a params change, the same
 * reason build lives separately.
 */
export interface WetRunDetails {
  /** Protocol and version followed, e.g. ELISA-01@v3. */
  protocol?: string;
  /** Who performed the bench work. */
  operator?: string;
  /** Sample ids consumed. */
  sampleIds?: string[];
  /** Instrument that produced the readings. */
  instrumentId?: string;
  /** Bench start (epoch ms). */
  startedAt?: number;
  /** Bench end (epoch ms); durationMs is the derived span. */
  endedAt?: number;
  /** Free-form bench notes. */
  note?: string;
}

/**
 * Incremental-build breakdown attached to a run (Flow mode). Kept separate
 * from `params` on purpose: `params` is the *input* snapshot, so embedding
 * per-run cache counters and durations there made `diffRuns` report "params
 * changed" for two identical runs.
 */
export interface RunBuildStats {
  total: number;
  computed: number;
  cached: number;
  blocked: number;
  failed: number;
  durationMs: number;
  planHash: string;
  environment: string;
  /** Digest of the exported build attestation (provenance, optional). */
  attestationDigest?: string;
  /** Cached / (cached + computed), 0 when nothing ran. */
  cacheHitRate: number;
}

export interface RunRecord {
  id: string;
  projectId: string;
  source: RunSource;
  /** Optional human label (defaults to `${source} run`). */
  label?: string;
  /** Parameter snapshot at run time (JSON-serializable values only). */
  params: Record<string, unknown>;
  /** Project file ids consumed by the run (lineage edges file → run). */
  inputFileIds: string[];
  /** Fingerprint of the input data (FNV-1a via repro.hashString). */
  inputsHash?: string;
  /** Fingerprint of the primary output payload. */
  outputsHash?: string;
  /** Artifact ids produced by the run, e.g. figure sheet ids (run → figure). */
  outputFileIds: string[];
  /** When the run is a Sweep Studio sub-run, the parent sweep plan id. */
  parentSweepId?: string;
  /** Scalar metrics extracted from the run (loss, p-value, R², …). */
  metrics: Record<string, number>;
  /** Optional unit per metric (R2.3), carried into charts and report exports. */
  metricUnits?: Record<string, string>;
  /** Reproducibility seed (null when the run is not seeded). */
  seed: number | null;
  /** True when the run ended in an error — failed runs are kept on purpose
   *  (they are part of the experiment's history) but flagged. */
  failed?: boolean;
  /** Incremental-build breakdown (Flow runs only). */
  build?: RunBuildStats;
  /** Bench context for wet-lab runs (source === 'wet'); absent otherwise. */
  wet?: WetRunDetails;
  createdAt: number;
  durationMs: number;
}

export interface CreateRunRecordArgs {
  projectId: string;
  source: RunSource;
  label?: string;
  params?: Record<string, unknown>;
  inputFileIds?: string[];
  inputsHash?: string;
  outputsHash?: string;
  outputFileIds?: string[];
  parentSweepId?: string;
  metrics?: Record<string, number>;
  metricUnits?: Record<string, string>;
  seed?: number | null;
  failed?: boolean;
  build?: RunBuildStats;
  /** Bench context, only for wet-lab runs. */
  wet?: WetRunDetails;
  durationMs?: number;
  createdAt?: number;
}

/** Build a durable run record, filling identity/timestamps. */
export function createRunRecord(args: CreateRunRecordArgs): RunRecord {
  return {
    id: crypto.randomUUID(),
    projectId: args.projectId,
    source: args.source,
    label: args.label ?? `${args.source} run`,
    params: args.params ?? {},
    inputFileIds: args.inputFileIds ?? [],
    inputsHash: args.inputsHash,
    outputsHash: args.outputsHash,
    outputFileIds: args.outputFileIds ?? [],
    parentSweepId: args.parentSweepId,
    metrics: args.metrics ?? {},
    ...(args.metricUnits ? { metricUnits: args.metricUnits } : {}),
    seed: args.seed ?? null,
    failed: args.failed ?? false,
    ...(args.build ? { build: args.build } : {}),
    ...(args.wet ? { wet: args.wet } : {}),
    createdAt: args.createdAt ?? Date.now(),
    durationMs: args.durationMs ?? 0,
  };
}
