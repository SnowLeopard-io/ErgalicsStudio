// ==========================================================================
// Example plugin: Network Graph (网络图) — research-grade
//
// Edge-list network (CSV "source,target,weight" or JSON {nodes, links}) drawn
// with a reproducible layout: ForceAtlas2-style ("force"), Fruchterman–
// Reingold ("fr") or a circle. The seed fixes the initial positions, so the
// layout fingerprint is stable; degrees, clustering, weak/strong components
// and weight sanity reach the science strip, and the edge table exports as CSV.
// ==========================================================================

import type {
  ParamDefinition,
  Plugin,
  PluginApi,
  ContainerCapabilities,
} from '@ergalics/plugin-sdk';
import type { PlotSpec, PlotSeries } from '@ergalics/plugin-sdk/plot';
import { actionButton, actionFired, exportRowsCsv } from '@ergalics/plugin-sdk/tools';
import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import { bi } from '../../shared/chartStats';
import { dataFingerprint, readSeed, seedParam, clampNumber } from '../../shared/chartResearch';
import { figureActionButton, figureActionFired, sendChartToFigure } from '../shared/figure';
import {
  analyseGraph,
  layoutFingerprint,
  layoutGraph,
  type GraphAnalysis,
  type GraphEdge,
  type GraphPosition,
  type LayoutKind,
} from './graph';

export { networkGraphManifest } from './manifest';
import { networkGraphManifest } from './manifest';

interface GNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  degree: number;
}

interface GEdge {
  source: string;
  target: string;
  weight: number;
}

interface State {
  layout: LayoutKind;
  seed: number;
  iterations: number;
  edgeWeighted: boolean;
  directed: boolean;
  pruneIsolated: boolean;
  showLabels: boolean;
  linkDistance: number;
  charge: number;
  hasData: boolean;
}

const MAX_NODES = 500;
const MAX_EDGES = 2000;
/** The layout runs in this fixed frame; drawing scales it to the canvas. */
const FRAME = { width: 800, height: 600 };

