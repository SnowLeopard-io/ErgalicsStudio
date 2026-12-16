// ==========================================================================
// Research artifact store (host side of the SDK artifact bus)
//
// Plugins publish `ResearchArtifact`s through the SDK bridge; this module
// keeps them in the session and offers them to the handoff menu. The store
// is deliberately small and in-memory: artifacts are derived results, and the
// durable record of a result is the ResultRecord, not this cache.
//
// The module also registers the SDK host so plugins never import a store.
// ==========================================================================

import {
  getResearchArtifactHost,
  setResearchArtifactHost,
  type ResearchArtifact,
} from '@ergalics/plugin-sdk/bridges';

/** Newest first — the handoff menu offers the latest result of a tool. */
let artifacts: ResearchArtifact[] = [];
const listeners = new Set<() => void>();
let snapshot: ResearchArtifact[] = [];

function refresh(): void {
  snapshot = [...artifacts];
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* a broken subscriber must never take down a computation */
    }
  }
}

/** Publish an artifact; replaces an earlier one with the same id. */
export function publishResearchArtifact(artifact: ResearchArtifact): void {
  const index = artifacts.findIndex((a) => a.id === artifact.id);
  if (index >= 0) {
    artifacts = [...artifacts.slice(0, index), artifact, ...artifacts.slice(index + 1)];
  } else {
    artifacts = [artifact, ...artifacts];
  }
  // Keep the cache bounded: a long session must not grow without limit.
  if (artifacts.length > 200) artifacts = artifacts.slice(0, 200);
  refresh();
}

/** Every artifact published in this session. */
export function listResearchArtifacts(): ResearchArtifact[] {
  return snapshot;
}

/** The artifacts produced by one tool, newest first. */
export function artifactsFrom(producerId: string): ResearchArtifact[] {
  return snapshot.filter((a) => a.provenance.producerId === producerId);
}

/** The newest artifact of one tool for one kind. */
export function latestArtifact(
  producerId: string,
  kind?: ResearchArtifact['kind'],
): ResearchArtifact | undefined {
  return snapshot.find(
    (a) => a.provenance.producerId === producerId && (kind === undefined || a.kind === kind),
  );
}

/** Subscribe to artifact changes (for React surfaces). */
export function subscribeResearchArtifacts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Drop every cached artifact — used when the project changes. */
export function clearResearchArtifacts(): void {
  artifacts = [];
  refresh();
}

let registered = false;

/**
 * Register the SDK host bridge. Idempotent, so it can be called from both
 * the app boot path and isolated tests.
 */
export function registerResearchArtifactHost(): void {
  registered = true;
  setResearchArtifactHost({
    createArtifact: (artifact) => {
      publishResearchArtifact({ ...artifact, id: artifact.id ?? artifact.provenance.producerId });
      return artifact.id ?? artifact.provenance.producerId;
    },
    publishArtifact: publishResearchArtifact,
    listArtifacts: listResearchArtifacts,
  });
}

/** Remove the SDK host bridge (tests). */
export function unregisterResearchArtifactHost(): void {
  registered = false;
  setResearchArtifactHost(null);
}

/** True while the host bridge is registered. */
export function isResearchArtifactHostRegistered(): boolean {
  return registered;
}

/** The registered host, for diagnostics. */
export function researchArtifactHost(): ReturnType<typeof getResearchArtifactHost> {
  return getResearchArtifactHost();
}
