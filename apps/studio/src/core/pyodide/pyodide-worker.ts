// ==========================================================================
// Ergalics Studio — Pyodide code-mode worker
//
// A dedicated module worker that runs real CPython (via Pyodide) for code
// mode. It loads Pyodide from the jsdelivr CDN (Vite's worker.format 'es'
// forbids importScripts, so we dynamic-import pyodide.mjs at runtime), injects
// the `studio` module (STUDIO_PYTHON_SOURCE), and executes user code with
// stdout/stderr/plot/notify streamed back to the host over postMessage.
//
// The host terminates + respawns the worker to interrupt a run (no SAB), so
// no interrupt message exists here — a fresh worker means a fresh interpreter.
// ==========================================================================

import type { PyodideInterface } from 'pyodide';
import {
  nameSchemeFunction,
  parseDelimitedColumns,
  toPortableDelimitedTable,
  type DelimitedNameScheme,
} from '@/core/data/parseDelimited';
import { STUDIO_PYTHON_SOURCE } from './studio.py';
import { normalizePackageName, parsePackageSpec } from './python-packages';
import {
  PYODIDE_UNSUPPORTED_STDLIB,
  summarizePythonError,
  unsupportedStdlibError,
} from './pyodide-error';
import {
  chooseWheelMirror,
  isWheelResponse,
  resolveLockedClosure,
  type LockfilePackage,
  type PyodideLockfile,
} from './lockfile-wheels';
import {
  collectWorkspaceOutputs,
  mountWorkspace,
  snapshotWorkspace,
  WORKSPACE_ROOT,
  type WorkspaceFs,
  type WorkspaceSnapshot,
} from './workspace-files';
import {
  type CapabilityResultMessage,
  defaultPyodideIndexURL,
  PYODIDE_CDN_HOSTS,
  PYODIDE_LOAD_PACKAGES,
  pyodideFallbackIndexUrls,
  type CollectMessage,
  type ListPackagesMessage,
  type LoadPackagesMessage,
  type MountMessage,
  type NotifyKind,
  type PlotMessage,
  type PlotPayload,
  type ResetMessage,
  type RunMessage,
  type ReplMessage,
  type VariableSnapshot,
  type WorkerRequest,
} from './protocol';

let pyodide: PyodideInterface | null = null;
let ready = false;

/** In-flight bootstrap, so concurrent init/run/repl share one `loadPyodide`. */
let bootstrap: Promise<PyodideInterface> | null = null;
/**
 * The indexURL the interpreter was (or is being) booted from. Starts on the
 * same-origin /pyodide/ bundle so a `run`/`repl` racing ahead of `init` never
 * silently loads Pyodide from a public CDN (which fails without a proxy in
 * mainland China). `init` owns it thereafter.
 */
let activeIndexURL: string = defaultPyodideIndexURL();

// ---- host-facing side effects -------------------------------------------

function postPlot(payload: PlotPayload): void {
  const message: PlotMessage = { type: 'plot', payload };
  postMessage(message);
}

function postLog(text: string): void {
  postMessage({ type: 'stdout', text });
}

function postNotify(kind: NotifyKind, message: string): void {
  postMessage({ type: 'notify', kind, message });
}

// ---- capability RPC to the host (v2.8 R3.1) ------------------------------
// The worker owns no capability table; `studio.invoke` is dispatched to the
// host so Python, JavaScript and the panel share one implementation.

type CapabilityKind = 'invoke' | 'listTools' | 'artifact';

let capabilitySeq = 0;
const capabilityPending = new Map<number, {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}>();

function callCapability<T>(kind: CapabilityKind, payload: unknown): Promise<T> {
  const id = ++capabilitySeq;
  return new Promise<T>((resolve, reject) => {
    capabilityPending.set(id, {
      resolve: (value) => resolve(value as T),
      reject,
    });
    postMessage({ type: 'capability-request', id, kind, payload });
  });
}

function resolveCapability(msg: CapabilityResultMessage): void {
  const pending = capabilityPending.get(msg.id);
  if (!pending) return;
  capabilityPending.delete(msg.id);
  if (msg.ok) pending.resolve(msg.value);
  else pending.reject(new Error(msg.error ?? 'capability call failed'));
}

// ---- on-demand scientific packages --------------------------------------
//
// pandas / matplotlib / sympy / scipy wheels are vendored by
// scripts/copy-pyodide.mjs. Loading all of them at boot would add tens of MB
// to every cold start, so instead the worker inspects the code about to run
// and lets Pyodide fetch just the wheels those imports need. Everything still
// comes from the same-origin /pyodide bundle, so this works offline.

