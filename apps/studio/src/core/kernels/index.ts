// ==========================================================================
// KernelAdapter entry point — register built-ins once, expose one host facade.
// ==========================================================================

import {
  createGpuAdapter,
  createWasmAdapter,
  JuliaAdapter,
  PythonAdapter,
  RAdapter,
  type PythonAdapterOptions,
  type RAdapterOptions,
} from './adapters';
import { hasKernelAdapter, registerKernelAdapter } from './registry';

export * from './protocol';
export * from './registry';
export * from './exchange';
export type { PythonAdapterOptions, RAdapterOptions };

let initialized = false;

export interface KernelAdapterHostOptions {
  python?: PythonAdapterOptions;
  r?: RAdapterOptions;
}

/**
 * Register the five adapters. Callers may inject host hooks (workspace file
 * snapshot, StudioApi builder) once at boot; later calls are no-ops so a
 * hot reload cannot tear down live interpreters.
 */
export function initKernelAdapters(options: KernelAdapterHostOptions = {}): void {
  if (initialized) return;
  initialized = true;

  registerKernelAdapter('python', () => new PythonAdapter(options.python));
  registerKernelAdapter('r', () => {
    if (!options.r) {
      throw new Error('R adapter requires a StudioApi builder; call initKernelAdapters({ r })');
    }
    return new RAdapter(options.r);
  });
  registerKernelAdapter('wasm', createWasmAdapter);
  registerKernelAdapter('gpu', createGpuAdapter);
  registerKernelAdapter('julia', () => new JuliaAdapter());
}

/** Convenience for hosts that only need the default adapters. */
export function ensureKernelAdapters(): void {
  if (!hasKernelAdapter('python')) initKernelAdapters();
}

export {
  PythonAdapter,
  RAdapter,
  JuliaAdapter,
  createWasmAdapter,
  createGpuAdapter,
  registerJuliaRunner,
  juliaRunnerStatus,
} from './adapters';
export type { JuliaRunner, JuliaRunResult } from './adapters';
