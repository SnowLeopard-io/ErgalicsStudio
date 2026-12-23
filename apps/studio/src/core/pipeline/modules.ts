// ==========================================================================
// Ergalics Studio — cross-discipline pipeline module library
//
// Executable ResearchArtifact modules covering data preparation, statistics,
// visualization, field physics / signal processing, and domain models
// (chemistry, biology, astronomy, environment, machine learning). Every
// module performs real numeric work and declares typed ports; nothing here
// is a stub or a hardcoded result. Curated example specs are exported
// separately so the workbench always starts from a blank canvas.
// ==========================================================================

import {
  payloadOf,
  type ArtifactSeries,
  type DiagnosticsPayload,
  type MatrixPayload,
  type MeasurementPayload,
  type ModelPayload,
  type ResearchArtifact,
  type SeriesPayload,
  type TablePayload,
} from '@ergalics/plugin-sdk/types';
import { emit, numberOf, regularizedBeta } from './helpers';
import type {
  PipelineExecutorDefinition,
  PipelinePrimitive,
  PipelineRegistry,
  PipelineSpec,
  PipelineStepContext,
} from './types';

const textOf = (params: Readonly<Record<string, PipelinePrimitive>>, key: string, fallback: string): string => {
  const v = params[key];
  return typeof v === 'string' && v.length > 0 ? v : fallback;
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

function mean(xs: readonly number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function variance(xs: readonly number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1);
}

function quantile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return 0;
  const pos = clamp(p, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

function ranks(values: readonly number[]): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = new Array<number>(values.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]!.v === order[i]!.v) j += 1;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k += 1) out[order[k]!.i] = avg;
    i = j + 1;
  }
  return out;
}

function pearson(xs: readonly number[], ys: readonly number[]): number {
  if (xs.length !== ys.length || xs.length < 2) throw new Error('At least two paired samples are required');
  const mx = mean(xs);
  const my = mean(ys);
  let sxx = 0; let syy = 0; let sxy = 0;
  for (let i = 0; i < xs.length; i += 1) {
    const dx = xs[i]! - mx;
    const dy = ys[i]! - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (sxx <= 0 || syy <= 0) throw new Error('Inputs must be non-constant');
  return clamp(sxy / Math.sqrt(sxx * syy), -1, 1);
}

function studentP(t: number, df: number): number {
  if (!Number.isFinite(t) || df <= 0) return 0;
  return regularizedBeta(df / (df + t * t), df / 2, 0.5);
}

function fP(f: number, df1: number, df2: number): number {
  if (!Number.isFinite(f) || f <= 0) return 1;
  return regularizedBeta(df2 / (df2 + df1 * f), df2 / 2, df1 / 2);
}

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function tableOf(ctx: PipelineStepContext, port: string): TablePayload {
  const artifact = ctx.inputs[port];
  if (!artifact) throw new Error(`Missing input "${port}"`);
  return payloadOf(artifact, 'table')!;
}

function matrixOf(ctx: PipelineStepContext, port: string): MatrixPayload {
  const artifact = ctx.inputs[port];
  if (!artifact) throw new Error(`Missing input "${port}"`);
  return payloadOf(artifact, 'matrix')!;
}

function seriesOf(ctx: PipelineStepContext, port: string): SeriesPayload {
  const artifact = ctx.inputs[port];
  if (!artifact) throw new Error(`Missing input "${port}"`);
  return payloadOf(artifact, 'series')!;
}

function columnOf(table: TablePayload, role: string, fallback = 0): { index: number; name: string; values: number[] } {
  const col = table.columns.find((c) => c.role === role);
  const index = col ? table.header.indexOf(col.name) : fallback;
  const safeIndex = index >= 0 ? index : fallback;
  return {
    index: safeIndex,
    name: table.header[safeIndex] ?? `col${safeIndex}`,
    values: table.rows.map((r) => Number(r[safeIndex])).filter(finite),
  };
}

function numericColumns(table: TablePayload): number[] {
  return table.header.map((_, i) => i).filter((i) =>
    table.rows.some((r) => finite(r[i])),
  );
}

function seriesArtifact(
  ctx: PipelineStepContext,
  port: string,
  key: string,
  label: { en: string; zh: string },
  points: Array<{ x: number; y: number }>,
  kind: ArtifactSeries['kind'] = 'line',
  extraParams?: Record<string, PipelinePrimitive>,
): ResearchArtifact {
  const payload: SeriesPayload = { series: [{ key, label, kind, points }] };
  return emit(ctx, port, 'series', payload, { label, extraParams });
}

function matrixArtifact(
  ctx: PipelineStepContext,
  port: string,
  label: { en: string; zh: string },
  rows: number[][],
  extraParams?: Record<string, PipelinePrimitive>,
): ResearchArtifact {
  const payload: MatrixPayload = { rows };
  return emit(ctx, port, 'matrix', payload, { label, extraParams });
}

// --------------------------------------------------------------------------
// Data preparation
// --------------------------------------------------------------------------

const normalizeTable: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table' }],
  emits: [{ id: 'normalized', kind: 'table' }],
  run(ctx) {
    const input = tableOf(ctx, 'data');
    const method = textOf(ctx.params, 'method', 'zscore');
    const cols = numericColumns(input);
    const stats = cols.map((i) => {
      const vals = input.rows.map((r) => Number(r[i])).filter(finite);
      const sorted = vals.slice().sort((a, b) => a - b);
      return {
        i,
        mean: mean(vals),
        sd: Math.sqrt(variance(vals)),
        min: sorted[0] ?? 0,
        max: sorted[sorted.length - 1] ?? 0,
        q1: quantile(sorted, 0.25),
        q3: quantile(sorted, 0.75),
      };
    });
    const rows = input.rows.map((row) => row.slice());
    for (const st of stats) {
      let denom = 1;
      let center = 0;
      if (method === 'minmax') {
        center = st.min;
        denom = st.max - st.min || 1;
      } else if (method === 'robust') {
        center = (st.q1 + st.q3) / 2;
        denom = st.q3 - st.q1 || 1;
      } else {
        center = st.mean;
        denom = st.sd || 1;
      }
      for (const row of rows) {
        if (finite(row[st.i])) row[st.i] = (row[st.i]! - center) / denom;
      }
    }
    const out: TablePayload = { header: input.header.slice(), columns: input.columns.slice(), rows };
    return { normalized: emit(ctx, 'normalized', 'table', out, { label: { en: 'Normalized Table', zh: '归一化数据表' }, extraParams: { method } }) };
  },
};

const filterTable: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table' }],
  emits: [{ id: 'filtered', kind: 'table' }],
  run(ctx) {
    const input = tableOf(ctx, 'data');
    const role = textOf(ctx.params, 'role', 'y');
    const col = columnOf(input, role);
    const min = numberOf(ctx.params, 'min', -Number.POSITIVE_INFINITY);
    const max = numberOf(ctx.params, 'max', Number.POSITIVE_INFINITY);
    const rows = input.rows.filter((r) => finite(r[col.index]) && r[col.index]! >= min && r[col.index]! <= max);
    const out: TablePayload = { header: input.header.slice(), columns: input.columns.slice(), rows };
    return {
      filtered: emit(ctx, 'filtered', 'table', out, {
        label: { en: 'Filtered Table', zh: '筛选后的数据表' },
        warnings: rows.length === 0 ? [{ en: 'Filter left zero rows', zh: '筛选后无剩余行' }] : undefined,
        extraParams: { role, min: Number.isFinite(min) ? min : -1, max: Number.isFinite(max) ? max : -1, kept: rows.length },
      }),
    };
  },
};

