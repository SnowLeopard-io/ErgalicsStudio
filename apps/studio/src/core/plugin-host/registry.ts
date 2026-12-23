// ==========================================================================
// Ergalics Studio — plugin package registry & semver resolution (M4)
//
// Pure, host-independent data layer for a queryable package catalog with
// semantic version ranges, dependency resolution and conflict detection.
// Built-in entries and `.cspkg` submissions share the same shape so the
// marketplace UI can query one source of truth.
// ==========================================================================

import type { PluginManifest, ResearchTier } from '@ergalics/plugin-sdk/types';

export interface Semver {
  major: number;
  minor: number;
  patch: number;
  prerelease?: string;
}

export interface RegistryEntry {
  manifest: PluginManifest;
  /** Dependency package id → semver range. */
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  reviewStatus?: 'approved' | 'pending' | 'rejected';
  signature?: { ok: boolean; fingerprint?: string; signer?: string };
  publishedAt?: number;
  /** Raw signed `.cspkg` bytes, when the package is installable from registry. */
  packageBytes?: ArrayBuffer;
}

export interface DependencyConflict {
  kind: 'missing' | 'range' | 'cycle' | 'peer' | 'invalid-version';
  packageId: string;
  requiredRange?: string;
  foundVersion?: string;
  detail: string;
}

export interface Resolution {
  ok: boolean;
  resolved: Map<string, RegistryEntry>;
  conflicts: DependencyConflict[];
}

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseSemver(version: string): Semver | null {
  const m = SEMVER_RE.exec(version.trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    ...(m[4] ? { prerelease: m[4] } : {}),
  };
}

/** Standard semver precedence (prerelease sorts below its release). */
export function compareSemver(a: string, b: string): number {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) return a.localeCompare(b);
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (x[key] !== y[key]) return x[key] - y[key];
  }
  if (x.prerelease === y.prerelease) return 0;
  if (!x.prerelease) return 1;
  if (!y.prerelease) return -1;
  const xp = x.prerelease.split('.');
  const yp = y.prerelease.split('.');
  for (let i = 0; i < Math.max(xp.length, yp.length); i += 1) {
    const xu = xp[i];
    const yu = yp[i];
    if (xu === undefined) return -1;
    if (yu === undefined) return 1;
    if (xu === yu) continue;
    const xn = Number(xu);
    const yn = Number(yu);
    if (Number.isFinite(xn) && Number.isFinite(yn)) return xn - yn;
    if (Number.isFinite(xn)) return -1;
    if (Number.isFinite(yn)) return 1;
    return xu.localeCompare(yu);
  }
  return 0;
}

function matchesComparator(version: Semver, token: string): boolean {
  const m = /^(>=|<=|>|<|=|\^|~)?\s*(.+)$/.exec(token.trim());
  if (!m) return false;
  const op = m[1] ?? '=';
  const raw = m[2]!;
  if (raw === '*' || raw === 'x' || raw === 'X') return true;
  const target = parseSemver(raw);
  if (!target) return false;
  const cmp = compareSemver(
    `${version.major}.${version.minor}.${version.patch}`,
    `${target.major}.${target.minor}.${target.patch}`,
  );
  switch (op) {
    case '>': return cmp > 0;
    case '>=': return cmp >= 0;
    case '<': return cmp < 0;
    case '<=': return cmp <= 0;
    case '=': return cmp === 0;
    case '^': {
      if (cmp < 0) return false;
      if (target.major > 0) return version.major === target.major;
      if (target.minor > 0) return version.major === 0 && version.minor === target.minor;
      return version.major === 0 && version.minor === 0 && version.patch === target.patch;
    }
    case '~': {
      if (cmp < 0) return false;
      return version.major === target.major && version.minor === target.minor;
    }
    default: return false;
  }
}

/** Supports comma/space-separated comparators, `^`, `~`, `x` wildcards and `*`. */
export function satisfiesRange(version: string, range: string): boolean {
  const v = parseSemver(version);
  if (!v) return false;
  const normalized = range.trim().replace(/,/g, ' ');
  if (!normalized || normalized === '*') return true;
  const tokens = normalized.split(/\s+/).filter(Boolean);
  // Handle `1.x` / `1.2.x` shorthand when no operator is present.
  const expanded = tokens.map((token) => {
    if (/^\d+\.[xX]$/.test(token)) return `>=${token.split('.')[0]}.0.0 <${Number(token.split('.')[0]) + 1}.0.0`;
    if (/^\d+\.\d+\.[xX]$/.test(token)) {
      const [maj, min] = token.split('.');
      return `>=${maj}.${min}.0 <${maj}.${Number(min) + 1}.0`;
    }
    return token;
  }).join(' ');
  const comparators = expanded.split(/\s+/).filter(Boolean);
  return comparators.every((token) => matchesComparator(v, token));
}

export interface RegistryQuery {
  id?: string;
  category?: string;
  tier?: ResearchTier;
  search?: string;
  /** Include pending/rejected entries; defaults to approved + unreviewed built-ins. */
  includeUnreviewed?: boolean;
}

export class PackageRegistry {
  private readonly byId = new Map<string, RegistryEntry[]>();

  add(entry: RegistryEntry): void {
    const id = entry.manifest.id;
    const versions = this.byId.get(id) ?? [];
    const idx = versions.findIndex((v) => v.manifest.version === entry.manifest.version);
    if (idx >= 0) versions[idx] = entry;
    else versions.push(entry);
    versions.sort((a, b) => compareSemver(b.manifest.version, a.manifest.version));
    this.byId.set(id, versions);
  }

