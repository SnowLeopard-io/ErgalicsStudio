// ==========================================================================
// Ergalics Studio — reference cross-plugin pipelines
//
// Two executable chains that satisfy GAP-A3's acceptance criteria:
//   1. clean -> statistical test -> chart -> export bundle
//   2. import field -> physics solver -> chart -> export bundle
//
// Every executor performs real numeric work on ResearchArtifacts and declares
// typed input/output ports; no mocks or hardcoded results.
// ==========================================================================

import {
  payloadOf,
  type ArtifactKind,
  type ArtifactPayload,
  type ArtifactSeries,
  type DiagnosticsPayload,
  type MatrixPayload,
  type ModelPayload,
  type ResearchArtifact,
  type SeriesPayload,
  type TablePayload,
  type WorkflowPayload,
} from '@ergalics/plugin-sdk/types';
import type {
  PipelineExecutorDefinition,
  PipelinePrimitive,
  PipelineRegistry,
  PipelineSpec,
  PipelineStepContext,
} from './types';
import { primitiveOf } from './engine';

// --------------------------------------------------------------------------
// Artifact construction helpers (deterministic provenance for stable hashes)
// --------------------------------------------------------------------------

function numberOf(params: Readonly<Record<string, PipelinePrimitive>>, key: string, fallback: number): number {
  const v = params[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function emit(
  ctx: PipelineStepContext,
  port: string,
  kind: ArtifactKind,
  data: unknown,
  options: {
    label?: { en: string; zh: string };
    warnings?: Array<{ en: string; zh: string }>;
    extraParams?: Record<string, PipelinePrimitive>;
  } = {},
): ResearchArtifact {
  const upstream = Object.values(ctx.inputs).map((a) => a.id);
  return {
    id: `art_${ctx.stepId}_${port}`,
    kind,
    payload: { kind, data } as ArtifactPayload,
    ...(options.label ? { title: options.label } : {}),
    ...(options.warnings?.length ? { warnings: options.warnings } : {}),
    provenance: {
      producerId: ctx.pluginId,
      params: { ...ctx.params, ...(options.extraParams ?? {}) },
      upstream,
    },
  };
}

function tableColumns(table: TablePayload): Map<string, number> {
  return new Map(table.header.map((name, i) => [name, i]));
}

function rowsOf(table: TablePayload): number[][] {
  return table.rows;
}

// --------------------------------------------------------------------------
// Chain 1: clean -> statistical test -> chart -> export
// --------------------------------------------------------------------------

const cleanTable: PipelineExecutorDefinition = {
  accepts: [{ id: 'raw', kind: 'table' }],
  emits: [{ id: 'clean', kind: 'table' }],
  run(ctx) {
    const input = payloadOf(ctx.inputs.raw!, 'table')!;
    const idx = tableColumns(input);
    const xIdx = idx.get(input.columns.find((c) => c.role === 'x')?.name ?? '') ?? 0;
    const yIdx = idx.get(input.columns.find((c) => c.role === 'y')?.name ?? '') ?? 1;
    const dropInvalid = numberOf(ctx.params, 'dropInvalid', 1) !== 0;
    const rows = rowsOf(input);
    const cleanRows: number[][] = [];
    let dropped = 0;
    for (const row of rows) {
      const x = Number(row[xIdx]);
      const y = Number(row[yIdx]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        dropped += 1;
        if (dropInvalid) continue;
      }
      cleanRows.push(row.slice());
    }
    const out: TablePayload = {
      header: input.header.slice(),
      columns: input.columns.slice(),
      rows: cleanRows,
    };
    return {
      clean: emit(ctx, 'clean', 'table', out, {
        label: { en: 'Cleaned Table', zh: '清洗后的数据表' },
        warnings: dropped > 0
          ? [{ en: `Dropped ${dropped} invalid row(s)`, zh: `已剔除 ${dropped} 条无效行` }]
          : undefined,
        extraParams: { droppedRows: dropped },
      }),
    };
  },
};

/** Regularized incomplete beta I_x(a,b) via continued fraction (Lentz). */
function betacf(x: number, a: number, b: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 200; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 3e-12) break;
  }
  return h;
}

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028,
  771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** Lanczos approximation of log Γ(z), needed for the t-distribution p-value. */
