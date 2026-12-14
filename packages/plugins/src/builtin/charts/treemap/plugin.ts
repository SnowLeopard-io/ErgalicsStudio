// ==========================================================================
// Example plugin: Treemap (矩形树图) — research-grade
//
// Hierarchy from CSV: a flat `label,size`, the legacy `label,parent,size`, a
// slash path or declared level columns. Spec 020 adds the layout declaration
// (squarify / binary / slice-and-dice), the area-conservation check (a parent's
// rectangle is the union of its children's within 1e-9), the share error, the
// hierarchy census (missing parents, cycles, zero/negative values) and a tile
// table that reconciles with the drawing.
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
import { pushPanelsToFigure, panelPlace, panelTag, FIGURE_PANEL_HEIGHT, FIGURE_PANEL_WIDTH } from '@ergalics/plugin-sdk/bridges';
import { bi } from '../../shared/chartStats';
import { clampNumber, dataFingerprint, readNumericToken, readSeed, seedParam } from '../../shared/chartResearch';
import { figureActionButton, figureActionFired } from '../shared/figure';
import {
  MAX_TREE_NODES,
  buildTree,
  flattenedTree,
  layoutTreemap,
  resolveParentChains,
  type LayoutResult,
  type TreeBuild,
  type TreeNode as TreeModel,
  type TreeRow,
  type TreemapLayout,
} from './tree';

export { treemapManifest } from './manifest';
import { treemapManifest } from './manifest';

/** Legacy node shape kept for the built-in plugin tests. */
export interface TNode {
  name: string;
  size: number;
  depth: number;
  children: TNode[];
  index: number;
}

interface State {
  layout: TreemapLayout;
  hierarchyColumns: string;
  valueColumn: number;
  minArea: number;
  colorBy: 'depth' | 'value';
  showLabels: boolean;
  seed: number;
  hasData: boolean;
}

