// ==========================================================================
// Ergalics Studio — workspace / marketplace prompt packs (v2.6 R2.2)
//
// `.prompt-pack.json` lives in the project workspace next to `.agent-plan.json`.
// Packs are validated as pure data before they reach the model: a pack carrying
// a `code` / `script` / `tools` key is rejected outright, and marketplace packs
// must carry a valid Ed25519 signature over their canonical content.
// ==========================================================================

import { getVfs, type Vfs } from '@/core/vfs';
import { disciplineOf, getMarketplaceCatalog } from '@/core/plugin-host/pack-registry';
import {
  resolvePromptPacks,
  verifyPromptPack,
  type PromptPack,
  type PromptPackResolution,
} from './promptPacks';

export const PROMPT_PACK_PATH = '.prompt-pack.json';
const FORBIDDEN_KEYS = ['code', 'script', 'tools', 'execute', 'javascript', 'python', 'r'];

interface PromptPackFile {
  packs: PromptPack[];
}

function projectRoot(projectId: string): string {
  return `/ergalics-projects/${projectId}`;
}

/** Reject anything that would give a "prompt pack" execution capability. */
export function validatePromptPack(input: unknown): string[] {
  const issues: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return ['pack must be an object'];
  }
  const obj = input as Record<string, unknown>;
  for (const key of FORBIDDEN_KEYS) {
    if (key in obj) issues.push(`forbidden key: ${key}`);
  }
  if (typeof obj.id !== 'string' || !obj.id.trim()) issues.push('id must be a non-empty string');
  if (typeof obj.priority !== 'number' || !Number.isFinite(obj.priority)) issues.push('priority must be a number');
  for (const key of ['label', 'units', 'workflow', 'pitfalls'] as const) {
    if (!obj[key] || typeof obj[key] !== 'object') {
      issues.push(`${key} is required`);
      continue;
    }
    const value = obj[key] as Record<string, unknown> | unknown[];
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      if (!item || typeof item !== 'object') {
        issues.push(`${key} entries must be objects`);
        continue;
      }
      const text = item as Record<string, unknown>;
      if (typeof text.zh !== 'string' || typeof text.en !== 'string') {
        issues.push(`${key} entries need zh and en strings`);
      }
    }
  }
  return issues;
}

export async function loadUserPromptPacks(projectId: string, vfs: Vfs = getVfs()): Promise<PromptPack[]> {
  const root = projectRoot(projectId);
  if (!await vfs.exists(root, PROMPT_PACK_PATH)) return [];
  try {
    const parsed = JSON.parse(await vfs.readFile(root, PROMPT_PACK_PATH)) as PromptPackFile;
    if (!parsed || !Array.isArray(parsed.packs)) return [];
    return parsed.packs.filter((pack) => validatePromptPack(pack).length === 0);
  } catch {
    return [];
  }
}

export async function saveUserPromptPacks(
  packs: readonly PromptPack[],
  projectId: string,
  vfs: Vfs = getVfs(),
): Promise<void> {
  for (const pack of packs) {
    const issues = validatePromptPack(pack);
    if (issues.length > 0) throw new Error(`${pack.id}: ${issues.join('; ')}`);
  }
  await vfs.writeFile(
    projectRoot(projectId),
    PROMPT_PACK_PATH,
    `${JSON.stringify({ packs: [...packs] } satisfies PromptPackFile, null, 2)}\n`,
  );
}

/** Market catalog entries may carry an auditable `promptPack` declaration. */
export function marketplacePromptPacks(): { packs: PromptPack[]; rejected: string[] } {
  const packs: PromptPack[] = [];
  const rejected: string[] = [];
  for (const item of getMarketplaceCatalog()) {
    const declared = (item.manifest as unknown as { promptPack?: unknown }).promptPack;
    if (declared === undefined) continue;
    const issues = validatePromptPack(declared);
    if (issues.length > 0) {
      rejected.push(`${item.manifest.id}: ${issues.join('; ')}`);
      continue;
    }
    const pack: PromptPack = { ...(declared as PromptPack), source: 'market' };
    const verification = verifyPromptPack(pack);
    if (!verification.ok) {
      rejected.push(`${item.manifest.id}: signature ${verification.reason}`);
      continue;
    }
    packs.push(pack);
  }
  return { packs, rejected };
}

/**
 * Effective domain layer for the current turn: active plugin discipline +
 * workspace packs + verified market packs, resolved by priority.
 */
export async function resolveActivePacks(
  projectId: string | null | undefined,
  activePluginId: string | null | undefined,
  vfs?: Vfs,
): Promise<PromptPackResolution> {
  const disciplines = activePluginId ? [disciplineOf(activePluginId)] : [];
  const custom = projectId ? await loadUserPromptPacks(projectId, vfs) : [];
  const market = marketplacePromptPacks().packs;
  return resolvePromptPacks({ disciplines, custom, market });
}
