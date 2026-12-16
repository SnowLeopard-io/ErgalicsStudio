// ==========================================================================
// Ergalics Studio — GPU compute block catalog (block system)
//
// The `gpu.*` family exposes the host's existing high-level compute kernels
// (matmul / FFT / k-means / binning / SpMV) as draggable blocks. Every kernel
// function auto-routes to WebGPU when the device is available and the data is
// past its threshold, and falls back to an equivalent CPU path otherwise —
// so these blocks always produce a result, and the provenance string records
// which engine actually ran plus the measured duration.
//
// Inputs/outputs are DataTables so GPU blocks connect to the same viz and
// statistics blocks as the rest of the catalog. An engine override parameter
// lets users force CPU/GPU to compare the per-kernel telemetry in the perf
// panel (see core/perf.ts).
// ==========================================================================

import type { ColumnSpec, DataTable } from '@ergalics/plugin-sdk/types';
import { createDataTable } from '@ergalics/plugin-sdk/types';
import type { BinningMode } from '@ergalics/sci-kernels/gpu/wgsl';
import {
  binningAsync,
  fftAsync,
  kmeansAsync,
  matmulAsync,
  spmvAsync,
  GPU_KERNEL_THRESHOLDS,
  type KernelEngineChoice,
} from '@/core/gpu-kernels';
import { asFloat64, requireColumn } from '../ops';
import { defineBlock } from './types';
import type { BlockDefinition } from './types';

const GPU_COLOR = '#7B1FA2';

/** The engine selector ships with every GPU block so users can force a path
 *  and compare the per-kernel timings in the perf panel. */
function engineParam(): {
  defaultParams: Record<string, unknown>;
  paramLabels: NonNullable<Parameters<typeof defineBlock>[0]['paramLabels']>;
} {
  return {
    defaultParams: { engine: 'auto' },
    paramLabels: {
      engine: {
        label: '执行引擎 (auto/gpu/cpu)',
        labelI18n: { 'en-US': 'Engine (auto/gpu/cpu)' },
      },
    },
  };
}

function engineOf(ctx: { getParam(name: string): unknown }): KernelEngineChoice {
  const raw = String(ctx.getParam('engine') ?? 'auto');
  return raw === 'gpu' || raw === 'cpu' ? raw : 'auto';
}

/** Flatten a table's numeric columns into a row-major f32 matrix. */
function tableToMatrix(table: DataTable, names: string[]): { data: Float32Array; rows: number; cols: number } {
  const rows = table.length;
  const cols = names.length;
  const data = new Float32Array(rows * cols);
  for (let c = 0; c < cols; c += 1) {
    const col = asFloat64(table, names[c]!);
    for (let r = 0; r < rows; r += 1) data[r * cols + c] = col[r] ?? 0;
  }
  return { data, rows, cols };
}

function matrixToTable(data: Float32Array, rows: number, cols: number, id: string): DataTable {
  const columns: ColumnSpec[] = [];
  for (let c = 0; c < cols; c += 1) {
    const col = new Float64Array(rows);
    for (let r = 0; r < rows; r += 1) col[r] = data[r * cols + c] ?? 0;
    columns.push({ name: `c${c}`, type: 'f64', data: col });
  }
  return createDataTable(id, columns, { provenance: id });
}

// --- Matrix multiply -------------------------------------------------------

export const matmulGpuBlock: BlockDefinition = defineBlock(
  {
    id: 'gpu.matmul',
    category: 'compute',
    gpuMode: 'auto',
    name: 'GPU 矩阵乘法',
    nameI18n: { 'en-US': 'GPU Matrix Multiply' },
    description: 'C = A × B，WebGPU 可用且规模达标时自动加速，否则回退 CPU',
    descriptionI18n: {
      'en-US': 'C = A × B, accelerated on WebGPU when available and large enough, CPU fallback otherwise',
    },
    color: GPU_COLOR,
    inputs: [
      { id: 'a', label: '矩阵 A', type: 'data', dataType: 'DataTable', required: true },
      { id: 'b', label: '矩阵 B', type: 'data', dataType: 'DataTable', required: true },
    ],
    outputs: [{ id: 'out', label: '结果 C', type: 'data', dataType: 'DataTable', required: false }],
    ...engineParam(),
  },
  async (ctx) => {
    const a = ctx.getInput('a') as DataTable;
    const b = ctx.getInput('b') as DataTable;
    const m = a.length;
    const k = a.columns.length;
    if (b.length !== k) {
      throw new Error(`矩阵维度不匹配：A 为 ${m}×${k}，B 为 ${b.length}×${b.columns.length}`);
    }
    const n = b.columns.length;
    const ma = tableToMatrix(a, a.columns.map((c) => c.name));
    const mb = tableToMatrix(b, b.columns.map((c) => c.name));
    const c = await matmulAsync(ma.data, mb.data, m, k, n, { engine: engineOf(ctx) });
    return matrixToTable(c, m, n, `gpu.matmul(${m}×${k})·(${k}×${n})`);
  },
);

// --- FFT -------------------------------------------------------------------

