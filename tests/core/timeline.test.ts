import { describe, expect, it } from 'vitest';
import type { ResultRecord } from '@/core/result/types';
import { buildTimeline, isFingerprintVerified, timelineParams } from '@/core/workbench/timeline';

function record(id: string, createdAt: string, parent?: string, hash = 'h1'): ResultRecord {
  return {
    resultId: id,
    createdAt,
    pluginId: 'demo',
    pluginVersion: '1.0',
    input: { dataHash: hash, sources: [] },
    params: { alpha: 1, mode: 'fast' },
    environment: { appVersion: '2.7', locale: 'zh', backend: 'cpu' },
    metrics: [],
    artifacts: [{ kind: 'json', name: `${id}.json`, hash: 'a' }],
    parentResultId: parent,
  };
}

describe('compute timeline', () => {
  it('orders records chronologically and computes parent-chain depth', () => {
    const entries = buildTimeline([
      record('c', '2026-01-03T00:00:00Z', 'b'),
      record('a', '2026-01-01T00:00:00Z'),
      record('b', '2026-01-02T00:00:00Z', 'a'),
    ]);
    expect(entries.map((e) => e.record.resultId)).toEqual(['a', 'b', 'c']);
    expect(entries.map((e) => e.depth)).toEqual([0, 1, 2]);
    expect(entries[0]!.artifacts).toEqual(['a.json']);
  });

  it('detects a stale fingerprint against the current dataset', () => {
    const stale = record('x', '2026-01-01T00:00:00Z', undefined, 'old');
    expect(isFingerprintVerified(stale, 'old')).toBe(true);
    expect(isFingerprintVerified(stale, 'new')).toBe(false);
    expect(isFingerprintVerified(stale)).toBe(true);
    const failed = { ...stale, benchmarks: [{ id: 'b1', passed: false, detail: 'x' }] };
    expect(isFingerprintVerified(failed, 'old')).toBe(false);
  });

  it('formats a compact parameter preview', () => {
    expect(timelineParams({ alpha: 1, mode: 'fast' })).toBe('alpha=1 · mode=fast');
    expect(timelineParams({})).toBe('');
  });
});
