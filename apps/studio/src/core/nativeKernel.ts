// Zero-copy WASM linear-memory views and numerical helpers for ergalics-core.
// All helpers return null when the native core (or CI stub) is unavailable,
// leaving TS kernels as the graceful fallback.

import { getWasm } from './wasm';

export interface NativeCsrView {
  rowPtr: Uint32Array;
  colIdx: Uint32Array;
  values: Float64Array;
  b: Float64Array;
  x: Float64Array;
  /** Returns iteration count (>0) on convergence, 0 on failure, null if unavailable. */
  solve(tol: number, maxIter: number): number | null;
  /** Releases every backing allocation exactly once. */
  free(): void;
}

/**
 * Allocate CSR vectors directly inside WASM linear memory and expose zero-copy
 * TypedArray views. The caller must call `free()`; double-free is guarded.
 */
export function createCsrView(rows: number, nnz: number): NativeCsrView | null {
  const wasm = getWasm();
  if (
    !wasm?.wasm_memory ||
    !wasm.alloc_f32 ||
    !wasm.alloc_f64 ||
    !wasm.dealloc_f32 ||
    !wasm.dealloc_f64 ||
    !wasm.solve_csr_f64_view ||
    rows <= 0 ||
    nnz < 0
  ) {
    return null;
  }
  const memory = wasm.wasm_memory();
  const rpPtr = wasm.alloc_f32(rows + 1);
  const ciPtr = wasm.alloc_f32(nnz);
  const valPtr = wasm.alloc_f64(nnz);
  const bPtr = wasm.alloc_f64(rows);
  const xPtr = wasm.alloc_f64(rows);
  if (!rpPtr || !ciPtr || (!valPtr && nnz > 0) || !bPtr || !xPtr) {
    if (rpPtr) wasm.dealloc_f32(rpPtr, rows + 1);
    if (ciPtr) wasm.dealloc_f32(ciPtr, nnz);
    if (valPtr) wasm.dealloc_f64(valPtr, nnz);
    if (bPtr) wasm.dealloc_f64(bPtr, rows);
    if (xPtr) wasm.dealloc_f64(xPtr, rows);
    return null;
  }
  const buf = memory.buffer;
  let released = false;
  return {
    rowPtr: new Uint32Array(buf, rpPtr, rows + 1),
    colIdx: new Uint32Array(buf, ciPtr, nnz),
    values: new Float64Array(buf, valPtr, nnz),
    b: new Float64Array(buf, bPtr, rows),
    x: new Float64Array(buf, xPtr, rows),
    solve(tol, maxIter) {
      return wasm.solve_csr_f64_view!(rpPtr, ciPtr, valPtr, bPtr, xPtr, rows, nnz, tol, maxIter);
    },
    free() {
      if (released) return;
      released = true;
      wasm.dealloc_f64!(xPtr, rows);
      wasm.dealloc_f64!(bPtr, rows);
      if (valPtr) wasm.dealloc_f64!(valPtr, nnz);
      wasm.dealloc_f32!(ciPtr, nnz);
      wasm.dealloc_f32!(rpPtr, rows + 1);
    },
  };
}

export interface NativeColumnarColumn {
  name: string;
  kind: 'float' | 'text';
  data: number[] | string[];
}

export interface NativeColumnarTable {
  rows: number;
  sourceHash: string;
  diagnostics: string[];
  columns: NativeColumnarColumn[];
}

export function parseCsvNative(
  input: Uint8Array,
  delimiter = 44,
  hasHeader = true,
): NativeColumnarTable | null {
  const wasm = getWasm();
  if (!wasm?.csv_columnar_js) return null;
  return wasm.csv_columnar_js(input, delimiter, hasHeader) as NativeColumnarTable;
}

export function hashBytesNative(input: Uint8Array): string | null {
  return getWasm()?.blake3_hash_js?.(input) ?? null;
}

export function detectDataFormatNative(prefix: Uint8Array): string | null {
  return getWasm()?.detect_data_format_js?.(prefix) ?? null;
}

export function validateDagNative(specJson: string): string[] | null {
  const wasm = getWasm();
  if (!wasm?.dag_validate_js) return null;
  try {
    return JSON.parse(wasm.dag_validate_js(specJson)) as string[];
  } catch {
    return null;
  }
}
