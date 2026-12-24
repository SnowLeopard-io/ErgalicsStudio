// ==========================================================================
// Ergalics Studio — Pyodide worker protocol (shared host ⇄ worker types)
//
// Messages the code-mode host and the Pyodide worker exchange. The host owns
// the worker lifecycle; the worker runs real CPython via Pyodide, mirrors the
// `studio` module (STUDIO_PYTHON_SOURCE) and streams side effects (stdout /
// stderr / plot / notify) back over postMessage (editor architecture §12).
// ==========================================================================

export const PYODIDE_VERSION = '314.0.8';

/**
 * Fallback Pyodide CDN mirrors, tried in order. The active runtime loads
 * Pyodide same-origin from public/pyodide (vendored by
 * scripts/copy-pyodide.mjs) — these are only used if the local bundle is
 * incomplete. fastly/gcore are usually reachable from mainland China when
 * the main jsdelivr domain is blocked.
 */
export const PYODIDE_CDN_HOSTS = [
  'fastly.jsdelivr.net',
  'gcore.jsdelivr.net',
  'cdn.jsdelivr.net',
] as const;

export const PYODIDE_INDEX_URL = `https://${PYODIDE_CDN_HOSTS[0]}/pyodide/v${PYODIDE_VERSION}/full/`;

/** All CDN roots to try when the vendored local wheels are incomplete. */
export function pyodideFallbackIndexUrls(): string[] {
  return PYODIDE_CDN_HOSTS.map(
    (host) => `https://${host}/pyodide/v${PYODIDE_VERSION}/full/`,
  );
}

/** Same-origin /pyodide/ root when running in a browser, else the CDN. */
export function defaultPyodideIndexURL(): string {
  return typeof location !== 'undefined'
    ? new URL('pyodide/', location.href).href
    : PYODIDE_INDEX_URL;
}

/** Python packages to preload once the interpreter starts. numpy is the
 *  engine behind the numeric transforms; scipy/matplotlib can be appended by
 *  callers that need them (loadPackages on the init message). */
export const PYODIDE_LOAD_PACKAGES = ['numpy'];

// ---- host → worker ----

export interface InitMessage {
  type: 'init';
  indexURL?: string;
  loadPackages?: string[];
}

export interface RunMessage {
  type: 'run';
  id?: number;
  code: string;
  files: Record<string, string>;
  params: Record<string, unknown>;
}

export interface ReplMessage {
  type: 'repl';
  id?: number;
  code: string;
  /**
   * Optional source of the script `code` is about to execute (terminal
   * `python script.py`). The wrapper uses runpy, so its imports live in the
   * file rather than in `code`; the worker scans this source to auto-load the
   * scientific packages it needs before the script starts.
   */
  preloadSource?: string;
}

/**
 * Materialise the workspace files in the interpreter WITHOUT running user
 * code. The terminal browses and runs project files (`ls`, `cd data`,
 * `python script.py`), so the tree must exist in the interpreter even when
 * the user has not pressed 运行 yet.
 */
export interface MountMessage {
  type: 'mount';
  id?: number;
  files: Record<string, string>;
  /** Optional: the studio file registry (project + bundled examples), so
   *  `studio.load(...)` resolves the same way it does during a run. */
  dataFiles?: Record<string, string>;
}

/**
 * Load extra packages into the running interpreter (terminal `pip install`,
 * settings panel, boot-time pinned restore).
 *
 * Each entry may be a vendored wheel name (offline `pyodide.loadPackage`) or a
 * PyPI spec such as `tabulate==0.9.0` (installed via `micropip.install`).
 * The worker owns the routing so every surface behaves identically.
 */
export interface LoadPackagesMessage {
  type: 'load-packages';
  id?: number;
  packages: string[];
}

/**
 * Query the packages the live interpreter currently has loaded
 * (`pyodide.loadedPackages`, name → version). The settings storage panel
 * renders this so the user can see what was pulled into the session.
 */
export interface ListPackagesMessage {
  type: 'list-packages';
  id?: number;
}

/**
 * Drop the interpreter's USER namespace (and its workspace tree).
 *
 * The interpreter is session-wide: variables the terminal REPL defined in
 * project A stayed visible in project B, so a stray name could silently
 * carry one project's data into another. The host sends this when the
 * project changes.
 */
export interface ResetMessage {
  type: 'reset';
  id?: number;
}

