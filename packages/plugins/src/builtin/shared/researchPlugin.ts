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
import { hashString, mulberry32 } from '@ergalics/plugin-sdk';import {
  actionButton,
  actionFired,
  exportCanvasPng,
  exportRowsCsv,
  notify,
} from '@ergalics/plugin-sdk/tools';
import {
  clearScienceOutputs,
  fmtMetric,
  inferColumns,
  panelTag,
  publishArtifact,
  pushPanelsToFigure,
  seriesArtifact,
  setScienceOutputs,
  tableArtifact,
  type FigurePanelSpec,
  type ScienceMetric,
} from '@ergalics/plugin-sdk/bridges';
import type { ArtifactColumnRole } from '@ergalics/plugin-sdk/types';
import type { PlotSeries, PlotSpec } from '@ergalics/plugin-sdk/plot';
import {
  CS,
  drawCard,
  drawEmptyState,
  drawFootnote,
  drawHeader,
  drawLegend,
  drawTable,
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
import { prepareTable, type DataPrepOptions, type PrepReport } from './dataPrep';
import { ANALYSIS_PARAMS, BOOTSTRAP_PARAMS, PREP_PARAMS } from './researchParams';
import { quantile } from './numericGuards';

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
  /** Optional SI / domain unit; omitted for dimensionless quantities. */
  unit?: string;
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
  /**
   * The metric that represents this plugin's headline result.
   *
   * The paramboot puts its interval on this metric; without a declaration
   * the first numeric metric is used, which is often a row count and carries
   * no uncertainty at all.
   */
  primaryMetric?: string;
  /** Pure kernel — no DOM, no Math.random(), no host calls. */
  run(input: ResearchRunInput): ResearchRunOutput;
}

const SERIES_COLORS = [CS.blue, CS.cyan, CS.amber, CS.violet, CS.green, CS.pink, CS.red];

/**
 * Effective semantic role of every column: the explicit `roles` map wins,
 * then the per-column `role`, then `value`.
 */export function rolesOf(spec: ResearchSpec): Record<string, string> {
  const roles: Record<string, string> = {};
  for (const c of spec.columns) roles[c.name] = spec.roles?.[c.name] ?? c.role ?? 'value';
  for (const [name, role] of Object.entries(spec.roles ?? {})) roles[name] = role;
  return roles;
}

/**
 * Resolve the shared data-preparation options from the parameter state.
 * Unknown or out-of-range values fall back to the documented defaults, so a
 * hand-edited project file can never push the kernel into a broken state.
 */export function prepOptionsFrom(
  state: Record<string, string | number | boolean>,
  roles?: Record<string, string>,
): DataPrepOptions {
  const missing = String(state.missingPolicy ?? 'keep');
  const outlier = String(state.outlierPolicy ?? 'none');
  const normalization = String(state.normalization ?? 'none');
  const kRaw = Number(state.outlierK ?? 3);
  const k = Number.isFinite(kRaw) ? Math.min(6, Math.max(0.5, kRaw)) : 3;
  return {
    missing: (['keep', 'drop-row', 'zero', 'mean', 'median', 'interpolate'].includes(missing)
      ? missing : 'keep') as DataPrepOptions['missing'],
    outlier: (['none', 'winsorize', 'clip-sigma'].includes(outlier)
      ? outlier : 'none') as DataPrepOptions['outlier'],
    outlierK: k,
    normalization: (['none', 'zscore', 'minmax', 'robust'].includes(normalization)
      ? normalization : 'none') as DataPrepOptions['normalization'],
    ...(roles ? { roles } : {}),
  };
}

/**
 * Paramboot: a percentile interval for a kernel's headline statistic.
 *
 * The kernel is treated as a black box. Rows are resampled with replacement
 * and the kernel is re-run on each resample; the distribution of the primary
 * metric gives the interval. This is the same idea as R's `paramboot`, and it
 * gives every plugin a defensible uncertainty statement without each kernel
 * having to implement interval logic.
 *
 * The headline metric is the one the spec declares (`primaryMetric`). Without
 * a declaration the first numeric metric that actually MOVES under resampling
 * is used — a row count never moves, so it would otherwise be reported with a
 * meaningless zero-width interval.
 *
 * Pure and deterministic: the resampling is driven by the run seed.
 */
