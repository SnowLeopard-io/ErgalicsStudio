// ==========================================================================
// CAS worker pool — owns N independent Pyodide workers, routes one request
// per worker, enforces a per-call deadline and replaces a worker on timeout
// or cancellation. A timed-out SymPy call cannot block later calculations.
// ==========================================================================

import type { CasEvent, CasRequest, CasResult, CasWorkerFactory } from './types';
import { PYODIDE_INDEX_URL } from '../pyodide/protocol';
import CasWorker from './cas-worker?worker';

export interface CasPoolOptions {
  /** Test seam; production uses the Vite `?worker` module. */
  workerFactory?: CasWorkerFactory;
  poolSize?: number;
  /** Symbolic calls longer than this are cancelled and worker replaced. */
  timeoutMs?: number;
  /** Pyodide same-origin bundle base (vendored wheels). */
  indexURL?: string;
}

interface Pending {
  resolve: (result: CasResult) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  slot: Slot;
}

interface Slot {
  id: number;
  worker: Worker | null;
  ready: Promise<void> | null;
  busy: boolean;
}

export class CasPool {
  private readonly factory: CasWorkerFactory;
  private readonly timeoutMs: number;
  private readonly indexURL: string;
  private readonly slots: Slot[];
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private disposed = false;

  constructor(options: CasPoolOptions = {}) {
    const size = Math.max(1, Math.min(4, options.poolSize ?? 1));
    this.timeoutMs = options.timeoutMs ?? 30_000;
    // Same-origin vendored bundle first (offline / mainland China friendly);
    // the CDN constant remains the Node-test and last-resort default.
    this.indexURL = options.indexURL ?? (
      typeof document !== 'undefined' ? new URL('pyodide/', document.baseURI).href : PYODIDE_INDEX_URL
    );
    // Vite turns `?worker` into a constructor; tests inject their own factory.
    this.factory = options.workerFactory ?? (() => new CasWorker());
    this.slots = Array.from({ length: size }, (_, id) => ({ id, worker: null, ready: null, busy: false }));
  }

  private spawn(slot: Slot): Worker {
    const worker = this.factory();
    slot.worker = worker;
    slot.ready = new Promise<void>((resolve, reject) => {
      let settled = false;
      // A boot failure must both reject the waiting caller AND retire the
      // worker; otherwise the slot stays busy forever and every later CAS
      // call queues behind a dead interpreter.
      const fail = (message: string) => {
        const err = new Error(message);
        if (!settled) { settled = true; reject(err); }
        this.failSlot(slot, err);
      };
      const onEvent = (ev: MessageEvent<CasEvent>) => {
        const event = ev.data;
        if (!event) return;
        if (event.type === 'ready' && event.id === undefined) {
          if (!settled) { settled = true; resolve(); }
        } else if (event.type === 'init-failed') {
          fail(`CAS worker failed to start: ${event.error ?? 'unknown'}`);
        }
        this.handleEvent(event);
      };
      worker.addEventListener('message', onEvent as EventListener);
      worker.addEventListener('error', (ev: ErrorEvent) => {
        fail(`CAS worker error: ${ev.message || 'unknown'}`);
      });
      worker.addEventListener('messageerror', () => {
        fail('CAS worker sent an undeserializable message');
      });
    });
    worker.postMessage({ type: 'cas-init', indexURL: this.indexURL });
    return worker;
  }

  private handleEvent(event: CasEvent): void {
    if (event.id === undefined) return;
    const p = this.pending.get(event.id);
    if (!p) return;
    this.pending.delete(event.id);
    clearTimeout(p.timer);
    p.slot.busy = false;
    if (event.type === 'cas-result' && event.result) p.resolve(event.result);
    else if (event.type === 'cas-failed') {
      p.resolve(event.result ?? { ok: false, error: event.error ?? 'CAS call failed', durationMs: 0 });
    }
  }

  /** Reject every call currently owned by a slot and replace its worker. */
  private failSlot(slot: Slot, err: Error): void {
    for (const [id, p] of this.pending) {
      if (p.slot !== slot) continue;
      clearTimeout(p.timer);
      this.pending.delete(id);
      p.reject(err);
    }
    slot.busy = false;
    slot.ready = null;
    try { slot.worker?.terminate(); } catch { /* already dead */ }
    slot.worker = null;
  }

  private acquire(): Slot {
    const free = this.slots.find((s) => !s.busy);
    if (free) return free;
    // All busy: queue on the least-loaded slot (only one call each, so the
    // first slot is as good as any; DOM worker ordering stays deterministic).
    return this.slots[0]!;
  }

  /** Submit a symbolic request. `id` is assigned by the pool. */
  async submit(request: Omit<CasRequest, 'id'>, onSubmitted?: (id: number) => void): Promise<CasResult> {
    if (this.disposed) throw new Error('CAS pool has been disposed');
    const slot = this.acquire();
    const id = this.nextId++;
    onSubmitted?.(id);
    slot.busy = true;
    if (!slot.worker) this.spawn(slot);
    await slot.ready;
    if (!slot.worker) throw new Error('CAS worker is no longer available');

    return new Promise<CasResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.failSlot(slot, new Error(`CAS call timed out after ${this.timeoutMs}ms`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer, slot });
      try {
        slot.worker!.postMessage({ type: 'cas-run', request: { ...request, id } });
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        slot.busy = false;
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  /** Cancel one call by terminating its worker — SymPy has no safe interrupt. */
  cancel(id: number): void {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    const err = new Error(`CAS call ${id} cancelled`);
    p.reject(err);
    this.failSlot(p.slot, err);
  }

  /** Pre-load Pyodide + sympy in an offscreen worker (no first-call stall). */
  async warmup(): Promise<void> {
    if (this.disposed) return;
    const slot = this.slots[0]!;
    if (!slot.worker) this.spawn(slot);
    await slot.ready;
    const id = this.nextId++;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        const err = new Error('CAS warm-up timed out');
        this.failSlot(slot, err);
        reject(err);
      }, this.timeoutMs);
      // The warm-up reply is `ready` with an id; route it through pending.
      this.pending.set(id, {
        resolve: () => { clearTimeout(timer); resolve(); },
        reject: (err) => { clearTimeout(timer); reject(err); },
        timer,
        slot,
      });
      slot.worker!.postMessage({ type: 'cas-warmup', id });
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const slot of this.slots) {
      try { slot.worker?.terminate(); } catch { /* already dead */ }
      slot.worker = null;
    }
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error('CAS pool disposed'));
    }
    this.pending.clear();
  }
}
