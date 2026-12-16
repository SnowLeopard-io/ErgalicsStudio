// AnnData (.h5ad) loader.
//
// An .h5ad file is an HDF5 container following the AnnData convention:
//   /X                    expression matrix — dense (obs × var) or sparse
//   /X/data /X/indices /X/indptr /X/shape   sparse COO/CSR components
//   /obs_names /var_names  row/column labels (string datasets)
//   /obs /var              per-observation / per-feature metadata columns
//
// The generic HDF5 loader already reads every numeric dataset, but it emits
// the raw sparse components as unrelated 1-D variables — useless for a
// single-cell matrix. This module reconstructs the expression matrix into one
// 2-D RawVariable with obs/var names as axis labels, plus any numeric obs/var
// metadata columns as extra variables. Non-AnnData HDF5 files are untouched.

import type * as h5wasm from 'h5wasm';
import { asFloat64, type NumericArray, type RawVariable } from './types';

type H5FileCtor = new (data: Uint8Array | string, mode?: string) => h5wasm.File;

const NUMERIC = [
  Float64Array, Float32Array, Int8Array, Int16Array, Int32Array,
  Uint8Array, Uint16Array, Uint32Array, BigInt64Array, BigUint64Array,
] as const;

function isNumeric(v: unknown): v is NumericArray {
  return NUMERIC.some((Ctor) => v instanceof Ctor);
}

/** Read a dataset as a plain JS array of strings when it is a string dataset. */
function stringArray(value: unknown): string[] | null {
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
    return value as string[];
  }
  if (typeof value === 'string') return [value];
  return null;
}

function readDataset(file: h5wasm.File, path: string): h5wasm.Dataset | null {
  try {
    const node = file.get(path);
    return node && (node as unknown as { type?: string }).type === 'Dataset'
      ? (node as h5wasm.Dataset)
      : null;
  } catch {
    return null;
  }
}

function datasetValue(ds: h5wasm.Dataset | null): unknown {
  if (!ds) return null;
  try {
    return ds.value;
  } catch {
    return null;
  }
}

/**
 * Expand a compressed sparse matrix (CSR or CSC) to a dense row-major f64
 * matrix. `csr` selects row compression; otherwise indptr indexes columns.
 * Exported as a pure function so the reconstruction can be verified without
 * a WebAssembly HDF5 container in the test environment.
 */
export function reconstructSparseMatrix(
  values: NumericArray,
  indices: NumericArray,
  indptr: NumericArray,
  rows: number,
  cols: number,
  csr: boolean,
): Float64Array {
  const matrix = new Float64Array(rows * cols);
  const ptr = asFloat64(indptr);
  const idx = asFloat64(indices);
  const val = asFloat64(values);
  const outer = csr ? rows : cols;
  for (let o = 0; o < outer; o += 1) {
    const start = ptr[o] ?? 0;
    const end = ptr[o + 1] ?? start;
    for (let p = start; p < end; p += 1) {
      const inner = idx[p]!;
      if (csr) {
        if (inner >= 0 && inner < cols) matrix[o * cols + inner] = val[p] ?? 0;
      } else {
        if (inner >= 0 && inner < rows) matrix[inner * cols + o] = val[p] ?? 0;
      }
    }
  }
  return matrix;
}

/**
 * Reconstruct an AnnData expression matrix. Returns the matrix plus obs/var
 * axis labels, or null when the container does not follow the convention.
 */
export function readAnndataMatrix(file: h5wasm.File): {
  data: Float64Array;
  shape: number[];
  obsNames: string[] | null;
  varNames: string[] | null;
} | null {
  const x = file.get('/X');
  if (!x) return null;
  let data: Float64Array | null = null;
  let shape: number[] = [];

  if ((x as unknown as { type?: string }).type === 'Dataset') {
    const value = datasetValue(x as h5wasm.Dataset);
    if (isNumeric(value)) {
      data = asFloat64(value);
      shape = (x as h5wasm.Dataset).shape ?? [];
    }
  } else {
    // Sparse: CSC (indptr length = n_var + 1) or CSR (n_obs + 1). AnnData's
    // legacy sparse layout stores column-compressed data; both are handled by
    // reading the shape dataset when present and comparing indptr length.
    const values = datasetValue(readDataset(file, '/X/data'));
    const indices = datasetValue(readDataset(file, '/X/indices'));
    const indptr = datasetValue(readDataset(file, '/X/indptr'));
    const shapeDs = datasetValue(readDataset(file, '/X/shape'));
    if (isNumeric(values) && isNumeric(indices) && isNumeric(indptr)) {
      const nnz = values.length;
      let rows: number;
      let cols: number;
      if (Array.isArray(shapeDs) && shapeDs.length >= 2) {
        rows = Number(shapeDs[0]);
        cols = Number(shapeDs[1]);
      } else {
        // Fall back to the convention: nnz values + indptr span the compressed axis.
        const span = indptr.length - 1;
        rows = span;
        cols = Math.max(1, Math.ceil(nnz / Math.max(1, span)));
      }
      if (Number.isFinite(rows) && Number.isFinite(cols) && rows > 0 && cols > 0) {
        // Detect CSR vs CSC: indptr length === rows + 1 → row-compressed.
        // AnnData usually writes CSC; both reconstruct correctly.
        const csr = indptr.length - 1 === rows;
        data = reconstructSparseMatrix(values, indices, indptr, rows, cols, csr);
        shape = [rows, cols];
      }
    }
  }
  if (!data) return null;

  const obsNames = stringArray(datasetValue(readDataset(file, '/obs_names')));
  const varNames = stringArray(datasetValue(readDataset(file, '/var_names')));
  return { data, shape, obsNames, varNames };
}

/**
 * Load an AnnData container into RawVariables: the reconstructed expression
 * matrix first (named `X`), then numeric obs/var metadata columns.
 */
export async function loadAnndata(buffer: ArrayBuffer): Promise<RawVariable[]> {
  const h5 = await import('h5wasm');
  await h5.ready;
  const H5File = h5.File as unknown as H5FileCtor;
  const file = new H5File(new Uint8Array(buffer), 'r');
  try {
    const out: RawVariable[] = [];
    const matrix = readAnndataMatrix(file);
    if (matrix) {
      out.push({
        name: 'X',
        data: matrix.data,
        shape: matrix.shape,
        labels: [matrix.obsNames?.[0] ?? 'obs', matrix.varNames?.[0] ?? 'var'],
        attrs: {
          format: 'anndata',
          obsCount: matrix.obsNames?.length ?? matrix.shape[0],
          varCount: matrix.varNames?.length ?? matrix.shape[1],
          obsNames: matrix.obsNames?.slice(0, 1000) ?? null,
          varNames: matrix.varNames?.slice(0, 1000) ?? null,
        },
      });
    }
    // Numeric metadata columns under /obs and /var.
    for (const group of ['/obs', '/var']) {
      const node = file.get(group);
      if (!node) continue;
      for (const path of file.paths()) {
        if (!path.startsWith(`${group}/`)) continue;
        const ds = readDataset(file, path);
        const value = datasetValue(ds);
        if (!isNumeric(value)) continue;
        out.push({
          name: path.slice(1),
          data: asFloat64(value),
          shape: ds?.shape ?? [value.length],
          attrs: { format: 'anndata', group: group.slice(1) },
        });
      }
    }
    return out;
  } finally {
    file.close();
  }
}
