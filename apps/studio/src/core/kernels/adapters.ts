// ==========================================================================
// Ergalics Studio — built-in KernelAdapter implementations (v2.5 R1.1/R1.3)
//
// Each adapter is a thin host-side wrapper: the actual interpreter/solver is
// still the existing runtime, but callers only ever see the common envelope.
// Julia uses the external-runner降级 path: browser Julia WASM is not stable
// enough to ship, so a user-installed runner must be injected explicitly.
// ==========================================================================

import type { DataValue } from '@ergalics/plugin-sdk/types';
import type { StudioApi } from '@/editor/runtime/studio-api';
import { capabilityRegistry } from '@/core/capabilities/registry';
import { dataValueToKernelValue, withKernelInputs } from './exchange';
import {
  executionRequestMessage,
  isStreamMessage,
  makeErrorMessage,
  makeExecuteReplyMessage,
  makeExecuteResultMessage,
  makeStatusMessage,
  makeStreamMessage,
  type KernelAdapter,
  type KernelCapabilities,
  type KernelExecuteRequest,
  type KernelExecution,
  type KernelExecutionState,
  type KernelId,
  type KernelListener,
  type KernelMessage,
  type KernelValue,
} from './protocol';

type KernelRunOutcome = Pick<KernelExecution, 'ok' | 'values'> & Partial<Pick<KernelExecution, 'files' | 'binaryFiles' | 'error'>>;
type Runner = (request: KernelExecuteRequest, emit: (message: KernelMessage) => void) => Promise<KernelRunOutcome>;

abstract class BaseKernelAdapter implements KernelAdapter {
  abstract readonly id: KernelId;
  abstract readonly name: string;
  abstract readonly capabilities: KernelCapabilities;
  protected state: KernelExecutionState = 'stopped';
  protected versionText = 'unknown';
  private readonly listeners = new Set<KernelListener>();
  private executionCount = 0;