export const fftGpuBlock: BlockDefinition = defineBlock(
  {
    id: 'gpu.fft',
    category: 'compute',
    gpuMode: 'auto',
    name: 'GPU 快速傅里叶变换',
    nameI18n: { 'en-US': 'GPU FFT' },
    description: '实信号 radix-2 FFT，输出幅值与相位两列',
    descriptionI18n: { 'en-US': 'Radix-2 FFT of a real signal, emitting magnitude and phase columns' },
    color: GPU_COLOR,
    inputs: [{ id: 'data', label: '信号', type: 'data', dataType: 'DataTable', required: true }],
    outputs: [{ id: 'out', label: '频谱', type: 'data', dataType: 'DataTable', required: false }],
    defaultParams: { column: '', engine: 'auto' },
    paramLabels: {
      column: { label: '信号列', labelI18n: { 'en-US': 'Signal Column' } },
      ...engineParam().paramLabels,
    },
  },
  async (ctx) => {
    const input = ctx.getInput('data') as DataTable;
    const column = String(ctx.getParam('column') ?? '');
    const col = requireColumn(input, column);
    const n = 2 ** Math.floor(Math.log2(col.length));
    if (n < 2) throw new Error('FFT 至少需要 2 个采样点');
    if (n > 4096) throw new Error('FFT 当前最多支持 4096 点');
    const signal = new Float32Array(n * 2);
    for (let i = 0; i < n; i += 1) {
      signal[i * 2] = col[i] ?? 0;
      signal[i * 2 + 1] = 0;
    }
    const out = await fftAsync(signal, n, { engine: engineOf(ctx) });
    const mag = new Float64Array(n);
    const phase = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      mag[i] = Math.hypot(out[i * 2] ?? 0, out[i * 2 + 1] ?? 0);
      phase[i] = Math.atan2(out[i * 2 + 1] ?? 0, out[i * 2] ?? 0);
    }
    return createDataTable(
      `gpu.fft(${n})`,
      [
        { name: 'magnitude', type: 'f64', data: mag },
        { name: 'phase', type: 'f64', data: phase },
      ],
      { provenance: `gpu.fft(${n})` },
    );
  },
);

// --- K-means ---------------------------------------------------------------

export const kmeansGpuBlock: BlockDefinition = defineBlock(
  {
    id: 'gpu.kmeans',
    category: 'compute',
    gpuMode: 'auto',
    name: 'GPU K 均值聚类',
    nameI18n: { 'en-US': 'GPU K-Means' },
    description: '对多列点集聚类，输出各簇质心',
    descriptionI18n: { 'en-US': 'Cluster a multi-column point set, emitting one centroid per cluster' },
    color: GPU_COLOR,
    inputs: [{ id: 'data', label: '点集', type: 'data', dataType: 'DataTable', required: true }],
    outputs: [{ id: 'out', label: '质心', type: 'data', dataType: 'DataTable', required: false }],
    defaultParams: { k: 3, maxIter: 50, seed: 1, engine: 'auto' },
    paramLabels: {
      k: { label: '簇数 k', labelI18n: { 'en-US': 'Clusters k' } },
      maxIter: { label: '最大迭代', labelI18n: { 'en-US': 'Max Iterations' } },
      seed: { label: '随机种子', labelI18n: { 'en-US': 'Random Seed' } },
      ...engineParam().paramLabels,
    },
  },
  async (ctx) => {
    const input = ctx.getInput('data') as DataTable;
    const names = input.columns.filter((c) => c.type !== 'string' && c.type !== 'boolean').map((c) => c.name);
    if (names.length === 0) throw new Error('K 均值至少需要一列数值数据');
    const k = Math.max(1, Math.min(Math.round(Number(ctx.getParam('k') ?? 3)), input.length));
    const maxIter = Math.max(1, Math.round(Number(ctx.getParam('maxIter') ?? 50)));
    const seed = Math.round(Number(ctx.getParam('seed') ?? 1)) || 1;
    const matrix = tableToMatrix(input, names);
    const result = await kmeansAsync(matrix.data, matrix.rows, matrix.cols, k, maxIter, seed, {
      engine: engineOf(ctx),
    });
    return matrixToTable(result.centroids, k, matrix.cols, `gpu.kmeans(k=${k})`);
  },
);

// --- Binning ---------------------------------------------------------------

