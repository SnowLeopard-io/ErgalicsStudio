// ==========================================================================
// Example plugin: Bubble Chart (气泡图) — research-grade
//
// Renders (x, y, size [colour]) rows as bubbles. The size → pixel mapping is
// an explicit model: by default the bubble *area* is proportional to the
// value. (The legacy mapping made the radius linear in the value, so areas
// grew with its square and exaggerated differences.) Overlap and occlusion
// are measured in a fixed reference frame, so the published diagnostics do
// not depend on the window size and a rerun gives the same numbers.
// ==========================================================================

import type {
  ParamDefinition,
  Plugin,
  PluginApi,
  ContainerCapabilities,
} from '@ergalics/plugin-sdk';
import type { PlotSpec } from '@ergalics/plugin-sdk/plot';
import { actionButton, actionFired, exportRowsCsv } from '@ergalics/plugin-sdk/tools';
import {
  FIGURE_PANEL_HEIGHT,
  FIGURE_PANEL_WIDTH,
  clearScienceOutputs,
  fmtMetric,
  setScienceOutputs,
  type ScienceMetric,
} from '@ergalics/plugin-sdk/bridges';
import { plotGeometry } from '@ergalics/plugin-sdk/plot';
import { bi } from '../../shared/chartStats';
import {
  cellRng,
  clampNumber,
  dataFingerprint,
  readNumericToken,
  readSeed,
  seedParam,
} from '../../shared/chartResearch';
import { figureActionButton, figureActionFired, sendChartToFigure } from '../shared/figure';

export { bubbleChartManifest } from './manifest';
import { bubbleChartManifest } from './manifest';

export type SizeEncoding = 'area' | 'radius';
export type SizeScale = 'linear' | 'sqrt' | 'log';
export type ColorScale = 'auto' | 'continuous' | 'categorical' | 'solid';
export type LabelMode = 'none' | 'index' | 'size';

/** One source row: `x y size [colour|category]`. */
export interface Bubble {
  /** 0-based position among the accepted rows. */
  index: number;
  x: number;
  y: number;
  /** Size value as read; zero and negative values are reported, never clamped. */
  size: number;
  /** Numeric 4th column. */
  c?: number;
  /** Non-numeric 4th column, a category. */
  group?: string;
}

export interface BubbleModel {
  sizeEncoding: SizeEncoding;
  sizeScale: SizeScale;
  /** Pixel radius of the largest bubble. */
  maxRadius: number;
  colorScale: ColorScale;
  opacity: number;
  /** Random displacement up to ±jitter × max radius. */
  jitter: number;
  seed: number;
}

/** A bubble as it is laid out; the same record feeds the canvas, the tooltip, the CSV and the panel. */
export interface BubbleMark {
  index: number;
  x: number;
  y: number;
  size: number;
  /** Pixel radius; 0 when the size cannot be encoded. */
  radius: number;
  /** Encoded magnitude relative to the largest bubble, in [0, 1]. */
  level: number;
  drawn: boolean;
  /** Why the bubble is not drawn; '' when it is. */
  note: string;
  /** Category label or the raw colour value. */
  fourth: string;
  color: string;
  /** Seeded jitter offsets in pixels (both 0 when jitter = 0). */
  dx: number;
  dy: number;
}

export interface ColorScheme {
  kind: 'continuous' | 'categorical' | 'solid';
  min: number;
  max: number;
  /** In first-appearance order. */
  categories: Array<{ name: string; count: number; color: string }>;
  colorOf: (bubble: Bubble) => string;
}

export interface OverlapReport {
  /** Pairs of drawn bubbles whose discs intersect in the reference frame. */
  pairs: number;
  /** Drawn bubbles that intersect at least one other bubble. */
  touching: number;
  /** Drawn bubbles lying entirely inside another bubble. */
  hidden: number;
}

interface State extends BubbleModel {
  hasData: boolean;
  labels: LabelMode;
}

/** Side of the square reference frame the diagnostics are measured in (pixels). */
export const REFERENCE_SIDE = 600;
/** Bubbles drawn as outlines in the Figure Studio panel. */
const FIGURE_MAX_BUBBLES = 800;
const RING_SEGMENTS = 24;
const MAX_BUBBLES = 10_000;
/** Rows with an inline text label; beyond that the labels would only add clutter. */
const LABEL_LIMIT = 80;
/** Categories listed in the legend and the science strip. */
const LEGEND_LIMIT = 10;

const PALETTE = ['#2dd4bf', '#fbbf24', '#60a5fa', '#a78bfa', '#f472b6', '#34d399', '#fb7185', '#facc15', '#c084fc', '#38bdf8'];
const SOLID_COLOR = '#2dd4bf';
const UNCOLORED = '#94a3b8';

const RADIUS_MIN = 5;
const RADIUS_MAX = 60;
const ALPHA_MIN = 0.1;
const ALPHA_MAX = 1;
const JITTER_MAX = 1;

