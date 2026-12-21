// ==========================================================================
// Minimal host contracts used by the numerical kernels.
//
// sci-kernels must stay independent of @ergalics/plugin-sdk so the kernels can
// be built, tested and published on their own. The interfaces below are
// structural mirrors of the SDK's public shapes — callers pass SDK objects
// that satisfy them, without sci-kernels importing the SDK.
//
// Host-owned side effects (audio ducking) are injected at startup via
// `setHostAudioSink`; the default is a no-op so standalone use is safe.
// ==========================================================================

/** Minimal subset of PluginApi used by the audio ingestion helpers. */
export interface AudioReadApi {
  readBinary?(file: File): Promise<ArrayBuffer>;
}

// ---- GPU compute (structural mirrors of the SDK types) ----

export interface ParticleState {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface ComputeBufferHandle {
  readonly size: number;
  readonly usage: number;
  write(data: ArrayBufferView, offset?: number): void;
  read(): Promise<ArrayBuffer>;
  destroy(): void;
}

export interface GpuKernelHandle {
  readonly label: string;
  compilationInfo(): Promise<string[]>;
}

export interface GpuKernelDescriptor {
  label: string;
  wgsl: string;
  entryPoint?: string;
  workgroupSize?: [number, number, number];
  bindings: Array<{
    binding: number;
    bufferType: 'storage' | 'read-only-storage' | 'uniform';
  }>;
}

export interface GpuComputeApi {
  readonly available: boolean;
  readonly backend: 'wasm' | 'webgpu' | 'none';
  createBuffer(size: number, usage: number, label?: string): ComputeBufferHandle | null;
  compileKernel(descriptor: GpuKernelDescriptor): GpuKernelHandle | null;
  run(
    kernel: GpuKernelHandle,
    buffers: ComputeBufferHandle[],
    workgroupCountX: number,
    workgroupCountY: number,
    workgroupCountZ: number,
  ): boolean;
}

// ---- Reproducible RNG (same algorithm as the SDK's mulberry32) ----

/** mulberry32 — fast, deterministic 32-bit PRNG. Returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- Logger shim (kernels only need severity + scope) ----

function emit(level: 'warn' | 'error', scope: string, args: unknown[]): void {
  const prefix = `[${scope}]`;
  if (level === 'error') console.error(prefix, ...args);
  else console.warn(prefix, ...args);
}

/** Kernel-local logger. No buffering — host logging is wired at the app level. */
export const logger = {
  warn(scope: string, ...args: unknown[]): void {
    emit('warn', scope, args);
  },
  error(scope: string, ...args: unknown[]): void {
    emit('error', scope, args);
  },
};

// ---- Host audio sink (injected by the workstation at startup) ----

export interface HostAudioSink {
  setHostAudioActive(active: boolean): void;
}

let audioSink: HostAudioSink | null = null;

/** Install the host audio ducking sink. Called once from registerPluginBridges. */
export function setHostAudioSink(sink: HostAudioSink | null): void {
  audioSink = sink;
}

/** Signal whether any kernel-side player is producing sound. */
export function notifyHostAudioActive(active: boolean): void {
  audioSink?.setHostAudioActive(active);
}