export function paramboot(
  spec: ResearchSpec,
  input: ResearchRunInput,
  rows: number[][],
  options: { replicates: number; seed: number; confidenceLevel: number; metricKey?: string },
): {
  metricKey: string;
  estimate: number;
  ciLower: number;
  ciUpper: number;
  stdError: number;
  validReplicates: number;
  failedReplicates: number;
} | null {
  const replicates = Math.floor(options.replicates);
  if (replicates < 20 || rows.length < 8) return null;
  const rng = mulberry32((options.seed ^ 0x9e3779b9) >>> 0);
  const base = spec.run(input);
  const baseValues = new Map<string, number>();
  for (const m of base.metrics) {
    if (typeof m.value === 'number' && Number.isFinite(m.value)) baseValues.set(m.key, m.value);
  }
  if (baseValues.size === 0) return null;

  const draws = new Map<string, number[]>();
  const failedKeys = new Map<string, number>();
  let failed = 0;
  const n = rows.length;
  for (let r = 0; r < replicates; r += 1) {
    const sample: number[][] = new Array(n);
    for (let i = 0; i < n; i += 1) sample[i] = rows[Math.floor(rng() * n)]!;
    let out: ResearchRunOutput | null = null;
    try {
      out = spec.run({ ...input, rows: sample });
    } catch {
      failed += 1;
      continue;
    }
    let produced = 0;
    for (const m of out.metrics) {
      if (typeof m.value !== 'number' || !Number.isFinite(m.value)) {
        failedKeys.set(m.key, (failedKeys.get(m.key) ?? 0) + 1);
        continue;
      }
      const list = draws.get(m.key) ?? [];
      list.push(m.value);
      draws.set(m.key, list);
      produced += 1;
    }
    if (produced === 0) failed += 1;
  }

  // Choose the headline metric: the declared one, else the first numeric
  // metric whose value actually varies under resampling.
  let metricKey = options.metricKey ?? spec.primaryMetric;
  if (!metricKey || !baseValues.has(metricKey)) {
    metricKey = undefined;
    for (const key of baseValues.keys()) {
      const list = draws.get(key);
      if (!list || list.length < 2) continue;
      const lo = Math.min(...list);
      const hi = Math.max(...list);
      if (hi !== lo) { metricKey = key; break; }
    }
    metricKey = metricKey ?? baseValues.keys().next().value;
  }
  if (!metricKey) return null;

  const list = draws.get(metricKey) ?? [];
  if (list.length < 2) return null;
  const estimate = baseValues.get(metricKey) ?? list[0]!;
  const mean = list.reduce((s, v) => s + v, 0) / list.length;
  const variance = list.reduce((s, v) => s + (v - mean) ** 2, 0) / (list.length - 1);
  const alpha = (1 - options.confidenceLevel) / 2;
  return {
    metricKey,
    estimate,
    ciLower: quantile(list, alpha),
    ciUpper: quantile(list, 1 - alpha),
    stdError: Math.sqrt(variance),
    validReplicates: list.length,
    failedReplicates: failed + (failedKeys.get(metricKey) ?? 0),
  };
}

function movingAverage(values: number[], window: number): number[] {
  if (window < 2 || values.length === 0) return values;
  const half = Math.floor(window / 2);
  return values.map((_, i) => {
    const from = Math.max(0, i - half);
    const to = Math.min(values.length, i + half + 1);
    let sum = 0;
    let count = 0;
    for (let j = from; j < to; j += 1) {
      const v = values[j]!;
      if (Number.isFinite(v)) { sum += v; count += 1; }
    }
    return count ? sum / count : NaN;
  });
}

/**
 * Replace a non-finite result value with the suite's "not computable"
 * marker and say which one it was.
 *
 * A metric of ±Infinity is never a real finding — it is a division by zero
 * or an overflow that escaped the kernel. Publishing it verbatim makes a
 * broken computation look like an extreme result. The value becomes NaN
 * ("not computable from this data") and the metric is named in a warning.
 */
/** Bilingual precondition warning emitted when a kernel receives no rows. */
export function emptyInputWarning(rows: number): Array<[string, string]> | undefined {
  return rows === 0
    ? [['No input rows; metrics are undefined.', '无输入行，指标未定义。']]
    : undefined;
}