const resampleTable: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table', requiredRoles: ['x'] }],
  emits: [{ id: 'resampled', kind: 'table' }],
  run(ctx) {
    const input = tableOf(ctx, 'data');
    const points = clamp(Math.round(numberOf(ctx.params, 'points', 32)), 2, 4096);
    const x = columnOf(input, 'x');
    const sorted = input.rows
      .map((r) => ({ x: Number(r[x.index]), row: r }))
      .filter((p) => finite(p.x))
      .sort((a, b) => a.x - b.x);
    if (sorted.length < 2) throw new Error('Resampling requires at least two finite x values');
    const lo = sorted[0]!.x;
    const hi = sorted[sorted.length - 1]!.x;
    const rows: number[][] = [];
    let cursor = 0;
    for (let i = 0; i < points; i += 1) {
      const target = lo + ((hi - lo) * i) / (points - 1);
      while (cursor + 2 < sorted.length && sorted[cursor + 1]!.x < target) cursor += 1;
      const a = sorted[cursor]!;
      const b = sorted[cursor + 1]!;
      const t = b.x === a.x ? 0 : clamp((target - a.x) / (b.x - a.x), 0, 1);
      rows.push(a.row.map((_, j) => {
        const av = Number(a.row[j]);
        const bv = Number(b.row[j]);
        return finite(av) && finite(bv) ? av + (bv - av) * t : av;
      }));
    }
    const out: TablePayload = { header: input.header.slice(), columns: input.columns.slice(), rows };
    return { resampled: emit(ctx, 'resampled', 'table', out, { label: { en: 'Resampled Table', zh: '重采样数据表' }, extraParams: { points } }) };
  },
};

const groupAggregate: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table', requiredRoles: ['group'] }],
  emits: [{ id: 'matrix', kind: 'matrix' }],
  run(ctx) {
    const input = tableOf(ctx, 'data');
    const group = columnOf(input, 'group');
    const value = columnOf(input, 'value', columnOf(input, 'y').index);
    const stat = textOf(ctx.params, 'stat', 'mean');
    const buckets = new Map<string, number[]>();
    input.rows.forEach((row) => {
      const g = String(row[group.index] ?? '');
      const v = Number(row[value.index]);
      if (!finite(v)) return;
      const list = buckets.get(g) ?? [];
      list.push(v);
      buckets.set(g, list);
    });
    const labels = [...buckets.keys()];
    const rows = labels.map((label) => {
      const vals = buckets.get(label)!;
      const sorted = vals.slice().sort((a, b) => a - b);
      const agg = stat === 'sum' ? vals.reduce((a, b) => a + b, 0)
        : stat === 'max' ? sorted[sorted.length - 1]!
          : stat === 'min' ? sorted[0]!
            : stat === 'count' ? vals.length : mean(vals);
      return [agg];
    });
    const payload: MatrixPayload = { rows, rowLabels: labels, columnLabels: [value.name] };
    return {
      matrix: emit(ctx, 'matrix', 'matrix', payload, {
        label: { en: 'Group Aggregate', zh: '分组聚合矩阵' },
        extraParams: { stat, groups: labels.length },
      }),
    };
  },
};

const tableToMeasurement: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table' }],
  emits: [{ id: 'measurement', kind: 'measurement' }],
  run(ctx) {
    const input = tableOf(ctx, 'data');
    const cols = numericColumns(input);
    if (!cols.length) throw new Error('Table has no numeric columns');
    const payload: MeasurementPayload = {
      variables: cols.map((i) => input.header[i]!),
      values: cols.map((i) => mean(input.rows.map((r) => Number(r[i])).filter(finite))),
      units: cols.map((i) => input.columns.find((c) => c.name === input.header[i])?.unit ?? ''),
    };
    return {
      measurement: emit(ctx, 'measurement', 'measurement', payload, {
        label: { en: 'Column Means', zh: '列均值测量向量' },
      }),
    };
  },
};

// --------------------------------------------------------------------------
// Statistics
// --------------------------------------------------------------------------

const spearmanTest: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table', requiredRoles: ['x', 'y'], minRows: 3 }],
  emits: [{ id: 'model', kind: 'model' }, { id: 'diagnostics', kind: 'diagnostics' }],
  run(ctx) {
    const table = tableOf(ctx, 'data');
    const x = columnOf(table, 'x').values;
    const y = columnOf(table, 'y').values;
    const n = Math.min(x.length, y.length);
    if (n < 3) throw new Error('Spearman correlation requires at least three paired samples');
    const rho = pearson(ranks(x.slice(0, n)), ranks(y.slice(0, n)));
    const df = n - 2;
    const t = Math.abs(rho) >= 1 ? Number.POSITIVE_INFINITY : rho * Math.sqrt(df / (1 - rho * rho));
    const pValue = studentP(t, df);
    const model: ModelPayload = {
      family: 'spearman-rank',
      coefficients: [{ name: 'rho', estimate: rho }],
      fitMetrics: [
        { key: 'rho', label: { en: 'Spearman ρ', zh: 'Spearman ρ' }, value: rho },
        { key: 'pValue', label: { en: 'p value', zh: 'p 值' }, value: pValue },
      ],
    };
    const diagnostics: DiagnosticsPayload = {
      entries: [
        { key: 't', label: { en: 't statistic', zh: 't 统计量' }, value: t },
        { key: 'n', label: { en: 'Sample size', zh: '样本量' }, value: n },
      ],
    };
    return {
      model: emit(ctx, 'model', 'model', model, { label: { en: 'Spearman Correlation', zh: 'Spearman 秩相关' }, extraParams: { n } }),
      diagnostics: emit(ctx, 'diagnostics', 'diagnostics', diagnostics),
    };
  },
};

const olsRegression: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table', requiredRoles: ['x', 'y'], minRows: 3 }],
  emits: [{ id: 'model', kind: 'model' }, { id: 'diagnostics', kind: 'diagnostics' }],
  run(ctx) {
    const table = tableOf(ctx, 'data');
    const { values: xs } = columnOf(table, 'x');
    const { values: ys } = columnOf(table, 'y');
    const n = Math.min(xs.length, ys.length);
    if (n < 3) throw new Error('OLS requires at least three samples');
    const X = xs.slice(0, n);
    const Y = ys.slice(0, n);
    const mx = mean(X);
    const my = mean(Y);
    let sxx = 0; let sxy = 0; let syy = 0;
    for (let i = 0; i < n; i += 1) {
      sxx += (X[i]! - mx) ** 2;
      sxy += (X[i]! - mx) * (Y[i]! - my);
      syy += (Y[i]! - my) ** 2;
    }
    if (sxx <= 0) throw new Error('OLS requires a non-constant predictor');
    const slope = sxy / sxx;
    const intercept = my - slope * mx;
    const fitted = X.map((x) => intercept + slope * x);
    const residuals = Y.map((y, i) => y - fitted[i]!);
    const sse = residuals.reduce((a, e) => a + e * e, 0);
    const df = n - 2;
    const sigma2 = sse / df;
    const slopeSe = Math.sqrt(sigma2 / sxx);
    const interceptSe = Math.sqrt(sigma2 * (1 / n + mx * mx / sxx));
    const tCrit = df >= 30 ? 1.96 : 2.048;
    const leverage = X.map((x) => 1 / n + (x - mx) ** 2 / sxx);
    const r2 = syy > 0 ? 1 - sse / syy : 0;
    const rmse = Math.sqrt(sse / n);
    const model: ModelPayload = {
      family: 'ols',
      coefficients: [
        { name: 'intercept', estimate: intercept, stdError: interceptSe, ciLower: intercept - tCrit * interceptSe, ciUpper: intercept + tCrit * interceptSe },
        { name: 'slope', estimate: slope, stdError: slopeSe, ciLower: slope - tCrit * slopeSe, ciUpper: slope + tCrit * slopeSe },
      ],
      predictions: fitted,
      observations: Y,
      fitMetrics: [
        { key: 'r2', label: { en: 'R²', zh: '决定系数 R²' }, value: r2 },
        { key: 'rmse', label: { en: 'RMSE', zh: '均方根误差' }, value: rmse },
      ],
      confidenceLevel: 0.95,
    };
    const sorted = residuals.slice().sort((a, b) => a - b);
    const diagnostics: DiagnosticsPayload = {
      residuals,
      fitted,
      leverage,
      qq: sorted.map((sample, i) => ({ theoretical: quantile(sorted, (i + 0.5) / n), sample })),
      entries: [
        { key: 'sse', label: { en: 'Residual sum of squares', zh: '残差平方和' }, value: sse },
        { key: 'df', label: { en: 'Residual df', zh: '残差自由度' }, value: df },
      ],
    };
    return {
      model: emit(ctx, 'model', 'model', model, { label: { en: 'OLS Fit', zh: '最小二乘线性拟合' }, extraParams: { n } }),
      diagnostics: emit(ctx, 'diagnostics', 'diagnostics', diagnostics),
    };
  },
};