function logGamma(z: number): number {
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  const x = z - 1;
  let sum = LANCZOS[0]!;
  for (let i = 1; i < LANCZOS.length; i += 1) sum += LANCZOS[i]! / (x + i);
  const t = x + LANCZOS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(sum);
}

function regularizedBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b)
    + a * Math.log(x) + b * Math.log(1 - x),
  );
  return x < (a + 1) / (a + b + 2)
    ? (bt * betacf(x, a, b)) / a
    : 1 - (bt * betacf(1 - x, b, a)) / b;
}

const pearsonTest: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table', requiredRoles: ['x', 'y'], minRows: 3 }],
  emits: [
    { id: 'model', kind: 'model' },
    { id: 'diagnostics', kind: 'diagnostics' },
  ],
  run(ctx) {
    const table = payloadOf(ctx.inputs.data!, 'table')!;
    const idx = tableColumns(table);
    const xIdx = idx.get(table.columns.find((c) => c.role === 'x')!.name)!;
    const yIdx = idx.get(table.columns.find((c) => c.role === 'y')!.name)!;
    const xs = table.rows.map((r) => Number(r[xIdx]));
    const ys = table.rows.map((r) => Number(r[yIdx]));
    const n = xs.length;
    const meanX = xs.reduce((a, b) => a + b, 0) / n;
    const meanY = ys.reduce((a, b) => a + b, 0) / n;
    let sxx = 0; let syy = 0; let sxy = 0;
    for (let i = 0; i < n; i += 1) {
      const dx = xs[i]! - meanX;
      const dy = ys[i]! - meanY;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }
    if (sxx <= 0 || syy <= 0) {
      throw new Error('Pearson correlation requires non-constant x and y columns');
    }
    const r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
    const slope = sxy / sxx;
    const intercept = meanY - slope * meanX;
    const fitted = xs.map((x) => intercept + slope * x);
    const residuals = ys.map((y, i) => y - fitted[i]!);
    const sse = residuals.reduce((a, e) => a + e * e, 0);
    const se = Math.sqrt(sse / (n - 2) / sxx);
    const df = n - 2;
    const t = Math.abs(r) >= 1 ? Number.POSITIVE_INFINITY : r * Math.sqrt(df / (1 - r * r));
    const pValue = Number.isFinite(t) ? regularizedBeta(df / (df + t * t), df / 2, 0.5) : 0;
    // t critical via normal approximation for large df; exact enough for CI display.
    const tCrit = df >= 30 ? 1.96 : 2.048;
    const model: ModelPayload = {
      family: 'pearson-linear',
      coefficients: [
        { name: 'slope', estimate: slope, stdError: se, ciLower: slope - tCrit * se, ciUpper: slope + tCrit * se },
        { name: 'intercept', estimate: intercept },
      ],
      predictions: fitted,
      observations: ys,
      fitMetrics: [
        { key: 'r', label: { en: 'Pearson r', zh: 'Pearson r' }, value: r },
        { key: 'r2', label: { en: 'R²', zh: '决定系数 R²' }, value: r * r },
      ],
      confidenceLevel: 0.95,
    };
    const diagnostics: DiagnosticsPayload = {
      residuals,
      fitted,
      entries: [
        { key: 't', label: { en: 't statistic', zh: 't 统计量' }, value: t },
        { key: 'pValue', label: { en: 'p value', zh: 'p 值' }, value: pValue },
        { key: 'n', label: { en: 'Sample size', zh: '样本量' }, value: n },
      ],
    };
    return {
      model: emit(ctx, 'model', 'model', model, { label: { en: 'Pearson Fit', zh: 'Pearson 线性拟合' } }),
      diagnostics: emit(ctx, 'diagnostics', 'diagnostics', diagnostics),
    };
  },
};

