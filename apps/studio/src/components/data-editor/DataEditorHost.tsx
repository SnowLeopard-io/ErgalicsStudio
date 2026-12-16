// ==========================================================================
// Ergalics Studio — Dual-Mode Online Data Editor Shell (Docked / Modal)
//
// Mounts the shared TabularDataEditor / TextDataEditor lazily (keeping `zod`
// and Monaco JSON workers out of the first-screen bundle):
//  - `DataEditorDock` renders inside CentralArea below ScienceOutputStrip as
//    a drag-resizable bottom drawer (default for plugin live-sync editing).
//  - `DataEditorModalHost` renders inside WorkbenchPage as a 980px floating
//    Modal (default when opened from the global Data modal, or when the user
//    clicks "Expand" from the dock).
// Switching between docked and modal preserves all unsaved draft edits.
// ==========================================================================

import { Button, Checkbox, IconButton } from '@ergalics/ui';
import { lazy, Suspense, useRef, type PointerEvent } from 'react';
import { t, useLocale } from '@/i18n';
import { Modal } from '@/components/Modal';
import { useDataEditorStore, type DataEditorSession } from '@/stores/dataEditorStore';

const LazyTabularDataEditor = lazy(() =>
  import('./TabularDataEditor').then((m) => ({ default: m.TabularDataEditor })),
);
const LazyTextDataEditor = lazy(() =>
  import('./TextDataEditor').then((m) => ({ default: m.TextDataEditor })),
);

function isTabularSession(session: DataEditorSession): boolean {
  if (session.schema) return session.schema.kind === 'tabular';
  const lower = session.fileName.toLowerCase();
  return (
    lower.endsWith('.csv') ||
    lower.endsWith('.tsv') ||
    lower.endsWith('.tab') ||
    lower.endsWith('.dat')
  );
}

function EditorBody({ session }: { session: DataEditorSession }) {
  useLocale();
  return (
    <Suspense
      fallback={
        <div className="pds-editor-loading">
          <span className="spinner" />
          <span>{t('dataEditor.loading_data_editor')}</span>
        </div>
      }
    >
      {isTabularSession(session) ? (
        <LazyTabularDataEditor session={session} />
      ) : (
        <LazyTextDataEditor session={session} />
      )}
    </Suspense>
  );
}

/** Docked bottom drawer mounted in CentralArea right below ScienceOutputStrip. */
export function DataEditorDock() {
  const { locale } = useLocale();
  const session = useDataEditorStore((s) => s.editorSession);
  const dockHeight = useDataEditorStore((s) => s.dockHeight);
  const setDockHeight = useDataEditorStore((s) => s.setDockHeight);
  const setEditorLayout = useDataEditorStore((s) => s.setEditorLayout);
  const setEditorLiveSync = useDataEditorStore((s) => s.setEditorLiveSync);
  const closeEditor = useDataEditorStore((s) => s.closeEditor);

  const dragStartRef = useRef<{ y: number; h: number } | null>(null);

  if (!session || session.layout !== 'docked') return null;

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = { y: e.clientY, h: dockHeight };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const dy = dragStartRef.current.y - e.clientY;
    setDockHeight(dragStartRef.current.h + dy);
  };
  const onPointerUp = () => {
    dragStartRef.current = null;
  };

  return (
    <section
      className="pds-dock"
      style={{ height: dockHeight }}
      aria-label={t('dataEditor.online_data_editor')}
    >
      <div
        className="pds-dock-resize"
        role="separator"
        aria-orientation="horizontal"
        title={t('dataEditor.drag_to_resize')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      />
      <div className="pds-dock-head">
        <div className="pds-dock-title">
          <span className="pds-card-dot" aria-hidden="true" />
          <strong>{t('dataEditor.data_editor')}</strong>
          <span className="pds-dock-file">{session.fileName}</span>
          {session.schema && (
            <span className="tag tag-muted">
              {session.schema.titleI18n?.[locale] ?? session.schema.title}
            </span>
          )}
        </div>
        <div className="pds-dock-controls">
          {session.pluginId && (
            <label className="pds-livesync-toggle" title={t('dataEditor.auto_refresh_canvas_300ms_after_valid')}>
              <Checkbox
                checked={session.liveSync}
                onChange={(e) => setEditorLiveSync(e.target.checked)}
              />
              <span>{t('dataEditor.live_sync')}</span>
            </label>
          )}
          <Button
            size="xs"
            title={t('dataEditor.expand_to_modal')}
            onClick={() => setEditorLayout('modal')}
          >
            ⤢ {t('dataEditor.expand')}
          </Button>
          <IconButton
            aria-label={t('dataEditor.close_editor')}
            onClick={closeEditor}
          >
            ×
          </IconButton>
        </div>
      </div>
      <div className="pds-dock-body">
        <EditorBody session={session} />
      </div>
    </section>
  );
}

/** Floating modal variant mounted in WorkbenchPage. */
export function DataEditorModalHost() {
  const { locale } = useLocale();
  const session = useDataEditorStore((s) => s.editorSession);
  const setEditorLayout = useDataEditorStore((s) => s.setEditorLayout);
  const setEditorLiveSync = useDataEditorStore((s) => s.setEditorLiveSync);
  const closeEditor = useDataEditorStore((s) => s.closeEditor);

  if (!session || session.layout !== 'modal') return null;

  return (
    <Modal
      open
      onClose={closeEditor}
      title={`${t('dataEditor.online_data_editor_2')} · ${session.fileName}`}
      width={980}
    >
      <div className="pds-modal-editor-wrap">
        <div className="pds-modal-editor-bar">
          <div className="pds-dock-title">
            {session.schema && (
              <span className="tag tag-muted">
                {session.schema.titleI18n?.[locale] ?? session.schema.title}
              </span>
            )}
          </div>
          <div className="pds-dock-controls">
            {session.pluginId && (
              <>
                <label className="pds-livesync-toggle">
                  <Checkbox
                    checked={session.liveSync}
                    onChange={(e) => setEditorLiveSync(e.target.checked)}
                  />
                  <span>{t('dataEditor.live_sync_2')}</span>
                </label>
                <Button
                  size="xs"
                  title={t('dataEditor.dock_below_canvas')}
                  onClick={() => setEditorLayout('docked')}
                >
                  ⤡ {t('dataEditor.dock_bottom')}
                </Button>
              </>
            )}
          </div>
        </div>
        <div className="pds-modal-editor-body">
          <EditorBody session={session} />
        </div>
      </div>
    </Modal>
  );
}
