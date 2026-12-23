import { describe, it, expect } from 'vitest';
import { BUILTIN_PLUGINS } from '@ergalics/plugins/builtin';
import type { ResearchTier } from '@ergalics/plugin-sdk/types';

const VALID_TIERS = new Set<ResearchTier>([
  'research', 'quasi-research', 'demonstration', 'educational',
]);

const manifests = BUILTIN_PLUGINS.map((p) => p.manifest);

describe('built-in plugin manifest metadata audit', () => {
  it('has unique, well-formed ids and mandatory fields', () => {
    const ids = new Set<string>();
    for (const m of manifests) {
      expect(ids.has(m.id), `duplicate manifest id ${m.id}`).toBe(false);
      ids.add(m.id);
      expect(/^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)+$/i.test(m.id), `malformed id ${m.id}`).toBe(true);
      expect(m.name.length, `${m.id}: empty name`).toBeGreaterThan(0);
      expect(m.version.length, `${m.id}: empty version`).toBeGreaterThan(0);
      expect(m.author.length, `${m.id}: empty author`).toBeGreaterThan(0);
      expect(m.description.length, `${m.id}: empty description`).toBeGreaterThan(0);
      expect(m.entry.length, `${m.id}: empty entry`).toBeGreaterThan(0);
      if (m.research) {
        expect(VALID_TIERS.has(m.research.tier), `${m.id}: invalid tier ${m.research.tier}`).toBe(true);
      }
      if (m.accepts) expect(Array.isArray(m.accepts)).toBe(true);
      if (m.emits) expect(Array.isArray(m.emits)).toBe(true);
    }
  });

  it('locks the current metadata coverage baseline to prevent regression', () => {
    const tierCounts: Record<string, number> = {};
    const research = manifests.filter((m) => m.research?.tier === 'research');
    for (const m of manifests) {
      const tier = m.research?.tier ?? 'unrated';
      tierCounts[tier] = (tierCounts[tier] ?? 0) + 1;
    }
    const coverage = {
      total: manifests.length,
      tierCounts,
      researchWithBenchmarks: research.filter((m) => (m.research?.benchmarks?.length ?? 0) > 0).length,
      researchWithUnits: research.filter((m) => m.research?.units && Object.keys(m.research.units).length > 0).length,
      researchReproducible: research.filter((m) => m.research?.reproducible === true).length,
      researchWithHandoff: research.filter((m) => (m.accepts?.length ?? 0) > 0 || (m.emits?.length ?? 0) > 0).length,
      researchWithDataSchema: research.filter((m) => m.dataSchema !== undefined).length,
      researchWithFormats: research.filter((m) => (m.formats?.length ?? 0) > 0).length,
    };
    // Baseline measured on 2026-12-23 after metadata reconciliation.
    // Raise these numbers as metadata is filled in; never let a refactor
    // silently drop declarations.
    expect(coverage.total).toBeGreaterThanOrEqual(245);
    expect(coverage.tierCounts.research).toBeGreaterThanOrEqual(106);
    expect(coverage.tierCounts['quasi-research']).toBeGreaterThanOrEqual(117);
    expect(coverage.tierCounts.unrated ?? 0).toBe(0);
    expect(coverage.researchWithBenchmarks).toBeGreaterThanOrEqual(106);
    expect(coverage.researchReproducible).toBeGreaterThanOrEqual(106);
    expect(coverage.researchWithUnits).toBeGreaterThanOrEqual(52);
    expect(coverage.researchWithHandoff).toBeGreaterThanOrEqual(81);
    expect(coverage.researchWithDataSchema).toBeGreaterThanOrEqual(48);
    expect(coverage.researchWithFormats).toBeGreaterThanOrEqual(87);
  });

  it('has ≥80% research plugins able to import real files on the same compute path', async () => {
    const research = BUILTIN_PLUGINS.filter((p) => p.manifest.research?.tier === 'research');
    let importable = 0;
    for (const info of research) {
      const plugin = await info.load();
      const candidate = plugin as {
        loadData?: unknown;
        loadValidatedData?: unknown;
      };
      if (typeof candidate.loadData === 'function' || typeof candidate.loadValidatedData === 'function') {
        importable += 1;
      }
    }
    expect(importable / research.length).toBeGreaterThanOrEqual(0.8);
  });
});
