import { describe, expect, it } from 'vitest';
import type { ResultRecord } from '@/core/result/types';
import {
  buildTimeline,
  fingerprintState,
  isFingerprintVerified,
  timelineParams,
} from '@/core/workbench/timeline';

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

  it('classifies fingerprint state into three distinct states', () => {
    const withHash = record('x', '2026-01-01T00:00:00Z', undefined, 'h1');
    const noHash = record('y', '2026-01-01T00:00:00Z', undefined, '');
    expect(fingerprintState(withHash, 'h1')).toBe('ok');
    expect(fingerprintState(withHash, 'h2')).toBe('stale');
    // No fingerprint to compare against — must not read as "verified".
    expect(fingerprintState(noHash, 'h1')).toBe('unverified');
    expect(fingerprintState(noHash)).toBe('unverified');
    expect(isFingerprintVerified(noHash)).toBe(false);
    const failed = { ...withHash, benchmarks: [{ id: 'b1', passed: false, detail: 'x' }] };
    expect(fingerprintState(failed, 'h1')).toBe('stale');
  });

  it('exposes the three-way state on timeline entries', () => {
    const entries = buildTimeline(
      [record('x', '2026-01-01T00:00:00Z', undefined, 'h1'),
       record('y', '2026-01-02T00:00:00Z', undefined, '')],
      'h1',
    );
    expect(entries.map((e) => e.verifyState)).toEqual(['ok', 'unverified']);
  });

  it('formats a compact parameter preview without null defaults', () => {
    expect(timelineParams({ alpha: 1, mode: 'fast' })).toBe('alpha=1 · mode=fast');
    expect(timelineParams({ alpha: 1, unused: null, alsoUnused: undefined, blank: '' }))
      .toBe('alpha=1');
    expect(timelineParams({})).toBe('');
    expect(timelineParams({ a: 1, b: 2, c: 3, d: 4, e: 5 }))
      .toBe('a=1 · b=2 · c=3 · d=4 · +1');
  });
});