const DEPTH_COLORS = ['#334155', '#60a5fa', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#22d3ee'];
const FRAME_WIDTH = 720;
const FRAME_HEIGHT = 480;

export class TreemapPlugin implements Plugin {
  readonly manifest = treemapManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private source = '';
  private build: TreeBuild | null = null;
  private placed: LayoutResult | null = null;
  private state: State = {
    layout: 'squarify',
    hierarchyColumns: '',
    valueColumn: -1,
    minArea: 0,
    colorBy: 'depth',
    showLabels: true,
    seed: 42,
    hasData: false,
  };

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.build = null;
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
    let structural = false;
    if (params.layout === 'squarify' || params.layout === 'binary' || params.layout === 'slice-dice') {
      if (params.layout !== this.state.layout) structural = true;
      this.state.layout = params.layout;
    }
    if (typeof params.hierarchyColumns === 'string' && params.hierarchyColumns !== this.state.hierarchyColumns) {
      this.state.hierarchyColumns = params.hierarchyColumns.slice(0, 64);
      structural = true;
      if (this.source) this.applySource(this.source);
    }
    if (params.valueColumn !== undefined) {
      const column = Math.round(clampNumber(params.valueColumn, -1, 64, this.state.valueColumn));
      if (column !== this.state.valueColumn) {
        this.state.valueColumn = column;
        structural = true;
        if (this.source) this.applySource(this.source);
      }
    }
    if (params.minArea !== undefined) {
      const minArea = clampNumber(params.minArea, 0, 0.5, this.state.minArea);
      if (minArea !== this.state.minArea) structural = true;
      this.state.minArea = minArea;
    }
    if (params.colorBy === 'depth' || params.colorBy === 'value') this.state.colorBy = params.colorBy;
    if (typeof params.showLabels === 'boolean') this.state.showLabels = params.showLabels;
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
    if (structural) this.refresh();
    else this.draw();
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
          option('squarify', 'Squarify (Bruls 2000)', 'Squarify（Bruls 2000）'),
          option('binary', 'Binary split', '二分'),
          option('slice-dice', 'Slice and dice', '切片切块'),
        ],
        hint: zh
          ? '三种布局都按数值比例划分父矩形，因此子矩形面积和恒等于父矩形面积。'
          : 'All three split each parent rectangle by value, so the children always add up to the parent area.',
      },
      {
        key: 'hierarchyColumns',
        label: 'Hierarchy',
        labelI18n: { 'zh-CN': '层级定义', 'en-US': 'Hierarchy' },
        type: 'text',
        value: this.state.hierarchyColumns,
        placeholder: 'path | 0,1',
        hint: zh
          ? '留空 = 自动（两列按 label,size；三列及以上按 label,parent,size）；填 path 表示首列是 A/B/C 路径；填列号（如 0,1）表示这些列是逐层名称。'
          : 'Empty = auto (two columns as label,size; three or more as label,parent,size); "path" reads the first column as an A/B/C path; column numbers (0,1) name the levels.',
      },
      {
        key: 'valueColumn',
        label: 'Value Column',
        labelI18n: { 'zh-CN': '数值列', 'en-US': 'Value Column' },
        type: 'number',
        min: -1,
        max: 64,
        step: 1,
        value: this.state.valueColumn,
        hint: zh ? '−1 = 最后一列。' : '−1 = the last column.',
      },
      {
        key: 'minArea',
        label: 'Minimum Share',
        labelI18n: { 'zh-CN': '最小占比', 'en-US': 'Minimum Share' },
        type: 'number',
        min: 0,
        max: 0.5,
        step: 0.005,
        value: this.state.minArea,
        hint: zh ? '占比低于该值的叶节点不绘制并计数（0 = 全部绘制）。' : 'Leaves below this share are not drawn and are counted (0 = draw all).',
      },
      {
        key: 'colorBy',
        label: 'Colour',
        labelI18n: { 'zh-CN': '颜色语义', 'en-US': 'Colour' },
        type: 'select',
        value: this.state.colorBy,
        options: [option('depth', 'By depth', '按层级'), option('value', 'By value', '按数值')],
      },
      {
        key: 'showLabels',
        label: 'Labels',
        labelI18n: { 'zh-CN': '显示标签', 'en-US': 'Labels' },
        type: 'checkbox',
        value: this.state.showLabels,
      },
      seedParam(this.state.seed, zh),
      actionButton('exportCsv', 'Export Tile CSV', '导出矩形表 CSV'),
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    this.source = text;
    if (!this.applySource(text)) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? '未找到有效的 label,size 数据'
          : 'No valid label,size data found',
      );
    }
  }

  /** Parse, build the hierarchy, lay it out, then draw and publish. */
  private applySource(text: string): boolean {
    const rows = parseTreemapRows(text, {
      hierarchyColumns: this.state.hierarchyColumns,
      valueColumn: this.state.valueColumn,
    });
    const build = buildTree(rows.rows, { maxNodes: MAX_TREE_NODES });
    const severe = build.issues.filter(
      (issue) => issue.kind === 'zero' || issue.kind === 'negative' || issue.kind === 'cycle' || issue.kind === 'missing-parent',
    );
    if (severe.length > 0 || rows.cycles > 0) {
      const summary = [
        ...severe.map((issue) => `${issue.kind}×${issue.count}`),
        ...(rows.cycles > 0 ? [`cycle×${rows.cycles}`] : []),
      ].join(', ');
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN' ? `层级数据有 ${summary}` : `Hierarchy data carries ${summary}`,
      );
    }
    if (build.root.children.length === 0) {
      this.build = null;
      this.placed = null;
      this.draw();
      clearScienceOutputs(this.manifest.id);
      return false;
    }
    build.cycles = rows.cycles;
    this.build = build;
    this.state.hasData = true;
    this.api.reportDataScale(build.leaves);
    this.refresh();
    return true;
  }

  private refresh(): void {
    if (!this.build) {
      this.placed = null;
      this.draw();
      clearScienceOutputs(this.manifest.id);
      return;
    }
    this.placed = layoutTreemap(this.build.root, {
      width: FRAME_WIDTH,
      height: FRAME_HEIGHT,
      layout: this.state.layout,
      minShare: this.state.minArea,
    });
    this.draw();
    this.publish();
  }

  private publish(): void {
    const build = this.build;
    const placed = this.placed;
    if (!build || !placed) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    push('totalValue', 'total value', fmtMetric(build.root.value), 'info');
    push('layout', 'layout', s.layout, 'info', bi(api, 'Declared rectangle-packing algorithm.', '声明的矩形布局算法。'));
    push('depth', 'depth', String(build.maxDepth), 'info');
    push('nodes', 'nodes', String(build.nodes), 'info');
    push('leaves', 'leaves', String(build.leaves), 'info');
    push(
      'maxAreaError',
      'max area error',
      placed.maxAreaError.toExponential(2),
      placed.conserved ? 'info' : 'warn',
      bi(api, 'Largest |Σ child areas − parent area| / parent area over the whole layout.', '全树中 |子矩形面积和 − 父矩形面积| / 父矩形面积 的最大值。'),
    );
    push(
      'conservation',
      'conservation',
      placed.conserved ? 'PASS' : 'FAIL',
      placed.conserved ? 'info' : 'warn',
      bi(api, 'Every parent rectangle is the union of its children within 1e-9.', '每个父矩形与其子矩形之并的误差在 1e-9 以内。'),
    );
    const shareError = maxShareError(placed);
    push(
      'shareError',
      'share error',
      shareError.toExponential(2),
      'info',
      bi(api, 'Largest |area share − value share| over the drawn tiles.', '所有已绘制矩形中 |面积占比 − 数值占比| 的最大值。'),
    );
    push('missingNodes', 'missing nodes', String(build.missingNodes), build.missingNodes > 0 ? 'warn' : 'info', bi(api, 'Nodes that only exist because a row named them as a parent.', '仅因某行把它们写为父节点而存在的节点。'));
    if (build.cycles > 0) {
      push('cycles', 'cycles', String(build.cycles), 'warn', bi(api, 'Rows whose parent chain closes on itself; the row is dropped.', '父链自闭合的数据行；该行被剔除。'));
    }
    if (build.dropped > 0) {
      const detail = build.issues.map((issue) => `${issue.kind}×${issue.count}`).join(', ');
      push('dropped', 'dropped rows', String(build.dropped), 'warn', bi(api, `Reported as ${detail}.`, `问题清单：${detail}。`));
    }
    if (placed.belowMinShare > 0) {
      push('belowMinArea', 'below min share', String(placed.belowMinShare), 'warn', bi(api, `Excluded ${fmtMetric(placed.excludedValue)} of value; the counts are reported instead of hiding them.`, `已排除数值 ${fmtMetric(placed.excludedValue)}；只计数不静默隐藏。`));
    }
    push('seed', 'seed', String(s.seed), 'info', bi(api, 'Recorded with the parameters; the layout is deterministic.', '随参数记录；布局是确定性的。'));
    push('treeFingerprint', 'tree fingerprint', placed.fingerprint, 'info', bi(api, 'Hash of the hierarchy, the values and the layout kind.', '层级、数值与布局类型的哈希。'));
    push('dataHash', 'data fingerprint', dataFingerprint(this.source), 'info');
    setScienceOutputs(this.manifest.id, metrics);
  }

  /** Tile table: every drawn rectangle with its share and geometry. */
  private exportCsv(): void {
    const build = this.build;
    const placed = this.placed;
    if (!build || !placed) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载树图数据。' : 'Load treemap data first.');
      return;
    }
    const parentOf = new Map(flattenedTree(build.root).map((entry) => [entry.node.path, entry.parent]));
    const rows = placed.tiles.map((tile) => [
      tile.node.path,
      parentOf.get(tile.node.path) ?? '',
      tile.node.depth,
      tile.node.value,
      tile.valueShare.toPrecision(6),
      tile.x.toFixed(4),
      tile.y.toFixed(4),
      tile.w.toFixed(4),
      tile.h.toFixed(4),
      tile.area.toPrecision(6),
      tile.areaShare.toPrecision(6),
    ]);
    exportRowsCsv(
      this.api,
      'treemap-tiles',
      ['path', 'parent', 'depth', 'value', 'share', 'x', 'y', 'w', 'h', 'area', 'areaShare'],
      rows,
    );
  }

  /** Vector export: every tile as a floating rectangle. */
  private figurePanels(): PlotSpec[] {
    const placed = this.placed;
    if (!placed || placed.tiles.length === 0) return [];
    const bars: BarRect[] = placed.tiles.map((tile) => ({
      x0: tile.x,
      x1: tile.x + tile.w,
      y0: FRAME_HEIGHT - (tile.y + tile.h),
      y: FRAME_HEIGHT - tile.y,
    }));
    const series: PlotSeries[] = [
      { name: 'tiles', kind: 'bar', color: '#60a5fa', bars },
      {
        name: 'largest',
        kind: 'scatter',
        color: '#fb7185',
        points: [...placed.tiles]
          .sort((a, b) => b.node.value - a.node.value)
          .slice(0, 12)
          .map((tile) => ({ x: tile.x + tile.w / 2, y: FRAME_HEIGHT - (tile.y + tile.h / 2) })),
      },
    ];
    return [
      {
        width: FIGURE_PANEL_WIDTH,
        height: FIGURE_PANEL_HEIGHT,
        title: `Treemap · ${this.state.layout}`,
        xLabel: 'x',
        yLabel: 'y',
        xDomain: [0, FRAME_WIDTH],
        yDomain: [0, FRAME_HEIGHT],
        legend: false,
        series,
      },
    ];
  }

  private async sendFigure(): Promise<void> {
    const panels = this.figurePanels();
    const build = this.build;
    const placed = this.placed;
    if (panels.length === 0 || !build || !placed) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载树图数据。' : 'Load treemap data first.');
      return;
    }
    await pushPanelsToFigure(
      this.api,
      { zh: '矩形树图', en: 'Treemap' },
      {
        zh:
          `矩形树图插件导出 ${placed.tiles.length} 个矩形的矢量布局（${this.state.layout}）；总数值 ${fmtMetric(build.root.value)}，` +
          `深度 ${build.maxDepth}，缺失节点 ${build.missingNodes}，面积守恒 ${placed.conserved ? 'PASS' : 'FAIL'}（最大误差 ${placed.maxAreaError.toExponential(2)}）；` +
          `树指纹 ${placed.fingerprint}。`,
        en:
          `Treemap plugin export of ${placed.tiles.length} rectangles (${this.state.layout}); total value ${fmtMetric(build.root.value)}, ` +
          `depth ${build.maxDepth}, ${build.missingNodes} missing nodes, area conservation ${placed.conserved ? 'PASS' : 'FAIL'} (max error ${placed.maxAreaError.toExponential(2)}); ` +
          `tree fingerprint ${placed.fingerprint}.`,
      },
      panels.map((spec, index) => ({ ...panelPlace(index), tag: panelTag(index), spec })),
    );
  }

  private draw() {
    const canvas = this.ctx?.canvas2d;
    if (!canvas) return;
    const w = (canvas.width = canvas.clientWidth || 480);
    const h = (canvas.height = canvas.clientHeight || 360);
    const g = canvas.getContext('2d');
    if (!g) return;
    g.fillStyle = getComputedStyle(canvas).backgroundColor || '#0a0e13';
    g.fillRect(0, 0, w, h);

    const placed = this.placed;
    if (!this.state.hasData || !placed || placed.tiles.length === 0) {
      this.drawEmpty(g, w, h);
      return;
    }
    const scaleX = (w - 8) / FRAME_WIDTH;
    const scaleY = (h - 8) / FRAME_HEIGHT;
    const px = (x: number) => 4 + x * scaleX;
    const py = (y: number) => 4 + y * scaleY;

    // Tiles, coloured by depth or by value.
    let maxValue = 1;
    for (const tile of placed.tiles) maxValue = Math.max(maxValue, tile.node.value);
    for (const tile of placed.tiles) {
      g.fillStyle =
        this.state.colorBy === 'depth'
          ? shade(DEPTH_COLORS[Math.min(tile.node.depth, DEPTH_COLORS.length - 1)]!, 78 + ((tile.node.name.length * 7) % 5) * 6)
          : rampColor(Math.log1p(tile.node.value) / Math.log1p(maxValue));
      g.fillRect(px(tile.x), py(tile.y), Math.max(1, tile.w * scaleX), Math.max(1, tile.h * scaleY));
      g.strokeStyle = 'rgba(10, 14, 19, 0.9)';
      g.lineWidth = 1;
      g.strokeRect(px(tile.x) + 0.5, py(tile.y) + 0.5, Math.max(1, tile.w * scaleX) - 1, Math.max(1, tile.h * scaleY) - 1);
    }

    // Internal frames: a light outline per group.
    g.strokeStyle = 'rgba(226, 232, 240, 0.35)';
    g.lineWidth = 1.5;
    for (const frame of placed.frames) {
      if (frame.node.depth > 1) continue;
      g.strokeRect(px(frame.x) + 1, py(frame.y) + 1, Math.max(1, frame.w * scaleX) - 2, Math.max(1, frame.h * scaleY) - 2);
    }

    if (this.state.showLabels) {
      g.font = `10px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
      g.textAlign = 'left';
      g.textBaseline = 'top';
      for (const tile of placed.tiles) {
        const tileW = tile.w * scaleX;
        const tileH = tile.h * scaleY;
        if (tileW < 42 || tileH < 16) continue;
        g.fillStyle = 'rgba(240, 246, 252, 0.92)';
        const label = tile.node.name.slice(0, Math.max(1, Math.floor(tileW / 7)));
        g.fillText(label, px(tile.x) + 5, py(tile.y) + 5, tileW - 10);
      }
      g.textBaseline = 'alphabetic';
    }
  }

  private drawEmpty(g: CanvasRenderingContext2D, w: number, h: number) {
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '未加载树图数据 — 拖入 .csv (label,size) 文件'
        : 'No treemap data — drop a .csv (label,size) file';
    g.fillText(msg, w / 2, h / 2);
  }
}

/** Largest |area share − value share| over the drawn tiles. */
export function maxShareError(placed: LayoutResult): number {
  let worst = 0;
  for (const tile of placed.tiles) worst = Math.max(worst, Math.abs(tile.areaShare - tile.valueShare));
  return worst;
}

export interface TreemapParseOptions {
  /** '' = auto, 'path' = slash path, otherwise column indices/names. */
  hierarchyColumns: string;
  /** Column holding the value; −1 = the last one. */
  valueColumn: number;
}

/**
 * Read the CSV into tree rows. `hierarchyColumns` decides how a row's path is
 * read: auto (flat or label,parent), a slash path, or declared level columns.
 */
export function parseTreemapRows(
  text: string,
  options: TreemapParseOptions = { hierarchyColumns: '', valueColumn: -1 },
): { rows: TreeRow[]; cycles: number; header: string[] | null } {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  if (lines.length < 2) return { rows: [], cycles: 0, header: null };
  const split = (line: string) => line.split(/[,\t]/).map((cell) => cell.trim());
  const first = split(lines[0]!);
  // The *value* cell decides: a flat `label,size` row has a numeric last cell,
  // while a header (`label,size`) does not. Testing every cell would misread
  // the labels of a header-less file as a header and drop its first row.
  const firstValueIndex = options.valueColumn < 0 ? first.length - 1 : Math.min(options.valueColumn, first.length - 1);
  const hasHeader = readNumericToken(first[firstValueIndex] ?? '') === null;
  const header = hasHeader ? first : null;
  const dataLines = hasHeader ? lines.slice(1) : lines;
  const valueIndex = (row: string[]): number =>
    options.valueColumn < 0 ? row.length - 1 : Math.min(options.valueColumn, row.length - 1);

  const declaration = options.hierarchyColumns.trim();
  const levelSpec = declaration !== '' && declaration !== 'path' ? declaration.split(/[,;]/).map((part) => part.trim()) : [];
  const nameIndexes = levelSpec.map((part) => (/^\d+$/.test(part) ? Number(part) : header ? header.indexOf(part) : -1));

  if (nameIndexes.length > 0 && nameIndexes.every((index) => index >= 0)) {
    const rows: TreeRow[] = [];
    dataLines.forEach((line, index) => {
      const cells = split(line);
      const path = nameIndexes.map((column) => cells[column] ?? '').filter((segment) => segment !== '');
      const value = readNumericToken(cells[valueIndex(cells)] ?? '');
      if (path.length === 0 || value === null) return;
      rows.push({ path, value, row: index + (hasHeader ? 2 : 1) });
    });
    return { rows, cycles: 0, header };
  }
  if (declaration === 'path') {
    const rows: TreeRow[] = [];
    dataLines.forEach((line, index) => {
      const cells = split(line);
      const path = (cells[0] ?? '').split(/[/>\\|]/).map((segment) => segment.trim()).filter((segment) => segment !== '');
      const value = readNumericToken(cells[valueIndex(cells)] ?? '');
      if (path.length === 0 || value === null) return;
      rows.push({ path, value, row: index + (hasHeader ? 2 : 1) });
    });
    return { rows, cycles: 0, header };
  }

  // Auto: two columns are flat, three or more are label,parent,size.
  const hasParent = dataLines.some((line) => split(line).length >= 3);
  if (hasParent) {
    const parentRows = dataLines.map((line, index) => {
      const cells = split(line);
      const size = readNumericToken(cells[valueIndex(cells)] ?? '');
      return {
        name: cells[0] ?? '',
        parent: cells[1] ?? '',
        value: size === null ? 0 : size,
        row: index + (hasHeader ? 2 : 1),
      };
    });
    // A row that names a group is a declaration: its size may be 0 (the schema
    // template writes exactly that) and reporting it as a zero value would be
    // wrong — the group's area comes from its children.
    const groups = new Set(parentRows.map((row) => row.parent).filter((name) => name !== ''));
    const resolved = resolveParentChains(
      parentRows
        .filter((row) => row.name !== '')
        .map((row) => ({ ...row, declaration: groups.has(row.name) })),
    );
    return { rows: resolved.paths, cycles: resolved.cycles, header };
  }
  const rows: TreeRow[] = [];
  dataLines.forEach((line, index) => {
    const cells = split(line);
    const value = readNumericToken(cells[valueIndex(cells)] ?? '');
    const name = cells[0] ?? '';
    if (name === '' || value === null) return;
    rows.push({ path: [name], value, row: index + (hasHeader ? 2 : 1) });
  });
  return { rows, cycles: 0, header };
}

/**
 * Legacy parser kept for the built-in plugin tests: a `TNode` tree with the
 * root wrapper, or null when the file carries no usable hierarchy.
 */
export function parseTreemapData(text: string): TNode | null {
  const parsed = parseTreemapRows(text, { hierarchyColumns: '', valueColumn: -1 });
  const build = buildTree(parsed.rows, { maxNodes: MAX_TREE_NODES });
  if (build.root.children.length === 0) return null;
  let index = 0;
  const toLegacy = (node: TreeModel): TNode => ({
    name: node.name,
    size: node.value,
    depth: node.depth,
    index: index++,
    children: node.children.map(toLegacy),
  });
  return {
    name: 'root',
    size: build.root.value,
    depth: 0,
    index: index++,
    children: build.root.children.map(toLegacy),
  };
}

/** Tint a hex color toward white by `amount` (0-100). */
function shade(hex: string, amount: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const v = parseInt(m[1]!, 16);
  const r = (v >> 16) & 255;
  const g = (v >> 8) & 255;
  const b = v & 255;
  const f = amount / 100;
  const mix = (c: number) => Math.round(c + (255 - c) * f);
  const hh = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return `#${hh(mix(r))}${hh(mix(g))}${hh(mix(b))}`;
}

/** teal → amber ramp for the value semantics. */
function rampColor(t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const from: [number, number, number] = [45, 212, 191];
  const to: [number, number, number] = [251, 191, 36];
  const parts = [0, 1, 2].map((i) => Math.round(from[i]! + (to[i]! - from[i]!) * clamped));
  return `rgb(${parts[0]},${parts[1]},${parts[2]})`;
}

export default function createTreemapPlugin(): Plugin {
  return new TreemapPlugin();
}
