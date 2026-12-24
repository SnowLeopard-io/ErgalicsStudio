// ==========================================================================
// Pyodide lockfile wheel resolution (compiled WASM packages on demand).
//
// Pyodide publishes ~357 packages built for wasm32/emscripten — including
// compiled C/C++/Rust extensions such as scikit-learn, statsmodels, h5py,
// opencv-python, pyarrow, duckdb and zstandard. Those wheels are listed in
// pyodide-lock.json but only 17 are vendored into public/pyodide by default.
//
// When a user installs a lockfile package whose wheel is not vendored locally,
// we resolve its full transitive dependency closure from the lockfile and
// install the wheel URLs from the configured Pyodide mirrors. Normal Python
// runs stay 100% same-origin; mirrors are only touched on explicit install of
// a non-vendored package.
// ==========================================================================

import { PYODIDE_CDN_HOSTS, PYODIDE_VERSION } from './protocol';
import { normalizePackageName } from './python-packages';

export interface LockfilePackage {
  name: string;
  version: string;
  file_name: string;
  depends: string[];
}

export interface PyodideLockfile {
  packages: Record<string, LockfilePackage>;
}

/** Mirror roots for Pyodide wheels of the active runtime version, in order. */
export function pyodideWheelMirrorRoots(): string[] {
  return PYODIDE_CDN_HOSTS.map(
    (host) => `https://${host}/pyodide/v${PYODIDE_VERSION}/full/`,
  );
}

/**
 * Resolve the transitive closure of lockfile packages for the requested names.
 * `depends` entries are PEP 508 requirement strings; only their package names
 * are needed because the lockfile pins exact versions.
 */
export function resolveLockedClosure(
  lock: PyodideLockfile,
  names: readonly string[],
): LockfilePackage[] {
  const seen = new Set<string>();
  const result: LockfilePackage[] = [];
  const queue = names.map(normalizePackageName);

  while (queue.length > 0) {
    const name = queue.shift()!;
    if (seen.has(name)) continue;
    const entry = lock.packages[name];
    if (!entry) continue;
    seen.add(name);
    result.push({ ...entry, name });
    for (const dep of entry.depends ?? []) {
      const depName = normalizePackageName(dep.split(/[;<>=!~[\s@]/)[0] ?? '');
      if (depName && lock.packages[depName]) queue.push(depName);
    }
  }
  return result;
}

/** True when a HEAD/GET response looks like an actual wheel, not SPA index.html. */
export function isWheelResponse(response: { ok: boolean; headers: Headers }): boolean {
  if (!response.ok) return false;
  const type = response.headers.get('content-type') ?? '';
  return !type.includes('text/html');
}

/**
 * Pick the first mirror that serves the given wheel filenames. Returns the
 * mirror root (with trailing slash) or null if every mirror failed.
 */
export async function chooseWheelMirror(
  fileNames: readonly string[],
  roots: readonly string[] = pyodideWheelMirrorRoots(),
  fetchImpl: typeof fetch = fetch,
): Promise<{ root: string; errors: string[] } | null> {
  const probe = fileNames[0];
  if (!probe) return { root: roots[0] ?? '', errors: [] };
  const errors: string[] = [];
  for (const root of roots) {
    try {
      const res = await fetchImpl(`${root}${probe}`, { method: 'HEAD' });
      if (isWheelResponse(res)) return { root, errors };
      errors.push(`${new URL(root).host}: HTTP ${res.status}`);
    } catch (err) {
      errors.push(`${new URL(root).host}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return null;
}