/** Parse `x y size [colour|category]` per line; a non-numeric 4th token is a category. */
export function parseBubbles(text: string): Bubble[] {
  const bubbles: Bubble[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (bubbles.length >= MAX_BUBBLES) break;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const parts = trimmed.split(/[\s,]+/);
    const x = readNumericToken(parts[0] ?? '');
    const y = readNumericToken(parts[1] ?? '');
    const size = readNumericToken(parts[2] ?? '');
    if (x === null || y === null || size === null) continue;
    const fourth = parts[3];
    const c = fourth === undefined ? null : readNumericToken(fourth);
    bubbles.push({
      index: bubbles.length,
      x,
      y,
      size,
      ...(c !== null ? { c } : fourth !== undefined ? { group: fourth } : {}),
    });
  }
  return bubbles;
}

/** The magnitude a radius is derived from; NaN when the scale is undefined for this value. */
export function transformSize(size: number, scale: SizeScale): number {
  if (scale === 'sqrt') return size < 0 ? NaN : Math.sqrt(size);
  if (scale === 'log') return size <= 0 ? NaN : Math.log(size);
  return size;
}

/**
 * Pixel radius of a bubble whose transformed size is `u` when the largest
 * bubble has `uMax`:
 *   area   — π r² ∝ u, so the areas keep the ratios of the encoded magnitudes;
 *   radius — r ∝ u; the areas then grow with the square of the magnitude.
 * There is no offset: a zero magnitude has a zero radius.
 */
export function bubbleRadius(u: number, uMax: number, model: Pick<BubbleModel, 'sizeEncoding' | 'maxRadius'>): number {
  if (!(u > 0) || !(uMax > 0)) return 0;
  const level = u / uMax;
  return model.sizeEncoding === 'area' ? model.maxRadius * Math.sqrt(level) : model.maxRadius * level;
}

/** Colour semantics of the 4th column: a continuous ramp, category swatches, or one solid colour. */
export function resolveColors(bubbles: readonly Bubble[], scale: ColorScale): ColorScheme {
  const solid: ColorScheme = { kind: 'solid', min: 0, max: 1, categories: [], colorOf: () => SOLID_COLOR };
  const numeric = bubbles.filter((b) => b.c !== undefined);
  const kind: ColorScheme['kind'] =
    scale === 'auto'
      ? bubbles.length > numeric.length
        ? 'categorical'
        : numeric.length > 0
          ? 'continuous'
          : 'solid'
      : scale === 'continuous' && numeric.length === 0
        ? 'solid'
        : scale;
  if (kind === 'solid') return solid;
  if (kind === 'categorical') {
    const categories: ColorScheme['categories'] = [];
    const lookup = new Map<string, number>();
    for (const bubble of bubbles) {
      const name = bubble.group ?? String(bubble.c ?? '—');
      let at = lookup.get(name);
      if (at === undefined) {
        at = categories.length;
        lookup.set(name, at);
        categories.push({ name, count: 0, color: PALETTE[at % PALETTE.length]! });
      }
      categories[at]!.count += 1;
    }
    return {
      kind,
      min: 0,
      max: 1,
      categories,
      colorOf: (bubble) => categories[lookup.get(bubble.group ?? String(bubble.c ?? '—')) ?? 0]?.color ?? UNCOLORED,
    };
  }
  let min = Infinity;
  let max = -Infinity;
  for (const bubble of numeric) {
    if (bubble.c! < min) min = bubble.c!;
    if (bubble.c! > max) max = bubble.c!;
  }
  const span = max - min || 1;
  return {
    kind,
    min,
    max,
    categories: [],
    colorOf: (bubble) => (bubble.c === undefined ? UNCOLORED : ramp((bubble.c - min) / span)),
  };
}

/**
 * Lay every bubble out under the model: radius, colour and the seeded jitter.
 * The radii are frame-independent pixels; the canvas and the reference frame
 * only place them.
 */
export function layoutBubbles(bubbles: readonly Bubble[], model: BubbleModel): BubbleMark[] {
  let uMax = 0;
  for (const bubble of bubbles) {
    uMax = Math.max(uMax, transformSize(bubble.size, model.sizeScale) || 0);
  }
  const scheme = resolveColors(bubbles, model.colorScale);
  const reach = model.jitter * model.maxRadius;
  return bubbles.map((bubble) => {
    const u = transformSize(bubble.size, model.sizeScale);
    const radius = bubbleRadius(u, uMax, model);
    const rng = cellRng(model.seed, bubble.index, 7);
    const dx = reach > 0 ? (rng() * 2 - 1) * reach : 0;
    const dy = reach > 0 ? (rng() * 2 - 1) * reach : 0;
    const drawn = radius > 0;
    const note = !drawn
      ? bubble.size === 0
        ? 'zero size'
        : bubble.size < 0
          ? 'negative size'
          : `undefined on the ${model.sizeScale} scale`
      : '';
    return {
      index: bubble.index,
      x: bubble.x,
      y: bubble.y,
      size: bubble.size,
      radius: drawn ? radius : 0,
      level: drawn && u > 0 ? u / uMax : 0,
      drawn,
      note,
      fourth: bubble.group ?? String(bubble.c ?? ''),
      color: scheme.colorOf(bubble),
      dx,
      dy,
    };
  });
}

