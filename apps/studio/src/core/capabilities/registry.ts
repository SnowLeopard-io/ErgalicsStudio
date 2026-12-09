// ==========================================================================
// Ergalics Studio — capability registry (v2.8 R1.1)
//
// A tiny synchronous table with immutable snapshots. Views are plain filters
// over the same descriptors, so a capability registered by a plugin shows up
// in the launcher, agent tool list and `studio.listTools()` without any
// second registration step.
// ==========================================================================

import {
  hasHandoff,
  hasInvoke,
  hasUi,
  type ArtifactKind,
  type CapabilityDescriptor,
  type InvokeCapability,
  type UiCapability,
} from './types';

export class CapabilityRegistry {
  private readonly descriptors = new Map<string, CapabilityDescriptor>();
  private readonly listeners = new Set<() => void>();
  private snapshot: CapabilityDescriptor[] = [];

  register(descriptor: CapabilityDescriptor): void {
    if (!descriptor.id) throw new Error('capability requires an id');
    const previous = this.descriptors.get(descriptor.id);
    if (previous && previous === descriptor) return;
    this.descriptors.set(descriptor.id, descriptor);
    this.invalidate();
  }

  registerAll(descriptors: readonly CapabilityDescriptor[]): void {
    for (const d of descriptors) this.register(d);
  }

  unregister(id: string): void {
    if (!this.descriptors.delete(id)) return;
    this.invalidate();
  }

  get(id: string): CapabilityDescriptor | undefined {
    return this.descriptors.get(id);
  }

  /** Immutable snapshot, safe to keep in a React `useSyncExternalStore`. */
  list(): readonly CapabilityDescriptor[] {
    return this.snapshot;
  }

  /** All capabilities whose id/name/icon match a query (command palette,
   *  completion providers and the agent share this ordering). */
  search(query: string): CapabilityDescriptor[] {
    const q = query.trim().toLowerCase();
    const all = this.snapshot;
    if (!q) return [...all];
    return all.filter((d) =>
      d.id.toLowerCase().includes(q)
      || d.name.toLowerCase().includes(q)
      || (d.titleKey ?? '').toLowerCase().includes(q),
    );
  }

  filterUi(): UiCapability[] {
    return this.snapshot.filter(hasUi);
  }

  filterInvoke(): InvokeCapability[] {
    return this.snapshot.filter(hasInvoke);
  }

  filterHandoff(kind?: ArtifactKind): CapabilityDescriptor[] {
    return this.snapshot.filter((d) =>
      hasHandoff(d)
      && (!kind
        || (d.handoff?.accepts?.includes(kind) ?? false)
        || (d.handoff?.emits?.includes(kind) ?? false)),
    );
  }

  /** Descriptor ids that can accept a given artifact kind. */
  targetsFor(kind: ArtifactKind): CapabilityDescriptor[] {
    return this.snapshot.filter((d) => !d.disabled && (d.handoff?.accepts?.includes(kind) ?? false));
  }

  /** Descriptor ids that emit a given artifact kind (send-to menu data). */
  sourcesFor(kind: ArtifactKind): CapabilityDescriptor[] {
    return this.snapshot.filter((d) => d.handoff?.emits?.includes(kind));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private invalidate(): void {
    this.snapshot = [...this.descriptors.values()];
    for (const listener of this.listeners) listener();
  }
}

/** Process-wide table; every facade reads from this single instance. */
export const capabilityRegistry = new CapabilityRegistry();
