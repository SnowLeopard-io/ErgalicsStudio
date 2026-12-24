// ==========================================================================
// CAS worker — a dedicated Pyodide interpreter that loads sympy on demand.
// Kept separate from the code-mode interpreter so a runaway simplification
// can be aborted by terminating this worker without killing the user's REPL.
// ==========================================================================

import type { PyodideInterface } from 'pyodide';
import { defaultPyodideIndexURL, pyodideFallbackIndexUrls } from '../pyodide/protocol';
import { PY_CAS_SOURCE } from './python';
import type {
  CasEvent,
  CasRequest,
  CasResult,
  CasWorkerRequest,
} from './types';

let pyodide: PyodideInterface | null = null;
let boot: Promise<PyodideInterface> | null = null;
let indexURL = defaultPyodideIndexURL();
let sympy: Promise<void> | null = null;

function post(event: CasEvent): void {
  postMessage(event);
}

async function bootFrom(url: string): Promise<PyodideInterface> {
  const mod = await import(/* @vite-ignore */ `${url}pyodide.mjs`);
  const instance = await mod.loadPyodide({ indexURL: url });
  pyodide = instance;
  indexURL = url;
  return instance;
}

/**
 * Boot from the same-origin bundle first; only if its sympy wheel is missing
 * try the CDN mirrors in order so users without a proxy are not stuck on a
 * single blocked jsdelivr domain.
 */
async function ensurePyodide(): Promise<PyodideInterface> {
  if (pyodide) return pyodide;
  if (!boot) {
    boot = (async () => {
      const local = await bootFrom(indexURL);
      try {
        await local.loadPackage('sympy');
        return local;
      } catch (localErr) {
        const failures = [`local: ${localErr instanceof Error ? localErr.message : String(localErr)}`];
        for (const mirror of pyodideFallbackIndexUrls()) {
          try {
            const candidate = await bootFrom(mirror);
            await candidate.loadPackage('sympy');
            return candidate;
          } catch (mirrorErr) {
            failures.push(`${new URL(mirror).host}: ${mirrorErr instanceof Error ? mirrorErr.message : String(mirrorErr)}`);
          }
        }
        throw new Error(`CAS Pyodide unavailable (local + all CDN mirrors failed):\n${failures.join('\n')}`);
      }
    })();
    boot.catch(() => { boot = null; });
  }
  return boot;
}

/** Load sympy once per worker; every later CAS call reuses the same module. */
function ensureSympy(): Promise<void> {
  if (!sympy) {
    sympy = ensurePyodide().then(() => undefined).catch((err: unknown) => {
      sympy = null;
      throw err;
    });
  }
  return sympy;
}

async function run(req: CasRequest): Promise<CasResult> {
  const started = Date.now();
  const py = await ensurePyodide();
  await ensureSympy();
  py.globals.set('cas_request', JSON.stringify(req));
  py.globals.set('cas_source', PY_CAS_SOURCE);
  py.runPython('exec(cas_source)');
  // Round-trip through JSON: a Python dict would arrive as a JsProxy that
  // structured clone cannot safely carry across the worker boundary.
  py.runPython('cas_response_json = json.dumps(cas_run(json.loads(cas_request)))');
  const raw = py.globals.get('cas_response_json');
  const parsed = JSON.parse(String(raw)) as Record<string, unknown>;
  return {
    ok: true,
    expression: typeof parsed.expression === 'string' ? parsed.expression : '',
    latex: typeof parsed.latex === 'string' ? parsed.latex : '',
    solutions: Array.isArray(parsed.solutions) ? parsed.solutions.map(String) : undefined,
    durationMs: Date.now() - started,
  };
}

self.addEventListener('message', (ev: MessageEvent<CasWorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'cas-init') {
    if (typeof msg.indexURL === 'string' && msg.indexURL) indexURL = msg.indexURL;
    void ensurePyodide().then(
      () => post({ type: 'ready' }),
      (err: unknown) => post({ type: 'init-failed', error: String(err) }),
    );
    return;
  }
  const started = Date.now();
  if (msg.type === 'cas-warmup') {
    void ensureSympy().then(
      () => post({ type: 'ready', id: msg.id }),
      (err: unknown) => post({ type: 'cas-failed', id: msg.id, error: String(err) }),
    );
    return;
  }
  if (msg.type === 'cas-run') {
    void run(msg.request).then(
      (result) => post({ type: 'cas-result', id: msg.request.id, result }),
      (err: unknown) => post({
        type: 'cas-failed',
        id: msg.request.id,
        result: { ok: false, error: String(err), durationMs: Date.now() - started },
      }),
    );
  }
});
