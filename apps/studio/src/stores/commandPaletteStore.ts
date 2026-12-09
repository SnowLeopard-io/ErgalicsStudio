// Global command center store. Kept separate so any surface — top-bar
// search trigger, keyboard shortcut, future affordances — can open it without
// prop drilling. The trigger morphs into the query input while open, so the
// query/composing/active state lives here (shared between the trigger and
// the anchored results panel).
import { create } from 'zustand';

interface CommandPaletteStore {
  open: boolean;
  /** Uncommitted IME composition in flight (query matches nothing yet). */
  composing: boolean;
  query: string;
  /** Highlighted row index in the results list. */
  active: number;
  toggle: () => void;
  setOpen: (open: boolean) => void;
  setQuery: (query: string) => void;
  setComposing: (composing: boolean) => void;
  setActive: (active: number | ((prev: number) => number)) => void;
  /** Reset transient input state (called when the dropdown closes/opens). */
  reset: () => void;
}

export const useCommandPaletteStore = create<CommandPaletteStore>((set, get) => ({
  open: false,
  composing: false,
  query: '',
  active: 0,
  toggle: () => {
    const open = !get().open;
    set({ open, query: '', composing: false, active: 0 });
  },
  setOpen: (open) => {
    if (get().open === open) return;
    set(open ? { open, query: '', composing: false, active: 0 } : { open });
  },
  setQuery: (query) => set({ query }),
  setComposing: (composing) => set({ composing }),
  setActive: (active) =>
    set((s) => ({ active: typeof active === 'function' ? active(s.active) : active })),
  reset: () => set({ query: '', composing: false, active: 0 }),
}));