/** Vendored packages auto-loaded from `import` statements. */
const AUTO_LOAD_MODULES = new Set(['pandas', 'matplotlib', 'sympy', 'scipy']);
/** Packages already requested from loadPackagesFromImports in this worker. */
const autoLoadedModules = new Set<string>();

/** Top-level vendored modules imported by `code` (`import x`, `from x import y`). */
function detectAutoLoadImports(code: string): string[] {
  const found = new Set<string>();
  const re = /^[ \t]*(?:import|from)[ \t]+([^\n#]+)/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(code)) !== null) {
    const clauseList = match[1];
    if (!clauseList) continue;
    for (const clause of clauseList.split(',')) {
      const root = clause.trim().split(/[\s.]+/)[0];
      if (root && AUTO_LOAD_MODULES.has(root)) found.add(root);
    }
  }
  return [...found];
}

interface ImportLoader {
  loadPackagesFromImports?: (
    code: string,
    options?: {
      messageCallback?: (message: string) => void;
      errorCallback?: (message: string) => void;
    },
  ) => Promise<unknown>;
}

/**
 * Load the vendored wheels referenced by `code` before it executes.
 *
 * A failure must not abort the run: the `import` itself is the authoritative
 * error, and a missing optional wheel should surface as a normal ImportError
 * rather than a worker-level rejection.
 */
async function autoLoadFromImports(py: PyodideInterface, code: string | undefined): Promise<void> {
  if (!code) return;
  const pending = detectAutoLoadImports(code).filter((name) => !autoLoadedModules.has(name));
  if (pending.length === 0) return;
  const loader = (py as unknown as ImportLoader).loadPackagesFromImports;
  if (!loader) return;
  postLog(`[python] loading ${pending.join(', ')} …\n`);
  try {
    await loader.call(py, code, {
      // Wheel progress is noise in the user's output; only warnings surface.
      messageCallback: () => {},
      errorCallback: (message: string) => postLog(`[python] ${message}\n`),
    });
    for (const name of pending) autoLoadedModules.add(name);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    postLog(`[python] automatic package load failed: ${message}\n`);
  }
}

// ---- interpreter bootstrap ----------------------------------------------

function ensurePyodide(indexURL: string): Promise<PyodideInterface> {
  if (pyodide && ready) return Promise.resolve(pyodide);
  // Memoize the *pending* load too: without this, an `init` and a `run` racing
  // each other started two `loadPyodide` calls and downloaded the WASM twice.
  if (bootstrap) return bootstrap;
  activeIndexURL = indexURL;
  const load = (async () => {
    // Dynamic import of an absolute URL: Vite leaves it untouched (@vite-ignore).
    const mod = (await import(/* @vite-ignore */ `${indexURL}pyodide.mjs`)) as {
      loadPyodide: (opts: { indexURL: string }) => Promise<PyodideInterface>;
    };
    const instance = await mod.loadPyodide({ indexURL });
    pyodide = instance;
    return instance;
  })();
  bootstrap = load;
  // A rejected bootstrap must not be cached, or every later attempt replays the
  // same failure without ever retrying the (transient) network load.
  void load.catch(() => {
    if (bootstrap === load) bootstrap = null;
  });
  return load;
}

/**
 * Forget a half-initialised interpreter so a second bootstrap can start from
 * a different origin (local bundle → public CDN fallback).
 */
let lockfileCache: { indexURL: string; lock: PyodideLockfile } | null = null;
let localWheelCache: Map<string, boolean> | null = null;

function resetBootstrap(): void {
  pyodide = null;
  bootstrap = null;
  ready = false;
  activeIndexURL = defaultPyodideIndexURL();
  lockfileCache = null;
  localWheelCache = null;
}

/** Fetch the active runtime's pyodide-lock.json once (same-origin by default). */
async function loadPyodideLockfile(indexURL: string): Promise<PyodideLockfile> {
  if (lockfileCache?.indexURL === indexURL) return lockfileCache.lock;
  const res = await fetch(new URL('pyodide-lock.json', indexURL));
  if (!res.ok) throw new Error(`Cannot load pyodide-lock.json: HTTP ${res.status}`);
  const lock = (await res.json()) as PyodideLockfile;
  lockfileCache = { indexURL, lock };
  localWheelCache = null;
  return lock;
}

/** Whether a wheel file is already vendored at the active indexURL. */
async function isLocalWheelAvailable(fileName: string, indexURL: string): Promise<boolean> {
  if (!localWheelCache) localWheelCache = new Map();
  const cached = localWheelCache.get(fileName);
  if (cached !== undefined) return cached;
  let ok = false;
  try {
    const res = await fetch(new URL(fileName, indexURL), { method: 'HEAD' });
    ok = isWheelResponse(res);
  } catch {
    ok = false;
  }
  localWheelCache.set(fileName, ok);
  return ok;
}

/** Check a PEP 508 spec against the exact version pinned in pyodide-lock.json. */
function lockVersionMatches(py: PyodideInterface, spec: string, version: string): boolean {
  try {
    const code =
      `__import__('packaging.requirements', fromlist=['Requirement'])` +
      `.Requirement(${JSON.stringify(spec)}).specifier.contains(${JSON.stringify(version)}, prereleases=True)`;
    const result = py.runPython(code);
    return result === true || String(result) === 'True';
  } catch {
    return false;
  }
}

interface LockedInstallOutcome {
  loaded: string[];
  remaining: string[];
  errors: string[];
}

/**
 * Install Pyodide-official packages (including compiled C/C++/Rust WASM
 * wheels) from pyodide-lock.json. Vendored wheels load same-origin; missing
 * ones are fetched from the configured Pyodide mirrors as wheel URLs.
 */
async function installLockedPackages(
  py: PyodideInterface,
  specs: string[],
  lock: PyodideLockfile,
): Promise<LockedInstallOutcome> {
  const loaded: string[] = [];
  const remaining: string[] = [];
  const errors: string[] = [];
  const locked: string[] = [];

  for (const spec of specs) {
    const parsed = parsePackageSpec(spec);
    const entry = parsed ? lock.packages[parsed.name] : undefined;
    if (!parsed || !entry || !lockVersionMatches(py, spec, entry.version)) {
      remaining.push(spec);
    } else {
      locked.push(parsed.name);
    }
  }
  if (locked.length === 0) return { loaded, remaining, errors };

  try {
    const closure = resolveLockedClosure(lock, locked);
    const local: string[] = [];
    const missing: LockfilePackage[] = [];
    for (const pkg of closure) {
      if (await isLocalWheelAvailable(pkg.file_name, activeIndexURL)) local.push(pkg.name);
      else missing.push(pkg);
    }
    if (local.length > 0) await py.loadPackage(local);
    if (missing.length > 0) {
      const mirror = await chooseWheelMirror(missing.map((p) => p.file_name));
      if (!mirror) {
        errors.push(
          `Cannot download ${missing.length} Pyodide wheel(s) from ${PYODIDE_CDN_HOSTS.join(', ')} — network unavailable`,
        );
      } else {
        await py.loadPackage('micropip');
        const urls = missing.map((p) => `${mirror.root}${p.file_name}`);
        await py.runPythonAsync(`import micropip as _mp\nawait _mp.install(${JSON.stringify(urls)})`);
      }
    }
    if (errors.length === 0) loaded.push(...locked);
  } catch (err) {
    errors.push(summarizePythonError(err instanceof Error ? err.message : String(err)));
  }
  return { loaded, remaining, errors };
}

/** Boot the interpreter: load packages, register the bridge, inject `studio`. */
async function init(indexURL: string, loadPackages: string[]): Promise<void> {
  if (bootstrap && activeIndexURL !== indexURL) {
    // A run/repl got here first and started booting from the default URL; make
    // the mismatch visible instead of silently ignoring the configured one.
    postNotify('warning', `Pyodide already loading from ${activeIndexURL}; ignoring indexURL ${indexURL}`);
  }
  let py = await ensurePyodide(indexURL);
  try {
    await py.loadPackage(loadPackages);
  } catch (err) {
    // A fresh checkout vendors Pyodide at dev-start; a blocked mirror can leave
    // the local bundle without its numpy wheel. Try the CDN mirrors in order so
    // users without a proxy still get a working runtime when one is reachable,
    // and an aggregated error naming every failed origin when none is.
    const isLocal = typeof location !== 'undefined' && indexURL.startsWith(location.origin);
    if (!isLocal) throw err;
    const localErr = err instanceof Error ? err.message : String(err);
    const mirrors = pyodideFallbackIndexUrls();
    postNotify(
      'warning',
      `Local Pyodide wheels are incomplete (${localErr}); trying ${mirrors.length} CDN mirrors …`,
    );
    const failures = [`local: ${localErr}`];
    let booted: PyodideInterface | null = null;
    for (const mirror of mirrors) {
      resetBootstrap();
      try {
        const candidate = await ensurePyodide(mirror);
        await candidate.loadPackage(loadPackages);
        booted = candidate;
        break;
      } catch (mirrorErr) {
        failures.push(`${new URL(mirror).host}: ${mirrorErr instanceof Error ? mirrorErr.message : String(mirrorErr)}`);
      }
    }
    if (!booted) {
      throw new Error(`Local Pyodide wheels are incomplete and all CDN mirrors failed:\n${failures.join('\n')}`);
    }
    py = booted;
  }

  // JS side of `studio_bridge`: Python's studio.plot / studio.print /
  // studio.notify call into these functions; each posts a message to the host.
  // `parseDelimited` is the one bridge call that returns data: the Python
  // `studio` module delegates all CSV parsing to the canonical TS parser so
  // Notebook, workbench and editor API cannot drift apart.
  py.registerJsModule('studio_bridge', {
    // String args convert cleanly to JS; a Python dict would arrive as a
    // JsProxy that structured-clone (postMessage) cannot serialize.
    plot: (pluginId: string, text: string) => postPlot({ pluginId, text }),
    log: postLog,
    notify: postNotify,
    parseDelimited: (text: string, nameScheme: string) => {
      const scheme: DelimitedNameScheme = nameScheme === 'xyz' ? 'xyz' : 'default';
      return py.toPy(
        toPortableDelimitedTable(parseDelimitedColumns(text, nameSchemeFunction(scheme))),
      );
    },
    // v2.8: Python invokes the same host capability table as JS cells.
    invoke: (id: string, params: Record<string, unknown>, options: Record<string, unknown>) =>
      callCapability('invoke', { id, params, options }),
    listTools: () => callCapability('listTools', {}),
    artifact: (ref: string) => callCapability('artifact', ref),
  });

  // Pyodide's `batched` mode calls back once per line WITHOUT the trailing
  // newline — two consecutive print() calls would render glued together
  // ("42['t','x']"). Restore the newline at the boundary; internal log calls
  // go through postLog directly and already carry their own '\n'.
  py.setStdout({ batched: (text: string) => postLog(`${text}\n`) });
  py.setStderr({ batched: (text: string) => postMessage({ type: 'stderr', text: `${text}\n` }) });

  await py.runPythonAsync(STUDIO_PYTHON_SOURCE);
  ready = true;
  postMessage({ type: 'ready', version: 'pyodide' });
}

// ---- workspace staging ----------------------------------------------------
//
// Every runtime text file is mounted under /workspace (its workspace-relative
// path preserved), which gives Python real cross-folder imports:
//
//   data/raw.csv        → /workspace/data/raw.csv
//   lib/stats.py        → /workspace/lib/stats.py   (importable: `import stats`)
//
// The interpreter runs with /workspace as its cwd, so open("out/report.csv",
// "w") lands in the project tree as well. Mount/snapshot/diff live in
// ./workspace-files (pure + unit-testable); only the Python-side preparation
// stays here.

function workspaceFs(py: PyodideInterface): WorkspaceFs {
  const fs = py.FS as unknown as {
    mkdirTree(path: string): void;
    writeFile(path: string, data: string, opts?: { encoding?: 'utf8' }): void;
    readdir(path: string): string[];
    readFile(path: string, opts?: { encoding: 'utf8' }): string;
    readFile(path: string, opts: { encoding: 'binary' }): Uint8Array;
    stat(path: string): { mode: number; size: number };
    isDir(mode: number): boolean;
  };
  return {
    mkdirTree: (path) => fs.mkdirTree(path),
    writeFile: (path, data, opts) => fs.writeFile(path, data, opts),
    readdir: (path) => fs.readdir(path),
    readFile: (path, opts) => fs.readFile(path, opts),
    readFileBinary: (path) => fs.readFile(path, { encoding: 'binary' }),
    stat: (path) => fs.stat(path),
    isDir: (mode) => fs.isDir(mode),
  };
}

/** Make /workspace importable and clear cached modules from previous runs. */
function prepareWorkspaceRuntime(py: PyodideInterface): void {
  py.runPython(`
import os as _os, sys as _sys, importlib as _il
_os.makedirs('/workspace', exist_ok=True)
_os.chdir('/workspace')
for _root, _dirs, _files in _os.walk('/workspace'):
    _dirs[:] = [d for d in _dirs if d != '__pycache__']
    if _root not in _sys.path:
        _sys.path.insert(0, _root)
for _name, _mod in list(_sys.modules.items()):
    _file = getattr(_mod, '__file__', None)
    if isinstance(_file, str) and _file.startswith('/workspace/'):
        del _sys.modules[_name]
_il.invalidate_caches()
`);
}

/**
 * Lighter variant for the mount path: make sure /workspace exists and is the
 * cwd, but keep the imported modules of the session. A mount only adds files
 * to the tree — dropping the user's imports would be a side effect nobody
 * asked for.
 */
function ensureWorkspaceRoot(py: PyodideInterface): void {
  py.runPython(`
import os as _os
_os.makedirs('/workspace', exist_ok=True)
_os.chdir('/workspace')
`);
}

// ---- run / repl ----------------------------------------------------------

/**
 * Snapshot of the workspace as it was right after the last mount/run. The
 * collect message diffs against it, so only files the program actually
 * created or modified are handed back to the host.
 */
let workspaceBaseline: WorkspaceSnapshot | null = null;

function snapshotVariables(
  py: PyodideInterface,
  only?: string[],
): Record<string, VariableSnapshot> {
  const snapshot = py.runPython(
    only ? `_snapshot_variables(${JSON.stringify(only)})` : '_snapshot_variables()',
  ) as {
    toJs: (opts: { dict_converter: (entries: [string, VariableSnapshot][]) => Record<string, VariableSnapshot> }) => Record<
      string,
      VariableSnapshot
    >;
  };
  return snapshot.toJs({ dict_converter: (entries) => Object.fromEntries(entries) });
}

/**
 * Identity map of the interpreter's public globals (name → id of its value).
 *
 * The interpreter is shared by the whole session, so a program leaves its
 * variables behind. Comparing the map before and after a run tells us which
 * names THAT run defined — the variables panel then shows the current
 * program's results instead of an ever-growing pile of earlier ones.
 */
function globalIds(py: PyodideInterface): Record<string, number> {
  try {
    const snapshot = py.runPython('_global_ids()') as {
      toJs: (opts: { dict_converter: (entries: [string, number][]) => Record<string, number> }) => Record<string, number>;
    };
    return snapshot.toJs({ dict_converter: (entries) => Object.fromEntries(entries) });
  } catch {
    return {};
  }
}

/** Names that appeared or whose value was replaced by the run. */
function changedNames(before: Record<string, number>, after: Record<string, number>): string[] {
  const changed: string[] = [];
  for (const [name, id] of Object.entries(after)) {
    if (before[name] !== id) changed.push(name);
  }
  return changed;
}

/**
 * Clear the workspace tree before mounting a fresh one.
 *
 * A run mounts the "runtime file set", which also folds in the bundled
 * example catalogue and basename aliases. Those leftovers would otherwise
 * keep showing up in the terminal's `ls`, so the mount starts from an empty
 * /workspace and rebuilds exactly the project tree.
 */
function resetWorkspaceTree(py: PyodideInterface): void {
  py.runPython(`
import os as _os, shutil as _shutil
_shutil.rmtree('/workspace', ignore_errors=True)
_os.makedirs('/workspace', exist_ok=True)
`);
}

/**
 * Remember the interpreter's working directory across a workspace reset.
 *
 * prepareWorkspaceRuntime() chdir's to /workspace so that relative outputs
 * land in the project root. That also threw away the terminal's `cd`, which
 * read as "the command did not work". The directory is restored afterwards
 * whenever it still exists, so `cd data` then 运行 keeps the user in data/.
 */
function rememberCwd(py: PyodideInterface): string {
  try {
    return String(py.runPython("__import__('os').getcwd()") ?? '');
  } catch {
    return '';
  }
}

function restoreCwd(py: PyodideInterface, cwd: string): void {
  if (!cwd || cwd === WORKSPACE_ROOT) return;
  // Only a directory INSIDE the workspace may be restored. Before the first
  // mount the interpreter sits in Pyodide's home (/home/pyodide) — restoring
  // that would break the "cwd is /workspace" invariant the runtime relies on
  // (relative outputs would land outside the project).
  if (!cwd.startsWith(`${WORKSPACE_ROOT}/`)) return;
  // The paths go into Python source: they MUST be quoted (a bare /workspace
  // is a syntax error, not a path).
  const literal = JSON.stringify(cwd);
  const rootLiteral = JSON.stringify(WORKSPACE_ROOT);
  py.runPython(
    `import os as _os\nif _os.path.isdir(${literal}):\n    _os.chdir(${literal})\nelse:\n    _os.chdir(${rootLiteral})`,
  );
}

async function handleRun(msg: RunMessage): Promise<void> {
  const started = performance.now();
  try {
    // Inside the try: a failed bootstrap (CDN blocked, offline) must still
    // report back, otherwise the host waits forever for a result.
    const py = await ensurePyodide(activeIndexURL);
    // Ship data files + params into the interpreter before running so the
    // synchronous studio.load() resolves without an async host round-trip.
    // toPy converts the JS objects into real Python dicts — a raw JsProxy
    // cannot be used as a container (`path not in _FILES` would raise
    // "argument of type 'JsProxy' is not a container or iterable").
    py.globals.set('_FILES', py.toPy(msg.files));
    py.globals.set('_PARAMS', py.toPy(msg.params));
    const fs = workspaceFs(py);
    // The interpreter is session-wide: /workspace still holds the PREVIOUS
    // project's tree. `mountWorkspace` only writes, so a file that the
    // current project does not have stayed readable — a run in project B
    // could still open project A's data. Reset the tree first so the
    // interpreter always mirrors exactly the current project.
    const cwd = rememberCwd(py);
    resetWorkspaceTree(py);
    mountWorkspace(fs, msg.files);
    // Baseline BEFORE the run: everything mounted reads back exactly as it
    // will after the run, so only files the program actually created or
    // modified survive the diff.
    const baseline = snapshotWorkspace(fs);
    workspaceBaseline = baseline;
    prepareWorkspaceRuntime(py);
    restoreCwd(py, cwd);
    await autoLoadFromImports(py, msg.code);
    // Snapshot the namespace BEFORE the run: only the names the program
    // defines (or replaces) belong to its result. Everything an earlier
    // program left behind is filtered out — the variables panel used to grow
    // with every run and mixed unrelated programs together.
    // A program starts from a clean slate: the previous run's variables are
    // gone, so the results never mix with an unrelated earlier program.
    // The cleanup happens BEFORE the baseline snapshot — a name the run
    // redefines then counts as "defined by this run" even when Python hands
    // out the same cached object (small ints are interned, so `x = 5` twice
    // yields the same id()).
    clearPreviousRun(py);
    const before = globalIds(py);
    await py.runPythonAsync(msg.code);
    const after = globalIds(py);
    // The bootstrap names are never "the program's variables" — the module
    // object `studio` is even rebound by every `import studio`.
    const defined = changedNames(before, after).filter((name) => !protectedGlobals.has(name));
    // Remember what THIS run defined so the next one can clear it again.
    previousRunVars = {};
    for (const name of defined) {
      const id = after[name];
      if (id !== undefined) previousRunVars[name] = id;
    }
    const variables = snapshotVariables(py, defined);
    const outputs = collectWorkspaceOutputs(fs, baseline);
    postMessage({
      type: 'result',
      id: msg.id,
      ok: true,
      variables,
      files: outputs.files,
      binaryFiles: outputs.binaryFiles,
      durationMs: performance.now() - started,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    postMessage({
      type: 'result',
      id: msg.id,
      ok: false,
      variables: {},
      error: message,
      durationMs: performance.now() - started,
    });
  }
}

async function handleRepl(msg: ReplMessage): Promise<void> {
  try {
    // See handleRun: bootstrap failures must surface as a repl result too.
    const py = await ensurePyodide(activeIndexURL);
    // Terminal script runs wrap the file in runpy, so the file's imports are
    // invisible to the wrapper — scan the script source as well.
    await autoLoadFromImports(py, msg.preloadSource);
    await autoLoadFromImports(py, msg.code);
    py.globals.set('_REPL_CODE', msg.code);
    const text = String(py.runPython('_repl(_REPL_CODE)') ?? '');
    postMessage({ type: 'repl-result', id: msg.id, ok: true, text });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    postMessage({ type: 'repl-result', id: msg.id, ok: false, text: '', error: message });
  }
}

/**
 * The variables the previous RUN introduced into the interpreter's global
 * namespace, mapped to the id() of the value it produced.
 *
 * The interpreter is shared by the whole session (the terminal, the notebook
 * and the editor all use it), so a program leaves its variables behind and
 * the next run would report them as its own — the variables panel grew with
 * every run and mixed unrelated programs together. The previous run's
 * variables are therefore dropped before the next one starts, so every run
 * begins from a clean slate.
 */
let previousRunVars: Record<string, number> = {};

/**
 * Names the studio bootstrap owns (`studio`, `DataTable`, the helper modules
 * it imports). They are never cleaned: user code does `import studio`, which
 * REBINDS the global `studio` to the module object — deleting it afterwards
 * would break programs that use `studio.load(...)` without importing again.
 * They are also never reported as the program's own variables.
 */
const protectedGlobals = new Set<string>([
  'studio',
  'DataTable',
  're',
  'studio_bridge',
]);

/**
 * The names the studio bootstrap owns. Everything else in the interpreter's
 * global namespace belongs to user code and is dropped when the project
 * changes (see handleReset).
 */
const BOOTSTRAP_GLOBALS: readonly string[] = [...protectedGlobals];

/**
 * Delete the previous run's variables.
 *
 * Only names the previous program created are removed, and only when they
 * still hold the value that program produced: a name the user re-assigned in
 * the terminal REPL afterwards is left alone — the REPL is an interactive
 * session whose state the user expects to survive.
 */
function clearPreviousRun(py: PyodideInterface): void {
  const entries = Object.entries(previousRunVars).filter(([name]) => !protectedGlobals.has(name));
  previousRunVars = {};
  if (entries.length === 0) return;
  try {
    py.runPython(`
import json as _json
_wanted = _json.loads(${JSON.stringify(JSON.stringify(entries))})
_ids = {name: id(value) for name, value in globals().items()}
for _name, _id in _wanted:
    if _ids.get(_name) == _id:
        globals().pop(_name, None)
`);
  } catch {
    /* a failed cleanup must not abort the run */
  }
}

/**
 * Drop the interpreter's USER namespace and its workspace tree.
 *
 * The interpreter is session-wide, so a variable the terminal REPL defined
 * in project A stayed visible in project B — a stray name could silently
 * carry one project's data into another. Only the bootstrap names survive
 * (the `studio` module and its helpers).
 */
async function handleReset(msg: ResetMessage): Promise<void> {
  try {
    const py = await ensurePyodide(activeIndexURL);
    const keep = JSON.stringify([...BOOTSTRAP_GLOBALS]);
    py.runPython(`
import json as _json
_keep = set(_json.loads(${JSON.stringify(keep)}))
for _name in list(globals()):
    if _name.startswith('_') or _name in _keep:
        continue
    del globals()[_name]
`);
    // The tree belongs to the project too — drop it as well.
    resetWorkspaceTree(py);
    previousRunVars = {};
    postMessage({ type: 'reset-result', id: msg.id ?? 0, ok: true });
  } catch (err) {
    postMessage({
      type: 'reset-result',
      id: msg.id ?? 0,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Materialise the workspace in the interpreter without running user code.
 * The terminal needs the project tree to exist in /workspace before the user
 * ever presses 运行 (browsing with ls/cd, running a script with python).
 */
async function handleMount(msg: MountMessage): Promise<void> {
  try {
    const py = await ensurePyodide(activeIndexURL);
    const cwd = rememberCwd(py);
    const fs = workspaceFs(py);
    // The studio file registry: `studio.load('data/x.csv')` reads from it,
    // exactly like during a run. The FS tree itself stays project-only.
    py.globals.set('_FILES', py.toPy(msg.dataFiles ?? msg.files));
    // Start from an empty tree: a previous run may have left the bundled
    // example files and basename aliases behind.
    resetWorkspaceTree(py);
    mountWorkspace(fs, msg.files);
    ensureWorkspaceRoot(py);
    restoreCwd(py, cwd);
    workspaceBaseline = snapshotWorkspace(fs);
    postMessage({ type: 'mount-result', id: msg.id, ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    postMessage({ type: 'mount-result', id: msg.id, ok: false, error: message });
  }
}

/**
 * Hand the files the interpreter created or changed back to the host (the
 * terminal writes them into the project, like the editor's 运行 button).
 */
async function handleCollect(msg: CollectMessage): Promise<void> {
  try {
    const py = await ensurePyodide(activeIndexURL);
    const fs = workspaceFs(py);
    const outputs = workspaceBaseline
      ? collectWorkspaceOutputs(fs, workspaceBaseline)
      : { files: {}, binaryFiles: {} };
    workspaceBaseline = snapshotWorkspace(fs);
    postMessage({
      type: 'collect-result',
      id: msg.id,
      ok: true,
      files: outputs.files,
      binaryFiles: outputs.binaryFiles,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    postMessage({ type: 'collect-result', id: msg.id, ok: false, files: {}, error: message });
  }
}

/**
 * Snapshot of every installed package (name → version).
 *
 * `pyodide.loadedPackages` only knows wheels loaded by `loadPackage`;
 * `micropip.install` writes into site-packages and is visible through
 * `importlib.metadata`. Merging both gives the settings panel and repro locks
 * a single authoritative package list.
 */
function collectInstalledVersions(py: PyodideInterface): Record<string, string> {
  const raw = (py as { loadedPackages?: Record<string, string> }).loadedPackages ?? {};
  const merged: Record<string, string> = {};
  for (const [name, version] of Object.entries(raw)) {
    merged[normalizePackageName(name)] = version;
  }
  try {
    const json = String(
      py.runPython(
        `import json as _json, re as _re\nfrom importlib import metadata as _md\n` +
          `_json.dumps({_re.sub(r'[-_.]+', '-', d.metadata['Name'].lower()): d.version ` +
          `for d in _md.distributions() if d.metadata.get('Name')})`,
      ) ?? '{}',
    );
    for (const [name, version] of Object.entries(JSON.parse(json) as Record<string, string>)) {
      merged[normalizePackageName(name)] = version;
    }
  } catch {
    /* importlib.metadata is best-effort; loadedPackages still covers Pyodide wheels */
  }
  return merged;
}

/** Install PyPI specs via the vendored micropip wheel. */
async function installWithMicropip(py: PyodideInterface, specs: string[]): Promise<string[]> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      'PyPI packages require a network connection — offline mode supports vendored wheels only',
    );
  }
  await py.loadPackage('micropip');
  // micropip 0.11.x returns None from install(); read the interpreter's
  // distribution metadata instead of iterating the return value.
  await py.runPythonAsync(
    `import micropip as _mp\nawait _mp.install(${JSON.stringify(specs)})`,
  );
  const installed = collectInstalledVersions(py);
  return specs
    .map((spec) => parsePackageSpec(spec)?.name)
    .filter((name): name is string => !!name && name in installed);
}

/**
 * Install packages into the live interpreter.
 *
 * Vendored names load from the same-origin /pyodide bundle (offline); any
 * other PEP 508 spec goes through micropip (PyPI, pure-Python / WASM wheels
 * only). Every surface — terminal, settings, boot restore — shares this route.
 */
async function handleLoadPackages(msg: LoadPackagesMessage): Promise<void> {
  const loaded: string[] = [];
  const errors: string[] = [];
  try {
    const py = await ensurePyodide(activeIndexURL);
    const vendored: string[] = [];
    const pypi: string[] = [];
    for (const raw of msg.packages) {
      const parsed = parsePackageSpec(raw);
      if (!parsed) {
        errors.push(`invalid package spec "${raw}"`);
        continue;
      }
      if (parsed.source === 'vendored') vendored.push(parsed.name);
      else if (PYODIDE_UNSUPPORTED_STDLIB.has(parsed.name)) {
        errors.push(unsupportedStdlibError(parsed.name));
      } else pypi.push(parsed.spec);
    }
    for (const name of vendored) {
      try {
        await py.loadPackage(name);
        loaded.push(name);
      } catch (err) {
        errors.push(`${name}: ${summarizePythonError(err instanceof Error ? err.message : String(err))}`);
      }
    }
    if (pypi.length > 0) {
      // All 357 Pyodide-official packages (including compiled WASM wheels) go
      // through lockfile resolution first; anything else is a pure-Python PyPI
      // wheel installed by micropip.
      let remaining = pypi;
      try {
        const lock = await loadPyodideLockfile(activeIndexURL);
        const outcome = await installLockedPackages(py, pypi, lock);
        loaded.push(...outcome.loaded);
        errors.push(...outcome.errors);
        remaining = outcome.remaining;
      } catch {
        // Lockfile unavailable (e.g. custom indexURL) — still allow PyPI wheels.
      }
      if (remaining.length > 0) {
        try {
          const installed = await installWithMicropip(py, remaining);
          for (const name of installed) loaded.push(normalizePackageName(name));
        } catch (err) {
          errors.push(summarizePythonError(err instanceof Error ? err.message : String(err)));
        }
      }
    }
    postMessage({
      type: 'load-packages-result',
      id: msg.id,
      ok: errors.length === 0,
      loaded,
      versions: collectInstalledVersions(py),
      error: errors.length > 0 ? errors.join('; ') : undefined,
    });
  } catch (err) {
    const message = summarizePythonError(err instanceof Error ? err.message : String(err));
    postMessage({ type: 'load-packages-result', id: msg.id, ok: false, loaded, error: message });
  }
}

/** Report the packages the interpreter currently has (name → version). */
async function handleListPackages(msg: ListPackagesMessage): Promise<void> {
  try {
    const py = await ensurePyodide(activeIndexURL);
    postMessage({
      type: 'list-packages-result',
      id: msg.id,
      ok: true,
      packages: collectInstalledVersions(py),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    postMessage({ type: 'list-packages-result', id: msg.id, ok: false, packages: {}, error: message });
  }
}

// ---- message routing -----------------------------------------------------
self.addEventListener('message', (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'capability-result') {
    resolveCapability(msg);
  } else if (msg.type === 'init') {
    // A bare `void` here turned any bootstrap failure into a silent unhandled
    // rejection — the host then sat on "starting Python" until its 60s boot
    // timeout. Post an explicit init-failed so the host fails fast, drops the
    // dead worker and rejects every queued request.
    init(msg.indexURL ?? defaultPyodideIndexURL(), msg.loadPackages ?? PYODIDE_LOAD_PACKAGES).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      postNotify('error', `Pyodide failed to start: ${message}`);
      postMessage({ type: 'init-failed', error: message });
    });
  } else if (msg.type === 'run') {
    void handleRun(msg);
  } else if (msg.type === 'repl') {
    void handleRepl(msg);
  } else if (msg.type === 'mount') {
    void handleMount(msg);
  } else if (msg.type === 'load-packages') {
    void handleLoadPackages(msg);
  } else if (msg.type === 'list-packages') {
    void handleListPackages(msg);
  } else if (msg.type === 'reset') {
    void handleReset(msg);
  } else if (msg.type === 'collect') {
    void handleCollect(msg);
  }
});
