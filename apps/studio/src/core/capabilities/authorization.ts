// ==========================================================================
// Capability authorization (v2.8 R3.3)
//
// Mutating capabilities require an explicit, per-project grant. The grant is
// recorded locally (not in project state) and is exported alongside a
// supplement so a reviewer can see which side effects a run was allowed to
// perform.
// ==========================================================================

import { capabilityRegistry } from './registry';

const STORAGE_KEY = 'ergalics:capability-grants';

export interface CapabilityGrant {
  capabilityId: string;
  projectId: string;
  grantedAt: string;
}

function readAll(): CapabilityGrant[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is CapabilityGrant =>
      Boolean(entry && typeof entry === 'object'
        && typeof (entry as CapabilityGrant).capabilityId === 'string'
        && typeof (entry as CapabilityGrant).projectId === 'string'));
  } catch {
    return [];
  }
}

function writeAll(grants: CapabilityGrant[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(grants));
  } catch {
    /* storage unavailable: the session keeps the in-memory answer only */
  }
}

export class CapabilityAuthorizationError extends Error {
  constructor(public readonly capabilityId: string) {
    super(`capability "${capabilityId}" requires authorization before first use`);
    this.name = 'CapabilityAuthorizationError';
  }
}

/** Current project id: "no-project" grants never leak into an open project. */
let projectIdProvider: () => string | undefined = () => undefined;

/** Wired by projectStore once the store exists; avoids a module-init cycle. */
export function setProjectIdProvider(provider: () => string | undefined): void {
  projectIdProvider = provider;
}

export function activeProjectId(): string {
  return projectIdProvider() ?? 'no-project';
}

export function isAuthorized(capabilityId: string, projectId = activeProjectId()): boolean {
  return readAll().some((g) => g.capabilityId === capabilityId && g.projectId === projectId);
}

export function grantCapability(capabilityId: string, projectId = activeProjectId()): void {
  const grants = readAll().filter((g) => !(g.capabilityId === capabilityId && g.projectId === projectId));
  grants.push({ capabilityId, projectId, grantedAt: new Date().toISOString() });
  writeAll(grants);
}

export function revokeCapability(capabilityId: string, projectId = activeProjectId()): void {
  writeAll(readAll().filter((g) => !(g.capabilityId === capabilityId && g.projectId === projectId)));
}

/** Grants for the current project, suitable for a supplement manifest. */
export function authorizationSnapshot(projectId = activeProjectId()): CapabilityGrant[] {
  return readAll().filter((g) => g.projectId === projectId);
}

/** Guard used by `studio.invoke` before a mutating capability runs. */
export function assertAuthorized(capabilityId: string, projectId = activeProjectId()): void {
  const descriptor = capabilityRegistry.get(capabilityId);
  if (descriptor?.invoke?.effect === 'mutate' && !isAuthorized(capabilityId, projectId)) {
    throw new CapabilityAuthorizationError(capabilityId);
  }
}
