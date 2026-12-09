// ==========================================================================
// Result-record lineage (v2.8 R6)
//
// Turns the immutable ResultRecord chain (parentResultId) into the same
// LineageGraph the file/run view uses. Broken links are marked `failed` so
// the UI can show where an audited computation lost its parent.
// ==========================================================================

import type { ResultRecord } from '@/core/result/types';
import type { LineageEdge, LineageGraph, LineageNode } from './graph';

export interface ResultLineageOptions {
  /** Centre of a local view; omitted builds the full project graph. */
  centerId?: string;
  /** Upstream/downstream depth around the centre (1–5). */
  depth?: number;
  /** Earliest creation time (ISO string) for time-brush filtering. */
  since?: string;
}

function connectedIds(
  records: readonly ResultRecord[],
  centerId: string,
  depth: number,
): Set<string> {
  const byId = new Map(records.map((record) => [record.resultId, record]));
  const children = new Map<string, string[]>();
  for (const record of records) {
    if (!record.parentResultId) continue;
    children.set(record.parentResultId, [...(children.get(record.parentResultId) ?? []), record.resultId]);
  }
  const seen = new Set<string>([centerId]);
  let frontier = [centerId];
  for (let level = 0; level < depth; level += 1) {
    const next: string[] = [];
    for (const id of frontier) {
      const parent = byId.get(id)?.parentResultId;
      if (parent && byId.has(parent) && !seen.has(parent)) { seen.add(parent); next.push(parent); }
      for (const child of children.get(id) ?? []) {
        if (!seen.has(child)) { seen.add(child); next.push(child); }
      }
    }
    if (next.length === 0) break;
    frontier = next;
  }
  return seen;
}

/** Build a lineage graph from result records and their parent chain. */
export function buildResultLineage(
  records: readonly ResultRecord[],
  options: ResultLineageOptions = {},
): LineageGraph {
  const since = options.since ? Date.parse(options.since) : undefined;
  const filtered = records.filter((record) =>
    since === undefined || Date.parse(record.createdAt) >= since);
  const ids = options.centerId
    ? connectedIds(filtered, options.centerId, Math.min(5, Math.max(1, options.depth ?? 2)))
    : new Set(filtered.map((record) => record.resultId));

  const nodes: LineageNode[] = [];
  const edges: LineageEdge[] = [];
  const present = new Set(filtered.map((record) => record.resultId));
  for (const record of filtered) {
    if (!ids.has(record.resultId)) continue;
    const broken = Boolean(record.parentResultId && !present.has(record.parentResultId));
    nodes.push({
      id: `result:${record.resultId}`,
      kind: 'run',
      label: `${record.pluginId} · ${record.resultId.slice(0, 8)}`,
      createdAt: Date.parse(record.createdAt) || 0,
      failed: broken,
    });
    if (record.parentResultId && ids.has(record.parentResultId)) {
      edges.push({
        from: `result:${record.parentResultId}`,
        to: `result:${record.resultId}`,
      });
    }
  }
  return { nodes, edges };
}

/** Replay plan: records of one branch in parent-before-child order. */
export function replayBranch(
  records: readonly ResultRecord[],
  centerId: string,
): ResultRecord[] {
  const ids = connectedIds(records, centerId, 5);
  const selected = records.filter((record) => ids.has(record.resultId));
  const byId = new Map(selected.map((record) => [record.resultId, record]));
  const visited = new Set<string>();
  const ordered: ResultRecord[] = [];
  const visit = (record: ResultRecord) => {
    if (visited.has(record.resultId)) return;
    visited.add(record.resultId);
    const parent = record.parentResultId ? byId.get(record.parentResultId) : undefined;
    if (parent) visit(parent);
    ordered.push(record);
  };
  for (const record of selected) visit(record);
  return ordered;
}

/** Result ids whose parent link no longer resolves. */
export function brokenResultLinks(records: readonly ResultRecord[]): string[] {
  const present = new Set(records.map((record) => record.resultId));
  return records
    .filter((record) => record.parentResultId && !present.has(record.parentResultId))
    .map((record) => record.resultId);
}
