/* Declarative research-plugin specs wired through the shared research shell. */
// researchPlugin — shared shell for the discipline research plugins.
//
// Every plugin contributes a real numerical kernel and a declarative
// manifest; this module owns the parts that must behave identically across
// plugins: deterministic sample data, CSV/TSV import with a data fingerprint,
// parameter state, seeded reproducibility, metric publication, canvas drawing
// (series / table / footnote) and CSV / PNG export.
//
// Pure TypeScript except for the canvas, which is guarded by prepareCanvas().
// ==========================================================================

import type {
  ContainerCapabilities,
  ErgalicsJsonSchema,
  ParamDefinition,
  Plugin,
  PluginApi,
  PluginManifest,
  ValidatedDataPayload,
} from '@ergalics/plugin-sdk';
import { hashString, mulberry32 } from '@ergalics/plugin-sdk';
import {
  actionButton,
  actionFired,
  exportCanvasPng,
  exportRowsCsv,
  notify,
} from '@ergalics/plugin-sdk/tools';
import {
  clearScienceOutputs,
  fmtMetric,
  setScienceOutputs,
  type ScienceMetric,
} from '@ergalics/plugin-sdk/bridges';
import {
  CS,
  drawCard,
  drawFootnote,
  drawHeader,
  drawLegend,
  drawTable,
  plotBox,
  prepareCanvas,
  type PlotBox,
} from './cs-utils';
import {
  drawFrame,
  filledBars,
  fmt,
  strokedPath,
  xScale,
  yScale,
} from './stats-utils';
import { parseTable } from './stats-utils';
import { readSeed } from './chartResearch';

/** Declarative column contract used to build the manifest dataSchema. */
export interface ResearchColumn {
  name: string;
  en: string;
  zh: string;
  unit?: string;
  role?: 'x' | 'y' | 'value' | 'time' | 'group' | 'category' | 'label';
  required?: boolean;
  aliases?: string[];
}

/** One published result metric (bilingual, numeric or formatted string). */
export interface ResearchMetric {
  key: string;
  en: string;
  zh: string;
  value: number | string;
  hintEn?: string;
  hintZh?: string;
}

/** A chart series produced by a kernel. */
export interface ResearchSeries {
  key: string;
  en: string;
  zh: string;
  points: Array<{ x: number; y: number }>;
  color?: string;
  kind?: 'line' | 'scatter' | 'bars';
}

export interface ResearchTable {
  headerEn: string[];
  headerZh: string[];
  rows: Array<Array<string | number>>;
}

export interface ResearchRunInput {
  /** Resolved parameter values, including `seed`. */
  params: Record<string, string | number | boolean>;
  /** Validated data column names (first row) and numeric rows. */
  header: string[];
  rows: number[][];
  seed: number;
  zh: boolean;
}

export interface ResearchRunOutput {
  metrics: ResearchMetric[];
  series?: ResearchSeries[];
  table?: ResearchTable;
  csv?: { baseName: string; header: string[]; rows: Array<Array<string | number>> };
  subtitle?: [string, string];
  footnote?: [string, string];
  warnings?: Array<[string, string]>;
}

export interface ResearchSpec {
  id: string;
  en: string;
  zh: string;
  descEn: string;
  descZh: string;
  /** Unqualified discipline id, e.g. 'chem', 'econ', 'med'. */
  discipline: string;
  /** Semantic column roles, keyed by column name, for cross-plugin mapping. */
  roles?: Record<string, 'x' | 'y' | 'value' | 'time' | 'group' | 'category' | 'label'>;
  tier?: 'research' | 'quasi-research' | 'educational';
  benchmarks?: string[];
  notesEn: string;
  notesZh: string;
  units?: Record<string, string>;
  columns: ResearchColumn[];
  /** Sample rows keyed by column name; also seeds the export template. */
  sample: Array<Record<string, number>>;
  /**
   * Optional seeded synthetic generator. When present the initial table and
   * every seed change regenerate through it, so a fixed seed truly replays the
   * exact same rows; imported data is never overwritten.
   */
  generate?(seed: number): { header: string[]; rows: number[][] };
  /** Parameter definitions; `seed` and action buttons are appended by the shell. */
  params: ParamDefinition[];
  /** Pure kernel — no DOM, no Math.random(), no host calls. */
  run(input: ResearchRunInput): ResearchRunOutput;
}

const SERIES_COLORS = [CS.blue, CS.cyan, CS.amber, CS.violet, CS.green, CS.pink, CS.red];