  remove(id: string, version?: string): boolean {
    if (!version) return this.byId.delete(id);
    const versions = this.byId.get(id);
    if (!versions) return false;
    const next = versions.filter((v) => v.manifest.version !== version);
    if (next.length) this.byId.set(id, next);
    else this.byId.delete(id);
    return next.length !== versions.length;
  }

  versions(id: string): string[] {
    return (this.byId.get(id) ?? []).map((e) => e.manifest.version);
  }

  latest(id: string): RegistryEntry | undefined {
    const list = this.byId.get(id);
    if (!list?.length) return undefined;
    return list.find((e) => e.reviewStatus !== 'rejected' && e.reviewStatus !== 'pending');
  }

  resolve(id: string, range = '*'): RegistryEntry | undefined {
    return (this.byId.get(id) ?? []).find(
      (e) => e.reviewStatus !== 'rejected' && satisfiesRange(e.manifest.version, range),
    );
  }

  query(filter: RegistryQuery = {}): RegistryEntry[] {
    const out: RegistryEntry[] = [];
    const needle = filter.search?.trim().toLowerCase();
    for (const versions of this.byId.values()) {
      const entry = filter.id
        ? this.resolve(filter.id, '*')
        : filter.includeUnreviewed
          ? versions.find((e) => e.reviewStatus !== 'rejected')
          : versions.find((e) => e.reviewStatus !== 'rejected' && e.reviewStatus !== 'pending');
      if (!entry) continue;
      if (entry.reviewStatus === 'rejected') continue;
      if (entry.reviewStatus === 'pending' && !filter.includeUnreviewed) continue;
      if (filter.category && entry.manifest.category !== filter.category) continue;
      if (filter.tier && entry.manifest.research?.tier !== filter.tier) continue;
      if (needle) {
        const hay = `${entry.manifest.id} ${entry.manifest.name} ${entry.manifest.description}`.toLowerCase();
        if (!hay.includes(needle)) continue;
      }
      out.push(entry);
    }
    return out.sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
  }

  get size(): number {
    return this.byId.size;
  }
}

/** Resolve a root entry's transitive dependencies, detecting cycles and conflicts. */
export function resolveDependencies(root: RegistryEntry, registry: PackageRegistry): Resolution {
  const resolved = new Map<string, RegistryEntry>();
  const conflicts: DependencyConflict[] = [];
  const constraints = new Map<string, Array<{ range: string; from: string; peer: boolean }>>();
  const visiting = new Set<string>();

  function visit(entry: RegistryEntry, path: string[]): void {
    const id = entry.manifest.id;
    if (visiting.has(id)) {
      conflicts.push({
        kind: 'cycle',
        packageId: id,
        detail: `dependency cycle: ${[...path, id].join(' → ')}`,
      });
      return;
    }
    if (!parseSemver(entry.manifest.version)) {
      conflicts.push({
        kind: 'invalid-version',
        packageId: id,
        foundVersion: entry.manifest.version,
        detail: `invalid semver "${entry.manifest.version}"`,
      });
    }
    resolved.set(id, entry);
    visiting.add(id);
    const deps = {
      ...entry.peerDependencies,
      ...(entry.dependencies ?? entry.manifest.dependencies),
    };
    for (const [depId, range] of Object.entries(deps)) {
      const isPeer = !entry.dependencies?.[depId];
      const list = constraints.get(depId) ?? [];
      list.push({ range, from: id, peer: isPeer });
      constraints.set(depId, list);
      const candidate = registry.resolve(depId, range);
      if (!candidate) {
        const exists = registry.versions(depId).length > 0;
        conflicts.push({
          kind: exists ? 'range' : 'missing',
          packageId: depId,
          requiredRange: range,
          foundVersion: registry.latest(depId)?.manifest.version,
          detail: exists
            ? `${id} requires ${depId}@${range}; available: ${registry.versions(depId).join(', ')}`
            : `${id} requires missing package ${depId}@${range}`,
        });
        continue;
      }
      visit(candidate, [...path, id]);
    }
    visiting.delete(id);
  }

  visit(root, []);

  for (const [id, list] of constraints) {
    const entry = resolved.get(id);
    if (!entry) continue;
    for (const c of list) {
      if (!satisfiesRange(entry.manifest.version, c.range)) {
        conflicts.push({
          kind: c.peer ? 'peer' : 'range',
          packageId: id,
          requiredRange: c.range,
          foundVersion: entry.manifest.version,
          detail: `${c.from} requires ${id}@${c.range}, resolved to ${entry.manifest.version}`,
        });
      }
    }
  }

  return { ok: conflicts.length === 0, resolved, conflicts };
}

export interface UpdateInfo {
  id: string;
  installedVersion: string;
  latestVersion: string;
  entry: RegistryEntry;
}

/** Compare installed versions against the registry's latest approved release. */
export function checkUpdates(
  installed: Array<{ id: string; version: string }>,
  registry: PackageRegistry,
): UpdateInfo[] {
  const out: UpdateInfo[] = [];
  for (const item of installed) {
    const latest = registry.latest(item.id);
    if (!latest || latest.reviewStatus === 'rejected') continue;
    if (compareSemver(latest.manifest.version, item.version) > 0) {
      out.push({
        id: item.id,
        installedVersion: item.version,
        latestVersion: latest.manifest.version,
        entry: latest,
      });
    }
  }
  return out;
}