export class NetworkGraphPlugin implements Plugin {
  readonly manifest = networkGraphManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private nodes: GNode[] = [];
  private edges: GEdge[] = [];
  private source = '';
  private state: State = {
    layout: 'force',
    seed: 42,
    iterations: 200,
    edgeWeighted: true,
    directed: false,
    pruneIsolated: false,
    showLabels: true,
    linkDistance: 60,
    charge: 200,
    hasData: false,
  };
  private analysis: GraphAnalysis | null = null;
  private positions: GraphPosition[] = [];

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.nodes = [];
    this.edges = [];
    this.analysis = null;
    this.positions = [];
    clearScienceOutputs(this.manifest.id);
  }

  async activate(context: { container: ContainerCapabilities }) {
    this.ctx = context.container;
  }

  async deactivate() {}

  render(container: ContainerCapabilities) {
    this.ctx = container;
    this.draw();
  }

  updateParams(params: Record<string, unknown>) {
    if (params.layout === 'force' || params.layout === 'fr' || params.layout === 'circular') {
      this.state.layout = params.layout;
    }
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
    if (params.iterations !== undefined) {
      this.state.iterations = Math.round(clampNumber(params.iterations, 10, 1000, this.state.iterations));
    }
    if (typeof params.edgeWeighted === 'boolean') this.state.edgeWeighted = params.edgeWeighted;
    if (typeof params.directed === 'boolean') this.state.directed = params.directed;
    if (typeof params.pruneIsolated === 'boolean') this.state.pruneIsolated = params.pruneIsolated;
    if (typeof params.showLabels === 'boolean') this.state.showLabels = params.showLabels;
    if (params.linkDistance !== undefined) {
      this.state.linkDistance = clampNumber(params.linkDistance, 20, 150, this.state.linkDistance);
    }
    if (params.charge !== undefined) this.state.charge = clampNumber(params.charge, 50, 500, this.state.charge);
    // Recompute first: the export and the Figure Studio panel must reflect the
    // parameters submitted in this very payload.
    this.refresh();
    if (actionFired(params, 'exportCsv')) this.exportCsv();
    if (figureActionFired(params)) void this.sendFigure();
  }

  getParams(): ParamDefinition[] {
    const zh = this.api.locale === 'zh-CN';
    const option = (value: string, en: string, zhLabel: string) => ({
      value,
      label: en,
      labelI18n: { 'zh-CN': zhLabel, 'en-US': en },
    });
    return [
      {
        key: 'layout',
        label: 'Layout',
        labelI18n: { 'zh-CN': '布局算法', 'en-US': 'Layout' },
        type: 'select',
        value: this.state.layout,
        options: [
          option('force', 'ForceAtlas2-style', 'ForceAtlas2 风格'),
          option('fr', 'Fruchterman–Reingold', 'Fruchterman–Reingold'),
          option('circular', 'Circular', '环形'),
        ],
        hint: zh
          ? '初始位置由种子决定，同一组参数与种子得到逐坐标一致的布局。'
          : 'The seed fixes the initial positions; the same parameters and seed reproduce the layout coordinate by coordinate.',
      },
      {
        key: 'iterations',
        label: 'Iterations',
        labelI18n: { 'zh-CN': '迭代次数', 'en-US': 'Iterations' },
        type: 'range',
        min: 10,
        max: 1000,
        step: 10,
        value: this.state.iterations,
      },
      seedParam(this.state.seed, zh),
      {
        key: 'edgeWeighted',
        label: 'Use Edge Weights',
        labelI18n: { 'zh-CN': '按边权', 'en-US': 'Use Edge Weights' },
        type: 'checkbox',
        value: this.state.edgeWeighted,
        hint: zh ? '边权缩放弹簧；负权表示为排斥。' : 'Weights scale the springs; a negative weight repels.',
      },
      {
        key: 'directed',
        label: 'Directed',
        labelI18n: { 'zh-CN': '有向图', 'en-US': 'Directed' },
        type: 'checkbox',
        value: this.state.directed,
        hint: zh ? '绘制箭头并统计强连通分量。' : 'Draws arrowheads and reports strongly connected components.',
      },
      {
        key: 'pruneIsolated',
        label: 'Prune Isolated Nodes',
        labelI18n: { 'zh-CN': '剔除孤立节点', 'en-US': 'Prune Isolated Nodes' },
        type: 'checkbox',
        value: this.state.pruneIsolated,
      },
      {
        key: 'linkDistance',
        label: 'Link Distance',
        labelI18n: { 'zh-CN': '理想边长', 'en-US': 'Link Distance' },
        type: 'range',
        min: 20,
        max: 150,
        step: 1,
        value: this.state.linkDistance,
      },
      {
        key: 'charge',
        label: 'Repulsion',
        labelI18n: { 'zh-CN': '排斥力', 'en-US': 'Repulsion' },
        type: 'range',
        min: 50,
        max: 500,
        step: 10,
        value: this.state.charge,
      },
      {
        key: 'showLabels',
        label: 'Show Labels',
        labelI18n: { 'zh-CN': '显示标签', 'en-US': 'Show Labels' },
        type: 'checkbox',
        value: this.state.showLabels,
      },
      actionButton('exportCsv', 'Export Edge CSV', '导出边表 CSV'),
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    const { nodes, edges } = parseNetwork(text);
    if (nodes.length < 2) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? '未找到有效的网络数据（至少 2 个节点）'
          : 'No valid network data found (need at least 2 nodes)',
      );
      return;
    }
    this.source = text;
    this.nodes = nodes;
    this.edges = edges;
    this.state.hasData = true;
    this.api.reportDataScale(nodes.length);
    this.refresh();
  }

  /** Analyse, lay out, draw and publish. */
  private refresh(): void {
    if (!this.state.hasData) {
      this.analysis = null;
      this.positions = [];
      this.draw();
      this.publish();
      return;
    }
    this.analysis = analyseGraph(
      this.nodes.map((node) => node.id),
      this.edges,
      this.state.directed,
      this.state.pruneIsolated,
    );
    const kept = new Set(this.analysis.kept);
    const keptEdges = this.edges.filter((edge) => kept.has(edge.source) && kept.has(edge.target));
    this.positions = layoutGraph(this.analysis.kept, keptEdges, {
      layout: this.state.layout,
      seed: this.state.seed,
      iterations: this.state.iterations,
      width: FRAME.width,
      height: FRAME.height,
      idealLength: this.state.linkDistance * 4,
      repulsion: this.state.charge * 20,
      edgeWeighted: this.state.edgeWeighted,
    });
    // Keep the node records' coordinates in sync for the drawing code.
    const byId = new Map(this.positions.map((p) => [p.id, p]));
    for (const node of this.nodes) {
      const position = byId.get(node.id);
      node.x = position?.x ?? 0;
      node.y = position?.y ?? 0;
      node.degree = this.analysis.degree.get(node.id) ?? 0;
    }
    this.draw();
    this.publish();
  }

  private publish(): void {
    const analysis = this.analysis;
    if (!this.state.hasData || !analysis) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    push('nodeCount', 'nodes', String(analysis.nodeCount), 'info');
    push('edgeCount', 'edges', String(analysis.edgeCount), 'info');
    push('avgDegree', 'avg degree', fmtMetric(analysis.avgDegree), 'info');
    push('maxDegree', 'max degree', String(analysis.maxDegree), 'info');
    push('avgClustering', 'clustering', fmtMetric(analysis.avgClustering), 'info', bi(api, 'Average local clustering coefficient (undirected projection).', '平均局部聚类系数（按无向投影）。'));
    push('components', 'components', String(analysis.components), 'info', bi(api, 'Weakly connected components.', '弱连通分量数。'));
    push('largestComponent', 'largest', String(analysis.largestComponent), 'info');
    if (analysis.strongComponents !== null) {
      push('strongComponents', 'strong', String(analysis.strongComponents), 'info', bi(api, 'Strongly connected components.', '强连通分量数。'));
    }
    if (analysis.isolated > 0) {
      push('isolated', 'isolated', String(analysis.isolated), s.pruneIsolated ? 'warn' : 'info', bi(api, s.pruneIsolated ? 'Isolated nodes are excluded from the layout.' : 'Degree-zero nodes kept in the layout.', s.pruneIsolated ? '孤立节点已从布局中剔除。' : '度为零的节点仍保留在布局中。'));
    }
    if (analysis.negativeWeights > 0) {
      push('negativeWeights', 'negative weights', String(analysis.negativeWeights), 'warn', bi(api, 'A negative weight repels in the spring model.', '负权在弹簧模型中表现为排斥。'));
    }
    push('layout', 'layout', `${s.layout} · ${s.iterations} it`, 'info');
    push('edgeWeighted', 'weights', s.edgeWeighted ? 'on' : 'off', 'info');
    push('directed', 'graph', s.directed ? 'directed' : 'undirected', 'info');
    push('seed', 'seed', String(s.seed), 'info');
    push('layoutFingerprint', 'layout fingerprint', layoutFingerprint(this.positions), 'info', bi(api, 'Hash of the rounded node coordinates; identical for a rerun.', '节点坐标（三位小数）的哈希；重跑一致。'));
    push('dataHash', 'data fingerprint', dataFingerprint(this.source), 'info', bi(api, 'FNV-1a ×2 of the source text.', '源文本的双重 FNV-1a 指纹。'));
    setScienceOutputs(this.manifest.id, metrics);
  }

  private exportCsv() {
    const analysis = this.analysis;
    if (!this.state.hasData || !analysis) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载网络数据。' : 'Load network data first.');
      return;
    }
    const rows = this.edges
      .filter((edge) => analysis.kept.includes(edge.source) && analysis.kept.includes(edge.target))
      .map((edge) => [
        edge.source,
        edge.target,
        edge.weight,
        analysis.degree.get(edge.source) ?? 0,
        analysis.degree.get(edge.target) ?? 0,
        this.state.directed ? 'yes' : 'no',
      ]);
    exportRowsCsv(
      this.api,
      'network-edges',
      ['source', 'target', 'weight', 'sourceDegree', 'targetDegree', 'directed'],
      rows,
    );
  }

  /** Vector export: every edge as a line segment, nodes as scattered points. */
  private figureSpec(): PlotSpec | null {
    if (!this.state.hasData || this.positions.length === 0) return null;
    const byId = new Map(this.positions.map((p) => [p.id, p]));
    const series: PlotSeries[] = this.edges
      .filter((edge) => byId.has(edge.source) && byId.has(edge.target))
      .slice(0, 1_000)
      .map((edge, i) => {
        const a = byId.get(edge.source)!;
        const b = byId.get(edge.target)!;
        return {
          name: i === 0 ? 'edges' : `edge ${i + 1}`,
          kind: 'line' as const,
          color: 'rgba(148, 163, 184, 0.45)',
          points: [
            { x: a.x, y: FRAME.height - a.y },
            { x: b.x, y: FRAME.height - b.y },
          ],
        };
      });
    const shown = [...this.positions].sort((a, b) => (this.analysis?.degree.get(b.id) ?? 0) - (this.analysis?.degree.get(a.id) ?? 0)).slice(0, 200);
    const labelled = this.state.showLabels ? new Set(shown.slice(0, 40).map((p) => p.id)) : new Set<string>();
    const unnamed = shown.filter((p) => !labelled.has(p.id));
    if (unnamed.length > 0) {
      series.push({
        name: 'nodes',
        kind: 'scatter',
        color: '#2dd4bf',
        points: unnamed.map((p) => ({ x: p.x, y: FRAME.height - p.y })),
      });
    }
    for (const p of shown.filter((node) => labelled.has(node.id))) {
      series.push({ name: p.id, kind: 'scatter', color: '#fbbf24', points: [{ x: p.x, y: FRAME.height - p.y }] });
    }
    return {
      width: 336,
      height: 252,
      title: 'Network graph',
      legend: false,
      series,
    };
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    if (!spec) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载网络数据。' : 'Load network data first.');
      return;
    }
    const analysis = this.analysis;
    await sendChartToFigure(
      this.api,
      spec,
      { zh: '网络图', en: 'Network Graph' },
      {
        zh:
          `网络图插件导出 ${analysis?.nodeCount ?? 0} 个节点与 ${analysis?.edgeCount ?? 0} 条边的矢量图；` +
          `布局 ${this.state.layout}（种子 ${this.state.seed}，${this.state.iterations} 次迭代），布局指纹 ${layoutFingerprint(this.positions)}。`,
        en:
          `Network plugin export of ${analysis?.nodeCount ?? 0} nodes and ${analysis?.edgeCount ?? 0} edges; ` +
          `layout ${this.state.layout} (seed ${this.state.seed}, ${this.state.iterations} iterations), layout fingerprint ${layoutFingerprint(this.positions)}.`,
      },
    );
  }

  private draw() {
    const canvas = this.ctx?.canvas2d;
    if (!canvas) return;
    canvas.width = canvas.clientWidth || 400;
    canvas.height = canvas.clientHeight || 300;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.fillStyle = getComputedStyle(canvas).backgroundColor || '#0a0e13';
    g.fillRect(0, 0, canvas.width, canvas.height);

    if (!this.state.hasData || this.positions.length === 0) {
      this.drawEmpty(g, canvas);
      return;
    }
    const byId = new Map(this.positions.map((p) => [p.id, p]));
    const scaleX = (canvas.width - 24) / FRAME.width;
    const scaleY = (canvas.height - 24) / FRAME.height;
    const px = (x: number): number => 12 + x * scaleX;
    const py = (y: number): number => 12 + y * scaleY;
    const font = `9px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;

    // Edges (arrowheads when directed).
    for (const edge of this.edges) {
      const a = byId.get(edge.source);
      const b = byId.get(edge.target);
      if (!a || !b) continue;
      g.strokeStyle = 'rgba(148, 163, 184, 0.28)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(px(a.x), py(a.y));
      g.lineTo(px(b.x), py(b.y));
      g.stroke();
      if (this.state.directed) {
        const ax = px(b.x) - px(a.x);
        const ay = py(b.y) - py(a.y);
        const length = Math.hypot(ax, ay) || 1;
        const tipX = px(a.x) + ax * 0.9;
        const tipY = py(a.y) + ay * 0.9;
        const ux = ax / length;
        const uy = ay / length;
        g.beginPath();
        g.moveTo(tipX, tipY);
        g.lineTo(tipX - ux * 6 - uy * 3, tipY - uy * 6 + ux * 3);
        g.lineTo(tipX - ux * 6 + uy * 3, tipY - uy * 6 - ux * 3);
        g.closePath();
        g.fillStyle = 'rgba(148, 163, 184, 0.45)';
        g.fill();
      }
    }

    // Nodes coloured and sized by degree.
    let maxDeg = 1;
    for (const p of this.positions) maxDeg = Math.max(maxDeg, this.analysis?.degree.get(p.id) ?? 0);
    for (const p of this.positions) {
      const degree = this.analysis?.degree.get(p.id) ?? 0;
      const t = degree / maxDeg;
      const radius = 3 + t * 8;
      g.fillStyle = `rgb(${Math.round(45 + 206 * t)},${Math.round(212 - 21 * t)},${Math.round(191 - 155 * t)})`;
      g.beginPath();
      g.arc(px(p.x), py(p.y), radius, 0, Math.PI * 2);
      g.fill();
      if (this.state.showLabels && radius >= 5) {
        g.fillStyle = 'rgba(200, 214, 228, 0.8)';
        g.font = font;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(p.id.slice(0, 8), px(p.x), py(p.y) - radius - 6);
      }
    }
  }

  private drawEmpty(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '未加载网络数据 — 拖入 .csv 边列表或 JSON 图'
        : 'No network data — drop a .csv edge list or JSON graph';
    g.fillText(msg, canvas.width / 2, canvas.height / 2);
  }
}

/** Parse edge-list CSV or JSON graph. */
export function parseNetwork(text: string): { nodes: GNode[]; edges: GEdge[]; hasWeight: boolean } {
  const trimmed = text.trim();
  // JSON format: { nodes: [{id}], links: [{source, target, weight?}] }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const rawNodes = (obj.nodes ?? obj.vertices ?? []) as Record<string, unknown>[];
      const rawLinks = (obj.links ?? obj.edges ?? []) as Record<string, unknown>[];
      const nodeSet = new Set<string>();
      for (const n of rawNodes) {
        const id = String(n.id ?? n.name ?? n.label ?? '');
        if (id) nodeSet.add(id);
      }
      const edges: GEdge[] = [];
      let hasWeight = false;
      for (const l of rawLinks) {
        const s = String(l.source ?? l.from ?? '');
        const t = String(l.target ?? l.to ?? '');
        const weighted = Object.prototype.hasOwnProperty.call(l, 'weight')
          || Object.prototype.hasOwnProperty.call(l, 'value');
        const w = Number(l.weight ?? l.value ?? 1);
        if (s && t) {
          edges.push({ source: s, target: t, weight: Number.isFinite(w) ? w : 1 });
          if (weighted) hasWeight = true;
          nodeSet.add(s);
          nodeSet.add(t);
        }
      }
      const degreeMap = new Map<string, number>();
      for (const e of edges) {
        degreeMap.set(e.source, (degreeMap.get(e.source) ?? 0) + 1);
        degreeMap.set(e.target, (degreeMap.get(e.target) ?? 0) + 1);
      }
      const nodes: GNode[] = Array.from(nodeSet).slice(0, MAX_NODES).map((id) => ({
        id,
        x: 0, y: 0, vx: 0, vy: 0,
        degree: degreeMap.get(id) ?? 0,
      }));
      return { nodes, edges: edges.slice(0, MAX_EDGES), hasWeight };
    } catch {
      // Fall through to CSV parsing
    }
  }

  // CSV: source,target[,weight]
  const lines = trimmed.split(/\r?\n/);
  const degreeMap = new Map<string, number>();
  const nodeSet = new Set<string>();
  const edges: GEdge[] = [];
  let hasWeight = false;
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    const parts = t.includes(',') ? t.split(',') : t.split(/\s+/);
    if (parts.length < 2) continue;
    const s = parts[0]!.trim();
    const tg = parts[1]!.trim();
    // A header-looking third token ("weight") must not count as a value.
    const weighted = parts.length > 2 && Number.isFinite(parseFloat(parts[2]!));
    const w = weighted ? parseFloat(parts[2]!) : 1;
    if (!s || !tg) continue;
    edges.push({ source: s, target: tg, weight: Number.isFinite(w) ? w : 1 });
    if (weighted) hasWeight = true;
    nodeSet.add(s);
    nodeSet.add(tg);
    degreeMap.set(s, (degreeMap.get(s) ?? 0) + 1);
    degreeMap.set(tg, (degreeMap.get(tg) ?? 0) + 1);
    if (edges.length >= MAX_EDGES) break;
  }
  const nodes: GNode[] = Array.from(nodeSet).slice(0, MAX_NODES).map((id) => ({
    id, x: 0, y: 0, vx: 0, vy: 0, degree: degreeMap.get(id) ?? 0,
  }));
  return { nodes, edges, hasWeight };
}

/** Re-exported for callers that type the parsed edges. */
export type { GraphEdge, GraphPosition };

export default function createNetworkGraphPlugin(): Plugin {
  return new NetworkGraphPlugin();
}
