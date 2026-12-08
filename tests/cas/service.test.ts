import { describe, expect, it, vi } from 'vitest';
import { CasService } from '../../apps/studio/src/core/cas/service';
import { astToLatex, astToSympy, evaluateAst, parseExpression } from '../../apps/studio/src/core/cas/ast';
import type { CasEvent, CasWorkerRequest } from '../../apps/studio/src/core/cas/types';

class FakeWorker {
  static instances: FakeWorker[] = [];
  listeners = new Map<string, Set<(ev: unknown) => void>>();
  posted: CasWorkerRequest[] = [];
  terminated = false;
  autoResult: ((req: CasWorkerRequest) => CasEvent) | null = null;

  constructor() { FakeWorker.instances.push(this); }
  addEventListener(type: string, fn: (ev: unknown) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  emit(type: string, ev: unknown) { for (const fn of this.listeners.get(type) ?? []) fn(ev); }
  message(data: CasEvent) { this.emit('message', { data }); }
  postMessage(msg: CasWorkerRequest) {
    this.posted.push(msg);
    if (msg.type === 'cas-init') {
      queueMicrotask(() => this.message({ type: 'ready' }));
    } else if (msg.type === 'cas-warmup') {
      queueMicrotask(() => this.message({ type: 'ready', id: msg.id }));
    } else if (msg.type === 'cas-run' && this.autoResult) {
      queueMicrotask(() => this.message(this.autoResult!(msg)));
    }
  }
  terminate() { this.terminated = true; }
}

const factory = (result: string, latex = 'x^2') => () => {
  const w = new FakeWorker();
  w.autoResult = (msg) => ({
    type: 'cas-result',
    id: (msg as { request: { id: number } }).request.id,
    result: { ok: true, expression: result, latex, durationMs: 1 },
  });
  return w as unknown as Worker;
};

describe('CAS expression AST', () => {
  it('parses calculator syntax and renders sympy / latex / numeric forms', () => {
    const ast = parseExpression('int(x^2, x)'.replace('int(', '').replace(', x)', ''));
    expect(astToSympy(ast)).toBe('(x)^(2)');
    expect(astToLatex(ast)).toBe('x^{2}');
    expect(evaluateAst(ast, { x: 3 })).toBe(9);
  });

  it('handles implicit multiplication and unicode input', () => {
    expect(evaluateAst(parseExpression('2π+3x'), { x: 2 })).toBeCloseTo(2 * Math.PI + 6);
  });
});

describe('CasService', () => {
  it('builds requests from the three acceptance entries', () => {
    const svc = new CasService({ workerFactory: factory('x**3/3') });
    expect(svc.buildRequest({ op: 'integrate', expression: 'x^2', variable: 'x' })).toMatchObject({
      op: 'integrate', variable: 'x',
    });
    expect(svc.buildRequest({ op: 'solve', expression: 'x^2+3x-4=0' })).toMatchObject({
      rhs: '0', rhsAst: { type: 'num', value: 0 },
    });
    expect(svc.buildRequest({ op: 'limit', expression: 'sin(x)/x', point: '0' })).toMatchObject({
      point: '0', pointAst: { type: 'num', value: 0 },
    });
  });

  it('returns symbolic results and warns on oversized output', async () => {
    const svc = new CasService({ workerFactory: factory('A'.repeat(4100)) });
    const out = await svc.integrate('x^2');
    expect(out.ok).toBe(true);
    expect(out.warnings.length).toBeGreaterThan(0);
  });

  it('degrades to numeric samples when the symbolic call fails', async () => {
    const svc = new CasService({
      workerFactory: () => {
        const w = new FakeWorker();
        w.autoResult = (msg) => ({
          type: 'cas-failed',
          id: (msg as { request: { id: number } }).request.id,
          result: { ok: false, error: 'symbolic output too large', durationMs: 1 },
        });
        return w as unknown as Worker;
      },
    });
    const out = await svc.limit('sin(x)/x', 'x', '0');
    expect(out.degraded).toBe(true);
    expect(out.samples?.length).toBeGreaterThan(10);
    expect(out.warnings[0]).toContain('numeric samples');
  });

  it('cancels a call by terminating its worker', async () => {
    const svc = new CasService({ workerFactory: () => new FakeWorker() as unknown as Worker });
    const pending = svc.run({ op: 'simplify', expression: 'x+1' });
    await new Promise((r) => setTimeout(r, 0));
    const w = FakeWorker.instances.at(-1)!;
    const sent = w.posted.find((m) => m.type === 'cas-run') as { request: { id: number } };
    svc.pool.cancel(sent.request.id);
    const out = await pending;
    expect(out.error).toContain('cancelled');
    expect(w.terminated).toBe(true);
  });

  it('times out a hung worker and replaces it', async () => {
    let respond = false;
    const svc = new CasService({
      workerFactory: () => {
        const w = new FakeWorker();
        w.autoResult = (msg) => respond ? {
          type: 'cas-result',
          id: (msg as { request: { id: number } }).request.id,
          result: { ok: true, expression: 'x+1', latex: 'x+1', durationMs: 1 },
        } : null;
        return w as unknown as Worker;
      },
      timeoutMs: 20,
    });
    const out = await svc.run({ op: 'simplify', expression: 'x+1' });
    expect(out.error).toContain('timed out');
    // A later call must get a fresh worker, not the terminated one.
    respond = true;
    const later = await svc.run({ op: 'simplify', expression: 'x+1' });
    expect(later.ok).toBe(true);
  });
});
