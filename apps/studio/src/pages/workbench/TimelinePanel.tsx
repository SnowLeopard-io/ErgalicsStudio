// ==========================================================================
// Ergalics Studio — compute timeline sidebar (R2.3)
//
// Reads ResultRecords (never plugin internals) and shows one chain of
// computations per project with time, plugin, parameters, artifacts and the
// audit-chain fingerprint state. Clicking an artifact opens it in the editor.
// ==========================================================================

import { Button } from '@ergalics/ui';
import { useMemo } from 'react';
import { td, useT } from '@/i18n';
import { useResultStore, getCurrentDataHash } from '@/stores/resultStore';
import { useAppStore } from '@/stores/appStore';
import { buildTimeline, type FingerprintState } from '@/core/workbench/timeline';
import { openProjectFile } from '@/core/workspace/open-file';

const STATE_KEY: Record<FingerprintState, 'timeline.verified' | 'timeline.stale' | 'timeline.unverified'> = {
  ok: 'timeline.verified',
  stale: 'timeline.stale',
  unverified: 'timeline.unverified',
};

export function TimelinePanel() {
  const t = useT();
  const records = useResultStore((s) => s.records);
  const entries = useMemo(() => buildTimeline(records, getCurrentDataHash()), [records]);

  // No wrapper scroll container here: .sidebar already owns overflow-y, so
  // the panel renders straight into it like FileExplorer / SearchPanel do.
  if (entries.length === 0) {
    return <div className="timeline-empty">{t('timeline.empty')}</div>;
  }

  return (
    <ul className="timeline-list">
      {entries.map((entry) => (
        <li
          key={entry.record.resultId}
          className="timeline-item"
          style={{ marginLeft: Math.min(entry.depth, 4) * 10 }}
        >
          <div className="timeline-item-head">
            <strong className="timeline-plugin">{entry.record.pluginId}</strong>
            <time className="timeline-time" dateTime={entry.record.createdAt}>
              {new Date(entry.record.createdAt).toLocaleString()}
            </time>
          </div>
          <div className="timeline-meta">
            <span className={`timeline-state is-${entry.verifyState}`}>
              {td(STATE_KEY[entry.verifyState])}
            </span>
            {entry.params && (
              <span className="timeline-params" title={entry.params}>
                {entry.params}
              </span>
            )}
          </div>
          {entry.artifacts.length > 0 && (
            <div className="timeline-artifacts">
              {entry.artifacts.map((name) => (
                <Button unstyled
                  key={name}
                  className="timeline-chip"
                  title={t('timeline.open_artifact')}
                  onClick={() => {
                    void openProjectFile(name).catch(() => undefined);
                    useAppStore.getState().notify('info', t('timeline.open_artifact'));
                  }}
                >
                  {name}
                </Button>
              ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