export const binningGpuBlock: BlockDefinition = defineBlock(
  {
    id: 'gpu.binning',
    category: 'compute',
    gpuMode: 'auto',
    name: 'GPU 分箱聚合',
    nameI18n: { 'en-US': 'GPU Binning' },
    description: '按 key 列分箱聚合 value 列，输出每箱结果与计数',
    descriptionI18n: {
      'en-US': 'Aggregate a value column into bins by a key column, emitting per-bin result and count',
    },
    color: GPU_COLOR,
    inputs: [{ id: 'data', label: '数据', type: 'data', dataType: 'DataTable', required: true }],
    outputs: [{ id: 'out', label: '分箱结果', type: 'data', dataType: 'DataTable', required: false }],
    defaultParams: { keyColumn: '', valueColumn: '', bins: 16, mode: 'mean', engine: 'auto' },
    paramLabels: {
      keyColumn: { label: 'Key 列', labelI18n: { 'en-US': 'Key Column' } },
      valueColumn: { label: 'Value 列', labelI18n: { 'en-US': 'Value Column' } },
      bins: { label: '箱数', labelI18n: { 'en-US': 'Bins' } },
      mode: { label: '聚合方式 (sum/mean/count)', labelI18n: { 'en-US': 'Mode (sum/mean/count)' } },
      ...engineParam().paramLabels,
    },
  },
  async (ctx) => {
    const input = ctx.getInput('data') as DataTable;
    const keyName = String(ctx.getParam('keyColumn') ?? '');
    const valueName = String(ctx.getParam('valueColumn') ?? '');
    const keys = asFloat64(input, keyName);
    const values = valueName ? asFloat64(input, valueName) : new Float64Array(keys.length).fill(1);
    const bins = Math.max(1, Math.min(Math.round(Number(ctx.getParam('bins') ?? 16)), 4096));
    const modeRaw = String(ctx.getParam('mode') ?? 'mean');
    const mode: BinningMode = modeRaw === 'sum' || modeRaw === 'count' ? modeRaw : 'mean';
    let min = Infinity;
    let max = -Infinity;
    for (const v of keys) {
      if (!Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (!Number.isFinite(min)) {
      min = 0;
      max = 1;
    }
    const result = await binningAsync(
      Float32Array.from(keys),
      Float32Array.from(values),
      bins,
      min,
      max,
      mode,
      { engine: engineOf(ctx) },
    );
    const center = new Float64Array(bins);
    const width = bins > 1 ? (max - min) / bins : 0;
    for (let b = 0; b < bins; b += 1) center[b] = min + (b + 0.5) * width;
    return createDataTable(
      `gpu.binning(${bins})`,
      [
        { name: 'bin', type: 'f64', data: center },
        { name: 'result', type: 'f64', data: Float64Array.from(result.result) },
        { name: 'count', type: 'f64', data: Float64Array.from(result.counts) },
      ],
      { provenance: `gpu.binning(${bins}, ${mode})` },
    );
  },
);

// --- Sparse matrix-vector multiply ----------------------------------------

export const spmvGpuBlock: BlockDefinition = defineBlock(
  {
    id: 'gpu.spmv',
    category: 'compute',
    gpuMode: 'auto',
    name: 'GPU 稀疏矩阵向量乘',
    nameI18n: { 'en-US': 'GPU Sparse Mat-Vec' },
    description: 'CSR 稀疏矩阵 × 向量（y = A·x）',
    descriptionI18n: { 'en-US': 'CSR sparse matrix times vector (y = A·x)' },
    color: GPU_COLOR,
    inputs: [
      { id: 'indptr', label: '行指针', type: 'data', dataType: 'DataTable', required: true },
      { id: 'indices', label: '列索引', type: 'data', dataType: 'DataTable', required: true },
      { id: 'values', label: '非零值', type: 'data', dataType: 'DataTable', required: true },
      { id: 'x', label: '向量 x', type: 'data', dataType: 'DataTable', required: true },
    ],
    outputs: [{ id: 'out', label: '结果 y', type: 'data', dataType: 'DataTable', required: false }],
    defaultParams: { engine: 'auto' },
    paramLabels: engineParam().paramLabels,
  },
  async (ctx) => {
    const indptrTable = ctx.getInput('indptr') as DataTable;
    const indicesTable = ctx.getInput('indices') as DataTable;
    const valuesTable = ctx.getInput('values') as DataTable;
    const xTable = ctx.getInput('x') as DataTable;
    const indptr = Float32Array.from(asFloat64(indptrTable, indptrTable.columnNames()[0]!));
    const indices = Float32Array.from(asFloat64(indicesTable, indicesTable.columnNames()[0]!));
    const values = Float32Array.from(asFloat64(valuesTable, valuesTable.columnNames()[0]!));
    const x = Float32Array.from(asFloat64(xTable, xTable.columnNames()[0]!));
    const nrows = Math.max(0, indptr.length - 1);
    if (nrows === 0) throw new Error('CSR 行指针至少需要两个元素');
    const y = await spmvAsync(
      Uint32Array.from(indptr),
      Uint32Array.from(indices),
      values,
      x,
      nrows,
      { engine: engineOf(ctx) },
    );
    return createDataTable(
      `gpu.spmv(${nrows}×${x.length})`,
      [{ name: 'y', type: 'f64', data: Float64Array.from(y) }],
      { provenance: `gpu.spmv(${nrows}×${x.length})` },
    );
  },
);

export const gpuBlocks: BlockDefinition[] = [
  matmulGpuBlock,
  fftGpuBlock,
  kmeansGpuBlock,
  binningGpuBlock,
  spmvGpuBlock,
];

/** Threshold labels for the "why GPU didn't engage" hint in block docs. */
export const GPU_BLOCK_THRESHOLDS = GPU_KERNEL_THRESHOLDS;
