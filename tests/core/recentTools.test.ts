// Recents now back a mounted sidebar via useSyncExternalStore: a write must
// publish a fresh snapshot and notify subscribers, otherwise the list stays
// stale until the user switches views.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const STORAGE_KEY = 'ergalics:recent-tools';

function makeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  } as unknown as Storage;
}

type RecentModule = typeof import('@/core/recentTools');
let recent: RecentModule;

describe('recent tools external store', () => {
  beforeEach(async () => {
    vi.stubGlobal('localStorage', makeStorage());
    // Minimal window stand-in for the cross-module change broadcast.
    vi.stubGlobal('window', new EventTarget());
    // A fresh module instance per test keeps the cached snapshot isolated.
    vi.resetModules();
    recent = await import('@/core/recentTools');
  });

  it('publishes a new snapshot and notifies subscribers after recordTool', () => {
    const listener = vi.fn();
    const unsubscribe = recent.subscribeRecent(listener);

    recent.recordTool('model-lab');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(recent.getRecentSnapshot()).toEqual(['model-lab']);
    expect(recent.getRecentTools(3)).toEqual(['model-lab']);

    recent.recordTool('profiler');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(recent.getRecentTools(3)).toEqual(['profiler', 'model-lab']);

    // Reopening an existing tool moves it to the front without duplicating.
    recent.recordTool('model-lab');
    expect(recent.getRecentTools(3)).toEqual(['model-lab', 'profiler']);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toEqual(['model-lab', 'profiler']);

    unsubscribe();
    recent.recordTool('sql');
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('returns a stable snapshot reference until the next write', () => {
    const first = recent.getRecentSnapshot();
    expect(recent.getRecentSnapshot()).toBe(first);
    recent.recordTool('figures');
    expect(recent.getRecentSnapshot()).not.toBe(first);
  });

  it('self-heals the snapshot when storage changed without a local publish', () => {
    expect(recent.getRecentSnapshot()).toEqual([]);
    // Simulates a hot-replaced module writing through its own closed-over store.
    localStorage.setItem(STORAGE_KEY, JSON.stringify(['inference']));
    expect(recent.getRecentSnapshot()).toEqual(['inference']);
  });

  it('notifies subscribers when a different module instance records a tool', async () => {
    const listener = vi.fn();
    const unsubscribe = recent.subscribeRecent(listener);

    vi.resetModules();
    const reloaded = await import('@/core/recentTools');
    reloaded.recordTool('bayes');

    expect(listener).toHaveBeenCalledTimes(1);
    expect(recent.getRecentSnapshot()).toEqual(['bayes']);

    unsubscribe();
    reloaded.recordTool('sql');
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
