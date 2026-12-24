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

// --- P4: handle-based table / tensor arena (RS-10.1) -------------------------

export interface NativeColumnView {
  ptr: number;
  len: number;
  offset: number;
  stride: number;
  dtype: 'f64' | 'text';
}

export interface NativeTableHandle {
  handleId: number;
  rows: number;
  columns: Array<{ name: string; kind: 'f64' | 'text'; rows: number }>;
  sourceHash: string;
  diagnostics: string[];
  /** Bounded numeric slice for rendering; never serializes whole columns. */
  columnSlice(column: number, offset?: number, limit?: number): number[] | null;
  textSlice(column: number, offset?: number, limit?: number): string[] | null;
  /** Zero-copy view into WASM linear memory; caller must guard against memory.grow. */
  columnView(column: number): NativeColumnView | null;
  /** Explicitly release Rust-owned buffers. */
  drop(): boolean;
}

function wrapTableHandle(info: unknown): NativeTableHandle | null {
  const wasm = getWasm();
  if (!wasm?.handle_drop_js || !info || typeof info !== 'object') return null;
  const raw = info as {
    handleId: number;
    rows: number;
    columns: Array<{ name: string; kind: 'f64' | 'text'; rows: number }>;
    sourceHash: string;
    diagnostics: string[];
  };
  const id = BigInt(raw.handleId);
  let released = false;
  return {
    handleId: raw.handleId,
    rows: raw.rows,
    columns: raw.columns,
    sourceHash: raw.sourceHash,
    diagnostics: raw.diagnostics ?? [],
    columnSlice(column, offset = 0, limit = 256) {
      return wasm.table_column_slice_js?.(id, column, offset, limit) ?? null;
    },
    textSlice(column, offset = 0, limit = 256) {
      return wasm.table_text_slice_js?.(id, column, offset, limit) ?? null;
    },
    columnView(column) {
      return (wasm.table_column_view_js?.(id, column) as NativeColumnView | undefined) ?? null;
    },
    drop() {
      if (released) return false;
      released = true;
      return wasm.handle_drop_js!(id);
    },
  };
}

export function parseCsvHandle(
  input: Uint8Array,
  delimiter = 44,
  hasHeader = true,
): NativeTableHandle | null {
  const wasm = getWasm();
  if (!wasm?.csv_table_handle_js) return null;
  return wrapTableHandle(wasm.csv_table_handle_js(input, delimiter, hasHeader));
}

export function parseJsonHandle(input: Uint8Array): NativeTableHandle | null {
  const wasm = getWasm();
  if (!wasm?.json_table_handle_js) return null;
  return wrapTableHandle(wasm.json_table_handle_js(input));
}

export function parseScientificHandle(input: Uint8Array): NativeTableHandle | null {
  const wasm = getWasm();
  if (!wasm?.scientific_table_handle_js) return null;
  return wrapTableHandle(wasm.scientific_table_handle_js(input));
}

export function registerTensorF64(values: Float64Array, rows: number, cols: number): number | null {
  const wasm = getWasm();
  if (!wasm?.tensor_register_f64_js) return null;
  return Number(wasm.tensor_register_f64_js(values, rows, cols));
}

export function tensorColumnView(handle: number, column: number): NativeColumnView | null {
  const wasm = getWasm();
  if (!wasm?.tensor_column_view_js) return null;
  return (wasm.tensor_column_view_js(BigInt(handle), column) as NativeColumnView | undefined) ?? null;
}

export function dropNativeHandle(handle: number): boolean {
  return getWasm()?.handle_drop_js?.(BigInt(handle)) ?? false;
}

export function nativeHandleCount(): number {
  return getWasm()?.handle_count_js?.() ?? 0;
}

// --- P4: native kernel / DAG / provenance (RS-10.2, RS-10.3, RS-10.7) -------

export interface NativeDagNode {
  id: string;
  kind: string;
  params?: Record<string, unknown>;
  inputs?: Array<{ port: string; from_node: string; from_port: string }>;
  outputs?: string[];
  payload?: string;
}

export interface NativeDagSpec {
  nodes: NativeDagNode[];
  outputs?: string[];
}

export interface NativeNodeTrace {
  node: string;
  hash: string;
  cache_hit: boolean;
  elapsed_ns: number;
}

export interface NativeDagReport {
  artifacts: Record<string, string>;
  trace: NativeNodeTrace[];
  resumed: number;
  checkpoint: { completed: Record<string, unknown> };
  record: NativeExecutionRecord;
}

export interface NativeExecutionRecord {
  schema: number;
  kernel_manifest_hash: string;
  engine_version: string;
  seed: number;
  backend: string;
  precision: string;
  threads: number;
  source_hash: string;
  params: Record<string, string>;
  nodes: Array<{
    node: string;
    kind: string;
    hash: string;
    backend: string;
    precision: string;
    threads: number;
    cache_hit: boolean;
    elapsed_ns: number;
  }>;
  chain_hash: string;
}

export function nativeKernelList(): string[] {
  const wasm = getWasm();
  if (!wasm?.native_kernel_list_js) return [];
  try {
    return JSON.parse(wasm.native_kernel_list_js()) as string[];
  } catch {
    return [];
  }
}

export function kernelManifestHash(): string | null {
  return getWasm()?.kernel_manifest_hash_js?.() ?? null;
}

export function chooseBackendNative(
  kernelId: string,
  rows: number,
  cols: number,
  hasGpu: boolean,
  hasNative: boolean,
  preference: string,
): string | null {
  return getWasm()?.choose_backend_js?.(kernelId, rows, cols, hasGpu, hasNative, preference) ?? null;
}

export function executeKernelNative(
  kind: string,
  params: Record<string, unknown>,
  inputs: Record<string, string>,
): Record<string, unknown> | null {
  const wasm = getWasm();
  if (!wasm?.kernel_execute_js) return null;
  try {
    return JSON.parse(wasm.kernel_execute_js(kind, JSON.stringify(params), JSON.stringify(inputs))) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function executeDagNative(
  spec: NativeDagSpec,
  checkpointJson = 'null',
): NativeDagReport | null {
  const wasm = getWasm();
  if (!wasm?.dag_execute_json_js) return null;
  try {
    return JSON.parse(wasm.dag_execute_json_js(JSON.stringify(spec), checkpointJson)) as NativeDagReport;
  } catch {
    return null;
  }
}

export function verifyExecutionRecordNative(record: NativeExecutionRecord): boolean {
  return getWasm()?.execution_record_verify_js?.(JSON.stringify(record)) ?? false;
}