export function sanitizeNonFinite(result: ResearchRunOutput): ResearchRunOutput {
  const broken: string[] = [];
  const metrics = result.metrics.map((m) => {
    if (typeof m.value !== 'number') return m;
    if (Number.isFinite(m.value)) return m;
    broken.push(m.key);
    return { ...m, value: NaN };
  });
  const cleanTable = result.table
    ? {
      ...result.table,
      rows: result.table.rows.map((row) =>
        row.map((cell) => (cell === Infinity || cell === -Infinity ? '' : cell))),
    }
    : undefined;
  const cleanCsv = result.csv
    ? {
      ...result.csv,
      rows: result.csv.rows.map((row) =>
        row.map((cell) => (cell === Infinity || cell === -Infinity ? '' : cell))),
    }
    : undefined;
  const warnings = [...(result.warnings ?? [])];
  if (broken.length) {
    warnings.push([
      `${broken.length} value(s) could not be computed (division by zero or overflow) and are reported as “not available”: ${broken.join(', ')}.`,
      `${broken.length} 个数值无法计算（除零或溢出），已标记为“不可用”：${broken.join('、')}。`,
    ]);
  }
  return {
    ...result,
    metrics,
    ...(cleanTable ? { table: cleanTable } : {}),
    ...(cleanCsv ? { csv: cleanCsv } : {}),
    warnings,
  };
}

/** Apply the shared analysis controls to a kernel result (pure, deterministic). */
export function postprocessResult(
  result: ResearchRunOutput,
  params: Record<string, string | number | boolean>,
  prep?: PrepReport | null,
): ResearchRunOutput {
  const smoothing = Math.max(0, Math.floor(Number(params.smoothing) || 0));
  const step = Math.max(1, Math.floor(Number(params.sampleStep) || 1));
  const transform = String(params.yTransform ?? 'linear');
  const precision = Math.min(8, Math.max(2, Math.floor(Number(params.precision) || 4)));

  const series = result.series?.map((s) => {
    let points = s.points;
    if (smoothing >= 2) {
      points = movingAverage(points.map((p) => p.y), smoothing).map((y, i) => ({ x: points[i]!.x, y }));
    }
    if (step > 1) points = points.filter((_, i) => i % step === 0);
    if (transform !== 'linear' && points.length) {
      const ys = points.map((p) => p.y).filter(Number.isFinite);
      if (transform === 'symlog') {
        points = points.map((p) => ({ x: p.x, y: Math.sign(p.y) * Math.log10(1 + Math.abs(p.y)) }));
      } else if (transform === 'zscore' && ys.length) {
        const mu = ys.reduce((a, b) => a + b, 0) / ys.length;
        const sd = Math.sqrt(ys.reduce((a, b) => a + (b - mu) ** 2, 0) / ys.length) || 1;
        points = points.map((p) => ({ x: p.x, y: (p.y - mu) / sd }));
      }
    }
    return { ...s, points };
  });

  const metrics = result.metrics.map((m) => (
    typeof m.value === 'number' && Number.isFinite(m.value)
      ? { ...m, value: Number(m.value.toPrecision(precision)) }
      : m
  ));
  metrics.push(
    { key: 'plot_points', en: 'Plotted points', zh: '绘图点数', value: series ? series.reduce((n, s) => n + s.points.length, 0) : 0 },
    { key: 'analysis_window', en: 'Smoothing window', zh: '平滑窗口', value: smoothing },
  );

  // The preparation stage is part of the scientific record: how many rows
  // survived, how many cells were filled, how many values were clipped.
  const warnings = [...(result.warnings ?? [])];
  if (prep) {
    metrics.push(
      { key: 'prep_rows_used', en: 'Rows analysed', zh: '参与分析行数', value: prep.rowsUsed },
      { key: 'prep_rows_dropped', en: 'Rows dropped', zh: '丢弃行数', value: prep.rowsDropped },
      { key: 'prep_cells_imputed', en: 'Cells imputed', zh: '插补单元格', value: prep.cellsImputed },
      { key: 'prep_cells_clipped', en: 'Values clipped', zh: '截断数值', value: prep.cellsClipped },
      { key: 'prep_columns_normalized', en: 'Columns normalised', zh: '标准化列数', value: prep.columnsNormalized },
    );
    if (prep.rowsDropped > 0) {
      warnings.push([
        `${prep.rowsDropped} row(s) removed by the missing-value policy.`,
        `缺失值策略丢弃了 ${prep.rowsDropped} 行。`,
      ]);
    }
    if (prep.cellsImputed > 0) {
      warnings.push([
        `${prep.cellsImputed} missing cell(s) were imputed before the analysis.`,
        `分析前插补了 ${prep.cellsImputed} 个缺失单元格。`,
      ]);
    }
    if (prep.cellsClipped > 0) {
      warnings.push([
        `${prep.cellsClipped} value(s) were clipped by the outlier policy.`,
        `离群值策略截断了 ${prep.cellsClipped} 个数值。`,
      ]);
    }
    if (prep.rowsUsed < 8) {
      warnings.push([
        `Only ${prep.rowsUsed} row(s) remain — statistical conclusions are weak.`,
        `仅剩 ${prep.rowsUsed} 行数据，统计结论较为薄弱。`,
      ]);
    }
    // A column without variation is a table-level fact every kernel cares
    // about, so the shared layer discloses it once instead of leaving it to
    // each plugin to notice.
    if (prep.columnsConstant > 0 && prep.rowsUsed >= 4) {
      warnings.push([
        `${prep.columnsConstant} column(s) carry no variation — any statistic that needs spread (correlation, regression, dispersion) is undefined for them.`,
        `有 ${prep.columnsConstant} 列没有变异，需要离散度的统计量（相关、回归、离散程度）对这些列无定义。`,
      ]);
    }
  }

  return { ...result, series, metrics, warnings };
}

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

