// ==========================================================================
// Ergalics Studio — visual DAG view for cross-plugin pipelines
//
// Renders the layered layout from core/pipeline/layout, scales it to the
// available width, highlights edges connected to the selected step, and lets
// the host dialog inspect its ports and parameters. The spec itself is never
// mutated here.
// ==========================================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/i18n';
import {
  GRAPH_NODE_H,
  GRAPH_NODE_W,
  layoutPipelineGraph,
} from '@/core/pipeline/layout';
import type { PipelineRegistry, PipelineRunResult, PipelineSpec } from '@/core/pipeline/types';

interface PipelineGraphViewProps {
  spec: PipelineSpec;
  registry: PipelineRegistry;
  result?: PipelineRunResult | null;
  selectedStepId: string | null;
  onSelectStep: (id: string | null) => void;
}

const MIN_SCALE = 0.6;
const MAX_SCALE = 1.35;

export function PipelineGraphView({
  spec,
  registry,
  result,
  selectedStepId,
  onSelectStep,
}: PipelineGraphViewProps) {
  const t = useT();
  const layout = useMemo(() => layoutPipelineGraph(spec, registry, result), [spec, registry, result]);
  const selected = spec.steps.find((s) => s.id === selectedStepId) ?? null;
  const def = selected ? registry[selected.executorId] : null;

  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [panX, setPanX] = useState(0);
  const [panning, setPanning] = useState(false);
  const drag = useRef<{ startX: number; startPanX: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      setViewportWidth(el.clientWidth);
      setPanX(0);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [layout.width]);

  const scale = viewportWidth > 0
    ? Math.max(MIN_SCALE, Math.min(MAX_SCALE, viewportWidth / layout.width))
    : 1;
  const stageWidth = layout.width * scale;
  const stageHeight = layout.height * scale;
  const pannable = stageWidth > viewportWidth + 1;
  const minPan = Math.min(0, viewportWidth - stageWidth);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !pannable || (e.target as HTMLElement).closest('button')) return;
    drag.current = { startX: e.clientX, startPanX: panX, moved: false };
    setPanning(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const dx = e.clientX - drag.current.startX;
    if (Math.abs(dx) > 4) drag.current.moved = true;
    setPanX(Math.max(minPan, Math.min(0, drag.current.startPanX + dx)));
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    if (drag.current.moved) suppressClick.current = true;
    drag.current = null;
    setPanning(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div className="pipe-graph">
      <div className="pipe-graph-hint">{t('workbench.pipelines.graph_hint')}</div>
      <div
        ref={viewportRef}
        className={`pipe-graph-canvas${pannable ? ' is-pannable' : ''}${panning ? ' is-panning' : ''}`}
        style={{ height: stageHeight }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClick={() => {
          if (suppressClick.current) {
            suppressClick.current = false;
            return;
          }
          onSelectStep(null);
        }}
      >
        <div
          className="pipe-graph-stage"
          style={{ width: layout.width, height: layout.height, transform: `translate(${panX}px, 0) scale(${scale})` }}
        >
          <svg className="pipe-graph-edges" width={layout.width} height={layout.height} aria-hidden="true">
            {layout.edges.map((edge) => {
              const active = selectedStepId === edge.from || selectedStepId === edge.to;
              return (
                <path
                  key={edge.key}
                  d={edge.path}
                  className={`pipe-graph-edge${active ? ' is-active' : ''}${selectedStepId && !active ? ' is-dim' : ''}`}
                />
              );
            })}
          </svg>
          {layout.nodes.map((node) => (
            <button
              key={node.id}
              type="button"
              className={`pipe-graph-node is-${node.status}${selectedStepId === node.id ? ' is-selected' : ''}`}
              style={{ left: node.x, top: node.y, width: GRAPH_NODE_W, height: GRAPH_NODE_H }}
              onClick={(e) => {
                e.stopPropagation();
                onSelectStep(selectedStepId === node.id ? null : node.id);
              }}
              aria-pressed={selectedStepId === node.id}
              title={`${node.id} · ${node.executorId}`}
            >
              <span className="pipe-graph-node-head">
                <span className="pipe-graph-status" aria-hidden="true" />
                <strong>{node.id}</strong>
              </span>
              <span className="pipe-graph-node-sub">{node.executorId}</span>
            </button>
          ))}
        </div>
      </div>
      {selected && (
        <div className="pipe-graph-detail">
          <strong>{selected.id}</strong>
          <span>
            {t('workbench.pipelines.graph_ports', {
              inputs: def?.accepts.map((p) => `${p.id}:${p.kind}`).join(', ') || '—',
              outputs: def?.emits.map((p) => `${p.id}:${p.kind}`).join(', ') || '—',
            })}
          </span>
          {selected.params && Object.keys(selected.params).length > 0 && (
            <code>{JSON.stringify(selected.params)}</code>
          )}
        </div>
      )}
    </div>
  );
}
