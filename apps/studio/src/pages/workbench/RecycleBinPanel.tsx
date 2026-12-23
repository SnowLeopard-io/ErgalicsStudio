// ==========================================================================
// Ergalics Studio — per-project recycle bin sidebar
//
// Deleted files land here first. Restore returns them to their original path
// (or a suffixed path on conflict); purge permanently removes the stored
// bytes from the project's isolated trash root.
// ==========================================================================

import { Button } from '@ergalics/ui';
import { useCallback, useEffect, useState } from 'react';
import { useT } from '@/i18n';
import { getVfs } from '@/core/vfs';
import { vfsDirname } from '@/core/vfs/path';
import { useAppStore } from '@/stores/appStore';
import { getProjectRepoPath, useProjectStore } from '@/stores/projectStore';
import {
  emptyTrash,
  formatTrashSize,
  getTrashRoot,
  listTrash,
  purgeTrashItem,
  restoreTrashItem,
  type TrashItem,
} from '@/core/recycleBin';
import { TrashIcon } from '@/components/icons';

type ConfirmAction = { kind: 'empty' } | { kind: 'purge'; id: string } | null;

export function RecycleBinPanel() {
  const t = useT();
  const project = useProjectStore((s) => s.project);
  const fileOpsVersion = useAppStore((s) => s.fileOpsVersion);
  const notify = useAppStore((s) => s.notify);
  const bumpFileOps = useAppStore((s) => s.bumpFileOps);
  const [items, setItems] = useState<TrashItem[]>([]);
  const [confirm, setConfirm] = useState<ConfirmAction>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!project) { setItems([]); return; }
    try {
      setItems(await listTrash(getVfs(), getTrashRoot(project.id)));
    } catch {
      setItems([]);
    }
  }, [project]);

  useEffect(() => { void refresh(); }, [refresh, fileOpsVersion]);

  useEffect(() => {
    if (!confirm) return;
    const timer = window.setTimeout(() => setConfirm(null), 3000);
    return () => window.clearTimeout(timer);
  }, [confirm]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      setConfirm(null);
      await refresh();
    } catch (err) {
      notify('error', t('trash.op_failed', { message: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(false);
    }
  };

  const restore = (item: TrashItem) => {
    if (!project) return;
    void run(async () => {
      const target = await restoreTrashItem(
        getVfs(),
        getProjectRepoPath(project),
        getTrashRoot(project.id),
        item.id,
      );
      bumpFileOps();
      notify('success', t('trash.restored', { path: target }));
    });
  };

  const purge = (item: TrashItem) => {
    if (!project) return;
    if (confirm?.kind !== 'purge' || confirm.id !== item.id) {
      setConfirm({ kind: 'purge', id: item.id });
      return;
    }
    void run(async () => {
      await purgeTrashItem(getVfs(), getTrashRoot(project.id), item.id);
      notify('success', t('trash.purged', { path: item.name }));
    });
  };

  const clearAll = () => {
    if (!project) return;
    if (confirm?.kind !== 'empty') {
      setConfirm({ kind: 'empty' });
      return;
    }
    void run(async () => {
      await emptyTrash(getVfs(), getTrashRoot(project.id));
      notify('success', t('trash.emptied'));
    });
  };

  return (
    <div className="trash-panel">
      <div className="trash-head">
        <span className="trash-title">
          <TrashIcon size={14} />
          {t('trash.title')}
          {items.length > 0 && <span className="trash-count">{items.length}</span>}
        </span>
        <Button
          size="xs"
          variant={confirm?.kind === 'empty' ? 'danger' : 'default'}
          disabled={busy || items.length === 0}
          onClick={clearAll}
        >
          {t(confirm?.kind === 'empty' ? 'trash.clear_confirm' : 'trash.clear')}
        </Button>
      </div>

      {items.length === 0 ? (
        <div className="trash-empty">
          <TrashIcon size={24} />
          <strong>{t('trash.empty')}</strong>
          <span>{t('trash.empty_hint')}</span>
        </div>
      ) : (
        <ul className="trash-list">
          {items.map((item) => {
            const dir = vfsDirname(item.originPath);
            return (
              <li key={item.id} className="trash-item">
                <div className="trash-item-head">
                  <span className="trash-item-name" title={item.originPath}>
                    {item.name}
                    {item.isDir && <span className="trash-item-dir">/</span>}
                  </span>
                  <time className="trash-item-time" dateTime={new Date(item.deletedAt).toISOString()}>
                    {new Date(item.deletedAt).toLocaleDateString()}
                  </time>
                </div>
                <div className="trash-item-meta" title={item.originPath}>
                  <span>{dir || '/'}</span>
                  <span>{formatTrashSize(item.size)}</span>
                </div>
                <div className="trash-item-actions">
                  <Button size="xs" disabled={busy} onClick={() => restore(item)}>
                    {t('trash.restore')}
                  </Button>
                  <Button
                    size="xs"
                    variant={confirm?.kind === 'purge' && confirm.id === item.id ? 'danger' : 'ghost'}
                    disabled={busy}
                    onClick={() => purge(item)}
                  >
                    {t(confirm?.kind === 'purge' && confirm.id === item.id ? 'trash.purge_confirm' : 'trash.purge')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
