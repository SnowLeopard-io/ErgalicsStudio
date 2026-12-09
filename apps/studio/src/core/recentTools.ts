// ==========================================================================
// Ergalics Studio — recently used research tools (localStorage)
//
// Powers the "recent" group in the research sidebar. Cap is small:
// only the top 3 are shown, but we keep a few more so pruning never
// exposes gaps.
//
// The list is also an external store: `recordTool` publishes a new snapshot
// after every write, so a mounted sidebar updates immediately when a tool is
// opened. Reading localStorage inside a `useMemo` used to cache a stale list.
// ==========================================================================

const STORAGE_KEY = 'ergalics:recent-tools';
const MAX_RECENT = 8;

function readRecent(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

/** Snapshot is cached so `useSyncExternalStore` gets a stable reference. */
let snapshot: readonly string[] | null = null;
const listeners = new Set<() => void>();

export function getRecentSnapshot(): readonly string[] {
  snapshot ??= readRecent();
  return snapshot;
}

export function subscribeRecent(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(): void {
  snapshot = readRecent();
  for (const listener of listeners) listener();
}

export function getRecentTools(limit = MAX_RECENT): string[] {
  return getRecentSnapshot().slice(0, limit);
}

/** Move a tool to the front of the recency list (most-recent-first). */
export function recordTool(id: string): void {
  try {
    const next = [id, ...getRecentTools().filter((x) => x !== id)].slice(0, MAX_RECENT);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    publish();
  } catch {
    /* private mode — sidebar simply shows no recents */
  }
}

// A second tab opening a tool changes the same key; keep both views in sync.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY || event.key === null) publish();
  });
}
