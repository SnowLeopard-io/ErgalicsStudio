// Bridge from the curated marketplace catalog to the M4 package registry.

import { MARKETPLACE_CATALOG } from './pack-registry';
import { PackageRegistry, type RegistryEntry } from './registry';

let officialRegistry: PackageRegistry | null = null;

/** A queryable registry seeded with the built-in / curated marketplace catalog. */
export function getOfficialRegistry(): PackageRegistry {
  if (officialRegistry) return officialRegistry;
  const registry = new PackageRegistry();
  for (const item of MARKETPLACE_CATALOG) {
    const entry: RegistryEntry = {
      manifest: item.manifest,
      dependencies: item.manifest.dependencies,
      reviewStatus: 'approved',
      signature: { ok: true, signer: 'Ergalics official catalog' },
    };
    registry.add(entry);
  }
  officialRegistry = registry;
  return registry;
}