const studentTTest: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table', requiredRoles: ['group', 'y'], minRows: 4 }],
  emits: [{ id: 'diagnostics', kind: 'diagnostics' }, { id: 'model', kind: 'model' }],
  run(ctx) {
    const table = tableOf(ctx, 'data');
    const groups = columnOf(table, 'group');
    const values = columnOf(table, 'y');
    const buckets = new Map<string, number[]>();
    table.rows.forEach((row) => {
      const g = String(row[groups.index] ?? '');
      const v = Number(row[values.index]);
      if (!finite(v)) return;
      const list = buckets.get(g) ?? [];
      list.push(v);
      buckets.set(g, list);
    });
    const keys = [...buckets.keys()];
    if (keys.length !== 2) throw new Error('Two-sample t-test requires exactly two groups');
    const a = buckets.get(keys[0]!)!;
    const b = buckets.get(keys[1]!)!;
    if (a.length < 2 || b.length < 2) throw new Error('Each group needs at least two samples');
    const va = variance(a);
    const vb = variance(b);
    const se2 = va / a.length + vb / b.length;
    const t = (mean(a) - mean(b)) / Math.sqrt(se2 || 1e-30);
    const df = se2 ** 2 / ((va / a.length) ** 2 / (a.length - 1) + (vb / b.length) ** 2 / (b.length - 1) || 1e-30);
    const pValue = studentP(t, df);
    const pooled = Math.sqrt(((a.length - 1) * va + (b.length - 1) * vb) / (a.length + b.length - 2) || 1e-30);
    const diagnostics: DiagnosticsPayload = {
      entries: [
        { key: 't', label: { en: 'Welch t', zh: 'Welch t 统计量' }, value: t },
        { key: 'df', label: { en: 'Degrees of freedom', zh: '自由度' }, value: df },
        { key: 'pValue', label: { en: 'p value', zh: 'p 值' }, value: pValue },
        { key: 'cohensD', label: { en: "Cohen's d", zh: "Cohen's d 效应量" }, value: (mean(a) - mean(b)) / pooled },
      ],
    };
    const model: ModelPayload = {
      family: 'welch-t-test',
      coefficients: [
        { name: keys[0]!, estimate: mean(a), stdError: Math.sqrt(va / a.length) },
        { name: keys[1]!, estimate: mean(b), stdError: Math.sqrt(vb / b.length) },
      ],
    };
    return {
      diagnostics: emit(ctx, 'diagnostics', 'diagnostics', diagnostics, { label: { en: 'Welch t-Test', zh: 'Welch 双样本 t 检验' }, extraParams: { groups: keys.join('|') } }),
      model: emit(ctx, 'model', 'model', model),
    };
  },
};

const anovaOneway: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table', requiredRoles: ['group', 'y'], minRows: 4 }],
  emits: [{ id: 'diagnostics', kind: 'diagnostics' }, { id: 'model', kind: 'model' }],
  run(ctx) {
    const table = tableOf(ctx, 'data');
    const groups = columnOf(table, 'group');
    const values = columnOf(table, 'y');
    const buckets = new Map<string, number[]>();
    table.rows.forEach((row) => {
      const g = String(row[groups.index] ?? '');
      const v = Number(row[values.index]);
      if (finite(v)) buckets.set(g, [...(buckets.get(g) ?? []), v]);
    });
    const keys = [...buckets.keys()];
    const k = keys.length;
    const n = keys.reduce((sum, key) => sum + buckets.get(key)!.length, 0);
    if (k < 2 || n <= k) throw new Error('One-way ANOVA needs at least two groups with observations');
    const grand = mean(keys.flatMap((key) => buckets.get(key)!));
    let ssb = 0; let ssw = 0;
    for (const key of keys) {
      const vals = buckets.get(key)!;
      ssb += vals.length * (mean(vals) - grand) ** 2;
      ssw += vals.reduce((a, v) => a + (v - mean(vals)) ** 2, 0);
    }
    const df1 = k - 1;
    const df2 = n - k;
    const f = (ssb / df1) / (ssw / df2 || 1e-30);
    const pValue = fP(f, df1, df2);
    const diagnostics: DiagnosticsPayload = {
      entries: [
        { key: 'F', label: { en: 'F statistic', zh: 'F 统计量' }, value: f },
        { key: 'pValue', label: { en: 'p value', zh: 'p 值' }, value: pValue },
        { key: 'eta2', label: { en: 'η² effect size', zh: 'η² 效应量' }, value: ssb / (ssb + ssw || 1) },
      ],
    };
    const model: ModelPayload = {
      family: 'one-way-anova',
      coefficients: keys.map((key) => ({ name: key, estimate: mean(buckets.get(key)!) })),
      fitMetrics: [{ key: 'ssb', label: { en: 'Between-group SS', zh: '组间平方和' }, value: ssb }],
    };
    return {
      diagnostics: emit(ctx, 'diagnostics', 'diagnostics', diagnostics, { label: { en: 'One-way ANOVA', zh: '单因素方差分析' }, extraParams: { groups: k } }),
      model: emit(ctx, 'model', 'model', model),
    };
  },
};

const correlationMatrix: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table' }],
  emits: [{ id: 'matrix', kind: 'matrix' }],
  run(ctx) {
    const table = tableOf(ctx, 'data');
    const cols = numericColumns(table);
    if (cols.length < 2) throw new Error('Correlation matrix requires at least two numeric columns');
    const values = cols.map((i) => table.rows.map((r) => Number(r[i])).filter(finite));
    const rows = values.map((a, i) => values.map((b, j) => i === j ? 1 : pearson(a, b)));
    const payload: MatrixPayload = { rows, rowLabels: cols.map((i) => table.header[i]!), columnLabels: cols.map((i) => table.header[i]!) };
    return { matrix: emit(ctx, 'matrix', 'matrix', payload, { label: { en: 'Correlation Matrix', zh: '相关系数矩阵' } }) };
  },
};

const histogramFromData: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table' }],
  emits: [{ id: 'series', kind: 'series' }],
  run(ctx) {
    const table = tableOf(ctx, 'data');
    const role = textOf(ctx.params, 'role', 'y');
    const bins = clamp(Math.round(numberOf(ctx.params, 'bins', 12)), 2, 256);
    const vals = columnOf(table, role, columnOf(table, 'y').index).values;
    if (!vals.length) throw new Error('No finite values for histogram');
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const width = (hi - lo) / bins || 1;
    const counts = new Array<number>(bins).fill(0);
    for (const v of vals) counts[clamp(Math.floor((v - lo) / width), 0, bins - 1)]! += 1;
    const points = counts.map((count, i) => ({ x: lo + (i + 0.5) * width, y: count }));
    return {
      series: seriesArtifact(ctx, 'series', 'histogram', { en: 'Histogram', zh: '直方图' }, points, 'bars', { bins }),
    };
  },
};

const bootstrapCI: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table' }],
  emits: [{ id: 'measurement', kind: 'measurement' }, { id: 'diagnostics', kind: 'diagnostics' }],
  run(ctx) {
    const table = tableOf(ctx, 'data');
    const vals = columnOf(table, 'y', 0).values;
    if (vals.length < 2) throw new Error('Bootstrap requires at least two samples');
    const samples = clamp(Math.round(numberOf(ctx.params, 'samples', 500)), 20, 10000);
    const level = clamp(numberOf(ctx.params, 'level', 0.95), 0.5, 0.999);
    const seed = Math.round(numberOf(ctx.params, 'seed', 42));
    const rand = seededRandom(seed);
    const means: number[] = [];
    for (let s = 0; s < samples; s += 1) {
      let sum = 0;
      for (let i = 0; i < vals.length; i += 1) sum += vals[Math.floor(rand() * vals.length)]!;
      means.push(sum / vals.length);
    }
    means.sort((a, b) => a - b);
    const alpha = (1 - level) / 2;
    const lo = quantile(means, alpha);
    const hi = quantile(means, 1 - alpha);
    const measurement: MeasurementPayload = {
      variables: ['mean', 'ciLower', 'ciUpper'],
      values: [mean(vals), lo, hi],
    };
    const diagnostics: DiagnosticsPayload = {
      entries: [
        { key: 'level', label: { en: 'Confidence level', zh: '置信水平' }, value: level },
        { key: 'samples', label: { en: 'Bootstrap replicates', zh: '重抽样次数' }, value: samples },
      ],
    };
    return {
      measurement: emit(ctx, 'measurement', 'measurement', measurement, { label: { en: 'Bootstrap CI', zh: 'Bootstrap 置信区间' }, extraParams: { samples, level, seed } }),
      diagnostics: emit(ctx, 'diagnostics', 'diagnostics', diagnostics),
    };
  },
};