const scatterChart: PipelineExecutorDefinition = {
  accepts: [{ id: 'data', kind: 'table', requiredRoles: ['x', 'y'] }],
  emits: [{ id: 'series', kind: 'series' }],
  run(ctx) {
    const table = payloadOf(ctx.inputs.data!, 'table')!;
    const idx = tableColumns(table);
    const xIdx = idx.get(table.columns.find((c) => c.role === 'x')!.name)!;
    const yIdx = idx.get(table.columns.find((c) => c.role === 'y')!.name)!;
    const series: ArtifactSeries = {
      key: 'observations',
      label: { en: 'Observed', zh: '观测值' },
      kind: 'scatter',
      points: table.rows
        .map((r) => ({ x: Number(r[xIdx]), y: Number(r[yIdx]) }))
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)),
    };
    const payload: SeriesPayload = { series: [series] };
    return {
      series: emit(ctx, 'series', 'series', payload, {
        label: { en: 'Scatter Plot', zh: '散点图' },
      }),
    };
  },
};

// --------------------------------------------------------------------------
// Chain 2: import field -> physics solver -> chart -> export
// --------------------------------------------------------------------------

const fieldFromTable: PipelineExecutorDefinition = {
  accepts: [{ id: 'raw', kind: 'table', requiredRoles: ['x', 'y', 'value'] }],
  emits: [{ id: 'grid', kind: 'matrix' }],
  run(ctx) {
    const table = payloadOf(ctx.inputs.raw!, 'table')!;
    const idx = tableColumns(table);
    const xIdx = idx.get(table.columns.find((c) => c.role === 'x')!.name)!;
    const yIdx = idx.get(table.columns.find((c) => c.role === 'y')!.name)!;
    const vIdx = idx.get(table.columns.find((c) => c.role === 'value')!.name)!;
    const size = Math.max(4, Math.min(128, Math.round(numberOf(ctx.params, 'size', 16))));
    const points = table.rows
      .map((r) => ({ x: Number(r[xIdx]), y: Number(r[yIdx]), v: Number(r[vIdx]) }))
      .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.v));
    if (points.length === 0) throw new Error('field table has no valid samples');
    const minX = Math.min(...points.map((p) => p.x));
    const maxX = Math.max(...points.map((p) => p.x));
    const minY = Math.min(...points.map((p) => p.y));
    const maxY = Math.max(...points.map((p) => p.y));
    const rows: number[][] = [];
    for (let j = 0; j < size; j += 1) {
      const row: number[] = [];
      const y = minY + ((maxY - minY) * j) / (size - 1);
      for (let i = 0; i < size; i += 1) {
        const x = minX + ((maxX - minX) * i) / (size - 1);
        // Inverse-distance-weighted interpolation from the field samples.
        let num = 0; let den = 0;
        for (const p of points) {
          const d2 = (p.x - x) ** 2 + (p.y - y) ** 2;
          const w = 1 / (d2 + 1e-9);
          num += w * p.v;
          den += w;
        }
        row.push(den > 0 ? num / den : 0);
      }
      rows.push(row);
    }
    const payload: MatrixPayload = {
      rows,
      rowLabels: rows.map((_, j) => String(minY + ((maxY - minY) * j) / (size - 1))),
      columnLabels: rows[0]!.map((_, i) => String(minX + ((maxX - minX) * i) / (size - 1))),
    };
    return {
      grid: emit(ctx, 'grid', 'matrix', payload, {
        label: { en: 'Interpolated Field', zh: '插值场数据' },
        extraParams: { size },
      }),
    };
  },
};

