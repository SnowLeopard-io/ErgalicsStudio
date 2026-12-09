// ==========================================================================
// Editor breadcrumb cursor (VS Code style)
//
// The breadcrumb lives above the editor tabs' content but outside each Monaco
// instance, so the active editor reports its cursor here. Only the focused
// editor writes (see `activePath`): split panes and background tabs can move
// their cursor without hijacking the breadcrumb. Cleared when the active tab
// changes to a non-editor surface.
// ==========================================================================

import { create } from 'zustand';

interface BreadcrumbState {
  /** File path currently owning the breadcrumb, or null when no editor is active. */
  activePath: string | null;
  /** 1-based cursor line in that file. */
  line: number;
  setCursor: (path: string, line: number) => void;
  clear: () => void;
}

export const useBreadcrumbStore = create<BreadcrumbState>((set) => ({
  activePath: null,
  line: 1,
  setCursor: (path, line) =>
    set((s) => (s.activePath === path && s.line === line ? s : { activePath: path, line })),
  clear: () => set({ activePath: null, line: 1 }),
}));
