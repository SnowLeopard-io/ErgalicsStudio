// ==========================================================================
// Read-only review session (v2.6 R3.2)
// ==========================================================================

import { create } from 'zustand';
import type { ErgAnnotation, ErgManifest } from '@/core/package/ergalicsFile';

interface ReviewStore {
  active: boolean;
  manifest: ErgManifest | null;
  annotations: ErgAnnotation[];
  open: (manifest: ErgManifest) => void;
  close: () => void;
  add: (annotation: ErgAnnotation) => void;
  remove: (id: string) => void;
}

export const useReviewStore = create<ReviewStore>((set) => ({
  active: false,
  manifest: null,
  annotations: [],
  open: (manifest) => set({
    active: true,
    manifest,
    annotations: [...(manifest.annotations ?? [])],
  }),
  close: () => set({ active: false, manifest: null, annotations: [] }),
  add: (annotation) => set((s) => ({ annotations: [...s.annotations, annotation] })),
  remove: (id) => set((s) => ({ annotations: s.annotations.filter((a) => a.id !== id) })),
}));
