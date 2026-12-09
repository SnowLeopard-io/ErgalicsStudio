// ==========================================================================
// Ergalics Studio — compute timeline sidebar (R2.3)
//
// Reads ResultRecords (never plugin internals) and shows one chain of
// computations per project with time, plugin, parameters, artifacts and the
// audit-chain fingerprint state. Clicking an artifact opens it in the editor.
// ==========================================================================

import { useMemo } from 'react';
import { useT } from '@/i18n';
import { useResultStore, getCurrentDataHash } from '@/stores/resultStore';
import { useAppStore } from '@/stores/appStore';
import { buildTimeline } from '@/core/workbench/timeline';
import { openProjectFile } from '@/core/workspace/open-file';

export function TimelinePanel() {
  const t = useT();
  const records = useResultStore((s) => s.records);
  const entries = useMemo(() => buildTimeline(records, getCurrentDataHash()), [records]);

  return (
    <div className="v27-timeline">
      {entries.length === 0 ? (
        <div className="v27-timeline-empty">{t('timeline.empty')}</div>
      ) : (
        entries.map((entry) => (
          <article
            key={entry.record.resultId}
            className="v27-timeline-item"
            style={{ marginLeft: Math.min(entry.depth, 4) * 10 }}
          >
            <div className="v27-timeline-item-head">
              <strong>{entry.record.pluginId}</strong>
              <time dateTime={entry.record.createdAt}>
                {new Date(entry.record.createdAt).toLocaleString()}
              </time>
            </div>
            <div className="v27-timeline-meta">
              <span className={entry.verified ? 'timeline-verified' : 'timeline-unverified'}>
                {entry.verified ? t('timeline.verified') : t('timeline.unverified')}
              </span>
              {entry.params && (
                <>
                  {' · '}
                  {t('timeline.params')}: {entry.params}
                </>
              )}
            </div>
            {entry.artifacts.length > 0 && (
              <div className="v27-timeline-artifacts">
                {entry.artifacts.map((name) => (
                  <button
                    key={name}
                    type="button"
                    className="v27-timeline-chip"
                    title={t('timeline.open_artifact')}
                    onClick={() => {
                      void openProjectFile(name).catch(() => undefined);
                      useAppStore.getState().notify('info', t('timeline.open_artifact'));
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
          </article>
        ))
      )}
    </div>
  );
}
