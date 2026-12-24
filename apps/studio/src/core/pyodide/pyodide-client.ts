// ==========================================================================
// Ergalics Studio — Pyodide client (worker lifecycle + RPC)
//
// Owns the code-mode worker and hides the postMessage protocol behind small
// promises. Interrupt = terminate + respawn: a fresh worker is a fresh
// interpreter, so no SharedArrayBuffer is needed for cancellation.
// ==========================================================================

import { logger } from '@ergalics/plugin-sdk';
import {
  defaultPyodideIndexURL,
  PYODIDE_LOAD_PACKAGES,
  type ListPackagesMessage,
  type PlotPayload,
  type CollectMessage,
  type LoadPackagesMessage,
  type MountMessage,
  type ReplMessage,
  type ResetMessage,
  type RunMessage,
  type VariableSnapshot,
  type WorkerEvent,
} from './protocol';
import PyodideWorker from './pyodide-worker?worker';
import { artifactHandle, invokeCapability, listCapabilities } from '@/core/hostApi';

export interface PyodideClientOptions {
  indexURL?: string;
  loadPackages?: string[];
  onStdout?: (text: string) => void;
  onStderr?: (text: string) => void;
  onPlot?: (payload: PlotPayload) => void;
  onNotify?: (kind: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

export interface PyodideRunResult {
  ok: boolean;
  variables: Record<string, VariableSnapshot>;
  /** Workspace files the program created or changed (relative paths). */
  files?: Record<string, string>;
  /** Binary outputs (figures, PDFs, .npy …) as base64 by relative path. */
  binaryFiles?: Record<string, string>;
  error?: string;
  durationMs: number;
}

export interface PyodideReplResult {
  ok: boolean;
  text: string;
  error?: string;
}

interface Pending {
  resolve: (
    value:
      | PyodideRunResult
      | PyodideReplResult
      | MountResult
      | LoadPackagesResult
      | ListPackagesResult
      | CollectResult
      | { ok: boolean; error?: string },
  ) => void;
  reject: (reason: Error) => void;
}

/** Result of a workspace-only mount request. */
export interface MountResult {
  ok: boolean;
  error?: string;
}

/** Result of a package install request. */
export interface LoadPackagesResult {
  ok: boolean;
  loaded: string[];
  /** Observed name → version for installed packages (used in repro locks). */
  versions?: Record<string, string>;
  error?: string;
}

/** Result of a loaded-packages query (name → version). */
export interface ListPackagesResult {
  ok: boolean;
  packages: Record<string, string>;
  error?: string;
}

/** Result of a workspace-output collection request. */
export interface CollectResult {
  ok: boolean;
  files: Record<string, string>;
  /** Binary outputs (figures, PDFs, .npy …) as base64 by relative path. */
  binaryFiles?: Record<string, string>;
  error?: string;
}

export class PyodideClient {
  private readonly indexURL: string;
  private readonly loadPackages: string[];
  private readonly onStdout?: (text: string) => void;
  private readonly onStderr?: (text: string) => void;
  private readonly onPlot?: (payload: PlotPayload) => void;
  private readonly onNotify?: (
    kind: 'info' | 'success' | 'warning' | 'error',
    message: string,
  ) => void;

  /**
   * Boot timeout. Pyodide pulls several MB of WASM from a CDN on first use —
   * on slow connections that download alone runs past a minute (code mode
   * regularly takes ~60s), so anything below 3 minutes turned "first cell run"
   * into a guaranteed timeout with no retry feedback. Deliberately generous;
   * a blocked/offline CDN is surfaced by the worker's own init-failed event,
   * which rejects immediately instead of waiting out this watchdog.
   */
  private static readonly BOOT_TIMEOUT_MS = 180_000;
  /**
   * Default deadline for host-internal RPCs (package list / reset). These
   * never run user code and must always answer quickly; without a deadline a
   * protocol mismatch left the caller awaiting a reply forever (that is how
   * the settings package panel used to hang on "starting interpreter").
   * Program runs and REPL lines are exempt — a simulation may legitimately
   * take minutes.
   */
  private static readonly RPC_TIMEOUT_MS = 60_000;
  /**
   * Mount/collect move the whole project tree (potentially multi-MB files)
   * through the worker; a fixed 60s used to fail large projects even though
   * the transfer was still making progress. The caller then retried and the
   * worker kept processing the abandoned transfers — requests piled up.
   */
  private static readonly FILE_RPC_TIMEOUT_MS = 180_000;
  /** Wheel loads (pinned install / settings install / PyPI via micropip) fetch several MB each. */
  private static readonly PACKAGE_RPC_TIMEOUT_MS = 300_000;

  private worker: Worker | null = null;
  /** Resolves once the worker has booted (Pyodide + `studio` injected). */
  private ready: Promise<void> | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  /** Boot watchdog of the current worker; cleared on interrupt/dispose so a
   * stale timer cannot fire into a freshly spawned worker's session. */
  private bootTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: PyodideClientOptions = {}) {
    this.indexURL = options.indexURL ?? defaultPyodideIndexURL();
    this.loadPackages = options.loadPackages ?? PYODIDE_LOAD_PACKAGES;
    this.onStdout = options.onStdout;
    this.onStderr = options.onStderr;
    this.onPlot = options.onPlot;
    this.onNotify = options.onNotify;
  }

  /** Spawn a worker and boot its interpreter; the promise resolves on ready. */
  private async spawnWorker(): Promise<Worker> {
    const worker = new PyodideWorker();
    this.worker = worker;
    const ready = new Promise<void>((resolve, reject) => {
      let booted = false;
      const clearTimer = () => {
        if (this.bootTimer !== null) {
          clearTimeout(this.bootTimer);
          this.bootTimer = null;
        }
      };

      const onMessage = (ev: MessageEvent<WorkerEvent>) => {
        const event = ev.data;
        // Explicit bootstrap failure from the worker: reject the boot promise
        // immediately instead of waiting the full BOOT_TIMEOUT_MS.
        if (event.type === 'init-failed') {
          onFatal(new Error(`Pyodide failed to start: ${event.error}`));
          return;
        }
        // The `ready` event both resolves the boot promise and is otherwise
        // inert to handleEvent — keep this listener attached for the worker's
        // whole lifetime so stdout/stderr/plot/result are always routed.
        if (event.type === 'ready') {
          booted = true;
          clearTimer();
          resolve();
        }
        this.handleEvent(event);
      };

      // Every fatal path used to leave `ready` unresolved forever: a blocked
      // Pyodide CDN or a WASM compile error surfaced as a Run button spinning
      // with no error and no way out. Reject instead, and drop the dead worker
      // so the next request boots a fresh one instead of reusing a corpse.
      const onFatal = (err: Error) => {
        if (booted) logger.error('pyodide', 'worker died after boot', err);
        else {
          booted = true;
          clearTimer();
          reject(err);
        }
        if (this.worker === worker) {
          this.worker = null;
          this.ready = null;
        }
        worker.terminate();
        // Outstanding runs must fail now — otherwise their callers await a
        // reply from a worker that no longer exists. Guard by identity: a
        // stale fatal (late boot timer, old worker's error event) must never
        // reject requests that belong to a freshly spawned worker.
        if (this.worker === null || this.worker === worker) this.rejectAllPending(err);
      };

      this.bootTimer = setTimeout(
        () =>
          onFatal(
            new Error(
              `Pyodide worker did not start within ${PyodideClient.BOOT_TIMEOUT_MS / 1000}s — the runtime loads from the same-origin /pyodide/ bundle; check that it is vendored (npm run dev / build vendors it automatically) and that the page finished loading.`,
            ),
          ),
        PyodideClient.BOOT_TIMEOUT_MS,
      );

      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', (ev) =>
        onFatal(new Error(`Pyodide worker error: ${ev.message || 'unknown'}`)),
      );
      worker.addEventListener('messageerror', () =>
        onFatal(new Error('Pyodide worker sent an undeserializable message')),
      );
    });
    this.ready = ready;
    worker.postMessage({ type: 'init', indexURL: this.indexURL, loadPackages: this.loadPackages });
    return worker;
  }