/**
 * Overlap and occlusion of the drawn bubbles, measured in the square
 * reference frame with the centres spread over its full side. A uniform grid
 * keeps this near-linear in the number of bubbles.
 */
export function overlapDiagnostics(marks: readonly BubbleMark[]): OverlapReport {
  const drawn = marks.filter((m) => m.drawn);
  const report: OverlapReport = { pairs: 0, touching: 0, hidden: 0 };
  if (drawn.length < 2) return report;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let rMax = 0;
  for (const m of drawn) {
    if (m.x < minX) minX = m.x;
    if (m.x > maxX) maxX = m.x;
    if (m.y < minY) minY = m.y;
    if (m.y > maxY) maxY = m.y;
    rMax = Math.max(rMax, m.radius);
  }
  const px: number[] = new Array(drawn.length);
  const py: number[] = new Array(drawn.length);
  drawn.forEach((m, i) => {
    px[i] = (REFERENCE_SIDE * (m.x - minX)) / (maxX - minX || 1) + m.dx;
    py[i] = (REFERENCE_SIDE * (m.y - minY)) / (maxY - minY || 1) + m.dy;
  });
  // Any disc that touches or contains bubble i has its centre within 2·rMax.
  const cell = 2 * rMax || 1;
  const grid = new Map<string, number[]>();
  drawn.forEach((_, i) => {
    const key = `${Math.floor(px[i]! / cell)},${Math.floor(py[i]! / cell)}`;
    const bucket = grid.get(key);
    if (bucket) bucket.push(i);
    else grid.set(key, [i]);
  });
  const touching = new Array<boolean>(drawn.length).fill(false);
  const hidden = new Array<boolean>(drawn.length).fill(false);
  for (let i = 0; i < drawn.length; i += 1) {
    const cx = Math.floor(px[i]! / cell);
    const cy = Math.floor(py[i]! / cell);
    for (let gx = cx - 1; gx <= cx + 1; gx += 1) {
      for (let gy = cy - 1; gy <= cy + 1; gy += 1) {
        for (const j of grid.get(`${gx},${gy}`) ?? []) {
          if (j <= i) continue;
          const deltaX = px[i]! - px[j]!;
          const deltaY = py[i]! - py[j]!;
          const distance = Math.hypot(deltaX, deltaY);
          const ri = drawn[i]!.radius;
          const rj = drawn[j]!.radius;
          if (distance < ri + rj) {
            report.pairs += 1;
            touching[i] = true;
            touching[j] = true;
          }
          // Entirely inside the other disc (a hair of tolerance for equal discs).
          if (rj > ri && distance + ri <= rj + 1e-9) hidden[i] = true;
          if (ri > rj && distance + rj <= ri + 1e-9) hidden[j] = true;
        }
      }
    }
  }
  report.touching = touching.filter(Boolean).length;
  report.hidden = hidden.filter(Boolean).length;
  return report;
}

