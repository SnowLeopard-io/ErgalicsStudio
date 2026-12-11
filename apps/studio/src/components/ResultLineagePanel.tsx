// ==========================================================================
// Result-record lineage view (v2.8 R6): local depth, time brush, replay,
// SVG export and keyboard roaming.
// ==========================================================================

import { useMemo, useRef, useState } from 'react';
import { LineageCanvas } from './LineageCanvas';
import { DatePicker } from './DatePicker';
import { ExportArtifacts } from './ExportArtifacts';
import { buildResultLineage, replayBranch } from '@/core/lineage/resultGraph';
import { lineageExportBackground, standaloneLineageSvg } from '@/core/lineage/svg-export';
import { useResultStore } from '@/stores/resultStore';
import { useAppStore } from '@/stores/appStore';
import { useT } from '@/i18n';

export function ResultLineagePanel() {
  const t = useT();
  const records = useResultStore((s) => s.records);
  const notify = useAppStore((s) => s.notify);
  const [depth, setDepth] = useState(3);
  const [since, setSince] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  // A record with a parent/child chain makes a useful focused view; a lone
  // newest record would leave the canvas almost empty, so fall back to the
  // whole-project graph when nothing is linked.
  const latestLinkedId = useMemo(() => {
    const ids = new Set(records.map((record) => record.resultId));
    const linked = new Set<string>();
    for (const record of records) {
      if (record.parentResultId && ids.has(record.parentResultId)) {
        linked.add(record.resultId);
        linked.add(record.parentResultId);
      }
    }
    if (linked.size === 0) return null;
    let latest: { id: string; at: number } | null = null;
    for (const record of records) {
      if (!linked.has(record.resultId)) continue;
      const at = Date.parse(record.createdAt) || 0;
      if (!latest || at > latest.at) latest = { id: record.resultId, at };
    }
    return latest?.id ?? null;
  }, [records]);
  const centerId = selected ? selected.replace(/^result:/, '') : latestLinkedId;
  const graph = useMemo(
    () =>
      buildResultLineage(records, {
        ...(centerId ? { centerId } : {}),
        depth,
        ...(since ? { since } : {}),
      }),
    [records, centerId, depth, since],
  );

  const replay = () => {
    if (!selected) return;
    const recordId = selected.replace(/^result:/, '');
    const plan = replayBranch(records, recordId);
    notify('info', t('lineage.replay_plan', { count: plan.length }));
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && selected) {
      event.preventDefault();
      setSelected(null);
      return;
    }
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
    <section className="card lineage-panel" aria-label={t('lineage.result_flow')}>
      <header className="ind-card-head">
        <strong>{t('lineage.result_flow')}</strong>
        <span>
          {selected && (
            <button
              type="button"
              className="btn btn-sm lineage-back"
              onClick={() => setSelected(null)}
            >
              {t('lineage.back')}
            </button>
          )}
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
            <DatePicker
              value={since}
              onChange={setSince}
              placeholder={t('lineage.since_placeholder')}
            />
          </label>
          <button type="button" className="btn btn-sm" onClick={replay} disabled={!selected}>
            {t('lineage.replay')}
          </button>
        </span>
      </header>
      <div ref={canvasRef} className="lineage-panel-scroll" tabIndex={0} onKeyDown={onKeyDown}>
        <LineageCanvas graph={graph} selectedId={selected} onNodeClick={setSelected} />
      </div>
      <p className="lineage-status" role="status" aria-live="polite">
        {selected
          ? t('lineage.selected', { id: selected })
          : graph.nodes.length > 0
            ? t('lineage.click_hint')
            : t('lineage.empty')}
      </p>
      <ExportArtifacts
        artifacts={[
          {
            key: 'svg',
            label: t('lineage.export_svg'),
            filename: 'computation-flow.svg',
            mime: 'image/svg+xml',
            dir: 'results',
            disabled: graph.nodes.length === 0,
            content: () => {
              const svg = canvasRef.current?.querySelector('svg');
              if (!svg) return null;
              return standaloneLineageSvg(svg, lineageExportBackground());
            },
          },
        ]}
      />
    </section>
  );
}
