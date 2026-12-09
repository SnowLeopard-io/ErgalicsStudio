// ==========================================================================
// Ergalics Studio — recently used research tools (localStorage)
//
// Powers the "recent" group in the research sidebar. Cap is small:
// only the top 3 are shown, but we keep a few more so pruning never
// exposes gaps.
//
// The list is an external store so a mounted sidebar updates immediately.
// Two safeguards keep it correct across Vite HMR and separate tabs:
//   1. getRecentSnapshot() re-reads localStorage whenever the raw string
//      changed, instead of trusting a module-local snapshot forever.
//   2. recordTool() also broadcasts a window event, so subscribers from an
//      older (hot-replaced) module instance are notified as well.
// ==========================================================================

const STORAGE_KEY = 'ergalics:recent-tools';
const CHANGE_EVENT = 'ergalics:recent-tools-changed';
const MAX_RECENT = 8;

type RecentListener = () => void;

function readRaw(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? '[]';
  } catch {
    return '[]';
  }
}

function parseRaw(raw: string): readonly string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

/** Cached raw string is the source of truth for snapshot identity: React's
 *  `useSyncExternalStore` needs a stable reference until data really changes. */
let cachedRaw: string | null = null;
let snapshot: readonly string[] = [];
const listeners = new Set<RecentListener>();

function syncFromStorage(): boolean {
  const raw = readRaw();
  if (raw === cachedRaw) return false;
  cachedRaw = raw;
  snapshot = parseRaw(raw);
  return true;
}

export function getRecentSnapshot(): readonly string[] {
  syncFromStorage();
  return snapshot;
}

function notify(): void {
  for (const listener of listeners) listener();
}

function publish(): void {
  syncFromStorage();
  // Subscribers listen on the same bus, so a single write notifies every
  // module instance exactly once (no duplicate render from local + bus).
  // In non-browser contexts there is no bus — fall back to local listeners.
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } else {
    notify();
  }
}

export function subscribeRecent(listener: RecentListener): () => void {
  listeners.add(listener);
  let onExternalWrite: RecentListener | undefined;
  if (typeof window !== 'undefined') {
    onExternalWrite = () => {
      syncFromStorage();
      listener();
    };
    window.addEventListener(CHANGE_EVENT, onExternalWrite);
  }
  return () => {
    listeners.delete(listener);
    if (onExternalWrite && typeof window !== 'undefined') {
      window.removeEventListener(CHANGE_EVENT, onExternalWrite);
    }
  };
}

export function getRecentTools(limit = MAX_RECENT): string[] {
  return getRecentSnapshot().slice(0, limit);
}

/** Move a tool to the front of the recency list (most-recent-first). */
export function recordTool(id: string): void {
  try {
    const next = [id, ...getRecentTools().filter((x) => x !== id)].slice(0, MAX_RECENT);
    const raw = JSON.stringify(next);
    localStorage.setItem(STORAGE_KEY, raw);
    cachedRaw = raw;
    snapshot = next;
    publish();
  } catch {
    /* private mode — sidebar simply shows no recents */
  }
}

// A second tab opening a tool changes the same key; keep both views in sync.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event: Event) => {
    const key = (event as StorageEvent).key;
    if (key === STORAGE_KEY || key === null) {
      if (syncFromStorage()) notify();
    }
  });
}
