// ==========================================================================
// Ergalics Studio — /studio/:toolId
//
// Single route for all research tools. The registry resolves the lazy page
// component; this wrapper provides the Suspense skeleton, one-time project
// restore for deep links/bookmarks, and the EmptyProject gate for
// project-bound tools (UI design guide §2).
// ==========================================================================

import { Button } from '@ergalics/ui';
import { Suspense, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ToolShell, ToolSkeleton } from '@/components/ToolShell';
import { EmptyProject, EmptyState } from '@/components/EmptyState';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { useProjectStore, getLastOpenedProjectId } from '@/stores/projectStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useT } from '@/i18n';
import { getTool } from '@/pages/research/toolRegistry';
import { StatusBar } from '@/pages/workbench/StatusBar';
import { ArrowLeftIcon } from '@/components/icons';

export default function StudioToolPage() {
  const { toolId } = useParams<{ toolId: string }>();
  const t = useT();
  const navigate = useNavigate();
  const toolDef = getTool(toolId);
  const project = useProjectStore((s) => s.project);

  // Deep link / cold start: the workbench normally restores the most recent
  // project; do the same here (once), but never auto-create an empty one —
  // project-bound tools show EmptyProject with explicit create/open actions.
  const [restoring, setRestoring] = useState(() => !useProjectStore.getState().project);
  useEffect(() => {
    if (useProjectStore.getState().project) {
      setRestoring(false);
      return;
    }
    // General setting: skip cold-start restore; project-bound tools fall back
    // to EmptyProject with explicit create/open actions.
    if (!useSettingsStore.getState().restoreLastProject) {
      setRestoring(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const store = useProjectStore.getState();
        await store.loadRecent();
        const recent = useProjectStore.getState().recent;
        if (cancelled || useProjectStore.getState().project) return;
        // Same semantics as the workbench restore: last *opened* project
        // first (updatedAt ordering is not "last opened"), then recent[0].
        const lastId = getLastOpenedProjectId();
        const target = (lastId && recent.find((p) => p.id === lastId)) || recent[0] || null;
        if (target) await useProjectStore.getState().openProject(target.id);
      } catch {
        /* EmptyProject below is the fallback surface. */
      } finally {
        if (!cancelled) setRestoring(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!toolDef) {
    return (
      <div className="tool-shell">
        <header className="tool-topbar">
          <div className="tool-topbar-main">
            <Button size="sm" className="tool-back" onClick={() => navigate('/')}>
              <ArrowLeftIcon size={14} /> {t('figure.back')}
            </Button>
          </div>
        </header>
        <main className="tool-body">
          <div className="tool-content">
            <EmptyState title={t('launcher.unknown_title')} description={t('launcher.unknown_desc')} />
          </div>
        </main>
        <StatusBar />
      </div>
    );
  }

  const Page = toolDef.component;

  if (toolDef.requireProject && restoring) {
    return <ToolSkeleton toolId={toolId} />;
  }

  return (
    <Suspense fallback={<ToolSkeleton toolId={toolId} />}>
      {toolDef.requireProject && !project ? (
        <ToolShell toolId={toolDef.id}>
          <EmptyProject />
        </ToolShell>
      ) : (
        <ErrorBoundary key={toolId}>
          <Page />
        </ErrorBoundary>
      )}
    </Suspense>
  );
}