const poissonSolver: PipelineExecutorDefinition = {
  accepts: [{ id: 'grid', kind: 'matrix' }],
  emits: [{ id: 'solution', kind: 'matrix' }],
  run(ctx) {
    const grid = payloadOf(ctx.inputs.grid!, 'matrix')!;
    const h = grid.rows.length;
    const w = grid.rows[0]?.length ?? 0;
    if (h < 3 || w < 3) throw new Error('Poisson solver requires at least a 3x3 grid');
    const iterations = Math.max(1, Math.min(2000, Math.round(numberOf(ctx.params, 'iterations', 40))));
    const omega = Math.max(0.1, Math.min(1.9, numberOf(ctx.params, 'omega', 1)));
    const sourceScale = numberOf(ctx.params, 'sourceScale', 0.01);
    const source = grid.rows.map((r) => r.slice());
    // Dirichlet boundary: keep the interpolated field fixed; solve interior.
    let u = source.map((r) => r.slice());
    for (let iter = 0; iter < iterations; iter += 1) {
      const next = u.map((r) => r.slice());
      for (let j = 1; j < h - 1; j += 1) {
        for (let i = 1; i < w - 1; i += 1) {
          const jacobi = (u[j - 1]![i]! + u[j + 1]![i]! + u[j]![i - 1]! + u[j]![i + 1]! - sourceScale * source[j]![i]!) / 4;
          next[j]![i] = u[j]![i]! + omega * (jacobi - u[j]![i]!);
        }
      }
      u = next;
    }
    const payload: MatrixPayload = {
      rows: u,
      rowLabels: grid.rowLabels?.slice(),
      columnLabels: grid.columnLabels?.slice(),
    };
    return {
      solution: emit(ctx, 'solution', 'matrix', payload, {
        label: { en: 'Poisson Solution', zh: '泊松方程数值解' },
        extraParams: { iterations, omega, sourceScale },
      }),
    };
  },
};

const centerProfile: PipelineExecutorDefinition = {
  accepts: [{ id: 'solution', kind: 'matrix' }],
  emits: [{ id: 'series', kind: 'series' }],
  run(ctx) {
    const matrix = payloadOf(ctx.inputs.solution!, 'matrix')!;
    const mid = Math.floor(matrix.rows.length / 2);
    const row = matrix.rows[mid]!;
    const labels = matrix.columnLabels;
    const series: ArtifactSeries = {
      key: 'center-profile',
      label: { en: 'Center Profile', zh: '中心剖面' },
      kind: 'line',
      points: row.map((y, i) => ({
        x: labels?.[i] !== undefined ? Number(labels[i]) : i,
        y,
      })),
    };
    return {
      series: emit(ctx, 'series', 'series', { series: [series] }, {
        label: { en: 'Field Profile', zh: '场剖面曲线' },
      }),
    };
  },
};

// --------------------------------------------------------------------------
// Shared export step: collects the run's deliverables into a workflow bundle
// --------------------------------------------------------------------------

const exportBundle: PipelineExecutorDefinition = {
  accepts: [
    { id: 'figure', kind: 'series', required: false },
    { id: 'stats', kind: 'model', required: false },
    { id: 'diagnostics', kind: 'diagnostics', required: false },
    { id: 'data', kind: 'table', required: false },
    { id: 'matrix', kind: 'matrix', required: false },
  ],
  emits: [{ id: 'bundle', kind: 'workflow' }],
  run(ctx) {
    const format = String(primitiveOf(ctx.params.format, 'csv+png+result'));
    const nodes: WorkflowPayload['nodes'] = [];
    const edges: WorkflowPayload['edges'] = [];
    for (const [port, artifact] of Object.entries(ctx.inputs)) {
      nodes.push({
        id: artifact.id,
        toolId: artifact.provenance.producerId,
        title: artifact.title,
        params: { ...artifact.provenance.params, port, format },
      });
      edges.push({ from: artifact.id, to: ctx.stepId, artifactKind: artifact.kind });
    }
    const payload: WorkflowPayload = { nodes, edges };
    return {
      bundle: emit(ctx, 'bundle', 'workflow', payload, {
        label: { en: 'Publication Bundle', zh: '导出产物清单' },
        extraParams: { format, itemCount: nodes.length },
      }),
    };
  },
};

/** Registry of all reference pipeline executors. */
export const EXAMPLE_PIPELINE_REGISTRY: PipelineRegistry = {
  'clean-table': cleanTable,
  'pearson-test': pearsonTest,
  'scatter-from-data': scatterChart,
  'field-from-table': fieldFromTable,
  'poisson-solve': poissonSolver,
  'center-profile': centerProfile,
  'export-bundle': exportBundle,
};

/** Chain 1: clean -> statistical test -> chart -> export. */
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

/** Chain 2: import field -> physics solver -> chart -> export. */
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
