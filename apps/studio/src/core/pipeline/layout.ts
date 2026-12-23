// ==========================================================================
// Ergalics Studio — pure layered layout for cross-plugin pipeline DAGs
//
// Shared by the visual step-graph dialog and its tests: no React or DOM
// dependencies, deterministic coordinates and cubic-bezier port edges.
// ==========================================================================

import { validatePipeline } from './engine';
import type { PipelineRegistry, PipelineRunResult, PipelineSpec } from './types';

export const GRAPH_PAD = 16;
export const GRAPH_NODE_W = 152;
export const GRAPH_NODE_H = 62;
export const GRAPH_COL_GAP = 38;
export const GRAPH_ROW_H = 78;

export interface GraphNode {
  id: string;
  executorId: string;
  depth: number;
  x: number;
  y: number;
  status: 'idle' | 'done' | 'error';
}

export interface GraphEdge {
  key: string;
  from: string;
  to: string;
  fromPort: string;
  toPort: string;
  path: string;
}

export interface PipelineGraphLayout {
  nodes: GraphNode[];
  edges: GraphEdge[];
  width: number;
  height: number;
}

/** Compute layered DAG coordinates and cubic-bezier edge paths. */
export function layoutPipelineGraph(
  spec: PipelineSpec,
  registry: PipelineRegistry,
  result?: PipelineRunResult | null,
): PipelineGraphLayout {
  const { order } = validatePipeline(spec, registry);
  const stepIds = new Set(spec.steps.map((s) => s.id));
  const depth = new Map<string, number>();
  for (const id of order.length > 0 ? order : spec.steps.map((s) => s.id)) {
    const preds = spec.edges.filter((e) => e.to.step === id).map((e) => e.from.step);
    depth.set(id, preds.length === 0 ? 0 : Math.max(...preds.map((p) => depth.get(p) ?? 0)) + 1);
  }
  const byDepth = new Map<number, string[]>();
  for (const step of spec.steps) {
    const d = depth.get(step.id) ?? 0;
    const column = byDepth.get(d) ?? [];
    column.push(step.id);
    byDepth.set(d, column);
  }
  const position = new Map<string, { x: number; y: number; depth: number }>();
  let maxDepth = 0;
  let maxRows = 1;
  for (const [d, ids] of byDepth) {
    maxDepth = Math.max(maxDepth, d);
    maxRows = Math.max(maxRows, ids.length);
    ids.forEach((id, row) => {
      position.set(id, {
        x: GRAPH_PAD + d * (GRAPH_NODE_W + GRAPH_COL_GAP),
        y: GRAPH_PAD + row * GRAPH_ROW_H,
        depth: d,
      });
    });
  }
  const failed = new Set(result?.failures.map((f) => f.stepId) ?? []);
  const nodes: GraphNode[] = spec.steps.map((step) => {
    const pos = position.get(step.id) ?? { x: GRAPH_PAD, y: GRAPH_PAD, depth: 0 };
    const status = failed.has(step.id)
      ? 'error'
      : result && Object.keys(result.stepOutputs[step.id] ?? {}).length > 0
        ? 'done'
        : 'idle';
    return { id: step.id, executorId: step.executorId, depth: pos.depth, x: pos.x, y: pos.y, status };
  });
  const edges: GraphEdge[] = spec.edges.flatMap((edge) => {
    const a = position.get(edge.from.step);
    const b = position.get(edge.to.step);
    if (!a || !b || !stepIds.has(edge.from.step) || !stepIds.has(edge.to.step)) return [];
    const x1 = a.x + GRAPH_NODE_W;
    const y1 = a.y + GRAPH_NODE_H / 2;
    const x2 = b.x;
    const y2 = b.y + GRAPH_NODE_H / 2;
    const bend = Math.max(24, (x2 - x1) * 0.5);
    return [{
      key: `${edge.from.step}.${edge.from.port}->${edge.to.step}.${edge.to.port}`,
      from: edge.from.step,
      to: edge.to.step,
      fromPort: edge.from.port,
      toPort: edge.to.port,
      path: `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`,
    }];
  });
  return {
    nodes,
    edges,
    width: GRAPH_PAD * 2 + (maxDepth + 1) * GRAPH_NODE_W + maxDepth * GRAPH_COL_GAP,
    height: GRAPH_PAD * 2 + maxRows * GRAPH_ROW_H - (GRAPH_ROW_H - GRAPH_NODE_H),
  };
}
