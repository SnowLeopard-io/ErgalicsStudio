// ==========================================================================
// Ergalics Studio — typed handoff queue (v2.8 R4.1)
//
// Replaces the original one-shot CSV slot with a per-project queue of typed
// artifacts. Payloads carry a symbolic reference (inline CSV, VFS path or
// result id) instead of forcing big data through the SPA router. The queue is
// persisted so an interrupted kernel or a reload does not lose an undelivered
// artifact.
// ==========================================================================

import { useProjectStore } from '@/stores/projectStore';
import type { ArtifactKind } from '@/core/capabilities/types';
import type { ResearchArtifact } from '@ergalics/plugin-sdk/types';

export interface LabHandoff {
  /** Display name used as the DataTable label (legacy consumers). */
  name: string;
  /** Tabular text (CSV with a header row) the suite can parseDataText(). */
  csv: string;
  /** Tool id this payload is intended for. */
  target?: string;
}

export interface ArtifactRef {
  kind: 'inline' | 'vfsPath' | 'resultId';
  value: string;
}

export interface HandoffPayload {
  id: string;
  kind: ArtifactKind;
  ref: ArtifactRef;
  name: string;
  producer: string;
  target?: string;
  createdAt: string;
  projectId: string;
  archived?: boolean;
  /**
   * The full research artifact, when the producer published one.
   *
   * `ref` stays the transport for the *data* (inline CSV, VFS path or result
   * id); this field carries the *semantics* — column roles, units, model
   * coefficients, parameters, seed and provenance — so a receiving tool can
   * act on the result instead of re-deriving what the columns mean.
   */
  artifact?: ResearchArtifact;
}

const STORAGE_KEY = 'ergalics:handoff-queue';

/** Fallback for test / non-browser runtimes without localStorage. */
let memoryQueue: HandoffPayload[] = [];

/** Normalized project key: an open project id or the sentinel for none. */
let lastProjectKey: string | undefined;
function projectKey(): string {
  const id = useProjectStore.getState().project?.id ?? 'no-project';
  // A project switch must never leave undelivered payloads from the old
  // project in the live queue (they may still exist in storage for recovery).
  if (lastProjectKey !== undefined && lastProjectKey !== id) {
    memoryQueue = memoryQueue.filter((entry) => entry.projectId === id);
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as HandoffPayload[];
      if (Array.isArray(stored)) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(stored.filter((e) => e.projectId === id)));
      }
    } catch { /* memory queue already pruned */ }
  }
  lastProjectKey = id;
  return id;
}

function readAll(): HandoffPayload[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is HandoffPayload =>
      Boolean(entry && typeof entry === 'object'
        && typeof (entry as HandoffPayload).id === 'string'
        && typeof (entry as HandoffPayload).projectId === 'string'));
  } catch {
    return [...memoryQueue];
  }
}

function writeAll(queue: HandoffPayload[]): void {
  memoryQueue = queue;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
  } catch {
    /* storage unavailable: the in-memory queue still works for this session */
  }
}

/** Queue for the open project only; a project switch never drains another
 *  project's deliveries. */
export function listHandoffs(includeArchived = false): HandoffPayload[] {
  const projectId = projectKey();
  return readAll().filter((entry) =>
    entry.projectId === projectId && (includeArchived || !entry.archived));
}

/** Stage a typed artifact. Large products should use a VFS path or result id. */
export function stageHandoff(input: Omit<HandoffPayload, 'id' | 'createdAt' | 'projectId'>): HandoffPayload {
  const payload: HandoffPayload = {
    ...input,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    projectId: projectKey(),
  };
  writeAll([...readAll(), payload]);
  return payload;
}

/** Stage raw CSV text (backwards-compatible convenience wrapper). */
export function stageLabHandoff(payload: LabHandoff): void {
  stageHandoff({
    kind: 'csv',
    name: payload.name,
    producer: 'source',
    ...(payload.target ? { target: payload.target } : {}),
    ref: { kind: 'inline', value: payload.csv },
  });
}

/**
 * Stage a research artifact for a target tool.
 *
 * The artifact keeps its semantics (column roles, units, parameters, seed
 * and provenance); the CSV transport is derived from it so legacy consumers
 * that only understand inline CSV still work unchanged.
 */
export function stageArtifactHandoff(
  artifact: ResearchArtifact,
  target: string,
  csv?: string,
): HandoffPayload {
  return stageHandoff({
    kind: artifact.kind,
    name: artifact.title?.en ?? artifact.provenance.producerId,
    producer: artifact.provenance.producerId,
    target,
    ref: { kind: 'inline', value: csv ?? '' },
    artifact,
  });
}

/** Consume the first payload addressed to `target` (or any untargeted one). */
export function takeHandoff(target?: string): HandoffPayload | null {
  const queue = readAll();
  const projectId = projectKey();
  const index = queue.findIndex((entry) =>
    !entry.archived
    && entry.projectId === projectId
    && (target ? entry.target === target || entry.target === undefined : true));
  if (index < 0) return null;
  const [payload] = queue.splice(index, 1);
  writeAll(queue);
  return payload ?? null;
}

/** Legacy consumer used by Model Lab / Uncertainty / Signal Lab. */
export function takeLabHandoff(): LabHandoff | null {
  const payload = takeHandoff();
  if (!payload || payload.kind !== 'csv' || payload.ref.kind !== 'inline') return null;
  return {
    name: payload.name,
    csv: payload.ref.value,
    ...(payload.target ? { target: payload.target } : {}),
  };
}

/**
 * A handoff ready to be consumed, with the semantic column roles resolved.
 *
 * `csv` is the transport; `roles` is the meaning. A tool that knows the
 * roles can pick the right response and predictor columns without guessing
 * from column order.
 */
export interface ReceivedHandoff {
  name: string;
  csv: string;
  target?: string;
  producer: string;
  artifact?: ResearchArtifact;
  /** Column name → semantic role, from the artifact when present. */
  roles: Record<string, string>;
}

/**
 * Consume a handoff addressed to `target` (or any untargeted one) and expose
 * its semantic roles. Returns null when nothing is queued or the payload has
 * no inline CSV transport.
 */
export function takeArtifactHandoff(target?: string): ReceivedHandoff | null {
  const payload = takeHandoff(target);  if (!payload) return null;
  const table = payload.artifact?.payload.kind === 'table'
    ? payload.artifact.payload.data
    : undefined;
  const roles: Record<string, string> = {};
  for (const column of table?.columns ?? []) roles[column.name] = column.role;
  return {
    name: payload.name,
    csv: payload.ref.kind === 'inline' ? payload.ref.value : '',
    ...(payload.target ? { target: payload.target } : {}),
    producer: payload.producer,
    ...(payload.artifact ? { artifact: payload.artifact } : {}),
    roles,
  };
}

/** Deliver a payload to a specific capability. */
export function sendTo(payload: HandoffPayload, target: string): HandoffPayload {
  return stageHandoff({
    kind: payload.kind,
    ref: payload.ref,
    name: payload.name,
    producer: payload.producer,
    target,
    ...(payload.artifact ? { artifact: payload.artifact } : {}),
  });
}

export function archiveHandoff(id: string): void {
  writeAll(readAll().map((entry) => entry.id === id ? { ...entry, archived: true } : entry));
}

export function deleteHandoff(id: string): void {
  writeAll(readAll().filter((entry) => entry.id !== id));
}

export function clearHandoffs(): void {
  writeAll(readAll().filter((entry) => entry.projectId !== projectKey()));
}
