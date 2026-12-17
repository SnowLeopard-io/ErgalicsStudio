// ==========================================================================
// handoffFileOpen — open the file a handoff just imported.
//
// A handoff used to end with "the CSV exists somewhere in the project". For
// example-data sources in particular there was no previously selected file,
// so the receiving suite showed an empty picker. This module carries the
// imported file name to the destination's shared DataFilePickField, which
// invokes the suite's own load handler — every suite keeps its state model,
// and no per-suite handoff parser is needed.
// ==========================================================================

import { createContext, useContext, useEffect, useRef } from 'react';
import { emit, on } from '@ergalics/plugin-sdk';
import { useAppStore } from '@/stores/appStore';

const OPEN_EVENT = 'host:handoff:open-file';
/** A request older than this is stale (user navigated away / reloaded). */
const MAX_AGE_MS = 30_000;

interface OpenRequest {
  name: string;
  target: string;
  at: number;
}

let pending: OpenRequest | null = null;

/** Remember the imported file for the destination suite. */
export function requestOpenFile(name: string, target: string): void {
  pending = { name, target, at: Date.now() };
  emit(OPEN_EVENT, pending);
}

/** Test helper: forget any queued open request. */
export function clearPendingOpenFile(): void {
  pending = null;
}

/** Provided by ToolShell so each picker knows which suite owns it. */
export const HandoffToolContext = createContext<string | null>(null);

function currentTool(): string | null {
  const tab = useAppStore.getState().activeTab;
  return tab?.startsWith('tool:') ? tab.slice(5) : null;
}

/**
 * Call from a data-file picker. On mount it consumes a pending request for
 * the embedded suite; while mounted it also reacts to a fresh handoff sent
 * from an already-open suite. The ToolShell id is authoritative — inactive
 * suite tabs may stay mounted and must never steal another tool's file.
 */
export function useAutoOpenHandoffFile(onChoose: (name: string) => void): void {
  const owner = useContext(HandoffToolContext);
  const choose = useRef(onChoose);
  choose.current = onChoose;
  useEffect(() => {
    const apply = (request: OpenRequest) => {
      const tool = owner ?? currentTool();
      // Never let a picker on another suite steal the handoff. A standalone
      // suite page has no embedded tab, so it accepts a fresh request.
      if (tool && tool !== request.target) return;
      if (Date.now() - request.at > MAX_AGE_MS) {
        pending = null;
        return;
      }
      if (pending?.at === request.at) pending = null;
      choose.current(request.name);
    };
    if (pending) apply(pending);
    return on<OpenRequest>(OPEN_EVENT, apply).unsubscribe;
  }, [owner]);
}