  subscribe(listener: KernelListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  protected emit(message: KernelMessage): void {
    for (const listener of this.listeners) listener(message);
  }

  status(): KernelExecutionState {
    return this.state;
  }

  version(): string {
    return this.versionText;
  }

  protected setState(next: KernelExecutionState): void {
    this.state = next;
    this.emit(makeStatusMessage(next));
  }

  abstract start(): Promise<void>;
  abstract dispose(): Promise<void>;
  abstract interrupt(): Promise<void>;

  async restart(): Promise<void> {
    await this.dispose();
    this.setState('stopped');
    await this.start();
  }

  async execute(request: KernelExecuteRequest): Promise<KernelExecution> {
    if (request.signal?.aborted) throw new Error('aborted');
    const parent = executionRequestMessage(request, null);
    this.emit(parent);
    this.setState('busy');
    const started = performance.now();
    const messages: KernelMessage[] = [parent];
    let stdout = '';
    let stderr = '';
    const emit = (message: KernelMessage): void => {
      messages.push(message);
      if (isStreamMessage(message)) {
        if (message.content.name === 'stdout') stdout += message.content.text;
        else stderr += message.content.text;
      }
      this.emit(message);
    };

    try {
      const outcome = await this.run(request, emit);
      const count = ++this.executionCount;
      emit(makeExecuteResultMessage({
        execution_count: count,
        data: {},
        metadata: {},
        values: outcome.values,
      }, parent.header));
      emit(makeExecuteReplyMessage({
        status: outcome.ok ? 'ok' : 'error',
        execution_count: count,
      }, parent.header));
      this.setState('idle');
      return {
        requestId: parent.header.msg_id,
        ok: outcome.ok,
        values: outcome.values,
        ...(outcome.files ? { files: outcome.files } : {}),
        ...(outcome.binaryFiles ? { binaryFiles: outcome.binaryFiles } : {}),
        ...(outcome.error ? { error: outcome.error } : {}),
        executionCount: count,
        messages,
        stdout,
        stderr,
        durationMs: Math.round(performance.now() - started),
        engine: this.id,
      };
    } catch (error) {
      const count = ++this.executionCount;
      const message = error instanceof Error ? error.message : String(error);
      emit(makeErrorMessage({
        ename: error instanceof Error ? error.name : 'Error',
        evalue: message,
        traceback: [message],
      }, parent.header));
      emit(makeExecuteReplyMessage({
        status: 'abort',
        execution_count: count,
      }, parent.header));
      this.setState('idle');
      return {
        requestId: parent.header.msg_id,
        ok: false,
        executionCount: count,
        messages,
        values: [],
        stdout,
        stderr,
        error: message,
        durationMs: Math.round(performance.now() - started),
        engine: this.id,
      };
    }
  }

  protected abstract run(request: KernelExecuteRequest, emit: (message: KernelMessage) => void): ReturnType<Runner>;
}

function toKernelValues(outputs: Record<string, DataValue>): KernelValue[] {
  const values: KernelValue[] = [];
  for (const [name, value] of Object.entries(outputs)) {
    const converted = dataValueToKernelValue(name, value);
    if (converted) values.push(converted);
  }
  return values;
}

async function invokeCapability(request: KernelExecuteRequest): Promise<{
  ok: boolean; values: KernelValue[]; error?: string;
}> {
  if (!request.tool) return { ok: false, values: [], error: 'no tool name was supplied' };
  const descriptor = capabilityRegistry.get(request.tool);
  const invoke = descriptor && 'invoke' in descriptor ? descriptor.invoke : undefined;
  const handler = invoke?.call ?? invoke?.handler;
  if (!handler) return { ok: false, values: [], error: `unknown executable capability: ${request.tool}` };
  try {
    const result = await handler({ ...(request.args ?? {}), ...(request.signal ? { signal: request.signal } : {}) });
    const text = typeof result === 'string'
      ? result
      : JSON.stringify(result ?? null);
    return {
      ok: true,
      values: [{ kind: 'scalar', name: request.tool, value: text }],
    };
  } catch (error) {
    return { ok: false, values: [], error: error instanceof Error ? error.message : String(error) };
  }
}

// ---- Python (Pyodide / desktop CPython) ------------------------------------

export interface PythonAdapterOptions {
  indexURL?: string;
  loadPackages?: string[];
  getFiles?: () => Record<string, string> | Promise<Record<string, string>>;
  getParams?: () => Record<string, unknown>;
  onPlot?: (payload: unknown) => void;
  onNotify?: (kind: 'info' | 'success' | 'warning' | 'error', message: string) => void;
  /** Injectable runtime constructor for tests; production uses the Pyodide factory. */
  runtimeFactory?: (host: {
    onStdout?: (text: string) => void;
    onStderr?: (text: string) => void;
  }) => PythonRuntimeLike;
}

/** The narrow slice of CodeRuntime that PythonAdapter actually consumes. */
interface PythonRuntimeLike {
  runPython(
    code: string,
    files: Record<string, string>,
    params: Record<string, unknown>,
  ): Promise<{
    ok: boolean;
    outputs?: Record<string, DataValue>;
    files?: Record<string, string>;
    binaryFiles?: Record<string, string>;
    error?: string;
  }>;
  repl(code: string): Promise<{ ok: boolean; text: string; error?: string }>;
  interrupt(): void;
  dispose(): void;
}

export class PythonAdapter extends BaseKernelAdapter {
  readonly id = 'python' as const;
  readonly name = 'Python';
  readonly capabilities: KernelCapabilities = {
    streaming: true, interrupt: true, tools: true, plots: true, tables: true,
  };
  private runtime: PythonRuntimeLike | null = null;
  /**
   * The interpreter pushes print() output through onStdout/onStderr as it
   * runs. Route those callbacks into the ACTIVE execute() so its own `emit`
   * can collect them into result.stdout/stderr — the same contract RAdapter
   * fulfils by emitting directly. The long-lived adapter broadcast alone is
   * not enough: the code workbench renders result.stdout into its console,
   * so without this a successful script showed variables but no print output.
   */
  private activeEmit: ((message: KernelMessage) => void) | null = null;

  constructor(private readonly options: PythonAdapterOptions = {}) {
    super();
  }

  async start(): Promise<void> {
    if (this.runtime) return;
    this.setState('starting');
    const streamHost = {
      onStdout: (text: string) => {
        if (this.activeEmit) this.activeEmit(makeStreamMessage('stdout', text));
        else this.emit(makeStreamMessage('stdout', text));
      },
      onStderr: (text: string) => {
        if (this.activeEmit) this.activeEmit(makeStreamMessage('stderr', text));
        else this.emit(makeStreamMessage('stderr', text));
      },
    };
    if (this.options.runtimeFactory) {
      this.runtime = this.options.runtimeFactory(streamHost);
    } else {
      const { createCodeRuntime } = await import('@/core/pyodide/runtime');
      this.runtime = createCodeRuntime({
        ...(this.options.indexURL ? { indexURL: this.options.indexURL } : {}),
        ...(this.options.loadPackages ? { loadPackages: this.options.loadPackages } : {}),
        activatePlugin: async () => null,
        ...streamHost,
        ...(this.options.onPlot ? { onPlot: this.options.onPlot } : {}),
        ...(this.options.onNotify ? { onNotify: this.options.onNotify } : {}),
      });
    }
    this.setState('idle');
  }

