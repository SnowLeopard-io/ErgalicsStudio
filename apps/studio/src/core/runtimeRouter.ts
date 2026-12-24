// ==========================================================================
// P4 runtime router (RS-10.4 / RS-10.6)
//
// Decides whether a kernel runs on Rust native (napi), Rust WASM, GPU f32 with
// iterative refinement, or the TS fallback. Keeps a visible backend decision
// and explicit fallback reason so users always know where results came from.
// ==========================================================================

import { chooseBackendNative } from './nativeKernel';

export type ComputeBackend = 'wasm' | 'native' | 'gpu-f32' | 'cpu-f64' | 'ts';
export type BackendPreference = 'auto' | 'native' | 'wasm' | 'gpu' | 'cpu' | 'ts';

export interface BackendDecision {
  backend: ComputeBackend;
  precision: 'f32' | 'f64';
  refine_steps: number;
  reason: string;
  fallback_reason: string | null;
}

export interface RuntimeConfig {
  preference: BackendPreference;
  killSwitch: boolean;
  shadowCompare: boolean;
  nativeRowThreshold: number;
  gpuMinElements: number;
}

const CONFIG_KEY = 'ergalics.native.runtime.v1';
export const DEFAULT_RUNTIME_CONFIG: RuntimeConfig = {
  preference: 'auto',
  killSwitch: false,
  shadowCompare: false,
  nativeRowThreshold: 20_000,
  gpuMinElements: 1_000_000,
};

export function getRuntimeConfig(): RuntimeConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULT_RUNTIME_CONFIG };
    const parsed = JSON.parse(raw) as Partial<RuntimeConfig>;
    return {
      preference: typeof parsed.preference === 'string' ? (parsed.preference as BackendPreference) : 'auto',
      killSwitch: Boolean(parsed.killSwitch),
      shadowCompare: Boolean(parsed.shadowCompare),
      nativeRowThreshold: Number(parsed.nativeRowThreshold) || DEFAULT_RUNTIME_CONFIG.nativeRowThreshold,
      gpuMinElements: Number(parsed.gpuMinElements) || DEFAULT_RUNTIME_CONFIG.gpuMinElements,
    };
  } catch {
    return { ...DEFAULT_RUNTIME_CONFIG };
  }
}

export function setRuntimeConfig(next: Partial<RuntimeConfig>): RuntimeConfig {
  const merged = { ...getRuntimeConfig(), ...next };
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(merged));
  } catch {
    // storage unavailable (private mode / quota): keep in-memory semantics
  }
  return merged;
}

export function backendLabel(backend: ComputeBackend, locale: string = 'zh-CN'): string {
  const labels: Record<ComputeBackend, { zh: string; en: string }> = {
    wasm: { zh: 'Rust WASM', en: 'Rust WASM' },
    native: { zh: 'Rust 原生', en: 'Rust Native' },
    'gpu-f32': { zh: 'GPU f32 + 精化', en: 'GPU f32 + Refine' },
    'cpu-f64': { zh: 'Rust CPU f64', en: 'Rust CPU f64' },
    ts: { zh: 'TS 降级', en: 'TS Fallback' },
  };
  return labels[backend][locale === 'en' || locale === 'en-US' ? 'en' : 'zh'];
}

/** Choose a backend using Rust's decision layer when available. */
export function chooseComputeBackend(
  kernelId: string,
  rows: number,
  cols: number,
  options: { hasGpu?: boolean; hasNative?: boolean; preference?: BackendPreference } = {},
): BackendDecision {
  const cfg = getRuntimeConfig();
  const preference = options.preference ?? cfg.preference;
  const nativeJson = chooseBackendNative(
    kernelId,
    rows,
    cols,
    Boolean(options.hasGpu),
    Boolean(options.hasNative),
    preference,
  );
  if (nativeJson) {
    try {
      return JSON.parse(nativeJson) as BackendDecision;
    } catch {
      // fall through to local equivalent
    }
  }
  const elements = rows * Math.max(1, cols);
  const gpuEligible = ['matmul', 'cg', 'fft', 'spmv'].includes(kernelId);
  let backend: ComputeBackend;
  if (preference === 'ts') backend = 'ts';
  else if (preference === 'gpu') backend = options.hasGpu ? 'gpu-f32' : 'cpu-f64';
  else if (preference === 'cpu') backend = 'cpu-f64';
  else if (preference === 'native') backend = options.hasNative ? 'native' : 'wasm';
  else if (preference === 'wasm') backend = 'wasm';
  else if (options.hasGpu && gpuEligible && elements >= cfg.gpuMinElements) backend = 'gpu-f32';
  else if (options.hasNative && rows >= cfg.nativeRowThreshold) backend = 'native';
  else if (rows >= cfg.nativeRowThreshold) backend = 'wasm';
  else backend = 'ts';
  return {
    backend,
    precision: backend === 'gpu-f32' ? 'f32' : 'f64',
    refine_steps: backend === 'gpu-f32' ? 1 : 0,
    reason: `kernel=${kernelId} rows=${rows} elements=${elements} preference=${preference}`,
    fallback_reason: preference === 'gpu' && !options.hasGpu ? 'gpu adapter unavailable' : null,
  };
}

export interface ExecutionLedgerEntry {
  at: number;
  kernel: string;
  decision: BackendDecision;
  durationMs: number;
  ok: boolean;
  manifestHash?: string;
  fallbackReason?: string;
}

const ledger: ExecutionLedgerEntry[] = [];
const MAX_LEDGER = 200;

export function recordExecution(entry: ExecutionLedgerEntry): void {
  ledger.push(entry);
  if (ledger.length > MAX_LEDGER) ledger.splice(0, ledger.length - MAX_LEDGER);
}

export function recentExecutions(): readonly ExecutionLedgerEntry[] {
  return ledger;
}

export function clearExecutionLedger(): void {
  ledger.length = 0;
}