  private async ensureWorker(): Promise<Worker> {
    // Every request — including the very first warm-up — must be posted only
    // after the worker has fully booted (Pyodide + packages + `studio`
    // injected). Posting a run before `init` completes lets it execute on a
    // half-initialized interpreter, which intermittently breaks the run.
    if (!this.worker) await this.spawnWorker();
    await this.ready;
    if (!this.worker) throw new Error('Pyodide worker is no longer available');
    return this.worker;
  }

  /** Fail every in-flight request (worker died or was interrupted). */
  private rejectAllPending(err: Error): void {
    for (const [, pending] of this.pending) pending.reject(err);
    this.pending.clear();
  }

  private async answerCapability(
    id: number,
    kind: 'invoke' | 'listTools' | 'artifact',
    payload: unknown,
  ): Promise<void> {
    try {
      let value: unknown;
      if (kind === 'invoke') {
        const request = (payload ?? {}) as {
          id?: string;
          params?: Record<string, unknown>;
          options?: { signal?: AbortSignal; timeout?: number };
        };
        value = await invokeCapability(request.id ?? '', request.params ?? {}, request.options ?? {});
      } else if (kind === 'listTools') {
        value = listCapabilities();
      } else {
        value = artifactHandle(String(payload ?? ''));
      }
      this.worker?.postMessage({ type: 'capability-result', id, ok: true, value });
    } catch (err) {
      this.worker?.postMessage({
        type: 'capability-result',
        id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private handleEvent(event: WorkerEvent): void {
    switch (event.type) {
      case 'capability-request': {
        // Python's `studio.invoke` runs on the host capability table; only
        // the symbolic result crosses back into the interpreter.
        void this.answerCapability(event.id, event.kind, event.payload);
        break;
      }
      case 'stdout':
        this.onStdout?.(event.text);
        break;
      case 'stderr':
        this.onStderr?.(event.text);
        break;
      case 'plot':
        this.onPlot?.(event.payload);
        break;
      case 'notify':
        this.onNotify?.(event.kind, event.message);
        break;
      case 'result': {
        const pending = this.pending.get(event.id);
        if (pending) {
          this.pending.delete(event.id);
          pending.resolve({
            ok: event.ok,
            variables: event.variables,
            files: event.files,
            binaryFiles: event.binaryFiles,
            error: event.error,
            durationMs: event.durationMs,
          });
        }
        break;
      }
      case 'repl-result': {
        const pending = this.pending.get(event.id);
        if (pending) {
          this.pending.delete(event.id);
          pending.resolve({ ok: event.ok, text: event.text, error: event.error });
        }
        break;
      }
      case 'mount-result': {
        const pending = this.pending.get(event.id);
        if (pending) {
          this.pending.delete(event.id);
          pending.resolve({ ok: event.ok, error: event.error });
        }
        break;
      }
      case 'load-packages-result': {
        const pending = this.pending.get(event.id);
        if (pending) {
          this.pending.delete(event.id);
          pending.resolve({ ok: event.ok, loaded: event.loaded, error: event.error });
        }
        break;
      }
      case 'list-packages-result': {
        const pending = this.pending.get(event.id);
        if (pending) {
          this.pending.delete(event.id);
          pending.resolve({ ok: event.ok, packages: event.packages, error: event.error });
        }
        break;
      }
      case 'reset-result': {
        const pending = this.pending.get(event.id);
        if (pending) {
          this.pending.delete(event.id);
          pending.resolve({ ok: event.ok, error: event.error });
        }
        break;
      }
      case 'collect-result': {
        const pending = this.pending.get(event.id);
        if (pending) {
          this.pending.delete(event.id);
          pending.resolve({
            ok: event.ok,
            files: event.files,
            binaryFiles: event.binaryFiles,
            error: event.error,
          });
        }
        break;
      }
      case 'ready':
        break;
    }
  }

  private request<
    T extends
      | PyodideRunResult
      | PyodideReplResult
      | MountResult
      | LoadPackagesResult
      | ListPackagesResult
      | CollectResult
      | { ok: boolean; error?: string },
  >(
    message:
      | RunMessage
      | ReplMessage
      | MountMessage
      | LoadPackagesMessage
      | ListPackagesMessage
      | ResetMessage
      | CollectMessage,
    /** Deadline in ms; `null` disables it (long-running user code). */
    timeoutMs: number | null = PyodideClient.RPC_TIMEOUT_MS,
  ): Promise<T> {
    const id = this.nextId++;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const promise = new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: ((value: Parameters<Pending['resolve']>[0]) => {
          clearTimer();
          resolve(value as T);
        }) as Pending['resolve'],
        reject: (err: Error) => {
          clearTimer();
          reject(err);
        },
      });
      if (timeoutMs !== null) {
        timer = setTimeout(() => {
          const p = this.pending.get(id);
          if (!p) return;
          this.pending.delete(id);
          p.reject(
            new Error(
              `Pyodide worker did not answer "${message.type}" within ${timeoutMs / 1000}s`,
            ),
          );
        }, timeoutMs);
      }
    });
    void this.ensureWorker().then(
      (worker) => {
        try {
          worker.postMessage({ ...message, id });
        } catch (err) {
          // A message that cannot be structured-cloned must reject, not strand
          // the caller on a promise that never settles.
          const p = this.pending.get(id);
          if (p) {
            this.pending.delete(id);
            p.reject(new Error(`failed to send message to Pyodide worker: ${String(err)}`));
          }
        }
      },
      // Boot failure used to vanish here: the rejection was swallowed and the
      // caller awaited a reply from a worker that never came up.
      (err: unknown) => {
        const p = this.pending.get(id);
        if (p) {
          this.pending.delete(id);
          p.reject(err instanceof Error ? err : new Error(String(err)));
        }
      },
    );
    return promise;
  }

