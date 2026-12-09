// ==========================================================================
// Ergalics Studio — status-bar task center
//
// One place to see long work that would otherwise only flash a toast:
// plugin computes, FEA solves, chunked data ingestion and registered exports.
// Running domain tasks expose cancel; registered tasks may also offer retry.
// ==========================================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { usePluginStore } from '@/stores/pluginStore';
import { useEngineeringStore } from '@/stores/engineeringStore';
import { useChunkStore } from '@/stores/chunkStore';
import { useTaskStore, type BackgroundTask } from '@/stores/taskStore';
import { useActivityStore } from '@/stores/activityStore';
import { CloseIcon } from '@/components/icons';

interface LiveTask {
  id: string;
  label: string;
  detail?: string;
  progress?: number;
  cancel?: () => void;
}

export function TaskCenter() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const computingId = usePluginStore((s) => s.computingId);
  const canCancelActive = usePluginStore((s) => s.canCancelActive);
  const registry = usePluginStore((s) => s.registry);
  const solving = useEngineeringStore((s) => s.solving);
  const solveProgress = useEngineeringStore((s) => s.solveProgress);
  const cancelSolve = useEngineeringStore((s) => s.cancelSolve);
  const ingest = useChunkStore((s) => s.state);
  const cancelIngest = useChunkStore((s) => s.cancel);
  const tasks = useTaskStore((s) => s.tasks);
  const activities = useActivityStore((s) => s.activities);
  const removeTask = useTaskStore((s) => s.removeTask);
  const clearFinished = useTaskStore((s) => s.clearFinished);

  const pluginName = useMemo(
    () => registry.find((e) => e.id === computingId)?.name ?? computingId ?? '',
    [registry, computingId],
  );

  const live = useMemo<LiveTask[]>(() => {
    const list: LiveTask[] = [];
    if (computingId) {
      list.push({
        id: 'plugin-compute',
        label: t('ux.tasks.plugin_compute', { name: pluginName }),
        ...(canCancelActive
          ? {
              cancel: () => {
                usePluginStore.getState().cancelActiveTask();
              },
            }
          : {}),
      });
    }
    if (solving) {
      list.push({
        id: 'fea-solve',
        label: t('ux.tasks.solve'),
        ...(solveProgress
          ? {
              detail: t('ux.tasks.solve_progress', {
                iteration: solveProgress.iteration,
                residual: solveProgress.relativeResidual.toExponential(2),
              }),
            }
          : {}),
        cancel: cancelSolve,
      });
    }
    if (ingest?.running) {
      list.push({
        id: 'chunk-ingest',
        label: t('ux.tasks.ingest', { name: ingest.fileName }),
        detail: t('ux.tasks.rows', { count: ingest.totalRows }),
        cancel: cancelIngest,
      });
    }
    // v2.8 R5: code/panel capability calls share one activity stream.
    for (const activity of activities) {
      if (activity.status !== 'running' && activity.status !== 'queued') continue;
      if (list.some((item) => item.id === activity.id || item.id === 'fea-solve')) continue;
      list.push({
        id: activity.id,
        label: activity.label,
        detail: activity.progress?.detail
          ? `${activity.source} · ${activity.progress.detail}`
          : activity.source,
      });
    }
    return list;
  }, [computingId, pluginName, canCancelActive, solving, solveProgress, cancelSolve, ingest, cancelIngest, activities, t]);

  const running = live.length + tasks.filter((x) => x.status === 'running').length;
  const finished = tasks.filter((x) => x.status !== 'running');

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const renderTask = (task: BackgroundTask) => (
    <li key={task.id} className={`task-item task-${task.status}`}>
      <div className="task-item-head">
        <span className="task-item-label">{task.label}</span>
        <button
          type="button"
          className="task-item-dismiss"
          aria-label={t('common.close')}
          title={t('common.close')}
          onClick={() => removeTask(task.id)}
        >
          <CloseIcon size={11} />
        </button>
      </div>
      {task.progress !== undefined && (
        <span className="task-progress-track" aria-hidden="true">
          <span className="task-progress-bar" style={{ width: `${Math.round(task.progress * 100)}%` }} />
        </span>
      )}
      {task.detail && <span className="task-item-detail">{task.detail}</span>}
      <div className="task-item-actions">
        {task.cancel && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              task.cancel?.();
              removeTask(task.id);
            }}
          >
            {t('ux.tasks.cancel')}
          </button>
        )}
        {task.status === 'error' && task.retry && (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => {
              removeTask(task.id);
              task.retry?.();
            }}
          >
            {t('ux.tasks.retry')}
          </button>
        )}
        {task.status === 'error' && task.detail && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void navigator.clipboard?.writeText(`${task.label}\n${task.detail ?? ''}`)}
          >
            {t('ux.tasks.copy')}
          </button>
        )}
      </div>
    </li>
  );

  return (
    <div className="task-center" ref={wrapRef}>
      <button
        type="button"
        className={`statusbar-btn task-chip${running > 0 ? ' is-running' : ''}`}
        aria-label={t('ux.tasks.title')}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {t('ux.tasks.title')}
        {running > 0 && <span className="task-chip-count">{running}</span>}
      </button>

      {open && (
        <div className="task-popover" role="dialog" aria-label={t('ux.tasks.title')}>
          <div className="task-popover-head">
            <span className="statusbar-popover-title">{t('ux.tasks.title')}</span>
            {finished.length > 0 && (
              <button type="button" className="btn btn-sm" onClick={clearFinished}>
                {t('ux.tasks.clear')}
              </button>
            )}
          </div>

          {live.length === 0 && tasks.length === 0 && (
            <p className="task-empty">{t('ux.tasks.empty')}</p>
          )}

          {live.length > 0 && (
            <ul className="task-list">
              {live.map((item) => (
                <li key={item.id} className="task-item task-running">
                  <div className="task-item-head">
                    <span className="task-item-label">{item.label}</span>
                  </div>
                  {item.progress !== undefined && (
                    <span className="task-progress-track" aria-hidden="true">
                      <span className="task-progress-bar" style={{ width: `${Math.round(item.progress * 100)}%` }} />
                    </span>
                  )}
                  {item.detail && <span className="task-item-detail">{item.detail}</span>}
                  {item.cancel && (
                    <div className="task-item-actions">
                      <button type="button" className="btn btn-sm" onClick={item.cancel}>
                        {t('ux.tasks.cancel')}
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          {tasks.length > 0 && <ul className="task-list">{tasks.map(renderTask)}</ul>}
        </div>
      )}
    </div>
  );
}