const exponentialFit: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table', requiredRoles: ['x', 'y'], minRows: 3 }],
  emits: [{ id: 'model', kind: 'model' }, { id: 'diagnostics', kind: 'diagnostics' }],
  run(ctx) {
    const table = tableOf(ctx, 'data');
    const { values: xs } = columnOf(table, 'x');
    const { values: ys } = columnOf(table, 'y');
    const pairs = xs.map((x, i) => ({ x, y: ys[i] })).filter((p): p is { x: number; y: number } => finite(p.x) && finite(p.y) && p.y > 0);
    if (pairs.length < 3) throw new Error('Exponential fit requires at least three positive y samples');
    const X = pairs.map((p) => p.x);
    const logY = pairs.map((p) => Math.log(p.y));
    const mx = mean(X);
    const my = mean(logY);
    let sxx = 0; let sxy = 0;
    for (let i = 0; i < X.length; i += 1) {
      sxx += (X[i]! - mx) ** 2;
      sxy += (X[i]! - mx) * (logY[i]! - my);
    }
    if (sxx <= 0) throw new Error('Exponential fit requires a non-constant x column');
    const b = sxy / sxx;
    const a = Math.exp(my - b * mx);
    const predictions = X.map((x) => a * Math.exp(b * x));
    const residuals = pairs.map((p, i) => p.y - predictions[i]!);
    const model: ModelPayload = {
      family: 'exponential',
      coefficients: [
        { name: 'amplitude', estimate: a },
        { name: 'rate', estimate: b },
      ],
      predictions,
      observations: pairs.map((p) => p.y),
      fitMetrics: [{ key: 'halfLife', label: { en: 'Doubling / half-life', zh: '倍增 / 半衰期' }, value: Math.abs(b) > 1e-12 ? Math.LN2 / b : Number.POSITIVE_INFINITY }],
    };
    const diagnostics: DiagnosticsPayload = { residuals, fitted: predictions };
    return {
      model: emit(ctx, 'model', 'model', model, { label: { en: 'Exponential Fit', zh: '指数拟合' } }),
      diagnostics: emit(ctx, 'diagnostics', 'diagnostics', diagnostics),
    };
  },
};

// --------------------------------------------------------------------------
// Series & visualization transforms
// --------------------------------------------------------------------------

const smoothSeries: PipelineExecutorDefinition = {
  accepts: [{ id: 'series', kind: 'series' }],
  emits: [{ id: 'smoothed', kind: 'series' }],
  run(ctx) {
    const input = seriesOf(ctx, 'series');
    const window = clamp(Math.round(numberOf(ctx.params, 'window', 3)), 1, 51);
    const out: SeriesPayload = {
      series: input.series.map((s) => ({
        ...s,
        key: `${s.key}-smooth`,
        label: { en: `${s.label.en} (smoothed)`, zh: `${s.label.zh}（平滑）` },
        points: s.points.map((_, i) => {
          const lo = Math.max(0, i - Math.floor(window / 2));
          const hi = Math.min(s.points.length - 1, i + Math.floor(window / 2));
          const slice = s.points.slice(lo, hi + 1);
          return { x: s.points[i]!.x, y: mean(slice.map((p) => p.y)) };
        }),
      })),
    };
    return { smoothed: emit(ctx, 'smoothed', 'series', out, { label: { en: 'Smoothed Series', zh: '平滑曲线' }, extraParams: { window } }) };
  },
};

const seriesDerivative: PipelineExecutorDefinition = {
  accepts: [{ id: 'series', kind: 'series' }],
  emits: [{ id: 'derived', kind: 'series' }],
  run(ctx) {
    const input = seriesOf(ctx, 'series');
    const order = clamp(Math.round(numberOf(ctx.params, 'order', 1)), 1, 2);
    const out: SeriesPayload = {
      series: input.series.map((s) => {
        let points = s.points.slice();
        for (let pass = 0; pass < order; pass += 1) {
          points = points.slice(1, -1).map((p, i) => ({
            x: p.x,
            y: (points[i + 2]!.y - points[i]!.y) / (points[i + 2]!.x - points[i]!.x || 1e-12),
          }));
        }
        return {
          ...s,
          key: `${s.key}-d${order}`,
          label: { en: `${s.label.en} (d${order}/dx)`, zh: `${s.label.zh}（${order} 阶导数）` },
          points,
        };
      }),
    };
    return { derived: emit(ctx, 'derived', 'series', out, { label: { en: 'Numerical Derivative', zh: '数值导数' }, extraParams: { order } }) };
  },
};

const matrixToSeries: PipelineExecutorDefinition = {
  accepts: [{ id: 'matrix', kind: 'matrix' }],
  emits: [{ id: 'series', kind: 'series' }],
  run(ctx) {
    const matrix = matrixOf(ctx, 'matrix');
    if (!matrix.rows.length) throw new Error('Matrix is empty');
    const requested = Math.round(numberOf(ctx.params, 'row', -1));
    const index = requested >= 0 ? clamp(requested, 0, matrix.rows.length - 1) : Math.floor(matrix.rows.length / 2);
    const labels = matrix.columnLabels;
    const points = matrix.rows[index]!.map((y, i) => ({ x: labels?.[i] !== undefined ? Number(labels[i]) || i : i, y }));
    return {
      series: seriesArtifact(ctx, 'series', 'matrix-row', { en: `Matrix Row ${index + 1}`, zh: `矩阵第 ${index + 1} 行` }, points, 'line', { row: index }),
    };
  },
};

const mergeSeries: PipelineExecutorDefinition = {
  accepts: [
    { id: 'a', kind: 'series', required: false },
    { id: 'b', kind: 'series', required: false },
  ],
  emits: [{ id: 'series', kind: 'series' }],
  run(ctx) {
    const list = Object.values(ctx.inputs).flatMap((artifact) => payloadOf(artifact, 'series')?.series ?? []);
    if (!list.length) throw new Error('At least one series input is required');
    const out: SeriesPayload = { series: list };
    return { series: emit(ctx, 'series', 'series', out, { label: { en: 'Merged Series', zh: '合并曲线' }, extraParams: { count: list.length } }) };
  },
};

// --------------------------------------------------------------------------
// Field physics & signal processing
// --------------------------------------------------------------------------

const heatDiffusion: PipelineExecutorDefinition = {
  accepts: [{ id: 'grid', kind: 'matrix' }],
  emits: [{ id: 'field', kind: 'matrix' }],
  run(ctx) {
    const grid = matrixOf(ctx, 'grid');
    const h = grid.rows.length;
    const w = grid.rows[0]?.length ?? 0;
    if (h < 3 || w < 3) throw new Error('Heat diffusion requires at least a 3x3 grid');
    const steps = clamp(Math.round(numberOf(ctx.params, 'steps', 20)), 1, 2000);
    const alpha = clamp(numberOf(ctx.params, 'alpha', 0.2), 0, 0.24);
    let u = grid.rows.map((r) => r.slice());
    for (let step = 0; step < steps; step += 1) {
      const next = u.map((r) => r.slice());
      for (let j = 1; j < h - 1; j += 1) {
        for (let i = 1; i < w - 1; i += 1) {
          const laplacian = u[j - 1]![i]! + u[j + 1]![i]! + u[j]![i - 1]! + u[j]![i + 1]! - 4 * u[j]![i]!;
          next[j]![i] = u[j]![i]! + alpha * laplacian;
        }
      }
      u = next;
    }
    return {
      field: matrixArtifact(ctx, 'field', { en: 'Heat Diffusion Field', zh: '热扩散场' }, u, { steps, alpha }),
    };
  },
};

