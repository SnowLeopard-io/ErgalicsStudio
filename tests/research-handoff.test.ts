// ==========================================================================
// Research handoff — the path from a plugin result to another research tool.
//
// The suite used to send plots to Figure Studio and nothing else. This file
// covers the generalised path: a plugin publishes an artifact, the studio
// keeps it, the "send to…" menu offers only compatible targets, and the
// receiving side gets the semantics (column roles), not just raw CSV.
// ==========================================================================

import { beforeEach, describe, expect, it } from 'vitest';
import {
  getResearchArtifactHost,
  setResearchArtifactHost,
  type ResearchArtifact,
} from '@ergalics/plugin-sdk/bridges';
import {
  checkArtifactCompatibility,
  type ArtifactColumnRole,
} from '@ergalics/plugin-sdk/types';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { createResearchPlugin, rolesOf } from '../packages/plugins/src/builtin/shared/researchPlugin';
import { capabilityRegistry } from '../apps/studio/src/core/capabilities/registry';
import { ensureBuiltinCapabilities } from '../apps/studio/src/core/capabilities/builtins';
import {
  artifactsFrom,
  clearResearchArtifacts,
  latestArtifact,
  publishResearchArtifact,
  registerResearchArtifactHost,
} from '../apps/studio/src/core/researchArtifacts';
import { artifactToCsv } from '../apps/studio/src/core/artifactCsv';
import {
  TOOL_REQUIREMENTS,
  suiteHandoffTargets,
} from '../apps/studio/src/components/HandoffUI';
import type { PluginApi } from '@ergalics/plugin-sdk';

function mockApi(text = ''): PluginApi {
  return {
    locale: 'en-US',
    t: (k) => k,
    onLocaleChange: () => () => {},
    setStatus: () => {},
    reportGpuTime: () => {},
    reportDataScale: () => {},
    notify: () => {},
    log: () => {},
    readText: async () => text,
  } as unknown as PluginApi;
}

function fileOf(content: string, name: string): File {
  return new File([content], name, { type: 'text/csv' });
}

function tableArtifact(
  id: string,
  columns: Array<{ name: string; role: ArtifactColumnRole }>,
  rows: number[][],
): ResearchArtifact {
  return {
    id,
    kind: 'table',
    payload: { kind: 'table', data: { header: columns.map((c) => c.name), rows, columns } },
    provenance: { producerId: 'example.producer', seed: 42, params: { alpha: 0.05 } },
  };
}

