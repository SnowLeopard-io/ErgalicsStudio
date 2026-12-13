// ==========================================================================
// Example plugin: Sankey Diagram (桑基图) — research-grade
//
// Flow diagram from `source,target,value` edges (CSV or JSON {nodes, links}).
// Spec 016: the ribbons are backed by a checked flow model — mass conservation
// `inflow = outflow ± ε` on every transshipment node with the rounding slack
// reported, an explicit issue log (negative flows, self loops, cycles, …), a
// deterministic layout (`default` / `mincross`) fixed by the seed, and a flow
// table that reconciles every ribbon.
// ==========================================================================

import type {
  ParamDefinition,
  Plugin,
  PluginApi,
  ContainerCapabilities,
} from '@ergalics/plugin-sdk';
import type { PlotSpec, PlotSeries, BarRect } from '@ergalics/plugin-sdk/plot';
import { actionButton, actionFired, exportRowsCsv } from '@ergalics/plugin-sdk/tools';
import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import { bi } from '../../shared/chartStats';
import { cellRng, clampNumber, dataFingerprint, readSeed, seedParam } from '../../shared/chartResearch';
import { figureActionButton, figureActionFired, sendChartToFigure } from '../shared/figure';
import {
  analyseSankey,
  layoutSankey,
  parseSankeyData,
  ribbonBoundary,
  SANKEY_FRAME,
  type SankeyAnalysis,
  type SankeyData,
  type SankeyLayout,
  type SankeyLayoutResult,
} from './flow';

export { sankeyManifest } from './manifest';
import { sankeyManifest } from './manifest';

interface State {
  nodeWidth: number;
  gap: number;
  layout: SankeyLayout;
  tolerance: number;
  rounding: number;
  seed: number;
  showLabels: boolean;
  hasData: boolean;
}

const DEFAULT_TOLERANCE = 1e-6;
const MAX_TOLERANCE = 0.1;
const MIN_ROUNDING = 0;
const MAX_ROUNDING = 8;
/** Ribbons exported to Figure Studio; the rest stay in the canvas view. */
const FIGURE_RIBBON_LIMIT = 60;

