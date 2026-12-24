// ==========================================================================
// WASM module loader (spec §3.1.3, §11.1: retry 3x, 1s interval)
// ==========================================================================

import { logger } from '@ergalics/plugin-sdk';
import type {
  BindingDescriptor,
  ComputeKernel,
  ComputeQueue,
  GpuBuffer,
  GpuCsrMatrix,
  GpuConjugateGradient,
  KernelDescriptor,
} from '@/native/ergalics_core';

export interface WasmModule {
  core_version(): string;
  /** Numeric `FileKind` enum (0=Magic, 1=Extension, 2=Unknown) — see `@/native/ergalics_core`. */
  detect_file_kind(prefix: Uint8Array): number | undefined;
  /** Renamed from `log` to avoid a WASM symbol collision with `f64::log`. */
  native_log(message: string): void;
  /** Zero-copy linear-memory views (present on the native core build). */
  wasm_memory?: () => WebAssembly.Memory;
  alloc_f64?: (len: number) => number;
  alloc_f32?: (len: number) => number;
  dealloc_f64?: (ptr: number, len: number) => void;
  dealloc_f32?: (ptr: number, len: number) => void;
  solve_csr_f64_view?: (
    rowPtrAddr: number,
    colIdxAddr: number,
    valuesAddr: number,
    bAddr: number,
    xAddr: number,
    rows: number,
    nnz: number,
    tol: number,
    maxIter: number,
  ) => number;
  /** Pure-Rust numerical / IO / DAG exports. */
  blake3_hash_js?: (input: Uint8Array) => string;
  detect_data_format_js?: (prefix: Uint8Array) => string;
  csv_columnar_js?: (input: Uint8Array, delimiter: number, hasHeader: boolean) => unknown;
  dag_validate_js?: (specJson: string) => string;
  stat_log_gamma?: (x: number) => number;
  stat_normal_cdf?: (x: number, mu: number, sigma: number) => number;
  stat_student_t_cdf?: (t: number, df: number) => number;
  /** P4: handle arena, native DAG execution and runtime decisions. */
  csv_table_handle_js?: (input: Uint8Array, delimiter: number, hasHeader: boolean) => unknown;
  json_table_handle_js?: (input: Uint8Array) => unknown;
  scientific_table_handle_js?: (input: Uint8Array) => unknown;
  table_column_view_js?: (handle: bigint, column: number) => unknown;
  table_column_slice_js?: (handle: bigint, column: number, offset: number, limit?: number) => number[];
  table_text_slice_js?: (handle: bigint, column: number, offset: number, limit?: number) => string[];
  tensor_register_f64_js?: (values: Float64Array, rows: number, cols: number) => bigint;
  tensor_column_view_js?: (handle: bigint, column: number) => unknown;
  handle_drop_js?: (handle: bigint) => boolean;
  handle_count_js?: () => number;
  dag_execute_json_js?: (specJson: string, checkpointJson: string) => string;
  kernel_execute_js?: (kind: string, paramsJson: string, inputsJson: string) => string;
  native_kernel_list_js?: () => string;
  kernel_manifest_hash_js?: () => string;
  execution_record_verify_js?: (recordJson: string) => boolean;
  choose_backend_js?: (
    kernelId: string,
    rows: number,
    cols: number,
    hasGpu: boolean,
    hasNative: boolean,
    preference: string,
  ) => string;
  /** Compute surface (present on the native core build). */
  GpuBuffer?: typeof GpuBuffer;
  ComputeKernel?: typeof ComputeKernel;
  KernelDescriptor?: typeof KernelDescriptor;
  BindingDescriptor?: typeof BindingDescriptor;
  ComputeQueue?: typeof ComputeQueue;
  /** Sparse-solve surface (native core builds; absent from the CI stub). */
  GpuCsrMatrix?: typeof GpuCsrMatrix;
  GpuConjugateGradient?: typeof GpuConjugateGradient;
  f32_to_bytes?: (values: Float32Array) => Uint8Array;
  u32_to_bytes?: (values: Uint32Array) => Uint8Array;
  readback_to_f32?: (bytes: Uint8Array) => Float32Array;
}

let module: WasmModule | null = null;
let loading: Promise<WasmModule | null> | null = null;

export const MAX_WASM_RETRIES = 3;
export const WASM_RETRY_DELAY_MS = 1000;

/**
 * Loader for the native module. The dynamic import uses a resolvable relative
 * specifier so Vite/Rollup rewrite it (an alias would be left untouched under
 * a browser `import()` and fail): builds always run `make-wasm-stub.mjs` (or
 * `build:wasm`) first so the module exists at bundle time, and in dev a
 * missing file rejects the import, which `tryLoad` catches for graceful
 * degradation. Tests swap this via `__setWasmLoader`.
 */
type WasmLoader = () => Promise<{ default?: unknown } & WasmModule>;
let wasmLoader: WasmLoader = () => import('../native/ergalics_core.js');

/** Test / environment hook: replace the module loader (see tests/wasm.test.ts). */
export function __setWasmLoader(loader: WasmLoader): void {
  wasmLoader = loader;
}

async function tryLoad(): Promise<WasmModule | null> {
  try {
    const mod = await wasmLoader();
    const init = mod.default as unknown as (() => Promise<unknown>) | undefined;
    if (typeof init === 'function') {
      await init();
    }
    try {
      logger.info('wasm', 'module loaded, core version:', mod.core_version());
    } catch {
      logger.warn('wasm', 'module loaded but core bindings unavailable');
    }
    return mod;
  } catch (err) {
    logger.warn('wasm', 'load attempt failed', err);
    return null;
  }
}

export function loadWasm(): Promise<WasmModule | null> {
  if (module) return Promise.resolve(module);
  if (loading) return loading;

  const attempt = (async () => {
    for (let attemptNo = 1; attemptNo <= MAX_WASM_RETRIES; attemptNo += 1) {
      const loaded = await tryLoad();
      if (loaded) {
        module = loaded;
        return loaded;
      }
      if (attemptNo < MAX_WASM_RETRIES) {
        await new Promise((r) => setTimeout(r, WASM_RETRY_DELAY_MS));
      }
    }
    return null;
  })();
  loading = attempt;
  // Only `module` is cached on success. On failure drop the cached promise so
  // a later call can retry — a transient failure (dev-server rebuild, brief
  // network blip) used to poison the whole session.
  void attempt.finally(() => {
    if (loading === attempt) loading = null;
  });
  return loading;
}

export function getWasm(): WasmModule | null {
  return module;
}

export async function wasmStatus(): Promise<'loaded' | 'failed' | 'pending'> {
  if (module) return 'loaded';
  const m = await loadWasm();
  return m ? 'loaded' : 'failed';
}