/**
 * Build a schema template that always satisfies the declared `minRows`:
 * prefer a short deterministic slice of the spec's generator, fall back to
 * cycling the hand-written sample rows. This keeps "insert template" usable.
 */
function templateRows(spec: ResearchSpec, minRows: number): Array<Record<string, number>> {
  const target = Math.max(16, minRows);
  if (spec.generate) {
    const generated = spec.generate(42);
    const rows: Array<Record<string, number>> = [];
    for (let i = 0; i < Math.min(target, generated.rows.length); i += 1) {
      const row: Record<string, number> = {};
      generated.header.forEach((name, j) => { row[name] = generated.rows[i]?.[j] ?? NaN; });
      for (const c of spec.columns) {
        if (row[c.name] === undefined) row[c.name] = spec.sample[0]?.[c.name] ?? NaN;
      }
      if (Object.values(row).every(Number.isFinite)) rows.push(row);
    }
    if (rows.length >= minRows) return rows;
  }
  const rows = spec.sample.map((r) => ({ ...r }));
  while (rows.length < minRows) {
    rows.push({ ...(spec.sample[rows.length % Math.max(1, spec.sample.length)] ?? {}) });
  }
  return rows.slice(0, target);
}

/** Build a manifest with research metadata, handoff contracts and a data schema. */
/**
 * Unambiguous (discipline, column) → SI / domain unit mappings for declarative
 * specs that omit an explicit `unit`. Only physically determinate combinations
 * are listed; ambiguous names (`x`, `time` in climate/geology, `intensity`) are
 * deliberately left unannotated rather than guessed.
 */
const DISCIPLINE_UNIT_LEXICON: Record<string, Record<string, string>> = {
  chem: {
    temperature: 'K', conc: 'mol/L', potential: 'V', current: 'A',
    time: 's', delta_h: 'kJ/mol', delta_s: 'J/(mol·K)',
  },
  materials: { two_theta: '°', fwhm: '°', stress: 'MPa', time: 's', cycles: '1' },
  physics: { time: 's', velocity: 'm/s', energy: 'J', angle: 'rad', temperature: 'K' },
  engineering: {
    stress: 'MPa', strain: '1', depth: 'm', cohesion: 'kPa',
    friction: '1', time: 's',
  },
  astro: {
    wavelength: 'nm', flux: 'W/m²', distance: 'pc', hour_angle: 'h',
    declination: '°', apparent_mag: 'mag', redshift: '1',
  },
  env: { co2: 'ppm', ch4: 'ppb' },
  geo: { strike: '°', dip: '°' },
  med: { dose: 'mg', concentration: 'mg/L' },
  psych: { rt: 'ms' },
};

/** Physically determinate metric keys that are dimensionless. */
const DIMENSIONLESS_METRICS = new Set([
  'p_value', 'slope_p', 'enrich_p', 'min_q', 'median_q', 'fdr', 'r2', 'adj_r2', 'fit_r2',
  'cronbach_alpha', 'mcdonald_omega', 'kmo', 'ndvi', 'evi', 'ndwi', 'gc', 'accuracy',
  'sensitivity', 'specificity', 'ppv', 'npv', 'prevalence', 'relative_risk', 'cohens_d',
  'hedges_g', 'purity', 'bell_concurrence', 'reynolds', 'morans_i', 'expected_i',
  'porosity', 'phase_fraction', 'yield_c', 'conversion', 'selectivity', 'recovery',
  'coulombic_eff', 'gated_pct', 'positive_pct', 'variance_explained', 'mean_communality',
  'power', 'effect', 'missing_rate',
]);