  async interrupt(): Promise<void> {
    this.runtime?.interrupt();
  }

  async repl(code: string): Promise<{ ok: boolean; text: string; error?: string }> {
    if (!this.runtime) await this.start();
    return this.runtime!.repl(code);
  }

  async dispose(): Promise<void> {
    this.runtime?.dispose();
    this.runtime = null;
    this.setState('stopped');
  }

  protected async run(request: KernelExecuteRequest, emit: (message: KernelMessage) => void): ReturnType<Runner> {
    if (!this.runtime) await this.start();
    if (request.tool) return invokeCapability(request);
    if (!request.code) return { ok: false, values: [], error: 'no code was supplied' };
    const files = request.files ?? await (this.options.getFiles?.() ?? {});
    const params = request.params ?? this.options.getParams?.() ?? {};
    // Route the interpreter's stream callbacks into this execute's emit so
    // print()/stderr land in result.stdout/stderr (and the workbench console).
    this.activeEmit = emit;
    try {
      const result = await this.runtime!.runPython(request.code, files, params);
      return {
        ok: result.ok,
        values: toKernelValues(result.outputs ?? {}),
        ...(result.files ? { files: result.files } : {}),
        ...(result.binaryFiles ? { binaryFiles: result.binaryFiles } : {}),
        ...(result.error ? { error: result.error } : {}),
      };
    } finally {
      this.activeEmit = null;
    }
  }
}

// ---- R (webR with builtin-IR fallback) -------------------------------------

export interface RAdapterOptions {
  preferFull?: boolean;
  getStudioApi: () => StudioApi;
  getFiles?: () => Record<string, string> | Promise<Record<string, string>>;
  onProgress?: (percent: number) => void;
}

export class RAdapter extends BaseKernelAdapter {
  readonly id = 'r' as const;
  readonly name = 'R';
  readonly capabilities: KernelCapabilities = {
    streaming: true, interrupt: true, tools: true, plots: false, tables: true,
  };
  private runtime: import('@/core/r/types').RLanguageRuntime | null = null;

  constructor(private readonly options: RAdapterOptions) {
    super();
  }

  async start(): Promise<void> {
    if (this.runtime) return;
    this.setState('starting');
    const { createRRuntime } = await import('@/core/r/runtime-factory');
    const created = await createRRuntime({
      ...(this.options.preferFull !== undefined ? { preferFull: this.options.preferFull } : {}),
      getStudioApi: this.options.getStudioApi,
      ...(this.options.onProgress ? { onProgress: this.options.onProgress } : {}),
    });
    this.runtime = created.runtime;
    this.versionText = created.engine;
    this.setState('idle');
  }

  get isFullRuntime(): boolean {
    return this.runtime?.isFullRuntime ?? false;
  }

  async interrupt(): Promise<void> {
    await this.runtime?.interrupt();
  }

  async install(pkg: string): Promise<void> {
    if (!this.runtime) await this.start();
    await this.runtime!.install(pkg);
  }

  async dispose(): Promise<void> {
    await this.runtime?.dispose();
    this.runtime = null;
    this.setState('stopped');
  }

  protected async run(request: KernelExecuteRequest, emit: (message: KernelMessage) => void): ReturnType<Runner> {
    if (!this.runtime) await this.start();
    if (request.tool) return invokeCapability(request);
    if (!request.code) return { ok: false, values: [], error: 'no code was supplied' };
    const files = request.files ?? await (this.options.getFiles?.() ?? {});
    const code = withKernelInputs(request.code, request.inputs ?? []);
    const result = await this.runtime!.exec(code, files);
    if (result.stdout) emit(makeStreamMessage('stdout', result.stdout));
    return {
      ok: result.ok,
      values: Object.entries(result.variables ?? {})
        .map(([name, value]) => dataValueToKernelValue(name, value))
        .filter((value): value is KernelValue => value !== null),
      ...(result.error ? { error: result.error } : {}),
    };
  }
}

// ---- Rust WASM / WebGPU tool kernels ---------------------------------------

class ToolKernelAdapter extends BaseKernelAdapter {
  constructor(
    readonly id: KernelId,
    readonly name: string,
    private readonly load: () => Promise<string>,
  ) {
    super();
    this.capabilities = { streaming: false, interrupt: false, tools: true, plots: false, tables: true };
  }