export class BubbleChartPlugin implements Plugin {
  readonly manifest = bubbleChartManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  /** Raw source text, hashed into the published fingerprint. */
  private source = '';
  private bubbles: Bubble[] = [];
  private marks: BubbleMark[] = [];
  private state: State = {
    hasData: false,
    sizeEncoding: 'area',
    sizeScale: 'linear',
    maxRadius: 30,
    colorScale: 'auto',
    opacity: 0.6,
    jitter: 0,
    seed: 42,
    labels: 'none',
  };
  /** Canvas carrying the tooltip listeners. */
  private bound: HTMLCanvasElement | null = null;
  /** Row index of the bubble under the pointer, −1 when none. */
  private hover = -1;
  /** Placement of the last draw, so the tooltip can map pixels back to bubbles. */
  private frame: {
    left: number;
    top: number;
    plotW: number;
    plotH: number;
    minX: number;
    minY: number;
    rangeX: number;
    rangeY: number;
    order: BubbleMark[];
  } | null = null;

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.unbind();
    this.ctx = null;
    this.bubbles = [];
    this.marks = [];
    clearScienceOutputs(this.manifest.id);
  }

  async activate(context: { container: ContainerCapabilities }) {
    this.ctx = context.container;
    this.bindPointer();
  }

  async deactivate() {
    this.unbind();
  }

  render(container: ContainerCapabilities) {
    this.ctx = container;
    this.bindPointer();
    this.draw();
  }

  updateParams(params: Record<string, unknown>) {
    if (typeof params.maxSize === 'number') {
      this.state.maxRadius = clampNumber(params.maxSize, RADIUS_MIN, RADIUS_MAX, this.state.maxRadius);
    }
    if (typeof params.opacity === 'number') {
      this.state.opacity = clampNumber(params.opacity, ALPHA_MIN, ALPHA_MAX, this.state.opacity);
    }
    const colorScale = params.colorScale ?? params.colorBy;
    if (
      colorScale === 'auto' ||
      colorScale === 'continuous' ||
      colorScale === 'categorical' ||
      colorScale === 'solid'
    ) {
      this.state.colorScale = colorScale;
    }
    if (params.sizeEncoding === 'area' || params.sizeEncoding === 'radius') {
      this.state.sizeEncoding = params.sizeEncoding;
    }
    if (params.sizeScale === 'linear' || params.sizeScale === 'sqrt' || params.sizeScale === 'log') {
      this.state.sizeScale = params.sizeScale;
    }
    if (typeof params.jitter === 'number') {
      this.state.jitter = clampNumber(params.jitter, 0, JITTER_MAX, this.state.jitter);
    }
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
    if (params.labels === 'none' || params.labels === 'index' || params.labels === 'size') {
      this.state.labels = params.labels;
    }
    // Recompute first: the export and the Figure Studio panel must reflect the
    // model submitted in this very payload.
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
    const range = (key: string, en: string, zhLabel: string, min: number, max: number, step: number, value: number) => ({
      key,
      label: en,
      labelI18n: { 'zh-CN': zhLabel, 'en-US': en },
      type: 'range' as const,
      min,
      max,
      step,
      value,
    });
    return [
      {
        key: 'sizeEncoding',
        label: 'Size Encoding',
        labelI18n: { 'zh-CN': '尺寸编码', 'en-US': 'Size Encoding' },
        type: 'select',
        value: this.state.sizeEncoding,
        options: [
          option('area', 'Area ∝ value', '面积 ∝ 数值'),
          option('radius', 'Radius ∝ value', '半径 ∝ 数值'),
        ],
        hint: zh
          ? '面积映射如实保留比例；半径映射下面积按数值的平方增长，会夸大差异。'
          : 'The area mapping keeps ratios truthful; with the radius mapping areas grow with the square of the value and exaggerate differences.',
      },
      {
        key: 'sizeScale',
        label: 'Size Scale',
        labelI18n: { 'zh-CN': '尺寸刻度', 'en-US': 'Size Scale' },
        type: 'select',
        value: this.state.sizeScale,
        options: [
          option('linear', 'Linear', '线性'),
          option('sqrt', 'Square root', '平方根'),
          option('log', 'Logarithmic', '对数'),
        ],
        hint: zh
          ? '数值映射到尺寸前做的变换。对数刻度只对正尺寸有定义，零与负值不绘制。'
          : 'Transform applied to the value before it sets the size. The log scale is defined for positive sizes only; zero and negative sizes are not drawn.',
      },
      range('maxSize', 'Max Bubble Size', '最大气泡', RADIUS_MIN, RADIUS_MAX, 1, this.state.maxRadius),
      {
        key: 'colorScale',
        label: 'Color Meaning',
        labelI18n: { 'zh-CN': '颜色含义', 'en-US': 'Color Meaning' },
        type: 'select',
        value: this.state.colorScale,
        options: [
          option('auto', 'Automatic', '自动'),
          option('continuous', 'Continuous value', '连续数值'),
          option('categorical', 'Category', '分类'),
          option('solid', 'Single color', '单色'),
        ],
        hint: zh
          ? '第四列为数值时用连续色带，为文字时用分类配色；图例随含义切换。'
          : 'A numeric 4th column becomes a continuous ramp, a text column a categorical palette; the legend follows.',
      },
      range('opacity', 'Opacity α', '透明度 α', ALPHA_MIN, ALPHA_MAX, 0.05, this.state.opacity),
      range('jitter', 'Jitter', '抖动', 0, JITTER_MAX, 0.05, this.state.jitter),
      {
        ...seedParam(this.state.seed, zh),
        hint: zh
          ? '固定种子后，抖动位移逐个气泡可复现。'
          : 'A fixed seed keeps the jitter offsets reproducible bubble by bubble.',
      },
      {
        key: 'labels',
        label: 'Point Labels',
        labelI18n: { 'zh-CN': '点标注', 'en-US': 'Point Labels' },
        type: 'select',
        value: this.state.labels,
        options: [
          option('none', 'None', '无'),
          option('index', 'Row number', '行号'),
          option('size', 'Size value', '尺寸值'),
        ],
        hint: zh
          ? `至多 ${LABEL_LIMIT} 个气泡时在气泡旁标注；悬停可查看任意气泡的数据。`
          : `Labels are drawn next to the bubbles for up to ${LABEL_LIMIT} bubbles; hover any bubble for its data.`,
      },
      actionButton('exportCsv', 'Export CSV', '导出 CSV'),
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    const bubbles = parseBubbles(text);
    if (bubbles.length === 0) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? '未找到有效的气泡数据（至少需要 x y size 三列）'
          : 'No valid bubble data found (need at least x, y, size columns)',
      );
      return;
    }
    this.source = text;
    this.bubbles = bubbles;
    this.state.hasData = true;
    this.hover = -1;
    this.api.reportDataScale(bubbles.length);
    this.refresh();
  }

  /** Recompute the layout, then draw and publish. */
  private refresh(): void {
    this.marks = this.state.hasData ? layoutBubbles(this.bubbles, this.state) : [];
    this.draw();
    this.publish();
  }

  private publish(): void {
    if (!this.state.hasData || this.bubbles.length === 0) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const scheme = resolveColors(this.bubbles, s.colorScale);
    const report = overlapDiagnostics(this.marks);
    const metrics: ScienceMetric[] = [];
    let drawn = 0;
    let sizeMin = Infinity;
    let sizeMax = -Infinity;
    for (const m of this.marks) {
      if (m.drawn) drawn += 1;
      if (m.size < sizeMin) sizeMin = m.size;
      if (m.size > sizeMax) sizeMax = m.size;
    }
    metrics.push({ key: 'pointCount', label: 'points', value: String(this.marks.length), severity: 'info' });
    metrics.push({ key: 'drawn', label: 'drawn', value: String(drawn), severity: 'info' });
    if (drawn < this.marks.length) {
      metrics.push({
        key: 'rejected',
        label: 'not drawn',
        value: String(this.marks.length - drawn),
        severity: 'warn',
        hint: bi(
          api,
          'Rows whose size is zero or negative, or undefined on a log scale. They are left out, never clamped.',
          '尺寸为零、为负，或在对数刻度上无定义的行。这些行被排除，不做截断。',
        ),
      });
    }
    metrics.push({ key: 'sizeMin', label: 'size min', value: fmtMetric(sizeMin), severity: 'info' });
    metrics.push({ key: 'sizeMax', label: 'size max', value: fmtMetric(sizeMax), severity: 'info' });
    metrics.push({
      key: 'sizeEncoding',
      label: 'size encoding',
      value: s.sizeEncoding,
      severity: s.sizeEncoding === 'radius' ? 'warn' : 'info',
      hint: bi(
        api,
        'area: π r² ∝ value, so ratios stay truthful. radius: r ∝ value, so areas grow with the square and exaggerate differences.',
        'area：π r² ∝ 数值，比例如实。radius：r ∝ 数值，面积按平方增长，会夸大差异。',
      ),
    });
    metrics.push({ key: 'sizeScale', label: 'size scale', value: s.sizeScale, severity: 'info' });
    metrics.push({ key: 'maxRadius', label: 'max radius', value: `${s.maxRadius} px`, severity: 'info' });
    metrics.push({
      key: 'overlapPairs',
      label: 'overlap pairs',
      value: String(report.pairs),
      severity: 'info',
      hint: bi(
        api,
        `Intersecting bubble pairs among the ${drawn} drawn bubbles, measured in the ${REFERENCE_SIDE} × ${REFERENCE_SIDE} reference frame.`,
        `${drawn} 个已绘制气泡中相交的对数，在 ${REFERENCE_SIDE} × ${REFERENCE_SIDE} 参考帧中测得。`,
      ),
    });
    metrics.push({
      key: 'hidden',
      label: 'hidden',
      value: String(report.hidden),
      severity: report.hidden > 0 ? 'warn' : 'ok',
      hint: bi(api, 'Bubbles lying entirely inside another bubble.', '完全落在另一个气泡内部的气泡数。'),
    });
    metrics.push({ key: 'colorKind', label: 'colour', value: scheme.kind, severity: 'info' });
    if (scheme.kind === 'continuous') {
      metrics.push({ key: 'colorMin', label: 'colour min', value: fmtMetric(scheme.min), severity: 'info' });
      metrics.push({ key: 'colorMax', label: 'colour max', value: fmtMetric(scheme.max), severity: 'info' });
    }
    for (const category of scheme.categories.slice(0, LEGEND_LIMIT)) {
      metrics.push({
        key: `cat:${category.name}`,
        label: shortLabel(category.name),
        value: String(category.count),
        severity: 'info',
      });
    }
    metrics.push({
      key: 'jitter',
      label: 'jitter',
      value: fmtMetric(s.jitter),
      severity: s.jitter > 0 ? 'warn' : 'info',
      hint: bi(
        api,
        'Seeded random displacement of up to ±jitter × max radius; the plotted positions are then no longer exact.',
        '最大 ±jitter × 最大半径 的固定种子随机位移；开启后图上的位置不再精确。',
      ),
    });
    metrics.push({ key: 'alpha', label: 'α', value: fmtMetric(s.opacity), severity: 'info' });
    metrics.push({ key: 'seed', label: 'seed', value: String(s.seed), severity: 'info' });
    metrics.push({
      key: 'dataHash',
      label: 'data fingerprint',
      value: dataFingerprint(this.source),
      severity: 'info',
      hint: bi(api, 'FNV-1a ×2 of the source text; identifies the loaded rows.', '源文本的双重 FNV-1a 指纹，标识已载入的数据行。'),
    });
    setScienceOutputs(this.manifest.id, metrics);
  }

  /** One row per source bubble: what was drawn and why, for row-by-row reconciliation. */
  private exportCsv() {
    if (this.marks.length === 0) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载气泡数据。' : 'Load bubble data first.');
      return;
    }
    const rows = this.marks.map((m) => [
      m.index + 1,
      m.x,
      m.y,
      m.size,
      m.fourth,
      m.drawn ? 'yes' : 'no',
      m.note,
      m.level,
      m.radius,
      Math.PI * m.radius * m.radius,
      m.dx,
      m.dy,
      m.color,
    ]);
    exportRowsCsv(
      this.api,
      'bubble-chart',
      ['row', 'x', 'y', 'size', 'fourth', 'drawn', 'note', 'level', 'radiusPx', 'areaPx2', 'jitterX', 'jitterY', 'color'],
      rows,
    );
  }

  /**
   * The vector spec has no sized marker, so every bubble becomes a closed
   * outline of its true radius. Linear axes pad an explicit domain out to
   * whole ticks, so the pixels-per-unit are read back from the panel's own
   * geometry and the domain is grown until every outline fits inside it.
   */
  private figureSpec(): PlotSpec | null {
    const drawn = this.marks.filter((m) => m.drawn);
    if (drawn.length === 0) return null;
    const step = Math.max(1, Math.ceil(drawn.length / FIGURE_MAX_BUBBLES));
    const shown: BubbleMark[] = [];
    for (let i = 0; i < drawn.length; i += step) shown.push(drawn[i]!);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let rMax = 0;
    for (const m of shown) {
      if (m.x < minX) minX = m.x;
      if (m.x > maxX) maxX = m.x;
      if (m.y < minY) minY = m.y;
      if (m.y > maxY) maxY = m.y;
      rMax = Math.max(rMax, m.radius);
    }
    const spanX = maxX - minX || 1;
    const spanY = maxY - minY || 1;
    const build = (padX: number, padY: number, sx: number, sy: number): PlotSpec => ({
      width: FIGURE_PANEL_WIDTH,
      height: FIGURE_PANEL_HEIGHT,
      title: 'Bubble chart',
      xLabel: 'x',
      yLabel: 'y',
      xDomain: [minX - padX, maxX + padX],
      yDomain: [minY - padY, maxY + padY],
      grid: true,
      legend: false,
      ticks: 4,
      series: shown.map((m) => ({
        name: `#${m.index + 1}`,
        kind: 'line' as const,
        color: m.color,
        points: ringPoints(m, sx, sy),
      })),
    });
    let padX = spanX * 0.1 + rMax;
    let padY = spanY * 0.1 + rMax;
    let geometry = plotGeometry(build(padX, padY, 1, 1));
    let sx = geometry.plotW / (geometry.xDom[1] - geometry.xDom[0]);
    let sy = geometry.plotH / (geometry.yDom[1] - geometry.yDom[0]);
    for (let pass = 0; pass < 12; pass += 1) {
      sx = geometry.plotW / (geometry.xDom[1] - geometry.xDom[0]);
      sy = geometry.plotH / (geometry.yDom[1] - geometry.yDom[0]);
      const rx = rMax / sx;
      const ry = rMax / sy;
      const fits =
        minX - rx >= geometry.xDom[0] - 1e-9 &&
        maxX + rx <= geometry.xDom[1] + 1e-9 &&
        minY - ry >= geometry.yDom[0] - 1e-9 &&
        maxY + ry <= geometry.yDom[1] + 1e-9;
      if (fits) break;
      padX = Math.max(padX * 1.2, rx * 1.15);
      padY = Math.max(padY * 1.2, ry * 1.15);
      geometry = plotGeometry(build(padX, padY, 1, 1));
    }
    return build(padX, padY, sx, sy);
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    if (!spec) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载气泡数据。' : 'Load bubble data first.');
      return;
    }
    const s = this.state;
    const shown = spec.series.length;
    const scheme = resolveColors(this.bubbles, s.colorScale);
    await sendChartToFigure(
      this.api,
      spec,
      { zh: '气泡图', en: 'Bubble Chart' },
      {
        zh:
          `气泡图插件导出 ${shown} 个气泡的轮廓，半径与画布一致（${s.sizeEncoding === 'area' ? '面积' : '半径'} ∝ ${s.sizeScale} 刻度上的尺寸，最大 ${s.maxRadius} px）` +
          `${shown < this.marks.length ? `，共 ${this.marks.length} 个气泡，按固定步长抽样` : ''}；颜色为${{ continuous: '连续数值', categorical: '分类', solid: '单色' }[scheme.kind]}。`,
        en:
          `Bubble-chart plugin export of ${shown} bubble outlines at their canvas radii (${s.sizeEncoding} ∝ size on the ${s.sizeScale} scale, max ${s.maxRadius} px)` +
          `${shown < this.marks.length ? `; ${this.marks.length} bubbles in total, sampled at a fixed stride` : ''}; colour is ${{ continuous: 'the continuous value', categorical: 'the category', solid: 'solid' }[scheme.kind]}.`,
      },
    );
  }

  // ---- tooltip data source ---------------------------------------------------

  private bindPointer(): void {
    const canvas = this.ctx?.canvas2d;
    if (!canvas || this.bound === canvas) return;
    this.unbind();
    if (typeof canvas.addEventListener !== 'function') return;
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    this.bound = canvas;
  }

  private unbind(): void {
    const canvas = this.bound;
    if (!canvas) return;
    if (typeof canvas.removeEventListener === 'function') {
      canvas.removeEventListener('pointermove', this.onPointerMove);
      canvas.removeEventListener('pointerleave', this.onPointerLeave);
    }
    this.bound = null;
    this.hover = -1;
  }

  private onPointerMove = (event: PointerEvent): void => {
    const canvas = this.bound;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / (rect.width || 1)) * canvas.width;
    const y = ((event.clientY - rect.top) / (rect.height || 1)) * canvas.height;
    const hit = this.bubbleAt(x, y);
    if (hit !== this.hover) {
      this.hover = hit;
      this.draw();
    }
  };

  private onPointerLeave = (): void => {
    if (this.hover !== -1) {
      this.hover = -1;
      this.draw();
    }
  };

  /** Row index of the topmost drawn bubble under a canvas pixel, −1 when none. */
  private bubbleAt(x: number, y: number): number {
    const frame = this.frame;
    if (!frame) return -1;
    for (let k = frame.order.length - 1; k >= 0; k -= 1) {
      const m = frame.order[k]!;
      const cx = frame.left + ((m.x - frame.minX) / frame.rangeX) * frame.plotW + m.dx;
      const cy = frame.top + (1 - (m.y - frame.minY) / frame.rangeY) * frame.plotH + m.dy;
      if (Math.hypot(x - cx, y - cy) <= Math.max(m.radius, 4)) return m.index;
    }
    return -1;
  }

  // ---- drawing ---------------------------------------------------------------

  private draw() {
    const canvas = this.ctx?.canvas2d;
    if (!canvas) return;
    canvas.width = canvas.clientWidth || 400;
    canvas.height = canvas.clientHeight || 300;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.fillStyle = getComputedStyle(canvas).backgroundColor || '#0a0e13';
    g.fillRect(0, 0, canvas.width, canvas.height);

    if (!this.state.hasData || this.bubbles.length === 0) {
      this.frame = null;
      this.drawEmpty(g, canvas);
      return;
    }
    const zh = this.api.locale === 'zh-CN';
    const s = this.state;
    const font = `10px ${zh ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    const scheme = resolveColors(this.bubbles, s.colorScale);
    const report = overlapDiagnostics(this.marks);
    // Largest first: the small bubbles stay visible on top.
    const order = this.marks.filter((m) => m.drawn).sort((a, b) => b.radius - a.radius);
    const margin = { left: 46, right: 104, top: 30, bottom: 34 };
    const plotW = Math.max(10, canvas.width - margin.left - margin.right);
    const plotH = Math.max(10, canvas.height - margin.top - margin.bottom);

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const m of order) {
      if (m.x < minX) minX = m.x;
      if (m.x > maxX) maxX = m.x;
      if (m.y < minY) minY = m.y;
      if (m.y > maxY) maxY = m.y;
    }
    const rangeX = maxX - minX || 1;
    const rangeY = maxY - minY || 1;
    this.frame = { left: margin.left, top: margin.top, plotW, plotH, minX, minY, rangeX, rangeY, order };
    const px = (v: number): number => margin.left + ((v - minX) / rangeX) * plotW;
    const py = (v: number): number => margin.top + (1 - (v - minY) / rangeY) * plotH;

    // Axes and ticks
    g.strokeStyle = 'rgba(148, 163, 184, 0.4)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(margin.left, margin.top);
    g.lineTo(margin.left, canvas.height - margin.bottom);
    g.lineTo(canvas.width - margin.right, canvas.height - margin.bottom);
    g.stroke();
    g.fillStyle = 'rgba(148, 163, 184, 0.7)';
    g.font = font;
    for (let k = 0; k <= 4; k += 1) {
      const t = k / 4;
      g.textAlign = 'center';
      g.fillText(short(minX + rangeX * t), px(minX + rangeX * t), canvas.height - margin.bottom + 14);
      g.textAlign = 'right';
      g.fillText(short(minY + rangeY * t), margin.left - 6, py(minY + rangeY * t) + 3);
    }

    // Model and diagnostics annotation
    g.textAlign = 'left';
    g.fillStyle = 'rgba(148, 163, 184, 0.8)';
    const scaleZh = { linear: '线性', sqrt: '平方根', log: '对数' }[s.sizeScale];
    const scaleEn = { linear: 'linear', sqrt: 'square-root', log: 'log' }[s.sizeScale];
    g.fillText(zh ? `${s.sizeEncoding === 'area' ? '面积' : '半径'} ∝ 尺寸（${scaleZh}）` : `${s.sizeEncoding} ∝ size (${scaleEn})`, margin.left, 12);
    g.fillText(
      zh
        ? `重叠 ${report.pairs} 对 · 遮挡 ${report.hidden}（${REFERENCE_SIDE}×${REFERENCE_SIDE} 参考帧）`
        : `overlap ${report.pairs} pairs · ${report.hidden} hidden (${REFERENCE_SIDE}×${REFERENCE_SIDE} reference frame)`,
      margin.left,
      24,
    );

    // Bubbles
    for (const m of order) {
      g.fillStyle = withAlpha(m.color, s.opacity);
      g.beginPath();
      g.arc(px(m.x) + m.dx, py(m.y) + m.dy, m.radius, 0, Math.PI * 2);
      g.fill();
    }

    // Inline labels
    if (s.labels !== 'none' && order.length <= LABEL_LIMIT) {
      g.font = font;
      g.fillStyle = 'rgba(226, 232, 240, 0.9)';
      g.textAlign = 'left';
      for (const m of order) {
        g.fillText(s.labels === 'index' ? String(m.index + 1) : short(m.size), px(m.x) + m.dx + m.radius + 2, py(m.y) + m.dy + 3);
      }
    }

    // Tooltip: the same mark record that is exported.
    const hovered = this.hover >= 0 ? order.find((m) => m.index === this.hover) : undefined;
    if (hovered) {
      const text = `#${hovered.index + 1}  x ${short(hovered.x)}  y ${short(hovered.y)}  size ${short(hovered.size)}  r ${hovered.radius.toFixed(1)} px`;
      const bx = Math.min(px(hovered.x) + hovered.dx + hovered.radius + 6, canvas.width - text.length * 6 - 16);
      const by = Math.max(4, py(hovered.y) + hovered.dy - hovered.radius - 22);
      g.fillStyle = 'rgba(8, 12, 20, 0.92)';
      g.fillRect(bx, by, text.length * 6 + 10, 16);
      g.strokeStyle = 'rgba(148, 163, 184, 0.6)';
      g.strokeRect(bx, by, text.length * 6 + 10, 16);
      g.fillStyle = '#e2e8f0';
      g.textAlign = 'left';
      g.fillText(text, bx + 5, by + 11);
    }

    // Legends: colour above, size below, in the right-hand column.
    const legendX = canvas.width - margin.right + 14;
    let cursor = margin.top + 4;
    if (scheme.kind === 'categorical' && scheme.categories.length > 1) {
      for (const category of scheme.categories.slice(0, LEGEND_LIMIT)) {
        g.fillStyle = category.color;
        g.fillRect(legendX, cursor, 8, 8);
        g.fillStyle = 'rgba(200, 214, 228, 0.85)';
        g.textAlign = 'left';
        g.fillText(shortLabel(category.name), legendX + 12, cursor + 8);
        cursor += 13;
      }
    } else if (scheme.kind === 'continuous') {
      for (let k = 0; k < 8; k += 1) {
        g.fillStyle = ramp(1 - k / 7);
        g.fillRect(legendX, cursor + k * 9, 10, 9);
      }
      g.fillStyle = 'rgba(200, 214, 228, 0.85)';
      g.textAlign = 'left';
      g.fillText(short(scheme.max), legendX + 14, cursor + 8);
      g.fillText(short(scheme.min), legendX + 14, cursor + 68);
      cursor += 80;
    }
    if (order.length > 0) {
      cursor = Math.max(cursor + 8, canvas.height - margin.bottom - 2 * s.maxRadius - 14);
      // Nested outlines of the largest, a median and the smallest bubble.
      const picks = [...new Set([order[0]!, order[order.length >> 1]!, order[order.length - 1]!])];
      const base = cursor + 2 * s.maxRadius;
      g.strokeStyle = 'rgba(200, 214, 228, 0.7)';
      g.lineWidth = 1;
      for (const m of picks) {
        g.beginPath();
        g.arc(legendX + s.maxRadius, base - m.radius, m.radius, 0, Math.PI * 2);
        g.stroke();
      }
      g.fillStyle = 'rgba(200, 214, 228, 0.85)';
      g.textAlign = 'left';
      for (const m of picks) {
        g.fillText(short(m.size), legendX + 2 * s.maxRadius + 4, base - 2 * m.radius + 8);
      }
    }
  }

  private drawEmpty(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '未加载气泡数据 — 拖入 .csv 文件（x y size [color]）'
        : 'No bubble data — drop a .csv (x y size [color])';
    g.fillText(msg, canvas.width / 2, canvas.height / 2);
  }
}