export class SankeyPlugin implements Plugin {
  readonly manifest = sankeyManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private data: SankeyData | null = null;
  private source = '';
  private analysis: SankeyAnalysis | null = null;
  private placed: SankeyLayoutResult | null = null;
  private conservationNotified: 'PASS' | 'FAIL' | null = null;
  private state: State = {
    nodeWidth: 12,
    gap: 8,
    layout: 'default',
    tolerance: DEFAULT_TOLERANCE,
    rounding: 6,
    seed: 42,
    showLabels: true,
    hasData: false,
  };

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.data = null;
    this.analysis = null;
    this.placed = null;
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
    if (params.nodeWidth !== undefined) {
      this.state.nodeWidth = Math.round(clampNumber(params.nodeWidth, 4, 30, this.state.nodeWidth));
    }
    if (params.gap !== undefined) {
      this.state.gap = Math.round(clampNumber(params.gap, 2, 30, this.state.gap));
    }
    if (params.layout === 'default' || params.layout === 'mincross') this.state.layout = params.layout;
    if (params.tolerance !== undefined) {
      this.state.tolerance = clampNumber(params.tolerance, 0, MAX_TOLERANCE, this.state.tolerance);
    }
    if (params.rounding !== undefined) {
      this.state.rounding = Math.round(clampNumber(params.rounding, MIN_ROUNDING, MAX_ROUNDING, this.state.rounding));
    }
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
    if (typeof params.showLabels === 'boolean') this.state.showLabels = params.showLabels;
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
          option('default', 'Default (by magnitude)', '默认（按流量大小）'),
          option('mincross', 'Minimise crossings', '最少交叉'),
        ],
        hint: zh
          ? '同一组参数与种子得到逐坐标一致的布局，并发布布局指纹。'
          : 'The same parameters and seed reproduce the layout coordinate by coordinate; a layout fingerprint is published.',
      },
      {
        key: 'tolerance',
        label: 'Conservation ε',
        labelI18n: { 'zh-CN': '守恒容差 ε', 'en-US': 'Conservation ε' },
        type: 'number',
        min: 0,
        max: MAX_TOLERANCE,
        step: 1e-6,
        value: this.state.tolerance,
        hint: zh
          ? '节点满足 |入 − 出| ≤ ε + 舍入误差上界 时判为守恒通过。'
          : 'A node passes conservation when |in − out| ≤ ε plus its rounding slack.',
      },
      {
        key: 'rounding',
        label: 'Rounding (decimals)',
        labelI18n: { 'zh-CN': '舍入位数', 'en-US': 'Rounding (decimals)' },
        type: 'number',
        min: MIN_ROUNDING,
        max: MAX_ROUNDING,
        step: 1,
        value: this.state.rounding,
        hint: zh
          ? '流量先按该小数位取整再绘制与校验（0 = 不取整）；每条最多引入 0.5×10⁻ᵏ 误差，节点上界为其关联边之和。'
          : 'Values are rounded to this many decimals before drawing and checking (0 = off); each edge adds at most 0.5×10⁻ᵏ, and a node\'s slack is the sum over its edges.',
      },
      {
        key: 'nodeWidth',
        label: 'Node Width',
        labelI18n: { 'zh-CN': '节点宽度', 'en-US': 'Node Width' },
        type: 'range',
        min: 4,
        max: 30,
        step: 1,
        value: this.state.nodeWidth,
      },
      {
        key: 'gap',
        label: 'Node Gap',
        labelI18n: { 'zh-CN': '节点间距', 'en-US': 'Node Gap' },
        type: 'range',
        min: 2,
        max: 30,
        step: 1,
        value: this.state.gap,
      },
      seedParam(this.state.seed, zh),
      {
        key: 'showLabels',
        label: 'Show Labels',
        labelI18n: { 'zh-CN': '显示标签', 'en-US': 'Show Labels' },
        type: 'checkbox',
        value: this.state.showLabels,
      },
      actionButton('exportCsv', 'Export Flow CSV', '导出流量表 CSV'),
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    const data = parseSankeyData(text);
    if (data.nodes.length < 2 || data.links.length === 0) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? '未找到有效的流数据（格式：源,目标,值）'
          : 'No valid flow data (format: source,target,value)',
      );
      return;
    }
    this.source = text;
    this.data = data;
    this.state.hasData = true;
    this.api.reportDataScale(data.nodes.length);
    this.refresh();
    const severe = data.issues.filter((issue) => issue.kind !== 'unit' && issue.kind !== 'isolated');
    if (severe.length > 0) {
      const summary = severe.map((issue) => `${issue.kind}×${issue.count}`).join(', ');
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? `流数据有 ${severe.length} 类问题：${summary}`
          : `Flow data carries ${severe.length} kind(s) of issue: ${summary}`,
      );
    }
  }

  /** Analyse, lay out, draw and publish. */
  private refresh(): void {
    const data = this.data;
    if (!this.state.hasData || !data) {
      this.analysis = null;
      this.placed = null;
      this.draw();
      this.publish();
      return;
    }
    this.analysis = analyseSankey(data, { tolerance: this.state.tolerance, rounding: this.state.rounding });
    this.placed = layoutSankey(this.analysis, {
      layout: this.state.layout,
      seed: this.state.seed,
      width: SANKEY_FRAME.width,
      height: SANKEY_FRAME.height,
      nodeWidth: this.state.nodeWidth,
      gap: this.state.gap,
      padding: 24,
      rng: cellRng(this.state.seed, this.analysis.nodes.length, this.analysis.links.length, 23),
    });
    this.draw();
    this.publish();
    const status = this.analysis.conservation.status;
    if (status === 'FAIL' && this.conservationNotified !== 'FAIL') {
      const report = this.analysis.conservation;
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? `流量不守恒：节点 ${report.worstNode ?? '?'} 失衡 ${fmtMetric(report.maxImbalance)}（容差 ${fmtMetric(report.tolerance)}）`
          : `Flow is not conserved: node ${report.worstNode ?? '?'} is off by ${fmtMetric(report.maxImbalance)} (tolerance ${fmtMetric(report.tolerance)})`,
      );
    }
    this.conservationNotified = status;
  }

  private publish(): void {
    const analysis = this.analysis;
    const placed = this.placed;
    if (!this.state.hasData || !analysis || !placed) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const report = analysis.conservation;
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    push('totalFlow', 'total flow', fmtMetric(report.totalFlow), 'info');
    push('maxImbalance', 'max imbalance', fmtMetric(report.maxImbalance), report.status === 'FAIL' ? 'warn' : 'info', bi(api, 'Largest |inflow − outflow| over the nodes that both receive and send flow.', '既接收又发送流量的节点上 |入 − 出| 的最大值。'));
    push('conservation', 'conservation', report.status, report.status === 'FAIL' ? 'warn' : 'info', bi(api, `|inflow − outflow| ≤ ε${report.rounding > 0 ? ' + rounding slack' : ''} on every transshipment node.`, `每个中转节点满足 |入 − 出| ≤ ε${report.rounding > 0 ? ' + 舍入误差上界' : ''}。`));
    if (report.status === 'FAIL' && report.worstNode) {
      push('worstNode', 'worst node', report.worstNode, 'warn', bi(api, 'The node with the largest imbalance.', '失衡最大的节点。'));
    }
    push('nodeCount', 'nodes', String(analysis.nodes.length), 'info');
    push('edgeCount', 'edges', String(analysis.links.filter((link) => link.drawn).length), 'info');
    push('tolerance', 'ε', fmtMetric(report.tolerance), 'info');
    push('rounding', 'rounding', report.rounding > 0 ? `${report.rounding} dp` : 'off', 'info', bi(api, `Worst-case rounding slack on a node: ${fmtMetric(report.roundingBudget)}.`, `节点上舍入误差上界：${fmtMetric(report.roundingBudget)}。`));
    push('sources', 'sources', String(analysis.sources.length), 'info');
    push('sinks', 'sinks', String(analysis.sinks.length), 'info');
    if (analysis.cycleEdges > 0) {
      push('cycleEdges', 'cycle edges', String(analysis.cycleEdges), 'warn', bi(api, 'Back edges removed to obtain a drawable DAG; they stay in the flow table with drawn = no.', '为得到可绘制的有向无环图而移除的回边；仍保留在流量表中并标记 drawn = no。'));
    }
    if (analysis.isolated.length > 0) {
      push('isolated', 'isolated', String(analysis.isolated.length), 'warn', bi(api, 'Declared nodes that no edge touches.', '声明了但没有任何边相连的节点。'));
    }
    const negatives = this.data?.issues.find((issue) => issue.kind === 'negative');
    if (negatives) {
      push('negativeFlows', 'negative flows', String(negatives.count), 'warn', bi(api, 'A negative value has no flow meaning; its magnitude is drawn and the sign is recorded.', '负值在流量语义下无意义：按绝对值绘制，符号记录在案。'));
    }
    push('crossings', 'crossings', String(placed.crossings), 'info', bi(api, 'Edge crossings between adjacent layers for the drawn ordering.', '当前层序下相邻层之间的边交叉数。'));
    push('levels', 'levels', String(placed.levelCount), 'info');
    push('layout', 'layout', this.state.layout, 'info');
    push('seed', 'seed', String(this.state.seed), 'info');
    push('layoutFingerprint', 'layout fingerprint', placed.fingerprint, 'info', bi(api, 'Hash of the rounded node geometry; identical for a rerun.', '节点几何（三位小数）的哈希；重跑一致。'));
    push('dataHash', 'data fingerprint', dataFingerprint(this.source), 'info', bi(api, 'FNV-1a ×2 of the source text.', '源文本的双重 FNV-1a 指纹。'));
    setScienceOutputs(this.manifest.id, metrics);
  }

  private exportCsv(): void {
    const analysis = this.analysis;
    const placed = this.placed;
    if (!this.state.hasData || !analysis || !placed) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载流数据。' : 'Load flow data first.');
      return;
    }
    const byId = new Map(analysis.nodes.map((node) => [node.id, node]));
    const total = analysis.conservation.totalFlow;
    const rows = analysis.links.map((link) => [
      link.source,
      link.target,
      link.raw,
      link.value,
      link.drawn ? 'yes' : 'no',
      link.note,
      total > 0 ? (link.value / total).toPrecision(6) : '0',
      byId.get(link.source)?.outflow ?? 0,
      byId.get(link.target)?.inflow ?? 0,
    ]);
    exportRowsCsv(
      this.api,
      'sankey-flows',
      ['source', 'target', 'value', 'drawnValue', 'drawn', 'note', 'share', 'sourceOutflow', 'targetInflow'],
      rows,
    );
  }

  /**
   * Vector export: node boxes as floating bars over the flow centre lines.
   * The y axis is flipped so the figure matches the canvas orientation.
   */
  private figureSpec(): PlotSpec | null {
    const placed = this.placed;
    if (!this.state.hasData || !placed || placed.boxes.length === 0) return null;
    const flip = (y: number): number => SANKEY_FRAME.height - y;
    const bars: BarRect[] = placed.boxes.map((box) => ({
      x0: box.x,
      x1: box.x + this.state.nodeWidth,
      y: flip(box.y),
      y0: flip(box.y + box.height),
    }));
    const series: PlotSeries[] = [
      { name: 'nodes', kind: 'bar', color: '#60a5fa', bars },
    ];
    const ribbons = [...placed.ribbons].sort((a, b) => b.value - a.value).slice(0, FIGURE_RIBBON_LIMIT);
    for (const ribbon of ribbons) {
      const { top, bottom } = ribbonBoundary(ribbon, 12);
      series.push({
        name: `${ribbon.source} → ${ribbon.target}`,
        kind: 'line',
        color: ribbon.color,
        points: [...top, ...bottom.reverse()].map((point) => ({ x: point.x, y: flip(point.y) })),
      });
    }
    return {
      width: 420,
      height: 315,
      title: 'Sankey diagram',
      legend: false,
      xDomain: [0, SANKEY_FRAME.width],
      yDomain: [0, SANKEY_FRAME.height],
      series,
    };
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    const analysis = this.analysis;
    const placed = this.placed;
    if (!spec || !analysis || !placed) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载流数据。' : 'Load flow data first.');
      return;
    }
    const report = analysis.conservation;
    const drawn = analysis.links.filter((link) => link.drawn).length;
    const shown = Math.min(placed.ribbons.length, FIGURE_RIBBON_LIMIT);
    await sendChartToFigure(
      this.api,
      spec,
      { zh: '桑基图', en: 'Sankey Diagram' },
      {
        zh:
          `桑基图插件导出 ${placed.boxes.length} 个节点与 ${shown}/${drawn} 条流量带（矢量）；` +
          `总流量 ${fmtMetric(report.totalFlow)}，守恒 ${report.status}（最大失衡 ${fmtMetric(report.maxImbalance)}，ε = ${fmtMetric(report.tolerance)}，舍入 ${report.rounding} 位），` +
          `布局 ${this.state.layout}（种子 ${this.state.seed}，交叉 ${placed.crossings}），布局指纹 ${placed.fingerprint}。`,
        en:
          `Sankey plugin export of ${placed.boxes.length} nodes and ${shown}/${drawn} ribbons (vector); ` +
          `total flow ${fmtMetric(report.totalFlow)}, conservation ${report.status} (max imbalance ${fmtMetric(report.maxImbalance)}, ε = ${fmtMetric(report.tolerance)}, rounding ${report.rounding} dp), ` +
          `layout ${this.state.layout} (seed ${this.state.seed}, ${placed.crossings} crossings), layout fingerprint ${placed.fingerprint}.`,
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

    const placed = this.placed;
    if (!this.state.hasData || !placed || placed.boxes.length === 0) {
      this.drawEmpty(g, canvas);
      return;
    }
    const scaleX = (canvas.width - 24) / SANKEY_FRAME.width;
    const scaleY = (canvas.height - 24) / SANKEY_FRAME.height;
    const px = (x: number): number => 12 + x * scaleX;
    const py = (y: number): number => 12 + y * scaleY;
    const font = `9px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;

    // Ribbons: one cubic ribbon per drawn edge.
    for (const ribbon of placed.ribbons) {
      const x1 = px(ribbon.x0);
      const x2 = px(ribbon.x1);
      const sY = py(ribbon.y0);
      const tY = py(ribbon.y1);
      const sH = Math.max(1, ribbon.thickness0 * scaleY);
      const tH = Math.max(1, ribbon.thickness1 * scaleY);
      const control = (x1 + x2) / 2;
      g.fillStyle = `${ribbon.color}50`;
      g.beginPath();
      g.moveTo(x1, sY);
      g.bezierCurveTo(control, sY, control, tY, x2, tY);
      g.lineTo(x2, tY + tH);
      g.bezierCurveTo(control, tY + tH, control, sY + sH, x1, sY + sH);
      g.closePath();
      g.fill();
    }

    // Node boxes.
    for (const box of placed.boxes) {
      g.fillStyle = '#60a5fa';
      g.fillRect(px(box.x), py(box.y), Math.max(2, this.state.nodeWidth * scaleX), Math.max(2, box.height * scaleY));
      if (this.state.showLabels) {
        g.fillStyle = 'rgba(200, 214, 228, 0.85)';
        g.font = font;
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        g.fillText(box.id.slice(0, 14), px(box.x) + this.state.nodeWidth * scaleX + 4, py(box.y + box.height / 2));
      }
    }
  }

  private drawEmpty(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '未加载流数据 — 拖入 .csv 文件（源,目标,值）'
        : 'No flow data — drop a .csv (source,target,value)';
    g.fillText(msg, canvas.width / 2, canvas.height / 2);
  }
}

export default function createSankeyPlugin(): Plugin {
  return new SankeyPlugin();
}
