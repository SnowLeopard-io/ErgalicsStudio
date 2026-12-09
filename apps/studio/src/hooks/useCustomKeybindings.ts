// ==========================================================================
// R4.1 — dispatch user-defined chords to the actions registered by the
// command palette. Non-modifier chords (e.g. `?`) stay with their native
// handlers so they are never fired twice.
// ==========================================================================

import { useEffect } from 'react';
import { DEFAULT_KEYBINDINGS, eventMatchesChord } from '@/core/keybindings';
import { useKeybindingsStore } from '@/stores/keybindingsStore';

export function useCustomKeybindings(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const store = useKeybindingsStore.getState();
      if (store.capture) return; // the capture dialog owns all keys
      const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
      if (!hasModifier && event.key !== '?') return;
      for (const [commandId, chord] of Object.entries(store.bindings)) {
        if (!eventMatchesChord(event, chord)) continue;
        // Default chords keep their native handlers (Monaco Ctrl+S, palette
        // Ctrl+K, help ?). Only user-modified chords are dispatched here.
        if (chord === DEFAULT_KEYBINDINGS[commandId]) continue;
        const action = store.actions[commandId];
        if (!action) continue;
        event.preventDefault();
        event.stopPropagation();
        action.run();
        return;
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}
