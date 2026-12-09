// ==========================================================================
// Keybinding store (R4.1) — persisted chords + transient action registry.
// ==========================================================================

import { create } from 'zustand';
import {
  DEFAULT_KEYBINDINGS,
  KEYBINDINGS_STORAGE_KEY,
  parseKeybindings,
  type KeybindingMap,
} from '@/core/keybindings';

export interface CommandAction {
  label: string;
  run: () => void;
}

interface KeybindingsStore {
  bindings: KeybindingMap;
  /** Commands registered by the palette for binding/dispatch. */
  actions: Record<string, CommandAction>;
  /** Capture dialog target; `null` when closed. */
  capture: { commandId: string; label: string } | null;
  setBinding: (commandId: string, chord: string) => void;
  resetBindings: () => void;
  importBindings: (raw: unknown) => void;
  exportBindings: () => string;
  registerAction: (commandId: string, action: CommandAction) => void;
  requestCapture: (commandId: string, label: string) => void;
  closeCapture: () => void;
}

function load(): KeybindingMap {
  try {
    const raw = localStorage.getItem(KEYBINDINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_KEYBINDINGS };
    const imported = parseKeybindings(JSON.parse(raw));
    return { ...DEFAULT_KEYBINDINGS, ...imported };
  } catch {
    return { ...DEFAULT_KEYBINDINGS };
  }
}

function persist(bindings: KeybindingMap): void {
  try {
    localStorage.setItem(KEYBINDINGS_STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    /* private mode / quota — bindings still work for this session */
  }
}

export const useKeybindingsStore = create<KeybindingsStore>((set, get) => ({
  bindings: load(),
  actions: {},
  capture: null,

  setBinding: (commandId, chord) => {
    const next = { ...get().bindings, [commandId]: chord };
    persist(next);
    set({ bindings: next });
  },
  resetBindings: () => {
    const next = { ...DEFAULT_KEYBINDINGS };
    persist(next);
    set({ bindings: next });
  },
  importBindings: (raw) => {
    const next = { ...DEFAULT_KEYBINDINGS, ...parseKeybindings(raw) };
    persist(next);
    set({ bindings: next });
  },
  exportBindings: () => JSON.stringify(get().bindings, null, 2),
  registerAction: (commandId, action) => {
    const current = get().actions[commandId];
    if (current?.label === action.label && current.run === action.run) return;
    set((s) => ({ actions: { ...s.actions, [commandId]: action } }));
  },
  requestCapture: (commandId, label) => set({ capture: { commandId, label } }),
  closeCapture: () => set({ capture: null }),
}));