  readonly capabilities: KernelCapabilities;

  async start(): Promise<void> {
    if (this.state === 'idle') return;
    this.setState('starting');
    this.versionText = await this.load();
    this.setState('idle');
  }

  async interrupt(): Promise<void> {
    // Stateless tool kernels finish synchronously; nothing to abort.
  }

  async dispose(): Promise<void> {
    this.setState('stopped');
  }

  protected async run(request: KernelExecuteRequest): ReturnType<Runner> {
    await this.start();
    if (!request.tool) {
      return { ok: false, values: [], error: `${this.name} executes registered tools, not free-form code` };
    }
    return invokeCapability(request);
  }
}

export function createWasmAdapter(): KernelAdapter {
  return new ToolKernelAdapter('wasm', 'Rust WASM', async () => {
    const { loadWasm } = await import('@/core/wasm');
    const module = await loadWasm();
    if (!module) throw new Error('native WASM module unavailable');
    return module.core_version();
  });
}

export function createGpuAdapter(): KernelAdapter {
  return new ToolKernelAdapter('gpu', 'WebGPU', async () => {
    const { getGpuBackend } = await import('@/core/gpu');
    const gpu = getGpuBackend();
    if (!gpu.available) throw new Error('WebGPU is not available');
    return `${gpu.name} / ${gpu.backend}`;
  });
}

// ---- Julia external runner (wasm path judged too immature to ship) ----------

export interface JuliaRunResult {
  stdout?: string;
  stderr?: string;
  plots?: string[];
  error?: string;
}

export interface JuliaRunner {
  detect?: () => Promise<{ available: boolean; version?: string; reason?: string }>;
  run: (code: string) => Promise<JuliaRunResult>;
}

let juliaRunner: JuliaRunner | null = null;

export function registerJuliaRunner(runner: JuliaRunner | null): void {
  juliaRunner = runner;
}

export function juliaRunnerStatus(): { available: boolean; mode: string; reason: string; version?: string } {
  return {
    available: juliaRunner !== null,
    mode: 'user-installed external runner',
    reason: juliaRunner
      ? 'Julia WASM is not bundled; an external runner is configured.'
      : 'No Julia runner is configured. Install Julia locally and register an external runner in settings.',
  };
}

export class JuliaAdapter extends BaseKernelAdapter {
  readonly id = 'julia' as const;
  readonly name = 'Julia (external runner)';
  readonly capabilities: KernelCapabilities = {
    streaming: true, interrupt: false, tools: false, plots: true, tables: false,
  };

  constructor() {
    super();
    this.versionText = 'external-runner';
  }

  async start(): Promise<void> {
    if (!juliaRunner) throw new Error(juliaRunnerStatus().reason);
    const probe = await juliaRunner.detect?.();
    if (probe && !probe.available) throw new Error(probe.reason ?? 'Julia runner unavailable');
    this.versionText = probe?.version ?? this.versionText;
    this.setState('idle');
  }

  async interrupt(): Promise<void> {
    // External runners own their own process lifetime.
  }

  async dispose(): Promise<void> {
    this.setState('stopped');
  }

  protected async run(request: KernelExecuteRequest, emit: (message: KernelMessage) => void): ReturnType<Runner> {
    if (!juliaRunner) return { ok: false, values: [], error: juliaRunnerStatus().reason };
    if (!request.code) return { ok: false, values: [], error: 'no Julia code was supplied' };
    const result = await juliaRunner.run(request.code);
    if (result.stdout) emit(makeStreamMessage('stdout', result.stdout));
    if (result.stderr) emit(makeStreamMessage('stderr', result.stderr));
    const values: KernelValue[] = (result.plots ?? []).map((plot, index) => ({
      kind: 'scalar',
      name: `julia-plot-${index + 1}`,
      value: plot,
    }));
    return {
      ok: !result.error,
      values,
      ...(result.error ? { error: result.error } : {}),
    };
  }
}

/** Register all built-in adapters once; tests can override individual factories. */
export function registerBuiltinAdapters(): void {
  // Registration is done in ./index to keep this module side-effect free.
}
