// ==========================================================================
// Ergalics Studio — Python package registry (vendored set + pinned list)
//
// Pure state: which Pyodide packages the app vendors (scripts/copy-pyodide.mjs
// downloads their wheels into public/pyodide, so installing them needs no
// network), and which packages the user pinned for auto-install at interpreter
// boot (persisted in localStorage — the interpreter itself is session-scoped,
// so without this a terminal `pip install` evaporated on every refresh).
//
// Two install channels:
//   - `vendored`: offline wheels loaded with `pyodide.loadPackage(name)`.
//   - `pypi`: any PyPI package spec installed with `micropip.install(spec)`.
//     Pyodide can only run pure-Python wheels or officially built WASM wheels;
//     specs with native C extensions fail with a clear ImportError/install error.
//
// Keep this module free of runtime imports (code-runtime, stores): the boot
// path imports it, and the unit tests run it in plain jsdom.
// ==========================================================================

/** Packages vendored into the same-origin /pyodide bundle (offline-installable). */
export const VENDORED_PYTHON_PACKAGES = [
  'numpy',
  'scipy',
  'pandas',
  'matplotlib',
  'sympy',
] as const;

const VENDORED_SET = new Set<string>(VENDORED_PYTHON_PACKAGES);
const PINNED_KEY = 'ergalics:python:pinned-packages';

type PackagesListener = () => void;
const listeners = new Set<PackagesListener>();

/** Subscribe to pinned-package changes made from any surface (terminal, settings, boot). */
export function subscribePinnedPythonPackages(listener: PackagesListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyPinnedChanged(): void {
  for (const listener of listeners) listener();
}

export type PythonPackageSource = 'vendored' | 'pypi';

export interface PinnedPythonPackage {
  /** PEP 503 normalized name (lower-case, runs of -_. collapsed to -). */
  name: string;
  /** Install spec passed to micropip (e.g. `tabulate==0.9.0`). */
  spec: string;
  source: PythonPackageSource;
  /** Installed version observed at install time — recorded in repro locks. */
  version?: string;
}

export interface ParsedPackageSpec {
  name: string;
  spec: string;
  source: PythonPackageSource;
}

/** PEP 503 name normalization. */
export function normalizePackageName(name: string): string {
  return name.trim().toLowerCase().replace(/[-_.]+/g, '-');
}

const NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const VERSION_CLAUSE_RE = /^(?:==|>=|<=|~=|!=|>|<)\s*[A-Za-z0-9][A-Za-z0-9._*+!-]*$/;
const FORBIDDEN_RE = /[;@/\\|&$`\r\n\t]/;

/**
 * Parse one `pip install` argument into a safe package spec.
 *
 * Accepts a bare PEP 508 name or a name with comma-separated version clauses
 * (`tabulate>=0.9,<1`). Rejects URLs, local paths, extras, environment
 * markers and flags so no arbitrary index or local file can be injected into
 * micropip's Python call.
 */
export function parsePackageSpec(raw: string): ParsedPackageSpec | null {
  const input = raw.trim();
  if (!input || FORBIDDEN_RE.test(input) || input.includes(' ')) return null;
  const match = /^([A-Za-z0-9][A-Za-z0-9._-]*)(.*)$/.exec(input);
  if (!match) return null;
  const rawName = match[1] ?? '';
  const rest = match[2] ?? '';
  if (!NAME_RE.test(rawName)) return null;
  if (rest) {
    const clauses = rest.split(',');
    if (!clauses.every((c) => VERSION_CLAUSE_RE.test(c))) return null;
  }
  const name = normalizePackageName(rawName);
  // Vendored wheels ship at a version pinned by Pyodide; a version constraint
  // must go through micropip so it is actually honoured (or fails honestly).
  const source: PythonPackageSource = VENDORED_SET.has(name) && !rest ? 'vendored' : 'pypi';
  return { name, spec: rest ? `${rawName}${rest}` : rawName, source };
}

function readPinned(): PinnedPythonPackage[] {
  try {
    const raw = localStorage.getItem(PINNED_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: PinnedPythonPackage[] = [];
    for (const item of parsed) {
      if (typeof item === 'string') {
        // Migrate the pre-PyPI string[] format.
        const spec = parsePackageSpec(item);
        if (spec) result.push({ name: spec.name, spec: spec.spec, source: spec.source });
      } else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const spec = typeof rec.spec === 'string' ? parsePackageSpec(rec.spec) : null;
        if (!spec) continue;
        result.push({
          ...spec,
          version: typeof rec.version === 'string' ? rec.version : undefined,
        });
      }
    }
    return [...new Map(result.map((p) => [p.name, p])).values()];
  } catch {
    return [];
  }
}

function writePinned(entries: PinnedPythonPackage[]): void {
  try {
    localStorage.setItem(PINNED_KEY, JSON.stringify(entries));
    notifyPinnedChanged();
  } catch {
    /* storage unavailable — pinning silently degrades to session-only */
  }
}

/** Packages the user pinned for auto-install at every interpreter boot. */
export function getPinnedPythonPackageEntries(): PinnedPythonPackage[] {
  return readPinned();
}

/** Package names pinned for boot-time auto-install. */
export function getPinnedPythonPackages(): string[] {
  return readPinned().map((p) => p.name);
}

/**
 * Upsert parsed specs into the pinned list and return all entries.
 * `versions` maps normalized package names to the version observed after install.
 */
export function upsertPinnedPythonPackages(
  specs: readonly ParsedPackageSpec[],
  versions: Record<string, string> = {},
): PinnedPythonPackage[] {
  const current = new Map(readPinned().map((p) => [p.name, p]));
  for (const spec of specs) {
    const version = versions[spec.name] ?? current.get(spec.name)?.version;
    current.set(spec.name, { ...spec, version });
  }
  const next = [...current.values()];
  writePinned(next);
  return next;
}

/** Pin package names for boot-time auto-install; returns the updated names. */
export function addPinnedPythonPackages(
  names: readonly string[],
  versions: Record<string, string> = {},
): string[] {
  const specs = names.map(parsePackageSpec).filter((s): s is ParsedPackageSpec => s !== null);
  return upsertPinnedPythonPackages(specs, versions).map((p) => p.name);
}

/** Unpin a package (takes effect at the next interpreter restart). */
export function removePinnedPythonPackage(name: string): string[] {
  const target = normalizePackageName(name);
  const next = readPinned().filter((p) => p.name !== target);
  writePinned(next);
  return next.map((p) => p.name);
}

/** Which vendored packages are NOT yet pinned (install-picker options). */
export function unpinnedVendoredPackages(): string[] {
  const pinned = new Set(readPinned().map((p) => p.name));
  return VENDORED_PYTHON_PACKAGES.filter((p) => !pinned.has(p));
}
