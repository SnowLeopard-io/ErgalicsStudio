// ==========================================================================
// Ergalics Studio — shared Python (Pyodide) runtime for code mode
//
// The interpreter used to be created on every CodeEditor mount and disposed
// on unmount, so switching work modes re-downloaded/re-initialised Pyodide
// each time. This module owns ONE client for the whole session: the worker
// survives mode switches, project switches and tab changes, and is only
// recreated when the user explicitly restarts it.
//
// stdout/stderr are fanned out to the surfaces that are currently mounted
// (code console now; the notebook store can subscribe too).
// ==========================================================================

import { useAppStore } from '@/stores/appStore';
import { usePluginStore, rerenderActivePlugin } from '@/stores/pluginStore';
import { useProjectStore } from '@/stores/projectStore';
import { collectProjectFiles, collectRuntimeFiles } from '@/core/dataFiles';
import { logger } from '@ergalics/plugin-sdk';
import { createCodeRuntime, type CodeRuntime } from './runtime';
import { getPinnedPythonPackageEntries } from './python-packages';
import {
  pythonRuntimeBegin,
  pythonRuntimeCancel,
  pythonRuntimeFail,
  pythonRuntimeReady,
  registerPythonRuntimeRetry,
} from './runtime-status';

export interface PythonOutputSink {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
}

const sinks = new Set<PythonOutputSink>();

/** Route interpreter output to a surface for as long as it is mounted. */
export function subscribePythonOutput(sink: PythonOutputSink): () => void {
  sinks.add(sink);
  return () => {
    sinks.delete(sink);
  };
}

let runtime: CodeRuntime | null = null;
let boot: Promise<boolean> | null = null;
/**
 * Monotonic boot generation. A boot's handlers must only touch the shared
 * state (`boot`, the runtime-status token) while their generation is still
 * current — a restart/cancel followed by an immediate re-boot used to let the
 * stale boot's rejection clear the NEW boot promise, stranding the panel in a
 * perpetual "loading" state.
 */
let bootSeq = 0;
let retryRegistered = false;

function createRuntime(): CodeRuntime {
  return createCodeRuntime({
    // Serve Pyodide same-origin from public/pyodide (vendored by the
    // copy-pyodide build step) instead of cdn.jsdelivr.net — far more
    // reliable from mainland China and cached by the app's own origin.
    indexURL: new URL('pyodide/', document.baseURI).href,
    activatePlugin: async (pluginId) => {
      const store = usePluginStore.getState();
      if (store.activeId !== pluginId) await store.activate(pluginId);
      else rerenderActivePlugin();
      return store.getActive();
    },
    onStdout: (text) => {
      for (const sink of sinks) sink.stdout?.(text);
    },
    onStderr: (text) => {
      for (const sink of sinks) sink.stderr?.(text);
    },
    onNotify: (kind, message) => useAppStore.getState().notify(kind, message),
  });
}

/** The session-wide interpreter handle. Does not boot it by itself. */
export function getPythonRuntime(): CodeRuntime {
  if (!runtime) runtime = createRuntime();
  if (!retryRegistered) {
    retryRegistered = true;
    registerPythonRuntimeRetry(() => {
      void warmPythonRuntime({ restart: true });
    });
  }
  return runtime;
}

export interface WarmOptions {
  /** Tear down the worker first — used by the retry button after a failure. */
  restart?: boolean;
  /**
   * Background preload: the runtime notice stays hidden for it. Ignored when
   * another (non-silent) boot is already in flight.
   */
  silent?: boolean;
}

/**
 * Drop the interpreter's user namespace and workspace tree.
 *
 * The interpreter is session-wide, so the variables of one project stayed
 * visible in the next: a name the terminal REPL defined in project A could
 * silently carry that data into project B. A project switch clears it.
 */
export async function resetPythonRuntime(): Promise<boolean> {
  if (!runtime) return true;
  try {
    return await runtime.resetNamespace();
  } catch {
    return false;
  }
}

/**
 * Packages the user installed via the settings panel (or terminal) survive a
 * refresh: the pinned list is re-installed from the service worker's cache
 * right after every successful boot. A failed pin must never fail the boot
 * itself (the next `import` surfaces a normal ImportError instead) — but the
 * boot is only reported ready AFTER the attempt, so a package list read by
 * the settings panel never misses wheels that are still loading.
 */
function installPinnedPackages(rt: CodeRuntime): Promise<void> {
  const pinned = getPinnedPythonPackageEntries()
    .filter((p) => !(p.source === 'vendored' && p.name === 'numpy'))
    .map((p) => p.spec);
  if (pinned.length === 0) return Promise.resolve();
  return rt.installPackages(pinned).then(
    (r) => {
      if (!r.ok) logger.warn('pyodide', 'pinned package install failed', { pinned, error: r.error });
    },
    (err: unknown) => logger.warn('pyodide', 'pinned package install threw', err),
  );
}

/**
 * Boot the interpreter once (idempotent) so later runs never pay the load
 * cost. Resolves true when the runtime is usable.
 */