const wavePropagation: PipelineExecutorDefinition = {
  accepts: [{ id: 'grid', kind: 'matrix' }],
  emits: [{ id: 'wave', kind: 'matrix' }],
  run(ctx) {
    const grid = matrixOf(ctx, 'grid');
    const h = grid.rows.length;
    const w = grid.rows[0]?.length ?? 0;
    if (h < 3 || w < 3) throw new Error('Wave propagation requires at least a 3x3 grid');
    const steps = clamp(Math.round(numberOf(ctx.params, 'steps', 15)), 1, 1000);
    const c2 = clamp(numberOf(ctx.params, 'c2', 0.25), 0, 0.49);
    let prev = grid.rows.map((r) => r.slice());
    let curr = prev.map((r) => r.slice());
    for (let step = 0; step < steps; step += 1) {
      const next = curr.map((r) => r.slice());
      for (let j = 1; j < h - 1; j += 1) {
        for (let i = 1; i < w - 1; i += 1) {
          const laplacian = curr[j - 1]![i]! + curr[j + 1]![i]! + curr[j]![i - 1]! + curr[j]![i + 1]! - 4 * curr[j]![i]!;
          next[j]![i] = 2 * curr[j]![i]! - prev[j]![i]! + c2 * laplacian;
        }
      }
      prev = curr;
      curr = next;
    }
    return { wave: matrixArtifact(ctx, 'wave', { en: 'Propagated Wave Field', zh: '波动传播场' }, curr, { steps, c2 }) };
  },
};

const gradientMagnitude: PipelineExecutorDefinition = {
  accepts: [{ id: 'grid', kind: 'matrix' }],
  emits: [{ id: 'gradient', kind: 'matrix' }],
  run(ctx) {
    const grid = matrixOf(ctx, 'grid');
    const h = grid.rows.length;
    const w = grid.rows[0]?.length ?? 0;
    const scale = numberOf(ctx.params, 'scale', 1);
    const rows = grid.rows.map((row, j) => row.map((_, i) => {
      const dx = ((grid.rows[j]?.[Math.min(w - 1, i + 1)] ?? 0) - (grid.rows[j]?.[Math.max(0, i - 1)] ?? 0)) / 2 * scale;
      const dy = ((grid.rows[Math.min(h - 1, j + 1)]?.[i] ?? 0) - (grid.rows[Math.max(0, j - 1)]?.[i] ?? 0)) / 2 * scale;
      return Math.hypot(dx, dy);
    }));
    return { gradient: matrixArtifact(ctx, 'gradient', { en: 'Gradient Magnitude', zh: '梯度幅值场' }, rows, { scale }) };
  },
};

const fftSpectrum: PipelineExecutorDefinition = {
  accepts: [{ id: 'series', kind: 'series' }],
  emits: [{ id: 'spectrum', kind: 'series' }],
  run(ctx) {
    const input = seriesOf(ctx, 'series');
    const maxFreq = clamp(Math.round(numberOf(ctx.params, 'maxFreq', 32)), 1, 256);
    const src = input.series[0];
    if (!src) throw new Error('No input series');
    const samples = src.points.slice(0, 512).map((p) => p.y);
    const n = samples.length;
    if (n < 4) throw new Error('Spectrum requires at least four samples');
    const points: Array<{ x: number; y: number }> = [];
    for (let k = 0; k < Math.min(maxFreq, Math.floor(n / 2)); k += 1) {
      let re = 0; let im = 0;
      for (let t = 0; t < n; t += 1) {
        const angle = (-2 * Math.PI * k * t) / n;
        re += samples[t]! * Math.cos(angle);
        im += samples[t]! * Math.sin(angle);
      }
      points.push({ x: k, y: Math.hypot(re, im) / n });
    }
    return {
      spectrum: seriesArtifact(ctx, 'spectrum', 'spectrum', { en: 'Amplitude Spectrum', zh: '频谱幅值' }, points, 'line', { maxFreq }),
    };
  },
};

const matrixNormalize: PipelineExecutorDefinition = {
  accepts: [{ id: 'matrix', kind: 'matrix' }],
  emits: [{ id: 'normalized', kind: 'matrix' }],
  run(ctx) {
    const matrix = matrixOf(ctx, 'matrix');
    const method = textOf(ctx.params, 'method', 'minmax');
    const flat = matrix.rows.flat().filter(finite);
    const lo = Math.min(...flat);
    const hi = Math.max(...flat);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) throw new Error('Matrix has no numeric entries');
    const m = mean(flat);
    const sd = Math.sqrt(variance(flat)) || 1;
    const rows = matrix.rows.map((row) => {
      const rlo = Math.min(...row);
      const rhi = Math.max(...row);
      return row.map((v) => method === 'zscore' ? (v - m) / sd
        : method === 'row' ? (rhi === rlo ? 0 : (v - rlo) / (rhi - rlo))
          : (hi === lo ? 0 : (v - lo) / (hi - lo)));
    });
    return {
      normalized: matrixArtifact(ctx, 'normalized', { en: 'Normalized Matrix', zh: '归一化矩阵' }, rows, { method }),
    };
  },
};

const interpolateSeries: PipelineExecutorDefinition = {
  accepts: [{ id: 'series', kind: 'series' }],
  emits: [{ id: 'interpolated', kind: 'series' }],
  run(ctx) {
    const input = seriesOf(ctx, 'series');
    const points = clamp(Math.round(numberOf(ctx.params, 'points', 64)), 2, 4096);
    const out: SeriesPayload = {
      series: input.series.map((s) => {
        const sorted = s.points.slice().sort((a, b) => a.x - b.x);
        if (sorted.length < 2) throw new Error('Interpolation requires at least two points');
        const lo = sorted[0]!.x;
        const hi = sorted[sorted.length - 1]!.x;
        let cursor = 0;
        const resampled = Array.from({ length: points }, (_, i) => {
          const target = lo + ((hi - lo) * i) / (points - 1);
          while (cursor + 2 < sorted.length && sorted[cursor + 1]!.x < target) cursor += 1;
          const a = sorted[cursor]!;
          const b = sorted[cursor + 1]!;
          const t = b.x === a.x ? 0 : clamp((target - a.x) / (b.x - a.x), 0, 1);
          return { x: target, y: a.y + (b.y - a.y) * t };
        });
        return { ...s, key: `${s.key}-resampled`, points: resampled };
      }),
    };
    return { interpolated: emit(ctx, 'interpolated', 'series', out, { label: { en: 'Resampled Series', zh: '插值重采样曲线' }, extraParams: { points } }) };
  },
};

const goldenSectionMin: PipelineExecutorDefinition = {
  accepts: [{ id: 'series', kind: 'series' }],
  emits: [{ id: 'minimum', kind: 'measurement' }],
  run(ctx) {
    const input = seriesOf(ctx, 'series');
    const src = input.series[0];
    if (!src || src.points.length < 2) throw new Error('Golden-section search requires at least two points');
    const sorted = src.points.slice().sort((a, b) => a.x - b.x);
    const iterations = clamp(Math.round(numberOf(ctx.params, 'iterations', 40)), 4, 200);
    const evalAt = (x: number): number => {
      let i = 0;
      while (i + 2 < sorted.length && sorted[i + 1]!.x < x) i += 1;
      const a = sorted[i]!;
      const b = sorted[i + 1]!;
      const t = b.x === a.x ? 0 : clamp((x - a.x) / (b.x - a.x), 0, 1);
      return a.y + (b.y - a.y) * t;
    };
    let lo = sorted[0]!.x;
    let hi = sorted[sorted.length - 1]!.x;
    const phi = (Math.sqrt(5) - 1) / 2;
    let c = hi - phi * (hi - lo);
    let d = lo + phi * (hi - lo);
    let fc = evalAt(c);
    let fd = evalAt(d);
    for (let i = 0; i < iterations; i += 1) {
      if (fc < fd) {
        hi = d; d = c; fd = fc;
        c = hi - phi * (hi - lo); fc = evalAt(c);
      } else {
        lo = c; c = d; fc = fd;
        d = lo + phi * (hi - lo); fd = evalAt(d);
      }
    }
    const x = (lo + hi) / 2;
    const payload: MeasurementPayload = { variables: ['xMin', 'yMin'], values: [x, evalAt(x)] };
    return {
      minimum: emit(ctx, 'minimum', 'measurement', payload, {
        label: { en: 'Series Minimum', zh: '曲线极小值' },
        extraParams: { iterations },
      }),
    };
  },
};

// --------------------------------------------------------------------------
// Domain science models (real equations, no external data needed)
// --------------------------------------------------------------------------