/** Result of a namespace reset. */
export interface ResetResultMessage {
  type: 'reset-result';
  id: number;
  ok: boolean;
  error?: string;
}

/**
 * Collect the files the interpreter created or changed since the last
 * mount/run. The terminal uses it to write a script's output back into the
 * project (same behaviour as the editor's 运行 button).
 */
export interface CollectMessage {
  type: 'collect';
  id?: number;
}

/** Host answer to a worker's capability RPC (v2.8 R3.1). */
export interface CapabilityResultMessage {
  type: 'capability-result';
  id: number;
  ok: boolean;
  value?: unknown;
  error?: string;
}

export type WorkerRequest =
  | InitMessage
  | RunMessage
  | ReplMessage
  | MountMessage
  | LoadPackagesMessage
  | ListPackagesMessage
  | ResetMessage
  | CollectMessage
  | CapabilityResultMessage;

/** Notification severity the Python studio.notify() may emit. */
export type NotifyKind = 'info' | 'success' | 'warning' | 'error';

// ---- worker → host ----

export interface ReadyMessage {
  type: 'ready';
  version: string;
}

export interface StdoutMessage {
  type: 'stdout';
  text: string;
}

export interface StderrMessage {
  type: 'stderr';
  text: string;
}

/** A fire-and-forget plot payload (pluginId + delimited text, mirroring the
 *  JS studio.plot → renderView bridge). */
export interface PlotPayload {
  pluginId: string;
  text: string;
}

export interface PlotMessage {
  type: 'plot';
  payload: PlotPayload;
}

export interface NotifyMessage {
  type: 'notify';
  kind: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

/** A single snapshot entry from `_snapshot_variables()`. */
export type VariableSnapshot =
  | {
      kind: 'table';
      name: string;
      columns: { name: string; data: number[] }[];
      length: number;
      provenance: string;
    }
  | { kind: 'scalar'; value: number | string | boolean };

export interface ResultMessage {
  type: 'result';
  id: number;
  ok: boolean;
  variables: Record<string, VariableSnapshot>;
  /** Workspace files the program created or changed (relative paths). */
  files?: Record<string, string>;
  /** Binary outputs (figures, PDFs, .npy …) as base64 by relative path. */
  binaryFiles?: Record<string, string>;
  error?: string;
  durationMs: number;
}

export interface ReplResultMessage {
  type: 'repl-result';
  id: number;
  ok: boolean;
  text: string;
  error?: string;
}

/** Result of a workspace-only mount (no user code executed). */
export interface MountResultMessage {
  type: 'mount-result';
  id: number;
  ok: boolean;
  error?: string;
}

/** Result of a package install (Pyodide loadPackage / micropip). */
export interface LoadPackagesResultMessage {
  type: 'load-packages-result';
  id: number;
  ok: boolean;
  loaded: string[];
  /** Observed name → version for installed packages (used in repro locks). */
  versions?: Record<string, string>;
  error?: string;
}

/** Snapshot of the interpreter's currently loaded packages (name → version). */
export interface ListPackagesResultMessage {
  type: 'list-packages-result';
  id: number;
  ok: boolean;
  packages: Record<string, string>;
  error?: string;
}

/** Files the interpreter created or changed since the last baseline. */
export interface CollectResultMessage {
  type: 'collect-result';
  id: number;
  ok: boolean;
  files: Record<string, string>;
  /** Binary outputs (figures, PDFs, .npy …) as base64 by relative path. */
  binaryFiles?: Record<string, string>;
  error?: string;
}

/**
 * Bootstrap failed (CDN unreachable, WASM compile error, package load
 * failure). The host treats this as fatal before `ready` instead of waiting
 * out the boot timeout, and fails every request queued on the dead worker.
 */
export interface InitFailedMessage {
  type: 'init-failed';
  error: string;
}

/** `studio.invoke` / `listTools` / `artifact` call from Python into the host. */
export interface CapabilityRequestMessage {
  type: 'capability-request';
  id: number;
  kind: 'invoke' | 'listTools' | 'artifact';
  payload: unknown;
}

export type WorkerEvent =
  | CapabilityRequestMessage
  | ReadyMessage
  | StdoutMessage
  | StderrMessage
  | PlotMessage
  | NotifyMessage
  | ResultMessage
  | ReplResultMessage
  | MountResultMessage
  | LoadPackagesResultMessage
  | ListPackagesResultMessage
  | ResetResultMessage
  | CollectResultMessage
  | InitFailedMessage;
