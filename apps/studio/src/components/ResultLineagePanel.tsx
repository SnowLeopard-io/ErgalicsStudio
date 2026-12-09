// ==========================================================================
// Result-record lineage view (v2.8 R6): local depth, time brush, replay,
// SVG export and keyboard roaming.
// ==========================================================================

import { useMemo, useRef, useState } from 'react';
import { LineageCanvas } from './LineageCanvas';
import { buildResultLineage, replayBranch } from '@/core/lineage/resultGraph';
import { useResultStore } from '@/stores/resultStore';
import { useAppStore } from '@/stores/appStore';
import { useT } from '@/i18n';

export function ResultLineagePanel() {
  const t = useT();
  const records = useResultStore((s) => s.records);
  const notify = useAppStore((s) => s.notify);
  const [depth, setDepth] = useState(2);
  const [since, setSince] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const graph = useMemo(
    () => buildResultLineage(records, { depth, ...(since ? { since } : {}) }),
    [records, depth, since],
  );

  const exportSvg = () => {
    const svg = canvasRef.current?.querySelector('svg');
    if (!svg) return;
    const url = URL.createObjectURL(new Blob([
      new XMLSerializer().serializeToString(svg),
    ], { type: 'image/svg+xml' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'ergalics-computation-flow.svg';
    link.click();
    URL.revokeObjectURL(url);
  };

  const replay = () => {
    if (!selected) return;
    const recordId = selected.replace(/^result:/, '');
    const plan = replayBranch(records, recordId);
    notify('info', t('lineage.replay_plan', { count: plan.length }));
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (graph.nodes.length === 0) return;
    const index = graph.nodes.findIndex((node) => node.id === selected);
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      setSelected(graph.nodes[Math.min(index + 1, graph.nodes.length - 1)]?.id ?? null);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      setSelected(graph.nodes[Math.max(index - 1, 0)]?.id ?? null);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      setDepth((value) => Math.min(5, value + 1));
    } else if (event.key.toLowerCase() === 'r') {
      event.preventDefault();
      replay();
    }
  };

  return (
    <section className="card" aria-label={t('lineage.result_flow')}>
      <header className="ind-card-head">
        <strong>{t('lineage.result_flow')}</strong>
        <span>
          <label>
            {t('lineage.depth')}
            <input
              type="range"
              min={1}
              max={5}
              value={depth}
              onChange={(event) => setDepth(Number(event.target.value))}
            />
          </label>
          <label>
            {t('lineage.since')}
            <input type="date" value={since} onChange={(event) => setSince(event.target.value)} />
          </label>
          <button type="button" className="btn btn-sm" onClick={replay} disabled={!selected}>
            {t('lineage.replay')}
          </button>
          <button type="button" className="btn btn-sm" onClick={exportSvg}>
            SVG
          </button>
        </span>
      </header>
      <div ref={canvasRef} tabIndex={0} onKeyDown={onKeyDown}>
        <LineageCanvas graph={graph} selectedId={selected} onNodeClick={setSelected} />
      </div>
      <p role="status" aria-live="polite">
        {selected ? t('lineage.selected', { id: selected }) : t('lineage.empty')}
      </p>
    </section>
  );
}