const domainSeries = (
  ctx: PipelineStepContext,
  port: string,
  label: { en: string; zh: string },
  fn: (x: number) => number,
  x0: number,
  x1: number,
  points: number,
  kind: ArtifactSeries['kind'] = 'line',
  extraParams?: Record<string, PipelinePrimitive>,
): ResearchArtifact => {
  const n = clamp(Math.round(points), 4, 2048);
  const data = Array.from({ length: n }, (_, i) => {
    const x = x0 + ((x1 - x0) * i) / (n - 1);
    return { x, y: fn(x) };
  });
  return seriesArtifact(ctx, port, port, label, data, kind, extraParams);
};

const blackbodySpectrum: PipelineExecutorDefinition = {
  accepts: [],
  emits: [{ id: 'spectrum', kind: 'series' }],
  run(ctx) {
    const temperature = clamp(numberOf(ctx.params, 'temperature', 5800), 100, 50000);
    const points = clamp(Math.round(numberOf(ctx.params, 'points', 200)), 8, 1024);
    const h = 6.62607015e-34;
    const c = 299792458;
    const k = 1.380649e-23;
    // B_lambda in normalized units (scaled by 1e-14 for readable Y values).
    const radiance = (lambdaNm: number): number => {
      const lambda = lambdaNm * 1e-9;
      const exponent = (h * c) / (lambda * k * temperature);
      if (exponent > 700) return 0;
      return ((2 * h * c * c) / (lambda ** 5 * (Math.exp(exponent) - 1))) * 1e-14;
    };
    return {
      spectrum: domainSeries(ctx, 'spectrum', { en: 'Blackbody Spectrum', zh: '黑体辐射谱' }, radiance, 100, 2500, points, 'line', { temperature }),
    };
  },
};

const reactionKinetics: PipelineExecutorDefinition = {
  accepts: [],
  emits: [{ id: 'concentration', kind: 'series' }],
  run(ctx) {
    const k = clamp(numberOf(ctx.params, 'k', 0.1), 0, 100);
    const order = clamp(Math.round(numberOf(ctx.params, 'order', 1)), 0, 3);
    const c0 = clamp(numberOf(ctx.params, 'c0', 1), 0.001, 1000);
    const duration = clamp(numberOf(ctx.params, 'duration', 30), 0.1, 10000);
    const points = clamp(Math.round(numberOf(ctx.params, 'points', 120)), 8, 1024);
    const concentration = (t: number): number => {
      if (order === 0) return Math.max(0, c0 - k * t);
      if (order === 1) return c0 * Math.exp(-k * t);
      if (order === 2) return c0 / (1 + k * c0 * t);
      return c0 / Math.pow(1 + (order - 1) * k * Math.pow(c0, order - 1) * t, 1 / (order - 1));
    };
    return {
      concentration: domainSeries(ctx, 'concentration', { en: 'Reaction Kinetics', zh: '反应动力学曲线' }, concentration, 0, duration, points, 'line', { k, order, c0 }),
    };
  },
};

const populationGrowth: PipelineExecutorDefinition = {
  accepts: [],
  emits: [{ id: 'population', kind: 'series' }],
  run(ctx) {
    const r = clamp(numberOf(ctx.params, 'r', 0.3), -2, 5);
    const carrying = clamp(numberOf(ctx.params, 'K', 1000), 1, 1e9);
    const n0 = clamp(numberOf(ctx.params, 'N0', 10), 0.001, carrying);
    const duration = clamp(numberOf(ctx.params, 'duration', 40), 1, 1000);
    const points = clamp(Math.round(numberOf(ctx.params, 'points', 120)), 8, 1024);
    const growth = (t: number): number => {
      if (Math.abs(r) < 1e-12) return n0;
      return carrying / (1 + ((carrying - n0) / n0) * Math.exp(-r * t));
    };
    return {
      population: domainSeries(ctx, 'population', { en: 'Logistic Growth', zh: 'Logistic 种群增长' }, growth, 0, duration, points, 'line', { r, K: carrying, N0: n0 }),
    };
  },
};

const keplerOrbit: PipelineExecutorDefinition = {
  accepts: [],
  emits: [{ id: 'orbit', kind: 'series' }],
  run(ctx) {
    const a = clamp(numberOf(ctx.params, 'a', 1), 0.01, 1000);
    const e = clamp(numberOf(ctx.params, 'e', 0.3), 0, 0.95);
    const points = clamp(Math.round(numberOf(ctx.params, 'points', 180)), 16, 1024);
    const period = 2 * Math.PI * Math.sqrt(a ** 3);
    const orbit = (M: number): { x: number; y: number } => {
      let E = M;
      for (let i = 0; i < 20; i += 1) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
      return { x: a * (Math.cos(E) - e), y: a * Math.sqrt(1 - e * e) * Math.sin(E) };
    };
    const data = Array.from({ length: points }, (_, i) => {
      const p = orbit((2 * Math.PI * i) / (points - 1));
      return { x: p.x, y: p.y };
    });
    return {
      orbit: seriesArtifact(ctx, 'orbit', 'orbit', { en: 'Kepler Orbit', zh: '开普勒轨道' }, data, 'scatter', { a, e, period }),
    };
  },
};

const titrationCurve: PipelineExecutorDefinition = {
  accepts: [],
  emits: [{ id: 'curve', kind: 'series' }],
  run(ctx) {
    const pKa = clamp(numberOf(ctx.params, 'pKa', 4.76), -2, 14);
    const phStart = clamp(numberOf(ctx.params, 'pHStart', 0), 0, 14);
    const phEnd = clamp(numberOf(ctx.params, 'pHEnd', 14), 0, 14);
    const points = clamp(Math.round(numberOf(ctx.params, 'points', 140)), 8, 1024);
    const curve = (ph: number): number => 1 / (1 + Math.pow(10, pKa - ph));
    return {
      curve: domainSeries(ctx, 'curve', { en: 'Titration Fraction', zh: '滴定解离分数' }, curve, phStart, phEnd, points, 'line', { pKa }),
    };
  },
};

const enzymeKinetics: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table', requiredRoles: ['x', 'y'], minRows: 3 }],
  emits: [{ id: 'model', kind: 'model' }, { id: 'diagnostics', kind: 'diagnostics' }],
  run(ctx) {
    const table = tableOf(ctx, 'data');
    const { values: substrate } = columnOf(table, 'x');
    const { values: rate } = columnOf(table, 'y');
    const pairs = substrate.map((s, i) => ({ s, v: rate[i] }))
      .filter((p): p is { s: number; v: number } => finite(p.s) && finite(p.v) && p.s > 0 && p.v > 0);
    if (pairs.length < 3) throw new Error('Michaelis-Menten fit needs positive substrate and rate pairs');
    // Hanes-Woolf linearization: [S]/v = (1/Vmax)[S] + Km/Vmax
    const X = pairs.map((p) => p.s);
    const Y = pairs.map((p) => p.s / p.v);
    const mx = mean(X);
    const my = mean(Y);
    let sxx = 0; let sxy = 0;
    for (let i = 0; i < X.length; i += 1) {
      sxx += (X[i]! - mx) ** 2;
      sxy += (X[i]! - mx) * (Y[i]! - my);
    }
    if (sxx <= 0) throw new Error('Substrate concentrations must vary');
    const slope = sxy / sxx;
    const intercept = my - slope * mx;
    if (slope <= 0 || intercept <= 0) throw new Error('Hanes-Woolf fit produced non-positive parameters');
    const vMax = 1 / slope;
    const kM = intercept / slope;
    const predictions = X.map((s) => (vMax * s) / (kM + s));
    const residuals = pairs.map((p, i) => p.v - predictions[i]!);
    const model: ModelPayload = {
      family: 'michaelis-menten',
      coefficients: [
        { name: 'Vmax', estimate: vMax },
        { name: 'Km', estimate: kM },
      ],
      predictions,
      observations: pairs.map((p) => p.v),
      fitMetrics: [{ key: 'catalyticEfficiency', label: { en: 'Vmax / Km', zh: '催化效率 Vmax/Km' }, value: vMax / kM }],
    };
    const diagnostics: DiagnosticsPayload = { residuals, fitted: predictions };
    return {
      model: emit(ctx, 'model', 'model', model, { label: { en: 'Michaelis-Menten Fit', zh: 'Michaelis-Menten 拟合' }, extraParams: { method: 'hanes-woolf' } }),
      diagnostics: emit(ctx, 'diagnostics', 'diagnostics', diagnostics),
    };
  },
};

