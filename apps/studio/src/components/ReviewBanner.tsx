// ==========================================================================
// Read-only review banner + annotations (v2.6 R3.2)
// ==========================================================================

import { useState } from 'react';
import { useT } from '@/i18n';
import { downloadBlob } from '@/core/download';
import { useReviewStore } from '@/stores/reviewStore';
import { replaySnapshot, type ReplayReport } from '@/core/package/replay';
import { createHostReplayExecutor } from '@/core/package/replayHost';

export function ReviewBanner() {
  const t = useT();
  const active = useReviewStore((s) => s.active);
  const manifest = useReviewStore((s) => s.manifest);
  const annotations = useReviewStore((s) => s.annotations);
  const add = useReviewStore((s) => s.add);
  const remove = useReviewStore((s) => s.remove);
  const close = useReviewStore((s) => s.close);
  const [kind, setKind] = useState<'cell' | 'figure'>('cell');
  const [target, setTarget] = useState('');
  const [text, setText] = useState('');
  const [report, setReport] = useState<ReplayReport | null>(null);

  if (!active) return null;

  return (
    <div className="review-banner" role="region" aria-label={t('review.banner')}>
      <div className="review-banner-head">
        <strong>{t('review.banner')}</strong>
        <span>{manifest?.project.name}</span>
        <span className="review-badge">{t('review.chain_ok')}</span>
        <button
          type="button"
          className="btn btn-sm"
          disabled={(manifest?.replay.length ?? 0) === 0}
          onClick={() => void replaySnapshot(manifest?.replay ?? [], createHostReplayExecutor()).then(setReport)}
        >
          {t('review.replay')}
        </button>
        <button type="button" className="btn btn-sm" onClick={close}>{t('review.close')}</button>
      </div>
      {report && (
        <p className="ai-plan-meta" role="status">
          {report.ok ? t('review.replay_ok', { n: report.steps.length }) : t('review.replay_failed', { n: report.mismatches })}
        </p>
      )}
      <div className="review-annotations">
        <span className="ai-plan-meta">{t('review.annotations')} ({annotations.length})</span>
        {annotations.map((note) => (
          <div key={note.id} className="review-note">
            <span className="ai-plan-kind">{note.target.kind}: {note.target.id}</span>
            <span>{note.text}</span>
            <button type="button" className="btn btn-sm" onClick={() => remove(note.id)}>×</button>
          </div>
        ))}
        <div className="review-note-form">
          <select value={kind} onChange={(e) => setKind(e.target.value as 'cell' | 'figure')}>
            <option value="cell">cell</option>
            <option value="figure">figure</option>
          </select>
          <input
            className="input"
            placeholder={t('review.target')}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          />
          <input
            className="input"
            placeholder={t('review.text')}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => {
              if (!text.trim()) return;
              add({
                id: `annotation-${Date.now().toString(36)}`,
                target: { kind, id: target.trim() || 'project' },
                author: 'reviewer',
                text: text.trim(),
                createdAt: new Date().toISOString(),
              });
              setText('');
            }}
          >
            {t('review.add')}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => downloadBlob(
              'annotations.json',
              `${JSON.stringify({ projectId: manifest?.project.id, annotations }, null, 2)}\n`,
              'application/json',
            )}
          >
            {t('review.export')}
          </button>
        </div>
      </div>
    </div>
  );
}