/** Read a numeric column from a kernel input by name or alias, with NaN for missing cells. */
export function column(input: ResearchRunInput, name: string): number[] {
  const index = input.header.indexOf(name);
  if (index < 0) return [];
  return input.rows.map((row) => row[index] ?? NaN);
}

/** Finite values only — the caller decides how missing cells are disclosed. */
export function finite(values: number[]): number[] {
  return values.filter((v) => Number.isFinite(v));
}

export function mean(values: number[]): number {
  const x = finite(values);
  return x.length ? x.reduce((a, b) => a + b, 0) / x.length : NaN;
}

/** Deterministic synthetic rows: each row passed through the same seeded RNG. */
export function synthetic(
  seed: number,
  n: number,
  header: string[],
  row: (rng: () => number, i: number) => number[],
): { header: string[]; rows: number[][] } {
  const rng = mulberry32(seed >>> 0);
  const rows: number[][] = [];
  for (let i = 0; i < n; i += 1) rows.push(row(rng, i));
  return { header, rows };
}

/** Build a manifest with research metadata, handoff contracts and a data schema. */
export function manifestFor(spec: ResearchSpec): PluginManifest {
  const properties: Record<string, ErgalicsJsonSchema> = {};
  for (const c of spec.columns) {
    properties[c.name] = {
      type: 'number',
      title: c.en,
      description: c.unit ? `unit: ${c.unit}` : undefined,
      'x-ergalics': {
        role: spec.roles?.[c.name] ?? c.role ?? 'value',
        aliases: c.aliases ?? [],
        unit: c.unit,
      },
    };
  }
  return {
    id: spec.id,
    name: spec.en,
    nameI18n: { 'zh-CN': spec.zh, 'en-US': spec.en },
    version: '1.0.0',
    author: 'Ergalics',
    description: spec.descEn,
    descriptionI18n: { 'zh-CN': spec.descZh, 'en-US': spec.descEn },
    license: 'MIT',
    entry: spec.id,
    category: 'scientific',
    research: {
      tier: spec.tier ?? 'research',
      reproducible: true,
      benchmarks: spec.benchmarks ?? [],
      units: spec.units,
      notes: spec.notesEn,
      notesI18n: { 'zh-CN': spec.notesZh, 'en-US': spec.notesEn },
    },
    accepts: ['csv', 'result'],
    emits: ['csv', 'result', 'figure'],
    formats: [
      { extension: '.csv', mimeTypes: ['text/csv'], description: 'numeric table with a header row' },
      { extension: '.tsv', mimeTypes: ['text/tab-separated-values'], description: 'tab-separated numeric table' },
    ],
    dataSchema: {
      id: 'primary',
      kind: 'tabular',
      title: `${spec.en} input table`,
      titleI18n: { 'zh-CN': `${spec.zh}输入表`, 'en-US': `${spec.en} input table` },
      description: spec.descEn,
      extensions: ['.csv', '.tsv'],
      allowExtraColumns: true,
      liveSync: false,
      minRows: 4,
      rowSchema: {
        type: 'object',
        properties,
        required: spec.columns.filter((c) => c.required).map((c) => c.name),
        additionalProperties: true,
      },
      sampleRows: spec.sample.slice(0, 6),
    },
  };
}

function withValues(params: ParamDefinition[], state: Record<string, string | number | boolean>): ParamDefinition[] {
  return params.map((p) => {
    const value = state[p.key];
    if (value === undefined || !('value' in p)) return p;
    if (p.type === 'range' || p.type === 'number') {
      return { ...p, value: typeof value === 'number' ? value : p.value };
    }
    if (p.type === 'select') {
      return { ...p, value: typeof value === 'string' ? value : p.value };
    }
    if (p.type === 'checkbox' || p.type === 'toggle') {
      return { ...p, value: typeof value === 'boolean' ? value : p.value };
    }
    if (p.type === 'text') {
      return { ...p, value: typeof value === 'string' ? value : p.value };
    }
    return p;
  });
}

function initialState(params: ParamDefinition[]): Record<string, string | number | boolean> {
  const state: Record<string, string | number | boolean> = {};
  for (const p of params) {
    if ('value' in p) state[p.key] = p.value as string | number | boolean;
  }
  return state;
}