const kmeansCluster: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table', requiredRoles: ['x', 'y'], minRows: 3 }],
  emits: [{ id: 'model', kind: 'model' }, { id: 'diagnostics', kind: 'diagnostics' }],
  run(ctx) {
    const table = tableOf(ctx, 'data');
    const { values: xs } = columnOf(table, 'x');
    const { values: ys } = columnOf(table, 'y');
    const points: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < Math.min(xs.length, ys.length); i += 1) {
      if (finite(xs[i]) && finite(ys[i])) points.push({ x: xs[i]!, y: ys[i]! });
    }
    const k = clamp(Math.round(numberOf(ctx.params, 'k', 3)), 1, Math.min(12, points.length));
    const maxIter = clamp(Math.round(numberOf(ctx.params, 'iterations', 30)), 1, 500);
    const seed = Math.round(numberOf(ctx.params, 'seed', 7));
    if (points.length < k) throw new Error('Not enough samples for the requested cluster count');
    const rand = seededRandom(seed);
    const centers: Array<{ x: number; y: number }> = Array.from({ length: k }, (_, i) => ({ ...points[Math.floor((i * points.length) / k)]! }));
    let assignments = new Array<number>(points.length).fill(0);
    let converged = false;
    let iter = 0;
    for (; iter < maxIter; iter += 1) {
      let changed = false;
      assignments = points.map((p, i) => {
        let best = 0;
        let bestD = Number.POSITIVE_INFINITY;
        centers.forEach((c, j) => {
          const d = (p.x - c.x) ** 2 + (p.y - c.y) ** 2;
          if (d < bestD) { bestD = d; best = j; }
        });
        if (assignments[i] !== best) changed = true;
        return best;
      });
      for (let j = 0; j < k; j += 1) {
        const members = points.filter((_, i) => assignments[i] === j);
        if (members.length) centers[j] = { x: mean(members.map((m) => m.x)), y: mean(members.map((m) => m.y)) };
        else centers[j] = { ...points[Math.floor(rand() * points.length)]! };
      }
      if (!changed) { converged = true; break; }
    }
    const inertia = points.reduce((sum, p, i) => sum + (p.x - centers[assignments[i]!]!.x) ** 2 + (p.y - centers[assignments[i]!]!.y) ** 2, 0);
    const model: ModelPayload = {
      family: 'kmeans',
      coefficients: centers.map((c, j) => ({ name: `center_${j}`, estimate: c.x, unit: String(c.y) })),
      fitMetrics: [{ key: 'inertia', label: { en: 'Within-cluster SSE', zh: '簇内平方和' }, value: inertia }],
    };
    const diagnostics: DiagnosticsPayload = {
      convergence: { iterations: iter + 1, tolerance: 0, converged },
      entries: [{ key: 'k', label: { en: 'Clusters', zh: '簇数' }, value: k }],
    };
    return {
      model: emit(ctx, 'model', 'model', model, { label: { en: 'K-Means Centers', zh: 'K-Means 聚类中心' }, extraParams: { k, seed } }),
      diagnostics: emit(ctx, 'diagnostics', 'diagnostics', diagnostics),
    };
  },
};

// --------------------------------------------------------------------------
// Registry & curated examples (loaded explicitly, never as default state)
// --------------------------------------------------------------------------

export const PIPELINE_MODULE_REGISTRY: PipelineRegistry = {
  'normalize-table': normalizeTable,
  'filter-table': filterTable,
  'resample-table': resampleTable,
  'group-aggregate': groupAggregate,
  'table-to-measurement': tableToMeasurement,
  'spearman-test': spearmanTest,
  'ols-regression': olsRegression,
  'student-t-test': studentTTest,
  'anova-oneway': anovaOneway,
  'correlation-matrix': correlationMatrix,
  'histogram-from-data': histogramFromData,
  'bootstrap-ci': bootstrapCI,
  'exponential-fit': exponentialFit,
  'smooth-series': smoothSeries,
  'series-derivative': seriesDerivative,
  'matrix-to-series': matrixToSeries,
  'merge-series': mergeSeries,
  'heat-diffusion': heatDiffusion,
  'wave-propagation': wavePropagation,
  'gradient-magnitude': gradientMagnitude,
  'fft-spectrum': fftSpectrum,
  'matrix-normalize': matrixNormalize,
  'interpolate-series': interpolateSeries,
  'golden-section-min': goldenSectionMin,
  'blackbody-spectrum': blackbodySpectrum,
  'reaction-kinetics': reactionKinetics,
  'population-growth': populationGrowth,
  'kepler-orbit': keplerOrbit,
  'titration-curve': titrationCurve,
  'enzyme-kinetics': enzymeKinetics,
  'kmeans-cluster': kmeansCluster,
};

export interface PipelineExample {
  id: string;
  title: { zh: string; en: string };
  description: { zh: string; en: string };
  spec: PipelineSpec;
}

/** Reference chain 1: clean -> statistical test -> chart -> export. */
export const CLEAN_STATS_CHART_EXPORT_PIPELINE: PipelineSpec = {
  id: 'clean-stats-chart-export',
  name: 'Clean → Statistics → Chart → Export',
  version: 1,
  steps: [
    { id: 'clean', pluginId: 'example.clean', executorId: 'clean-table' },
    { id: 'test', pluginId: 'example.stats-pearson', executorId: 'pearson-test', params: { confidenceLevel: 0.95 } },
    { id: 'chart', pluginId: 'example.charts-scatter', executorId: 'scatter-from-data' },
    { id: 'export', pluginId: 'example.export', executorId: 'export-bundle', params: { format: 'csv+png+result' } },
  ],
  edges: [
    { from: { step: 'clean', port: 'clean' }, to: { step: 'test', port: 'data' } },
    { from: { step: 'clean', port: 'clean' }, to: { step: 'chart', port: 'data' } },
    { from: { step: 'clean', port: 'clean' }, to: { step: 'export', port: 'data' } },
    { from: { step: 'test', port: 'model' }, to: { step: 'export', port: 'stats' } },
    { from: { step: 'test', port: 'diagnostics' }, to: { step: 'export', port: 'diagnostics' } },
    { from: { step: 'chart', port: 'series' }, to: { step: 'export', port: 'figure' } },
  ],
};

/** Reference chain 2: import field -> physics solver -> chart -> export. */
export const FIELD_SOLVE_CHART_EXPORT_PIPELINE: PipelineSpec = {
  id: 'field-solve-chart-export',
  name: 'Import Field → Physics Solver → Chart → Export',
  version: 1,
  steps: [
    { id: 'field', pluginId: 'example.field-import', executorId: 'field-from-table', params: { size: 12 } },
    { id: 'solve', pluginId: 'example.physics-poisson', executorId: 'poisson-solve', params: { iterations: 30, omega: 1, sourceScale: 0.01 } },
    { id: 'profile', pluginId: 'example.charts-line', executorId: 'center-profile' },
    { id: 'export', pluginId: 'example.export', executorId: 'export-bundle', params: { format: 'csv+png+result' } },
  ],
  edges: [
    { from: { step: 'field', port: 'grid' }, to: { step: 'solve', port: 'grid' } },
    { from: { step: 'solve', port: 'solution' }, to: { step: 'profile', port: 'solution' } },
    { from: { step: 'solve', port: 'solution' }, to: { step: 'export', port: 'matrix' } },
    { from: { step: 'profile', port: 'series' }, to: { step: 'export', port: 'figure' } },
  ],
};