/** Discipline-scoped metric → SI / domain unit. Ambiguous keys stay unannotated. */
const METRIC_UNIT_LEXICON: Record<string, Record<string, string>> = {
  chem: {
    peak_current: 'A', peak_potential: 'V', molar_eps: 'L/(mol·cm)',
    diffusion: 'm²/s', vant_h: 'kJ/mol', g_298: 'kJ/mol', k_298: '1/s',
    k1: '1/s', k2: '1/s', tafel_slope: 'V/dec',
  },
  materials: {
    fatigue_strength: 'MPa', crystallite: 'nm', lattice_a: 'Å', fwhm: '°',
    charge_capacity: 'mAh/g', discharge_capacity: 'mAh/g', coercivity: 'A/m',
    equivalent_d: 'µm',
  },
  physics: { ground_energy: 'J', min_energy: 'J', level_rms: '1' },
  psych: { rt_mean: 'ms', congruency: 'ms' },
  astro: { period: 'd', amplitude: 'mag', instrumental_mag: 'mag' },
  med: { cmax: 'mg/L', trough: 'mg/L', peak_conc: 'mg/L', tmax: 'h', auc: '1' },
  env: {
    total_co2: 'Mt', total_co2e: 'Mt', cumulative: 'Mt', peak_conc: 'mg/m³',
    canyon_conc: 'mg/m³', deposition: 'mg/m²',
  },
  engineering: { settlement: 'm', head_loss: 'm', consolidation: 'kPa', fatigue_strength: 'MPa' },
};

/** Resolve a metric's unit without guessing on ambiguous names. */
export function metricUnitFor(
  spec: ResearchSpec,
  key: string,
  explicit?: string,
): string | undefined {
  return explicit
    ?? spec.units?.[key]
    ?? METRIC_UNIT_LEXICON[spec.discipline]?.[key]
    ?? (DIMENSIONLESS_METRICS.has(key) ? '1' : undefined);
}

