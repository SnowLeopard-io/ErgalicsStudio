// ==========================================================================
// R3.2 — keep Monaco's cross-file symbol index in sync with the workspace.
// ==========================================================================

import { useEffect } from 'react';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore, getProjectRepoPath } from '@/stores/projectStore';
import { getVfs } from '@/core/vfs';
import { indexWorkspaceSymbols } from '@/core/workbench/indexWorkspaceSymbols';
import { ensureSymbolProviders, setWorkspaceSymbolIndex } from '@/core/monaco/symbolProviders';

export function useWorkspaceSymbols(): void {
  const projectId = useProjectStore((s) => s.project?.id ?? null);
  const fileOpsVersion = useAppStore((s) => s.fileOpsVersion);

  useEffect(() => {
    ensureSymbolProviders();
    const project = useProjectStore.getState().project;
    if (!project) {
      setWorkspaceSymbolIndex({ byName: new Map(), symbols: [] });
      return;
    }
    let alive = true;
    void indexWorkspaceSymbols(getVfs(), getProjectRepoPath(project)).then((index) => {
      if (alive) setWorkspaceSymbolIndex(index);
    });
    return () => {
      alive = false;
    };
  }, [projectId, fileOpsVersion]);
}