/** Explicitly loadable templates; the canvas always starts empty. */
export const PIPELINE_EXAMPLES: readonly PipelineExample[] = [
  {
    id: 'example-clean-stats-chart-export',
    title: { zh: '清洗 → 相关检验 → 散点图 → 导出', en: 'Clean → Correlation → Scatter → Export' },
    description: { zh: '导入表格数据，清洗后做 Pearson 检验并生成散点图', en: 'Import a table, clean it, run Pearson test and plot a scatter chart' },
    spec: CLEAN_STATS_CHART_EXPORT_PIPELINE,
  },
  {
    id: 'example-field-solve-chart-export',
    title: { zh: '导入场 → 泊松求解 → 剖面 → 导出', en: 'Import Field → Poisson Solver → Profile → Export' },
    description: { zh: '将 x/y/value 表格插值为规则场并求解泊松方程', en: 'Interpolate an x/y/value table into a grid and solve Poisson equation' },
    spec: FIELD_SOLVE_CHART_EXPORT_PIPELINE,
  },
  {
    id: 'example-normalize-ols',
    title: { zh: '归一化 → 线性回归 → 导出', en: 'Normalize → OLS Regression → Export' },
    description: { zh: '标准化表格后拟合最小二乘直线并输出诊断', en: 'Scale a table, fit an OLS line and collect diagnostics' },
    spec: {
      id: 'normalize-ols',
      steps: [
        { id: 'scale', pluginId: 'example.transform', executorId: 'normalize-table', params: { method: 'zscore' } },
        { id: 'fit', pluginId: 'example.stats-ols', executorId: 'ols-regression' },
        { id: 'chart', pluginId: 'example.charts-hist', executorId: 'histogram-from-data', params: { bins: 10, role: 'y' } },
        { id: 'export', pluginId: 'example.export', executorId: 'export-bundle', params: { format: 'csv+png+result' } },
      ],
      edges: [
        { from: { step: 'scale', port: 'normalized' }, to: { step: 'fit', port: 'data' } },
        { from: { step: 'scale', port: 'normalized' }, to: { step: 'chart', port: 'data' } },
        { from: { step: 'fit', port: 'model' }, to: { step: 'export', port: 'stats' } },
        { from: { step: 'fit', port: 'diagnostics' }, to: { step: 'export', port: 'diagnostics' } },
        { from: { step: 'chart', port: 'series' }, to: { step: 'export', port: 'figure' } },
      ],
    },
  },
  {
    id: 'example-field-heat-gradient',
    title: { zh: '导入场 → 热扩散 → 梯度场 → 导出', en: 'Import Field → Heat Diffusion → Gradient → Export' },
    description: { zh: '场扩散演化后计算梯度幅值，并提取中心剖面', en: 'Evolve a diffusive field, compute its gradient magnitude and center profile' },
    spec: {
      id: 'field-heat-gradient',
      steps: [
        { id: 'field', pluginId: 'example.field-import', executorId: 'field-from-table', params: { size: 12 } },
        { id: 'heat', pluginId: 'example.physics-heat', executorId: 'heat-diffusion', params: { steps: 20, alpha: 0.2 } },
        { id: 'grad', pluginId: 'example.physics-grad', executorId: 'gradient-magnitude', params: { scale: 1 } },
        { id: 'profile', pluginId: 'example.physics-profile', executorId: 'matrix-to-series', params: { row: -1 } },
        { id: 'export', pluginId: 'example.export', executorId: 'export-bundle', params: { format: 'csv+png+result' } },
      ],
      edges: [
        { from: { step: 'field', port: 'grid' }, to: { step: 'heat', port: 'grid' } },
        { from: { step: 'heat', port: 'field' }, to: { step: 'grad', port: 'grid' } },
        { from: { step: 'grad', port: 'gradient' }, to: { step: 'profile', port: 'matrix' } },
        { from: { step: 'profile', port: 'series' }, to: { step: 'export', port: 'figure' } },
        { from: { step: 'grad', port: 'gradient' }, to: { step: 'export', port: 'matrix' } },
      ],
    },
  },
  {
    id: 'example-blackbody',
    title: { zh: '黑体辐射谱 → 频谱分析 → 导出', en: 'Blackbody Spectrum → FFT → Export' },
    description: { zh: '按普朗克定律生成光谱并分析其频谱幅值（无需外部数据）', en: 'Generate a Planck spectrum and inspect its amplitude spectrum (no input data)' },
    spec: {
      id: 'blackbody-spectrum-analysis',
      steps: [
        { id: 'planck', pluginId: 'example.astro-blackbody', executorId: 'blackbody-spectrum', params: { temperature: 5800, points: 200 } },
        { id: 'interp', pluginId: 'example.signal-interp', executorId: 'interpolate-series', params: { points: 128 } },
        { id: 'fft', pluginId: 'example.signal-fft', executorId: 'fft-spectrum', params: { maxFreq: 24 } },
        { id: 'export', pluginId: 'example.export', executorId: 'export-bundle', params: { format: 'csv+png+result' } },
      ],
      edges: [
        { from: { step: 'planck', port: 'spectrum' }, to: { step: 'interp', port: 'series' } },
        { from: { step: 'interp', port: 'interpolated' }, to: { step: 'fft', port: 'series' } },
        { from: { step: 'interp', port: 'interpolated' }, to: { step: 'export', port: 'figure' } },
        { from: { step: 'fft', port: 'spectrum' }, to: { step: 'export', port: 'series' } },
      ],
    },
  },
  {
    id: 'example-reaction-kinetics',
    title: { zh: '反应动力学 → 数值导数 → 极小值 → 导出', en: 'Reaction Kinetics → Derivative → Minimum → Export' },
    description: { zh: '积分化学反应浓度曲线并求变化率极值（无需外部数据）', en: 'Integrate a kinetic rate law and locate the extremum of its derivative' },
    spec: {
      id: 'reaction-kinetics-analysis',
      steps: [
        { id: 'kinetics', pluginId: 'example.chem-kinetics', executorId: 'reaction-kinetics', params: { k: 0.12, order: 1, c0: 2, duration: 30, points: 120 } },
        { id: 'deriv', pluginId: 'example.math-deriv', executorId: 'series-derivative', params: { order: 1 } },
        { id: 'min', pluginId: 'example.math-min', executorId: 'golden-section-min', params: { iterations: 40 } },
        { id: 'export', pluginId: 'example.export', executorId: 'export-bundle', params: { format: 'csv+png+result' } },
      ],
      edges: [
        { from: { step: 'kinetics', port: 'concentration' }, to: { step: 'deriv', port: 'series' } },
        { from: { step: 'deriv', port: 'derived' }, to: { step: 'min', port: 'series' } },
        { from: { step: 'kinetics', port: 'concentration' }, to: { step: 'export', port: 'figure' } },
        { from: { step: 'min', port: 'minimum' }, to: { step: 'export', port: 'measurement' } },
      ],
    },
  },
  {
    id: 'example-population-titration',
    title: { zh: '种群增长 + 滴定曲线 → 合并导出', en: 'Population Growth + Titration → Merged Export' },
    description: { zh: '并行生成两条学科曲线，合并后统一导出', en: 'Generate two domain curves in parallel and merge them for export' },
    spec: {
      id: 'population-titration',
      steps: [
        { id: 'growth', pluginId: 'example.bio-growth', executorId: 'population-growth', params: { r: 0.35, K: 500, N0: 5, duration: 40, points: 100 } },
        { id: 'titration', pluginId: 'example.chem-titration', executorId: 'titration-curve', params: { pKa: 4.76, points: 100 } },
        { id: 'merge', pluginId: 'example.charts-merge', executorId: 'merge-series' },
        { id: 'export', pluginId: 'example.export', executorId: 'export-bundle', params: { format: 'csv+png+result' } },
      ],
      edges: [
        { from: { step: 'growth', port: 'population' }, to: { step: 'merge', port: 'a' } },
        { from: { step: 'titration', port: 'curve' }, to: { step: 'merge', port: 'b' } },
        { from: { step: 'merge', port: 'series' }, to: { step: 'export', port: 'figure' } },
      ],
    },
  },
  {
    id: 'example-kepler-orbit',
    title: { zh: '开普勒轨道 → 平滑 → 导出', en: 'Kepler Orbit → Smooth → Export' },
    description: { zh: '求解开普勒方程生成椭圆轨道并平滑采样', en: 'Solve Kepler equation for an elliptical orbit and resample it' },
    spec: {
      id: 'kepler-orbit-smooth',
      steps: [
        { id: 'orbit', pluginId: 'example.astro-orbit', executorId: 'kepler-orbit', params: { a: 1.5, e: 0.45, points: 180 } },
        { id: 'interp', pluginId: 'example.signal-interp', executorId: 'interpolate-series', params: { points: 90 } },
        { id: 'export', pluginId: 'example.export', executorId: 'export-bundle', params: { format: 'csv+png+result' } },
      ],
      edges: [
        { from: { step: 'orbit', port: 'orbit' }, to: { step: 'interp', port: 'series' } },
        { from: { step: 'orbit', port: 'orbit' }, to: { step: 'export', port: 'figure' } },
        { from: { step: 'interp', port: 'interpolated' }, to: { step: 'export', port: 'series' } },
      ],
    },
  },
];