/** Parse imported delimited text into a numeric table that kernels can consume. */
export function parseNumericTable(text: string): { header: string[]; rows: number[][] } {
  const table = parseTable(text);
  if (table.header.length === 0) throw new Error('表格缺少表头 / table has no header');
  const rows = table.rows.map((r) => r.map((cell) => {
    const value = Number(cell);
    return Number.isFinite(value) ? value : NaN;
  }));
  if (rows.length === 0) throw new Error('表格没有数据行 / table has no data rows');
  return { header: table.header, rows };
}

/** Sample rows in the same numeric shape as an imported table. */
export function sampleTable(spec: ResearchSpec, seed = 42): { header: string[]; rows: number[][] } {
  if (spec.generate) return spec.generate(seed >>> 0);
  const header = spec.columns.map((c) => c.name);
  return { header, rows: spec.sample.map((row) => header.map((name) => row[name] ?? NaN)) };
}

/**
 * Create a fully wired plugin instance from a declarative spec. The returned
 * class is deliberately generic: a new plugin is one `ResearchSpec`, not a
 * new copy of lifecycle / export / rendering code.
 */
export function createResearchPlugin(spec: ResearchSpec): Plugin {
  const manifest = manifestFor(spec);

  class ResearchPlugin implements Plugin {
    readonly manifest = manifest;
    private api!: PluginApi;
    private ctx: ContainerCapabilities | null = null;
    private zh = false;
    private state = initialState(spec.params);
    private table = sampleTable(spec, 42);
    private source = 'synthetic sample';
    private fingerprint = hashString(`${spec.id}:${JSON.stringify(spec.sample)}`);
    private result: ResearchRunOutput | null = null;

    async init(api: PluginApi) {
      this.api = api;
      this.zh = api.locale === 'zh-CN';
      api.onLocaleChange?.((locale) => {
        this.zh = locale === 'zh-CN';
        if (this.result) this.publish(this.result);
        this.draw();
      });
    }

    async destroy() {
      clearScienceOutputs(spec.id);
      this.ctx = null;
    }

    async activate(context: { container: ContainerCapabilities }) {
      this.ctx = context.container;
    }

    async deactivate() {}

    render(container: ContainerCapabilities) {
      this.ctx = container;
      if (!this.result) this.run();
      else this.draw();
    }

    async loadData(file: File) {
      const text = await this.api.readText(file);
      this.table = parseNumericTable(text);
      this.source = file.name || 'imported table';
      this.fingerprint = hashString(text);
      this.run();
    }

    async loadValidatedData(payload: ValidatedDataPayload) {
      await this.loadData(payload.file);
    }

    getParams(): ParamDefinition[] {
      return [
        ...withValues(spec.params, this.state),
        {
          key: 'seed',
          label: 'Seed',
          labelI18n: { 'zh-CN': '随机种子', 'en-US': 'Seed' },
          type: 'number',
          min: 0,
          max: 4294967295,
          step: 1,
          value: Number(this.state.seed ?? 42),
        },
        actionButton('run', 'Recompute', '重新计算', 'primary'),
        actionButton('exportCsv', 'Export CSV', '导出 CSV'),
        actionButton('exportPng', 'Export PNG', '导出 PNG'),
      ];
    }

    updateParams(params: Record<string, unknown>) {
      if (actionFired(params, 'exportCsv')) { this.exportCsv(); return; }
      if (actionFired(params, 'exportPng')) { exportCanvasPng(this.api, this.ctx?.canvas2d, spec.id.replace(/^example\./, '')); return; }
      if (actionFired(params, 'run')) { this.run(); return; }

      let dirty = false;
      for (const p of spec.params) {
        const raw = params[p.key];
        const current = this.state[p.key];
        if (p.type === 'range' || p.type === 'number') {
          if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
          const lo = p.min ?? -Infinity;
          const hi = p.max ?? Infinity;
          const clamped = Math.min(hi, Math.max(lo, p.type === 'number' ? Math.round(raw) : raw));
          if (clamped !== current) { this.state[p.key] = clamped; dirty = true; }
        } else if (p.type === 'select' || p.type === 'text') {
          if (typeof raw === 'string' && raw !== current) { this.state[p.key] = raw; dirty = true; }
        } else if (p.type === 'checkbox' || p.type === 'toggle') {
          if (typeof raw === 'boolean' && raw !== current) { this.state[p.key] = raw; dirty = true; }
        }
      }
      if (typeof params.seed === 'number') {
        const seed = readSeed(params.seed, Number(this.state.seed ?? 42));
        if (seed !== this.state.seed) { this.state.seed = seed; dirty = true; }
      }
      if (dirty) {
        // Synthetic rows stay in lockstep with the seed; imported data is never
        // overwritten by a parameter edit.
        if (this.source === 'synthetic sample' && typeof this.state.seed === 'number') {
          this.table = sampleTable(spec, this.state.seed);
          this.fingerprint = hashString(`${spec.id}:${this.state.seed}:${JSON.stringify(this.table.rows)}`);
        }
        this.run();
      }
    }

    private run() {
      const seed = Number(this.state.seed ?? 42) >>> 0;
      const input: ResearchRunInput = {
        params: { ...this.state, seed },
        header: this.table.header,
        rows: this.table.rows,
        seed,
        zh: this.zh,
      };
      try {
        this.result = spec.run(input);
        this.publish(this.result);
      } catch (error) {
        this.result = null;
        clearScienceOutputs(spec.id);
        const message = error instanceof Error ? error.message : String(error);
        notify(this.api, 'error', message, message);
      }
      this.draw();
    }

    private publish(result: ResearchRunOutput) {
      const metrics: ScienceMetric[] = result.metrics.map((m) => ({
        key: m.key,
        label: this.zh ? m.zh : m.en,
        value: typeof m.value === 'number' ? fmtMetric(m.value) : m.value,
        hint: this.zh ? m.hintZh : m.hintEn,
      }));
      setScienceOutputs(spec.id, metrics);
    }

    async compute() {
      if (!this.result) this.run();
      const result = this.result;
      return result
        ? {
            ok: true,
            output: {
              metrics: result.metrics,
              series: result.series,
              table: result.table,
              fingerprint: this.fingerprint,
              source: this.source,
              warnings: result.warnings,
            },
            metrics: { bytes: this.table.rows.length * this.table.header.length * 8 },
          }
        : { ok: false, error: 'kernel failed' };
    }

    private exportCsv() {
      const result = this.result;
      if (!result) { notify(this.api, 'warning', 'Run the analysis first.', '请先运行分析。'); return; }
      if (result.csv) {
        exportRowsCsv(this.api, result.csv.baseName, result.csv.header, result.csv.rows);
        return;
      }
      exportRowsCsv(
        this.api,
        spec.id.replace(/^example\./, ''),
        ['metric', 'value', 'unit'],
        result.metrics.map((m) => [m.key, m.value, spec.units?.[m.key] ?? '']),
      );
    }

    private draw() {
      const frame = prepareCanvas(this.ctx?.canvas2d);
      if (!frame) return;
      const { g, w, h } = frame;
      const result = this.result;
      drawHeader(
        g,
        w,
        this.zh ? spec.zh : spec.en,
        result?.subtitle ? (this.zh ? result.subtitle[1] : result.subtitle[0])
          : `${this.source} · ${this.table.rows.length} rows · ${this.fingerprint.slice(0, 12)}`,
        this.zh,
      );
      if (!result) return;

      const noteY = h - 26;
      const box = plotBox(w, h, 62, 66, 28, result.footnote ? 78 : 62);
      if (result.series?.length) this.drawSeries(g, w, h, box, result);
      if (result.table) {
        const top = result.series?.length ? Math.min(box.y1 - 10, box.y0 + box.h * 0.56) : box.y0;
        drawTable(g, w, h, this.zh ? result.table.headerZh : result.table.headerEn, result.table.rows, { top });
      }

      if (result.warnings?.length) {
        g.fillStyle = CS.amber;
        g.font = '10px Consolas, monospace';
        g.textAlign = 'left';
        for (let i = 0; i < result.warnings.length; i += 1) {
          const pair = result.warnings[i]!;
          g.fillText(`⚠ ${this.zh ? pair[1] : pair[0]}`, 26, noteY - i * 13);
        }
      }
      const footnote = result.footnote;
      if (footnote) drawFootnote(g, w, h, this.zh ? footnote[1] : footnote[0], this.zh);
      else if (!result.warnings?.length) {
        g.fillStyle = CS.faint;
        g.font = '10px Consolas, monospace';
        g.textAlign = 'left';
        g.fillText(
          this.zh
            ? `seed=${this.state.seed ?? 42}  指纹=${this.fingerprint.slice(0, 16)} · 重跑结果一致`
            : `seed=${this.state.seed ?? 42}  fp=${this.fingerprint.slice(0, 16)} · reproducible`,
          26,
          h - 12,
        );
      }
    }

    private drawSeries(
      g: CanvasRenderingContext2D,
      w: number,
      h: number,
      box: PlotBox,
      result: ResearchRunOutput,
    ) {
      const series = result.series ?? [];
      const all = series.flatMap((s) => s.points);
      if (all.length === 0) return;
      const xs = all.map((p) => p.x).filter(Number.isFinite);
      const ys = all.map((p) => p.y).filter(Number.isFinite);
      const x0 = Math.min(...xs);
      const x1 = Math.max(...xs);
      let y0 = Math.min(...ys);
      let y1 = Math.max(...ys);
      if (y0 === y1) { y0 -= 1; y1 += 1; }
      const pad = (y1 - y0) * 0.08;
      y0 -= pad; y1 += pad;
      const sx = xScale(box, x0, x1);
      const sy = yScale(box, y0, y1);
      drawFrame(g, box, this.zh);
      g.font = '9px Consolas, monospace';
      g.fillStyle = CS.faint;
      g.textAlign = 'right';
      for (let i = 0; i <= 4; i += 1) {
        const value = y0 + ((y1 - y0) * i) / 4;
        g.fillText(fmt(value, 3), box.x0 - 6, sy(value) + 3);
      }
      g.textAlign = 'center';
      for (let i = 0; i <= 4; i += 1) {
        const value = x0 + ((x1 - x0) * i) / 4;
        g.fillText(fmt(value, 3), sx(value), box.y1 + 14);
      }
      series.forEach((s, i) => {
        const color = s.color ?? SERIES_COLORS[i % SERIES_COLORS.length]!;
        const pts = s.points
          .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
          .map((p) => ({ x: sx(p.x), y: sy(p.y) }));
        if (s.kind === 'bars') {
          const width = box.w / Math.max(1, pts.length) * 0.72;
          filledBars(g, pts.map((p) => ({ x0: p.x - width / 2, x1: p.x + width / 2, y: p.y, base: sy(Math.max(0, y0)) })), color);
        } else if (s.kind === 'scatter') {
          g.fillStyle = color;
          for (const p of pts) { g.beginPath(); g.arc(p.x, p.y, 2.4, 0, Math.PI * 2); g.fill(); }
        } else {
          strokedPath(g, pts, color, 1.8);
        }
      });
      drawLegend(
        g,
        box.x0 + 4,
        box.y0 - 10,
        series.map((s, i) => ({
          label: this.zh ? s.zh : s.en,
          color: s.color ?? SERIES_COLORS[i % SERIES_COLORS.length]!,
        })),
        this.zh,
      );
      void w; void h;
    }
  }

  return new ResearchPlugin();
}

