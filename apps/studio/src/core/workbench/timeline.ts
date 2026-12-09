// ==========================================================================
// Ergalics Studio — compute timeline model (pure)
//
// ResultRecords are already the single source of truth for every computation
// (FR-1). This module groups them into parent/child chains and derives the
// fingerprint state shown in the sidebar.
// ==========================================================================

import type { ResultRecord } from '@/core/result/types';

export interface TimelineEntry {
  record: ResultRecord;
  depth: number;
  /** True when the data hash matches the currently loaded dataset (or there
   *  is no active dataset in this project). */
  verified: boolean;
  artifacts: string[];
  params: string;
}

export function timelineParams(params: Record<string, unknown>): string {
  const entries = Object.entries(params ?? {});
  if (entries.length === 0) return '';
  return entries
    .slice(0, 4)
    .map(([key, value]) => `${key}=${typeof value === 'object' ? JSON.stringify(value) : String(value)}`)
    .join(' · ');
}

export function isFingerprintVerified(
  record: ResultRecord,
  currentDataHash?: string,
): boolean {
  const benchmarksOk = (record.benchmarks ?? []).every((b) => b.passed);
  const hashOk = !currentDataHash || !record.input.dataHash || record.input.dataHash === currentDataHash;
  return benchmarksOk && hashOk;
}

/** Order records oldest-first and attach depth from their parent chain. */
export function buildTimeline(
  records: ResultRecord[],
  currentDataHash?: string,
): TimelineEntry[] {
  const byId = new Map(records.map((r) => [r.resultId, r]));
  const depthCache = new Map<string, number>();
  const depthOf = (record: ResultRecord): number => {
    const cached = depthCache.get(record.resultId);
    if (cached !== undefined) return cached;
    let depth = 0;
    let parent = record.parentResultId ? byId.get(record.parentResultId) : undefined;
    const seen = new Set([record.resultId]);
    while (parent && !seen.has(parent.resultId)) {
      seen.add(parent.resultId);
      depth += 1;
      parent = parent.parentResultId ? byId.get(parent.parentResultId) : undefined;
    }
    depthCache.set(record.resultId, depth);
    return depth;
  };
  return [...records]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((record) => ({
      record,
      depth: depthOf(record),
      verified: isFingerprintVerified(record, currentDataHash),
      artifacts: record.artifacts.map((a) => a.name),
      params: timelineParams(record.params),
    }));
}

/** Latest first, capped — used by the notification center's task links. */
export function recentResults(records: ResultRecord[], limit = 5): ResultRecord[] {
  return [...records].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}
