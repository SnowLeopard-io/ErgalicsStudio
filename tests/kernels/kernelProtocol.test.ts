import { afterEach, describe, expect, it } from 'vitest';
import { createDataTable } from '@ergalics/plugin-sdk/types';
import {
  dataValueToKernelValue,
  executeOnKernel,
  juliaRunnerStatus,
  kernelValueBus,
  kernelValuesToRCode,
  makeStreamMessage,
  registerJuliaRunner,
  registerKernelAdapter,
  recommendKernel,
  type KernelAdapter,
  type KernelExecuteRequest,
  type KernelListener,
  type KernelValue,
} from '@/core/kernels';
import { JuliaAdapter, PythonAdapter } from '@/core/kernels/adapters';

function mockAdapter(id: KernelAdapter['id']): KernelAdapter {
  const listeners = new Set<KernelListener>();
  return {
    id,
    name: id,
    capabilities: { streaming: true, interrupt: true, tools: true, plots: false, tables: true },
    status: () => 'idle',
    version: () => 'test-1',
    start: async () => undefined,
    restart: async () => undefined,
    dispose: async () => undefined,
    interrupt: async () => undefined,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    execute: async (request: KernelExecuteRequest) => {
      const message = makeStreamMessage('stdout', `ran:${request.code ?? request.tool}`);
      const header = message.header;
      listeners.forEach((listener) => listener(message));
      return {
        requestId: header.msg_id,
        ok: true,
        executionCount: 1,
        messages: [message],
        values: [{ kind: 'scalar', name: 'answer', value: 42 }],
        stdout: `ran:${request.code ?? request.tool}`,
        stderr: '',
        durationMs: 1,
        engine: id,
      };
    },
  };
}

afterEach(() => {
  kernelValueBus.clear();
  registerJuliaRunner(null);
});

describe('KernelAdapter protocol', () => {
  it('routes execution through the registered adapter with Jupyter-flavoured messages', async () => {
    registerKernelAdapter('python', () => mockAdapter('python'));
    const result = await executeOnKernel('python', { code: '1 + 1' });

    expect(result.ok).toBe(true);
    expect(result.stdout).toBe('ran:1 + 1');
    expect(result.values).toEqual([{ kind: 'scalar', name: 'answer', value: 42 }]);
    expect(result.messages[0]?.header.msg_type).toBe('stream');
  });

  it('recommends kernels by task family', () => {
    expect(recommendKernel('compute sparse solve').kernel).toBe('wasm');
    expect(recommendKernel('run an anova hypothesis test').kernel).toBe('r');
    expect(recommendKernel('draw a matplotlib regression plot').kernel).toBe('python');
    expect(recommendKernel('run a webgpu shader').kernel).toBe('gpu');
  });

  it('carries values across kernels through the shared bus', () => {
    const table = createDataTable(
      'df',
      [
        { name: 'x', type: 'f64', data: Float64Array.from([1, 2]) },
        { name: 'y', type: 'string', data: ['a', 'b'] },
      ],
      { provenance: 'python:pandas' },
    );
    const value = dataValueToKernelValue('df', table);
    expect(value?.kind).toBe('arrow');

    kernelValueBus.put([value!, { kind: 'quantity', name: 'g', value: 9.81, unit: 'm/s^2', expr: 'm/s^2', dims: [1, 0, -2, 0, 0, 0, 0], scale: 1 }]);
    const rCode = kernelValuesToRCode(kernelValueBus.list());
    expect(rCode).toContain('df <- data.frame(x = c(1, 2), y = c("a", "b"))');
    expect(rCode).toContain('g <- 9.81 # unit: m/s^2');
  });
});

describe('PythonAdapter stream capture', () => {
  /** Mock runtime that pushes print() output through the host callbacks while
   *  runPython is in flight — exactly how the Pyodide worker behaves. */
  function makeAdapter() {
    let host: { onStdout?: (t: string) => void; onStderr?: (t: string) => void } = {};
    let lines: string[] = ['hello', 'world'];
    const adapter = new PythonAdapter({
      runtimeFactory: (h) => {
        host = h;
        return {
          async runPython(code) {
            for (const line of lines) host.onStdout?.(line + '\n');
            host.onStderr?.('warn\n');
            return { ok: true, outputs: { n: { kind: 'number', value: 1 } } };
          },
          async repl() { return { ok: true, text: '' }; },
          interrupt() {},
          dispose() {},
        };
      },
    });
    return { adapter, setLines: (next: string[]) => { lines = next; } };
  }

  it('collects interpreter stdout/stderr into a single execute result', async () => {
    const { adapter } = makeAdapter();
    const result = await adapter.execute({ code: 'print("hello"); print("world")' });
    expect(result.ok).toBe(true);
    expect(result.stdout).toBe('hello\nworld\n');
    expect(result.stderr).toBe('warn\n');
    const streams = result.messages.filter((m) => m.header.msg_type === 'stream');
    expect(streams).toHaveLength(3);
  });

  it('does not leak streams across sequential executions', async () => {
    const { adapter, setLines } = makeAdapter();
    const first = await adapter.execute({ code: 'a' });
    setLines(['second']);
    const second = await adapter.execute({ code: 'b' });
    expect(first.stdout).toBe('hello\nworld\n');
    expect(second.stdout).toBe('second\n');
    expect(second.stdout).not.toContain('hello');
  });
});

describe('Julia external runner', () => {
  it('reports the runner mode explicitly and runs scripts when configured', async () => {
    expect(juliaRunnerStatus().available).toBe(false);
    expect(juliaRunnerStatus().mode).toContain('external runner');

    registerJuliaRunner({
      detect: async () => ({ available: true, version: 'julia-1.11' }),
      run: async (code) => ({ stdout: `julia:${code}`, plots: ['data:image/png;base64,AAA'] }),
    });
    const adapter = new JuliaAdapter();
    await adapter.start();
    const result = await adapter.execute({ code: 'println(1)' });

    expect(adapter.version()).toBe('julia-1.11');
    expect(result.stdout).toBe('julia:println(1)');
    expect(result.values[0]?.name).toBe('julia-plot-1');
  });

  it('fails clearly without a runner instead of silently degrading', async () => {
    const adapter = new JuliaAdapter();
    await expect(adapter.start()).rejects.toThrow(/No Julia runner/);
  });
});