/** Options for the compact spec builder. */
export interface SpecOptions extends Omit<ResearchSpec, 'descEn' | 'descZh' | 'notesEn' | 'notesZh' | 'benchmarks'> {
  desc: [string, string];
  notes: [string, string];
  benchmarks?: string[];
}

/**
 * Compact spec builder: fills the repetitive metadata fields from the given
 * bilingual pairs while leaving the numerical kernel fully explicit.
 */
export function defineSpec(options: SpecOptions): ResearchSpec {
  const { desc, notes, ...rest } = options;
  return { ...rest, descEn: desc[0], descZh: desc[1], notesEn: notes[0], notesZh: notes[1] };
}

/** Convenience: build a linear XY series from two columns. */
export function xySeries(
  input: ResearchRunInput,
  xName: string,
  yName: string,
  en: string,
  zh: string,
  color?: string,
): ResearchSeries {
  const xs = column(input, xName);
  const ys = column(input, yName);
  const points: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < Math.min(xs.length, ys.length); i += 1) {
    const x = xs[i]!;
    const y = ys[i]!;
    if (Number.isFinite(x) && Number.isFinite(y)) points.push({ x, y });
  }
  return { key: `${xName}-${yName}`, en, zh, points, color, kind: 'scatter' };
}

/** Convenience: an indexed curve from one column. */
export function curveSeries(
  values: number[],
  en: string,
  zh: string,
  color?: string,
  kind: ResearchSeries['kind'] = 'line',
): ResearchSeries {
  return {
    key: en,
    en,
    zh,
    points: values.map((y, x) => ({ x, y })).filter((p) => Number.isFinite(p.y)),
    color,
    kind,
  };
}

/** A compact card-style metric strip used by kernels that have no chart. */
export function metricCard(metric: ResearchMetric, zh: boolean): string {
  return `${zh ? metric.zh : metric.en}: ${typeof metric.value === 'number' ? fmt(metric.value) : metric.value}`;
}

export { drawCard, CS };