export function warmPythonRuntime(opts: WarmOptions = {}): Promise<boolean> {
  if (opts.restart) {
    bootSeq += 1;
    boot = null;
    runtime?.dispose();
    runtime = null;
  }
  if (boot) return boot;
  const rt = getPythonRuntime();
  const token = pythonRuntimeBegin('code', { silent: opts.silent });
  const seq = ++bootSeq;
  /** False once a newer boot superseded this one (restart/cancel). */
  const current = () => seq === bootSeq;
  boot = rt.runPython('import studio', {}, {}).then(
    async (result) => {
      if (!current()) {
        // Cancelled: settle our own token, never the newer boot's.
        pythonRuntimeCancel(token);
        return false;
      }
      if (!result.ok) throw new Error(result.error || 'Python runtime failed to start');
      // Restore the user's pinned wheels before announcing "ready": the
      // settings panel reads the package list the moment the boot settles,
      // and a fire-and-forget install left it showing a partially loaded
      // interpreter (matplotlib/pandas arriving seconds later).
      await installPinnedPackages(rt);
      if (!current()) {
        pythonRuntimeCancel(token);
        return false;
      }
      pythonRuntimeReady(token);
      return true;
    },
    (err: unknown) => {
      if (!current()) {
        // A cancel/restart is not a runtime failure: drop the boot without
        // painting the red notice.
        pythonRuntimeCancel(token);
        return false;
      }
      pythonRuntimeFail(token, err);
      // Allow a later call to retry from scratch; the client already dropped
      // its dead worker, so the same handle can spawn a fresh one.
      boot = null;
      return false;
    },
  );
  return boot;
}

/**
 * Abort an in-flight boot (the package panel's 取消 button).
 *
 * Terminates the worker so a hung bootstrap cannot keep burning memory, and
 * forgets the boot promise so the next warm-up starts from a clean slate.
 * The aborted promise settles with `false`; the panel ignores it.
 */
export function abortPythonBoot(): void {
  if (!boot) return;
  // Bump the generation first: the interrupted boot's rejection handler must
  // not clear the promise of a boot the user starts right after cancelling.
  bootSeq += 1;
  boot = null;
  runtime?.interrupt();
}

/** True while the interpreter is booting (used for lazy UI hints). */
export function isPythonRuntimeWarm(): boolean {
  return boot !== null;
}

/**
 * Materialise the project tree in the interpreter (no user code runs).
 *
 * The workspace is normally staged by a run (prepareWorkspaceRuntime mounts
 * the files and resets the cwd to /workspace). The terminal needs the tree
 * to exist on its own: `ls`, `cd data` and `python script.py` must work
 * before the user ever presses 运行.
 *
 * The mount is keyed by the project + its file-version, so it re-runs when
 * the project changes (or was still loading when the terminal opened) and is
 * a no-op otherwise. `force` rebuilds the tree even when the key matches —
 * a run may have left the bundled example files in the interpreter.
 */
let mountedKey: string | null = null;

/**
 * The interpreter's namespace belongs to ONE project. Watch the project
 * store and clear the namespace whenever the project changes: the
 * interpreter is session-wide, so the variables the terminal REPL defined
 * in project A stayed visible in project B — a stray name could silently
 * carry one project's data into another.
 */
let runtimeProjectId: string | null = useProjectStore.getState().project?.id ?? null;
useProjectStore.subscribe((state) => {
  const id = state.project?.id ?? null;
  if (id === runtimeProjectId) return;
  runtimeProjectId = id;
  // The tree is re-mounted per project; the namespace is not.
  mountedKey = null;
  void resetPythonRuntime();
});

export async function mountWorkspaceFiles(force = false): Promise<boolean> {
  try {
    const ok = await warmPythonRuntime({ silent: true });
    if (!ok) return false;
    const project = useProjectStore.getState().project;
    const version = useAppStore.getState().fileOpsVersion;
    const key = `${project?.id ?? 'none'}:${version}`;
    if (!force && mountedKey === key) return true;
    const files = await collectProjectFiles();
    // The studio file registry additionally knows the bundled examples and
    // the basename aliases, so `studio.load('x.csv')` behaves exactly like
    // during a run — while /workspace itself stays the project tree.
    const dataFiles = await collectRuntimeFiles();
    const result = await getPythonRuntime().mountWorkspace(files, dataFiles);
    if (result.ok) mountedKey = key;
    return result.ok;
  } catch {
    // A failed mount must never surface as an unhandled rejection: the
    // terminal shows "workspace not ready" and retries on the next command.
    return false;
  }
}

/**
 * Install Pyodide wheels into the live interpreter (terminal `pip install`).
 * Pyodide ships the scientific stack as loadable wheels, so "installing" is
 * loading the package from the bundled /pyodide directory — offline, like
 * everything else in the browser build.
 */
export async function installPythonPackages(
  packages: string[],
): Promise<{ ok: boolean; loaded: string[]; versions?: Record<string, string>; error?: string }> {
  const ok = await warmPythonRuntime({ silent: true });
  if (!ok) return { ok: false, loaded: [], error: 'Python runtime is not available' };
  return getPythonRuntime().installPackages(packages);
}

/**
 * Snapshot of the packages the live interpreter currently has loaded
 * (name → version) for the settings storage panel. Boots the runtime
 * silently if needed.
 */
export async function listPythonPackages(): Promise<{
  ok: boolean;
  packages: Record<string, string>;
  error?: string;
}> {
  const ok = await warmPythonRuntime({ silent: true });
  if (!ok) return { ok: false, packages: {}, error: 'Python runtime is not available' };
  return getPythonRuntime().listPackages();
}

/**
 * Files the interpreter created or changed since the last mount/run. The
 * terminal writes them into the project, so a script run from the terminal
 * produces the same artefacts as the editor's 运行 button. `binaryFiles`
 * carries figures / PDFs / .npy dumps as base64.
 */
export async function collectWorkspaceOutputsFromRuntime(): Promise<{
  files: Record<string, string>;
  binaryFiles: Record<string, string>;
}> {
  try {
    const result = await getPythonRuntime().collectWorkspaceFiles();
    return result.ok
      ? { files: result.files, binaryFiles: result.binaryFiles ?? {} }
      : { files: {}, binaryFiles: {} };
  } catch {
    return { files: {}, binaryFiles: {} };
  }
}
