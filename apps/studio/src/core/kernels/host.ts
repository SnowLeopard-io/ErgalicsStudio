// ==========================================================================
// Host wiring for KernelAdapter — the only place that reads host stores.
// Adapters themselves stay store-agnostic and reusable in tests/workers.
// ==========================================================================

import { createWorkbenchStudioApi } from '@/editor/runtime/workbench-host';
import { useProjectStore } from '@/stores/projectStore';
import { initKernelAdapters } from './index';

function projectFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const file of useProjectStore.getState().project?.data.files ?? []) {
    files[file.name] = file.content;
  }
  return files;
}

/** Register all adapters with live host hooks. Safe to call once at boot. */
export function initHostKernelAdapters(): void {
  initKernelAdapters({
    python: {
      getFiles: projectFiles,
      getParams: () => useProjectStore.getState().project?.state.parameters ?? {},
    },
    r: {
      getStudioApi: createWorkbenchStudioApi,
      getFiles: projectFiles,
      preferFull: true,
    },
  });
}