export function manifestFor(spec: ResearchSpec): PluginManifest {
  const properties: Record<string, ErgalicsJsonSchema> = {};
  const lexicon = DISCIPLINE_UNIT_LEXICON[spec.discipline] ?? {};
  const units: Record<string, string> = { ...(spec.units ?? {}) };
  for (const c of spec.columns) {
    if (!units[c.name] && c.unit) units[c.name] = c.unit;
    if (!units[c.name] && lexicon[c.name]) units[c.name] = lexicon[c.name]!;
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
      units: Object.keys(units).length > 0 ? units : undefined,
      notes: spec.notesEn,
      notesI18n: { 'zh-CN': spec.notesZh, 'en-US': spec.notesEn },
    },
    // Handoff contract: a research plugin consumes a table (or a result
    // reference) and produces a table, a plotted series and a result record.
    accepts: ['csv', 'result', 'table'],
    emits: ['csv', 'result', 'figure', 'table', 'series'],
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
      sampleRows: templateRows(spec, 4),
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
    private state = initialState([...spec.params, ...PREP_PARAMS, ...BOOTSTRAP_PARAMS, ...ANALYSIS_PARAMS]);
    // Data plugins start empty — never preload the synthetic sample. The
    // sample lives in examples/data and is opt-in via the sample dialog.
    private table: { header: string[]; rows: number[][] } | null = null;
    private source = '';
    private fingerprint = '';
    private result: ResearchRunOutput | null = null;
    /** What the shared preparation stage changed before the kernel ran. */
    private prepReport: PrepReport | null = null;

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
      this.draw();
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
        ...withValues(PREP_PARAMS, this.state),
        ...withValues(BOOTSTRAP_PARAMS, this.state),
        ...withValues(ANALYSIS_PARAMS, this.state),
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
        actionButton('sendToFigure', 'Send to Figure Studio', '发送到 Figure Studio'),
        actionButton('exportCsv', 'Export CSV', '导出 CSV'),
        actionButton('exportPng', 'Export PNG', '导出 PNG'),
      ];
    }

    updateParams(params: Record<string, unknown>) {
      // Commands never change the analysis; if the host invalidated the
      // science strip before forwarding the click, restore the live metrics.
      const republish = () => { if (this.result) this.publish(this.result); };
      if (actionFired(params, 'exportCsv')) { this.exportCsv(); republish(); return; }
      if (actionFired(params, 'exportPng')) { exportCanvasPng(this.api, this.ctx?.canvas2d, spec.id.replace(/^example\./, '')); republish(); return; }
      if (actionFired(params, 'sendToFigure')) { void this.sendToFigure().finally(republish); return; }
      if (actionFired(params, 'run')) { this.run(); return; }

      let dirty = false;
      for (const p of [...spec.params, ...PREP_PARAMS, ...BOOTSTRAP_PARAMS, ...ANALYSIS_PARAMS]) {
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
      if (dirty) this.run();
    }

    private run() {
      // No imported data yet — stay in the empty state, never synthesise rows.
      if (!this.table) {
        this.result = null;
        clearScienceOutputs(spec.id);
        this.draw();
        return;
      }
      const seed = Number(this.state.seed ?? 42) >>> 0;
      // The shared preparation stage runs BEFORE the kernel: missing-value
      // policy, outlier policy and normalisation change what the scientist
      // actually measures, not just how the result is drawn.
      const prepared = prepareTable(
        this.table.header,
        this.table.rows,
        prepOptionsFrom(this.state, rolesOf(spec)),
      );
      this.prepReport = prepared.report;
      const input: ResearchRunInput = {
        params: { ...this.state, seed },
        header: prepared.header,
        rows: prepared.rows,
        seed,
        zh: this.zh,
      };
      try {
        const raw = sanitizeNonFinite(spec.run(input));
        const withBootstrap = this.applyBootstrap(raw, input, prepared.rows);
        this.result = postprocessResult(withBootstrap, this.state, prepared.report);
        this.publish(this.result);
      } catch (error) {
        this.result = null;
        clearScienceOutputs(spec.id);
        const message = error instanceof Error ? error.message : String(error);
        notify(this.api, 'error', message, message);
      }
      this.draw();
    }

    /**
     * Add a paramboot interval for the kernel's headline statistic.
     *
     * The kernel is re-run on resampled rows; the distribution of the primary
     * metric gives a percentile interval that is reproducible from the seed.
     */
    private applyBootstrap(
      result: ResearchRunOutput,
      input: ResearchRunInput,
      rows: number[][],
    ): ResearchRunOutput {
      const replicates = Math.floor(Number(this.state.bootReplicates ?? 0));
      if (replicates < 20 || rows.length < 8) return result;
      const confidence = Math.min(0.999, Math.max(0.5, Number(this.state.bootConfidence ?? 0.95)));
      const boot = paramboot(spec, input, rows, {
        replicates,
        seed: input.seed,
        confidenceLevel: confidence,
      });
      if (!boot) return result;

      const pct = (confidence * 100).toFixed(0);
      const metrics: ResearchMetric[] = [
        ...result.metrics,
        {
          key: `${boot.metricKey}_ci_low`,
          en: `${boot.metricKey} lower ${pct}%`,
          zh: `${boot.metricKey} ${pct}% 置信下限`,
          value: boot.ciLower,
        },
        {
          key: `${boot.metricKey}_ci_high`,
          en: `${boot.metricKey} upper ${pct}%`,
          zh: `${boot.metricKey} ${pct}% 置信上限`,
          value: boot.ciUpper,
        },
        {
          key: `${boot.metricKey}_boot_se`,
          en: `${boot.metricKey} bootstrap SE`,
          zh: `${boot.metricKey} Bootstrap 标准误`,
          value: boot.stdError,
        },
        {
          key: 'bootstrap_valid_replicates',
          en: 'Valid bootstrap replicates',
          zh: '有效 Bootstrap 次数',
          value: boot.validReplicates,
        },
      ];
      const warnings = [...(result.warnings ?? [])];
      if (boot.failedReplicates > 0) {
        warnings.push([
          `${boot.failedReplicates} bootstrap replicate(s) produced no finite estimate and were excluded.`,
          `${boot.failedReplicates} 次 Bootstrap 重抽样未能给出有限估计，已被剔除。`,
        ]);
      }
      const width = Math.abs(boot.ciUpper - boot.ciLower);
      const scale = Math.max(1e-12, Math.abs(boot.estimate));
      if (width / scale > 10) {
        warnings.push([
          'The bootstrap interval is very wide relative to the estimate — the result is weakly determined by this sample.',
          'Bootstrap 区间相对估计值非常宽，结果由当前样本的支撑很弱。',
        ]);
      }
      return { ...result, metrics, warnings };
    }

    private publish(result: ResearchRunOutput) {
      // Methodology is written in locale-independent English so switching
      // zh/en never changes the ResultRecord methodology fingerprint.
      const methodology = {
        assumptions: [spec.notesEn],
        citations: spec.benchmarks?.length ? [...spec.benchmarks] : undefined,
      };
      const metrics: ScienceMetric[] = result.metrics.map((m) => {
        const unit = metricUnitFor(spec, m.key, m.unit);
        return {
        key: m.key,
        label: this.zh ? m.zh : m.en,
        value: typeof m.value === 'number' ? fmtMetric(m.value) : m.value,
        ...(unit ? { unit } : {}),
        ...(this.zh ? (m.hintZh ? { hint: m.hintZh } : {}) : (m.hintEn ? { hint: m.hintEn } : {})),
        methodology,
        };
      });
      // The resolved parameters and the seed travel with the numbers: a
      // ResultRecord that only carries the metrics the user happened to
      // touch cannot be reproduced.
      setScienceOutputs(spec.id, metrics, {
        params: { ...this.state },
        seed: Number(this.state.seed ?? 42),
      });
      this.publishArtifacts(result);
    }

    /**
     * Publish the result as a research artifact so any compatible tool can
     * consume it — Figure Studio is one consumer among several, not the only
     * destination. The table artifact carries the semantic column roles; the
     * series artifact carries the plotted result.
     */
    private publishArtifacts(result: ResearchRunOutput) {
      if (!this.table) return;
      const seed = Number(this.state.seed ?? 42) >>> 0;
      const roles = rolesOf(spec);
      const columns = inferColumns(this.table.header, roles as Record<string, ArtifactColumnRole>, spec.units ?? {}, this.table.rows);
      const warnings = (result.warnings ?? []).map((pair) => ({ en: pair[0], zh: pair[1] }));
      publishArtifact(
        tableArtifact({
          producerId: spec.id,
          producerLabel: { en: spec.en, zh: spec.zh },
          header: this.table.header,
          rows: this.table.rows,
          columns,
          dataHash: this.fingerprint,
          seed,
          params: { ...this.state },
          title: { en: spec.en, zh: spec.zh },
          ...(warnings.length ? { warnings } : {}),
        }),
      );
      if (result.series?.some((s) => s.points.length)) {
        publishArtifact(
          seriesArtifact({
            producerId: spec.id,
            producerLabel: { en: spec.en, zh: spec.zh },
            series: result.series.map((s) => ({
              key: s.key,
              label: { en: s.en, zh: s.zh },
              points: s.points,
              ...(s.kind ? { kind: s.kind } : {}),
              ...(s.color ? { color: s.color } : {}),
            })),
            dataHash: this.fingerprint,
            seed,
            params: { ...this.state },
            title: { en: spec.en, zh: spec.zh },
          }),
        );
      }
    }

    async compute() {
      if (!this.result && this.table) this.run();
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
              prep: this.prepReport,
              params: { ...this.state },
            },
            metrics: { bytes: this.table ? this.table.rows.length * this.table.header.length * 8 : 0 },
          }
        : { ok: false, error: 'no data loaded' };
    }

    private async sendToFigure(): Promise<void> {
      const result = this.result;
      if (!result || !result.series?.some((s) => s.points.length)) {
        notify(this.api, 'warning', 'No plottable data yet — load a dataset first.', '暂无可绘图数据 — 请先加载数据。');
        return;
      }
      const palette = SERIES_COLORS;
      const plotSeries: PlotSeries[] = result.series.map((s, i) => {
        const base = {
          name: this.zh ? s.zh : s.en,
          color: s.color ?? palette[i % palette.length]!,
        };
        const pts = s.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
        if (s.kind === 'bars') {
          // Figure Studio's bar renderer consumes `bars`, not `points`.
          const sorted = [...pts].sort((a, b) => a.x - b.x);
          const width = sorted.length > 1 ? Math.abs(sorted[1]!.x - sorted[0]!.x) * 0.72 : 1;
          return {
            ...base,
            kind: 'bar' as const,
            bars: pts.map((p) => ({ x0: p.x - width / 2, x1: p.x + width / 2, y: p.y, y0: 0 })),
          };
        }
        return {
          ...base,
          kind: (s.kind === 'scatter' ? 'scatter' : 'line') as PlotSeries['kind'],
          points: pts,
        };
      });
      const specPlot: PlotSpec = {
        width: 760,
        height: 460,
        title: this.zh ? spec.zh : spec.en,
        grid: true,
        ticks: 5,
        legend: plotSeries.length > 1,
        series: plotSeries,
      };
      // Short single-letter tag: long ids collide with the centred panel title.
      const panel: FigurePanelSpec = { spec: specPlot, row: 0, col: 0, tag: panelTag(0) };
      await pushPanelsToFigure(
        this.api,
        { zh: spec.zh, en: spec.en },
        { zh: result.subtitle?.[1] ?? spec.descZh, en: result.subtitle?.[0] ?? spec.descEn },
        [panel],
      );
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
        result.metrics.map((m) => [m.key, m.value, metricUnitFor(spec, m.key, m.unit) ?? '']),
      );
    }

    private draw() {
      const frame = prepareCanvas(this.ctx?.canvas2d);
      if (!frame) return;
      const { g, w, h } = frame;
      const result = this.result;
      // Empty state: no data imported, so show the import hint instead of a
      // synthetic preview or a stale/zero-row result.
      if (!this.table || !result) {
        drawEmptyState(
          g,
          w,
          h,
          this.zh ? spec.zh : spec.en,
          this.zh,
          'Import a CSV / TSV dataset to begin.\nUse the sample dialog to load the matching example.',
          '请导入 CSV / TSV 数据以开始分析。\n可通过「示例」对话框载入对应的示例数据。',
        );
        return;
      }
      drawHeader(
        g,
        w,
        this.zh ? spec.zh : spec.en,
        result.subtitle ? (this.zh ? result.subtitle[1] : result.subtitle[0])
          : `${this.source} · ${this.table.rows.length} rows · ${this.fingerprint.slice(0, 12)}`,
        this.zh,
      );

      const noteY = h - 26;
      const table = result.table;
      const hasSeries = !!result.series?.length;
      const hasTable = !!table && table.rows.length > 0;
      // Layout: the plot and the table are stacked in separate bands so a
      // curve / bar series can never be drawn through the table rows.
      const bottomBase = result.footnote ? 78 : 62;
      const contentTop = 66;
      const contentBottom = h - bottomBase;
      const rowH = 17;
      const tableBand = hasTable ? 24 + table!.rows.length * rowH + 16 : 0;
      let box: PlotBox | null = null;
      let tableTop = contentTop;
      if (hasSeries) {
        const seriesH = Math.max(90, contentBottom - contentTop - tableBand);
        box = { x0: 62, y0: contentTop, x1: w - 28, y1: contentTop + seriesH, w: w - 90, h: seriesH };
        if (hasTable) tableTop = box.y1 + 18;
        this.drawSeries(g, w, h, box, result);
      }
      if (hasTable) {
        drawTable(g, w, h, this.zh ? table!.headerZh : table!.headerEn, table!.rows, { top: tableTop, rowHeight: rowH });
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
      const hasBars = series.some((s) => s.kind === 'bars');
      let x0 = Math.min(...xs);
      let x1 = Math.max(...xs);
      if (x0 === x1) { x0 -= 0.5; x1 += 0.5; }
      // Bars need x headroom so the first/last bar is not clipped at the frame;
      // lines/scatter get a lighter pad so endpoints stay near the axes.
      const xPad = hasBars ? (x1 - x0) * 0.06 : (x1 - x0) * 0.02;
      x0 -= xPad; x1 += xPad;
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
      for (let i = 0; i <= 4; i += 1) {
        const value = x0 + ((x1 - x0) * i) / 4;
        // Clamp the label anchor inside the frame so edge ticks do not spill.
        const lx = Math.min(box.x1 - 18, Math.max(box.x0 + 18, sx(value)));
        g.textAlign = i === 0 ? 'left' : i === 4 ? 'right' : 'center';
        g.fillText(fmt(value, 3), lx, box.y1 + 14);
      }
      g.textAlign = 'left';
      series.forEach((s, i) => {
        const color = s.color ?? SERIES_COLORS[i % SERIES_COLORS.length]!;
        const pts = s.points
          .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
          .map((p) => ({ x: sx(p.x), y: sy(p.y) }));
        if (s.kind === 'bars') {
          const width = box.w / Math.max(1, pts.length) * 0.72;
          const base = sy(Math.min(y1, Math.max(y0, 0)));
          filledBars(g, pts.map((p) => ({
            x0: Math.max(box.x0, p.x - width / 2),
            x1: Math.min(box.x1, p.x + width / 2),
            y: p.y,
            base,
          })), color);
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

export { drawCard, CS };