describe('research handoff', () => {
  beforeEach(() => {
    clearResearchArtifacts();
    setResearchArtifactHost(null);
    registerResearchArtifactHost();
  });

  it('a research plugin publishes a table artifact with column roles', async () => {
    const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.stats-regression')!;
    const csv = 'y,x1,x2\n2,1,0.5\n4,2,1.1\n5,3,2.2\n8,4,3.0\n9,5,4.4\n';
    const plugin = createResearchPlugin(spec);
    await plugin.init(mockApi(csv));
    await plugin.loadData(fileOf(csv, 't.csv'));

    const published = artifactsFrom(spec.id);
    expect(published.length).toBeGreaterThan(0);
    const table = published.find((a) => a.kind === 'table');
    expect(table).toBeTruthy();
    const payload = table!.payload as { kind: 'table'; data: { header: string[]; rows: number[][]; columns: Array<{ name: string; role: string }> } };
    expect(payload.data.header).toEqual(['y', 'x1', 'x2']);
    expect(payload.data.columns.map((c) => c.name)).toEqual(['y', 'x1', 'x2']);
    // The response column carries the 'y' role, so a receiving tool can pick
    // it without guessing from the column order.
    const roles = payload.data.columns.map((c) => c.role);
    expect(roles).toContain('y');
    expect(roles).toContain('x');
    // The artifact carries the reproducibility context.
    expect(table!.provenance.seed).toBe(42);
    expect(table!.provenance.producerId).toBe(spec.id);
  });

  it('a plugin also publishes the plotted series', async () => {
    const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.stats-regression')!;
    const csv = 'y,x1,x2\n2,1,0.5\n4,2,1.1\n5,3,2.2\n8,4,3.0\n9,5,4.4\n';
    const plugin = createResearchPlugin(spec);
    await plugin.init(mockApi(csv));
    await plugin.loadData(fileOf(csv, 't.csv'));
    const series = artifactsFrom(spec.id).find((a) => a.kind === 'series');
    expect(series).toBeTruthy();
  });

  it('the artifact host is registered and receives published artifacts', () => {
    expect(getResearchArtifactHost()).toBeTruthy();
    const artifact = tableArtifact('a1', [{ name: 'x', role: 'x' }], [[1]]);
    publishResearchArtifact(artifact);
    expect(latestArtifact('example.producer')).toBe(artifact);
  });

  it('the studio suite registry declares handoff targets', () => {
    ensureBuiltinCapabilities();
    const targets = capabilityRegistry.targetsFor('table');
    expect(targets.length).toBeGreaterThan(0);
    const ids = targets.map((d) => d.id);
    // The key research tools must be reachable as handoff targets.
    expect(ids).toContain('model-lab');
    expect(ids).toContain('analysis');
    expect(ids).toContain('figures');
    expect(ids).toContain('signal');
    expect(ids).toContain('uncertainty');
  });

  it('the panel offers a short curated suite group, greyed out in the empty state', () => {
    ensureBuiltinCapabilities();
    const producer = 'example.stats-regression';
    // No artifact / no result yet: the same curated group stays visible but
    // every action is disabled, so destinations are discoverable yet inert.
    const empty = suiteHandoffTargets(undefined, producer);
    expect(empty.length).toBeGreaterThan(0);
    expect(empty.length).toBeLessThanOrEqual(9);
    expect(empty.every((t) => t.disabled)).toBe(true);
    // Only curated research suites — no engineering / plumbing tools.
    const ids = empty.map((t) => t.id);
    expect(ids).not.toContain('figures'); // already has its own panel action
    expect(ids).not.toContain('fem.solve');
    expect(ids).not.toContain('sql');
    expect(ids).toContain('analysis');
    expect(ids).toContain('uncertainty');
    expect(ids).toContain('report');
    // Every destination carries an i18n display name and an icon, including
    // invoke-only suites that are absent from the UI tool registry.
    for (const target of empty) {
      expect(target.name).not.toMatch(/^tool\./);
      expect(target.name.length).toBeGreaterThan(0);
    }
    expect(empty.find((t) => t.id === 'model-lab')?.icon).toBeTruthy();
  });

  it('an artifact keeps every suite visible and only disables incompatible ones', () => {
    ensureBuiltinCapabilities();
    const producer = 'example.stats-regression';
    const empty = suiteHandoffTargets(undefined, producer);
    const artifact = tableArtifact('a1', [
      { name: 'x', role: 'x' },
      { name: 'y', role: 'y' },
    ], [[1, 2], [2, 4], [3, 6], [4, 8]]);
    const ready = suiteHandoffTargets(artifact, producer);
    expect(ready.map((t) => t.id)).toEqual(empty.map((t) => t.id));
    expect(ready.find((t) => t.id === 'model-lab')?.disabled).toBe(false);
    // Four rows satisfy model-lab but not inference's eight-row minimum.
    expect(ready.find((t) => t.id === 'inference')?.disabled).toBe(true);
    expect(ready.some((t) => !t.disabled)).toBe(true);
  });

  it('a result artifact does not shrink the suite list', () => {
    ensureBuiltinCapabilities();
    const producer = 'example.stats-regression';
    const empty = suiteHandoffTargets(undefined, producer);
    const result: ResearchArtifact = {
      id: 'r1',
      kind: 'result',
      payload: { kind: 'result', data: { ok: true } },
      provenance: { producerId: producer },
    };
    const ready = suiteHandoffTargets(result, producer);
    expect(ready.map((t) => t.id)).toEqual(empty.map((t) => t.id));
    expect(ready.find((t) => t.id === 'notebook')?.disabled).toBe(false);
    expect(ready.find((t) => t.id === 'report')?.disabled).toBe(false);
    expect(ready.find((t) => t.id === 'model-lab')?.disabled).toBe(true);
  });

  it('a model-lab style target only accepts an artifact with x and y roles', () => {
    const requirement = TOOL_REQUIREMENTS['model-lab']!;
    const good = tableArtifact('a1', [
      { name: 'x', role: 'x' },
      { name: 'y', role: 'y' },
    ], [[1, 2], [2, 4], [3, 5], [4, 8]]);
    const bad = tableArtifact('a2', [{ name: 'v', role: 'value' }], [[1], [2], [3], [4]]);
    expect(checkArtifactCompatibility(good, requirement).compatible).toBe(true);
    const rejected = checkArtifactCompatibility(bad, requirement);
    expect(rejected.compatible).toBe(false);
    expect(rejected.missingRoles).toEqual(['x', 'y']);
  });

  it('a target with a minimum row count rejects a too-small table', () => {
    const requirement = TOOL_REQUIREMENTS.inference!;
    const small = tableArtifact('a1', [
      { name: 'x', role: 'x' },
      { name: 'y', role: 'y' },
    ], [[1, 2]]);
    expect(checkArtifactCompatibility(small, requirement).compatible).toBe(false);
  });

  it('a table artifact renders back to CSV for the legacy transport', () => {
    const artifact = tableArtifact('a1', [
      { name: 'x', role: 'x' },
      { name: 'y', role: 'y' },
    ], [[1, 2], [3, 4]]);
    expect(artifactToCsv(artifact)).toBe('x,y\n1,2\n3,4\n');
  });

  it('a series artifact renders to CSV as an index plus one column per series', () => {
    const artifact: ResearchArtifact = {
      id: 's1',
      kind: 'series',
      payload: {
        kind: 'series',
        data: {
          series: [
            { key: 'a', label: { en: 'A', zh: 'A' }, points: [{ x: 0, y: 1 }, { x: 1, y: 2 }] },
            { key: 'b', label: { en: 'B', zh: 'B' }, points: [{ x: 0, y: 3 }, { x: 1, y: 4 }] },
          ],
        },
      },
      provenance: { producerId: 'example.producer' },
    };
    expect(artifactToCsv(artifact)).toBe('index,a,b\n0,1,3\n1,2,4\n');
  });

  it('roles come from the spec, with the explicit map winning', () => {
    const spec = {
      columns: [{ name: 'a', en: 'A', zh: 'A', role: 'x' as const }],
      roles: { b: 'group' as const },
    };
    const roles = rolesOf(spec as never);
    expect(roles.a).toBe('x');
    expect(roles.b).toBe('group');
  });
});
