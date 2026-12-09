// ==========================================================================
// Plugin → capability bridge (v2.8 R1.1)
//
// A plugin only needs to declare `accepts` / `emits` in its manifest. The
// bridge publishes those declarations as capability descriptors, which makes
// them discoverable by the handoff menu, lineage graph, completion and agent
// without any plugin-specific glue in the host.
// ==========================================================================

import { capabilityRegistry } from './registry';
import type { ArtifactKind, CapabilityDescriptor } from './types';

export interface PluginCapabilityInput {
  id: string;
  name: string;
  version?: string;
  icon?: string;
  accepts?: ArtifactKind[];
  emits?: ArtifactKind[];
  disabled?: boolean;
  invoke?: CapabilityDescriptor['invoke'];
  ui?: CapabilityDescriptor['ui'];
}

/** Turn manifest declarations into one shared-table descriptor. */
export function pluginCapability(input: PluginCapabilityInput): CapabilityDescriptor {
  const handoff = {
    ...(input.accepts?.length ? { accepts: [...input.accepts] } : {}),
    ...(input.emits?.length ? { emits: [...input.emits] } : {}),
  };
  return {
    id: input.id,
    name: input.name,
    titleKey: `plugin.${input.id}.title`,
    descriptionKey: `plugin.${input.id}.desc`,
    icon: input.icon as CapabilityDescriptor['icon'],
    source: 'plugin',
    ...(input.disabled ? { disabled: true } : {}),
    ...(Object.keys(handoff).length ? { handoff } : {}),
    ...(input.invoke ? { invoke: input.invoke } : {}),
    ...(input.ui ? { ui: input.ui } : {}),
  };
}

/** Publish (or refresh) plugin descriptors in the shared table. */
export function registerPluginCapabilities(plugins: readonly PluginCapabilityInput[]): void {
  capabilityRegistry.registerAll(plugins.map(pluginCapability));
}

/** Remove descriptors owned by plugins that were unloaded / uninstalled. */
export function unregisterPluginCapabilities(ids: readonly string[]): void {
  for (const id of ids) capabilityRegistry.unregister(id);
}

/** One-line schema summary rendered identically in every surface. */
export function capabilitySummary(desc: CapabilityDescriptor): string {
  const invoke = desc.invoke;
  if (!invoke) return desc.descriptionKey ?? desc.name;
  const required = invoke.params.required ?? [];
  const params = required.length ? required.join(', ') : 'none';
  return `${invoke.description ?? desc.name} (${params}) → ${invoke.effect}`;
}