  /** Run a full program; returns the post-run variable snapshot. */
  runPython(
    code: string,
    files: Record<string, string>,
    params: Record<string, unknown> = {},
  ): Promise<PyodideRunResult> {
    const msg: RunMessage = { type: 'run', code, files, params };
    // No deadline: a long simulation is a legitimate run, not a hang.
    return this.request<PyodideRunResult>(msg, null);
  }

  /** Evaluate one REPL line (expression or statement). */
  repl(code: string, preloadSource?: string): Promise<PyodideReplResult> {
    const msg: ReplMessage = { type: 'repl', code, preloadSource };
    // The terminal runs whole scripts through the REPL — no deadline either.
    return this.request<PyodideReplResult>(msg, null);
  }

  /**
   * Materialise the workspace files in the interpreter WITHOUT running any
   * user code — the terminal browses the project tree (`ls`, `cd data`) and
   * runs scripts from it, so /workspace must exist even before the first
   * 运行.
   */
  mountWorkspace(
    files: Record<string, string>,
    dataFiles?: Record<string, string>,
  ): Promise<MountResult> {
    return this.request<MountResult>(
      { type: 'mount', files, dataFiles },
      PyodideClient.FILE_RPC_TIMEOUT_MS,
    );
  }

  /** Install extra Pyodide packages into the live interpreter. */
  installPackages(packages: string[]): Promise<LoadPackagesResult> {
    return this.request<LoadPackagesResult>(
      { type: 'load-packages', packages },
      PyodideClient.PACKAGE_RPC_TIMEOUT_MS,
    );
  }

