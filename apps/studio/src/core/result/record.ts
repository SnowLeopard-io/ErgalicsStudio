// ==========================================================================
// ResultRecord construction and comparison (FR-1 / FR-3)
//
// Records are written once and never mutated. Publishing twice always
// mints a new resultId, so an old number can never be silently overwritten
// by a new run.
// ==========================================================================

import { canonicalize } from './canonical';
import { calculateFingerprint, isSha256Fingerprint } from './auditChain';
import type {
  ResultArtifact,
  ResultBenchmark,
  ResultComparisonRow,
  ResultEnvironment,
  ResultMetric,
  ResultRecord,
  ResultSource,
} from './types';

let registeredAppVersion = __APP_VERSION__;

/**
 * Session index for resolving parent fingerprints while minting a child.
 * Imported/projects records are indexed by `adoptResultFingerprint`; the map
 * is a convenience for creation only — verification never depends on it.
 */
const knownFingerprints = new Map<string, string>();

export function adoptResultFingerprint(record: ResultRecord): void {
  const fingerprint = isSha256Fingerprint(record.fingerprint)
    ? record.fingerprint
    : calculateFingerprint(record);
  knownFingerprints.set(record.resultId, fingerprint);
}

export function forgetResultFingerprint(resultId: string): void {
  knownFingerprints.delete(resultId);
}

/** Set once at boot from the app manifest so records carry the real version. */
export function setAppVersion(version: string): void {
  if (version.trim()) registeredAppVersion = version;
}

export function getAppVersion(): string {
  return registeredAppVersion;
}

function newResultId(): string {
  const cryptoRef = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (typeof cryptoRef?.randomUUID === 'function') return cryptoRef.randomUUID();
  // Exotic runtimes: keep the shape valid; real browsers always use UUID v4.
  return `rr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as object)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

export interface CreateResultRecordArgs {
  pluginId: string;
  pluginVersion?: string;
  kernelVersion?: string;
  dataHash?: string;
  sources?: ResultSource[];
  params?: Record<string, unknown>;
  seed?: number;
  environment?: Partial<ResultEnvironment>;
  metrics?: ResultMetric[];
  artifacts?: ResultArtifact[];
  parentResultId?: string;
  /** v2.5: SHA-256 of the parent; falls back to the session index. */
  parentFingerprint?: string;
  /** Convenience for callers that hold the parent record object. */
  parentRecord?: ResultRecord;
  /** v2.4 compatibility marker; never generated for new records. */
  legacyFingerprint?: string;
  benchmarks?: ResultBenchmark[];
  runId?: string;
  resultId?: string;
  createdAt?: string;
}

function defaultEnvironment(overrides: Partial<ResultEnvironment> = {}): ResultEnvironment {
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  return {
    appVersion: overrides.appVersion ?? registeredAppVersion,
    locale: overrides.locale ?? (nav?.language ?? 'zh-CN'),
    backend: overrides.backend ?? 'cpu',
    ...(overrides.userAgentFingerprint !== undefined
      ? { userAgentFingerprint: overrides.userAgentFingerprint }
      : {}),
  };
}

/** Build a frozen ResultRecord. Every call produces a distinct resultId. */
export function createResultRecord(args: CreateResultRecordArgs): ResultRecord {
  const parentId = args.parentResultId ?? args.parentRecord?.resultId;
  const parentFingerprint =
    args.parentFingerprint ??
    (args.parentRecord ? isSha256Fingerprint(args.parentRecord.fingerprint)
      ? args.parentRecord.fingerprint
      : calculateFingerprint(args.parentRecord)
      : undefined) ??
    (parentId ? knownFingerprints.get(parentId) : undefined);

  const draft: ResultRecord = {
    resultId: args.resultId ?? newResultId(),
    createdAt: args.createdAt ?? new Date().toISOString(),
    pluginId: args.pluginId,
    pluginVersion: args.pluginVersion ?? 'unknown',
    ...(args.kernelVersion ? { kernelVersion: args.kernelVersion } : {}),
    input: {
      dataHash: args.dataHash ?? '',
      sources: args.sources ?? [],
    },
    params: canonicalize(args.params ?? {}) as Record<string, unknown>,
    ...(args.seed !== undefined ? { seed: args.seed } : {}),
    environment: defaultEnvironment(args.environment),
    metrics: args.metrics ?? [],
    artifacts: args.artifacts ?? [],
    ...(parentId ? { parentResultId: parentId } : {}),
    ...(parentFingerprint ? { parentFingerprint } : {}),
    ...(args.legacyFingerprint ? { legacyFingerprint: args.legacyFingerprint } : {}),
    ...(args.benchmarks ? { benchmarks: args.benchmarks } : {}),
    ...(args.runId ? { runId: args.runId } : {}),
  };
  const frozen = deepFreeze({ ...draft, fingerprint: calculateFingerprint(draft) });
  adoptResultFingerprint(frozen);
  return frozen;
}

/**
 * A compatibility record for projects saved before `results` existed.
 * It carries no fabricated numbers — only the fact that the project predates
 * provenance capture, so the UI can say so instead of showing an empty list.
 */
export function createLegacyResult(projectId: string): ResultRecord {
  return createResultRecord({
    pluginId: 'legacy.project',
    pluginVersion: 'pre-provenance',
    params: { projectId },
    metrics: [{
      key: 'legacy',
      label: 'Legacy project (no provenance captured)',
      value: 'legacy',
      display: 'legacy',
      severity: 'warn',
      hint: 'This project was saved before trusted computation units were introduced.',
    }],
  });
}

function comparable(v: string | number | undefined): string {
  if (typeof v === 'number') return Number.isFinite(v) ? String(Number(v.toPrecision(12))) : 'NaN';
  return v ?? '';
}

/** Side-by-side metric comparison for "reproduce this result" (FR-3). */
export function compareResults(original: ResultRecord, reproduced: ResultRecord): ResultComparisonRow[] {
  const byKey = new Map(reproduced.metrics.map((m) => [m.key, m]));
  return original.metrics.map((m) => {
    const other = byKey.get(m.key);
    const a = comparable(m.display ?? m.value);
    const b = comparable(other ? (other.display ?? other.value) : undefined);
    return {
      key: m.key,
      label: m.label,
      original: a,
      reproduced: b,
      matched: !!other && a === b,
    };
  });
}

/** v2.5 SHA-256 fingerprint used for snapshot equality and audit chains. */
export function recordFingerprint(record: ResultRecord): string {
  return calculateFingerprint(record);
}
