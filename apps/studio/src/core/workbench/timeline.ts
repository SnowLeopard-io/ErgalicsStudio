// ==========================================================================
// Ergalics Studio — compute timeline model (pure)
//
// ResultRecords are already the single source of truth for every computation
// (FR-1). This module groups them into parent/child chains and derives the
// fingerprint state shown in the sidebar.
// ==========================================================================

import type { ResultRecord } from '@/core/result/types';

export type FingerprintState = 'ok' | 'stale' | 'unverified';

export interface TimelineEntry {
  record: ResultRecord;
  depth: number;
  /** True when the data hash matches the currently loaded dataset (or there
   *  is no active dataset in this project). Kept for two-state consumers. */
  verified: boolean;
  /** Three-way audit state: ok / stale / unverified (no fingerprint to check). */
  verifyState: FingerprintState;
  artifacts: string[];
  params: string;
}

export function timelineParams(params: Record<string, unknown>): string {
  // Null/undefined/empty parameters are defaults that were never overridden;
  // showing them only pads the line without carrying information.
  const entries = Object.entries(params ?? {}).filter(
    ([, value]) => value !== null && value !== undefined && value !== '',
  );
  if (entries.length === 0) return '';
  const rendered = entries.map(
    ([key, value]) =>
      `${key}=${typeof value === 'object' ? JSON.stringify(value) : String(value)}`,
  );
  const shown = rendered.slice(0, 4).join(' · ');
  return rendered.length > 4 ? `${shown} · +${rendered.length - 4}` : shown;
}

/**
 * Three-way audit state for a result's input fingerprint.
 *
 * - `unverified`: the record has no dataHash (e.g. an example/plugin run with
 *   no dataset loaded). There is nothing to compare — this must NOT be shown
 *   as "verified".
 * - `stale`: the record has a hash that disagrees with the current dataset, or
 *   a benchmark failed.
 * - `ok`: the hash matches the current dataset (or no dataset is loaded and
 *   the record carries its own hash).
 */
export function fingerprintState(
  record: ResultRecord,
  currentDataHash?: string,
): FingerprintState {
  const benchmarksOk = (record.benchmarks ?? []).every((b) => b.passed);
  if (!benchmarksOk) return 'stale';
  const recordHash = record.input.dataHash;
  if (!recordHash) return 'unverified';
  if (!currentDataHash) return 'ok';
  return recordHash === currentDataHash ? 'ok' : 'stale';
}

export function isFingerprintVerified(
  record: ResultRecord,
  currentDataHash?: string,
): boolean {
  // Kept for callers that only need a boolean. A record with no fingerprint
  // is not treated as verified here either, so the badge cannot mislead.
  return fingerprintState(record, currentDataHash) === 'ok';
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
      verifyState: fingerprintState(record, currentDataHash),
      artifacts: record.artifacts.map((a) => a.name),
      params: timelineParams(record.params),
    }));
}

/** Latest first, capped — used by the notification center's task links. */
export function recentResults(records: ResultRecord[], limit = 5): ResultRecord[] {
  return [...records].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}