  /** Query the packages the live interpreter currently has loaded. */
  listPackages(): Promise<ListPackagesResult> {
    return this.request<ListPackagesResult>({ type: 'list-packages' });
  }

  /**
   * Drop the interpreter's user namespace and workspace tree.
   *
   * The interpreter is session-wide, so the variables of one project stayed
   * visible in the next. The host calls this when the project changes.
   */
  resetNamespace(): Promise<boolean> {
    return this.request<{ ok: boolean }>({ type: 'reset' }).then(
      (r) => r.ok,
      () => false,
    );
  }

  /**
   * Files the interpreter created or changed since the last mount/run.
   * The terminal writes them back into the project.
   */
  collectWorkspaceFiles(): Promise<CollectResult> {
    return this.request<CollectResult>({ type: 'collect' }, PyodideClient.FILE_RPC_TIMEOUT_MS);
  }

  /** Hard-stop the current run by terminating + discarding the worker. */
  interrupt(): void {
    if (this.bootTimer !== null) {
      clearTimeout(this.bootTimer);
      this.bootTimer = null;
    }
    const worker = this.worker;
    this.worker = null;
    this.ready = null;
    if (worker) worker.terminate();
    this.rejectAllPending(new Error('interrupted'));
  }

  /** Tear down the worker (used when code mode unmounts). */
  dispose(): void {
    this.interrupt();
  }
}
