// FR-04 — the full webR runtime must expose scalar variables to the panel,
// just like the built-in IR engine. Verified with a minimal in-process WebR
// mock (no WASM bundle required in CI).
import { describe, it, expect, afterEach } from 'vitest';
import { WebRRuntime } from '@/core/r/webr-runtime';

class FakeWebR {
  init(): Promise<void> {
    return Promise.resolve();
  }

  evalRVoid(): Promise<void> {
    return Promise.resolve();
  }

  installPackages(): Promise<void> {
    return Promise.resolve();
  }

  async evalRString(code: string): Promise<string> {
    if (code.includes('capture.output')) return 'ok';
    // The variable-snapshot R program emits name<TAB>type<TAB>value lines.
    return ['answer\tnumber\t42', 'label\tstring\thello', 'flag\tboolean\ttrue', 'v\tnumber\t1 2']
      .join('\n');
  }
}

describe('WebRRuntime scalar variable snapshot', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).WebR;
  });

  it('exec returns panel-ready scalar variables from the R global env', async () => {
    (globalThis as Record<string, unknown>).WebR = FakeWebR;
    const rt = new WebRRuntime();
    const result = await rt.exec('answer <- 42\nlabel <- "hello"\nflag <- TRUE\nv <- c(1,2)');
    expect(result.ok).toBe(true);
    expect(result.variables).toEqual({
      answer: { kind: 'scalar', value: 42 },
      label: { kind: 'scalar', value: 'hello' },
      flag: { kind: 'scalar', value: true },
    });
  });

  it('a failed snapshot never masks a successful program', async () => {
    class BrokenWebR extends FakeWebR {
      override evalRString(code: string): Promise<string> {
        if (code.includes('capture.output')) return Promise.resolve('ok');
        return Promise.reject(new Error('snapshot failed'));
      }
    }
    (globalThis as Record<string, unknown>).WebR = BrokenWebR;
    const rt = new WebRRuntime();
    const result = await rt.exec('1 + 1');
    expect(result.ok).toBe(true);
    expect(result.variables).toEqual({});
  });
});
