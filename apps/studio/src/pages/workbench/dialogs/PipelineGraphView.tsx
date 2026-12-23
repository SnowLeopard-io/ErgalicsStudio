// ==========================================================================
// Ergalics Studio — visual DAG view for cross-plugin pipelines
//
// Renders the layered layout from core/pipeline/layout, highlights edges
// connected to the selected step, and lets the host dialog inspect its ports
// and parameters. The spec itself is never mutated here.
// ==========================================================================

import { useMemo } from 'react';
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

  return (
    <div className="pipe-graph">
      <div className="pipe-graph-hint">{t('workbench.pipelines.graph_hint')}</div>
      <div
        className="pipe-graph-canvas"
        style={{ width: layout.width, height: layout.height }}
        onClick={() => onSelectStep(null)}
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