/** Closed outline of one bubble in data units; a circle of `radius` pixels on the panel. */function ringPoints(mark: BubbleMark, sx: number, sy: number): Array<{ x: number; y: number }> {
  const rx = mark.radius / sx;
  const ry = mark.radius / sy;
  const points: Array<{ x: number; y: number }> = [];
  for (let k = 0; k <= RING_SEGMENTS; k += 1) {
    const angle = (2 * Math.PI * k) / RING_SEGMENTS;
    points.push({
      x: mark.x + mark.dx / sx + rx * Math.cos(angle),
      y: mark.y + mark.dy / sy + ry * Math.sin(angle),
    });
  }
  return points;
}

function shortLabel(name: string): string {
  return name.length > 12 ? `${name.slice(0, 11)}…` : name;
}

function withAlpha(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function ramp(t: number): string {
  const lo = [96, 165, 250];
  const hi = [251, 191, 36];
  const channel = (k: number): number => Math.round(lo[k]! + (hi[k]! - lo[k]!) * Math.max(0, Math.min(1, t)));
  return `#${[channel(0), channel(1), channel(2)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function short(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}k`;
  if (a >= 100) return Number.isInteger(v) ? v.toFixed(0) : v.toPrecision(4);
  if (a >= 1) return v.toFixed(1);
  return v.toFixed(2);
}

export default function createBubbleChartPlugin(): Plugin {
  return new BubbleChartPlugin();
}
