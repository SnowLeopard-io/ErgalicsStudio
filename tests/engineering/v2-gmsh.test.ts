// ==========================================================================
// V2 / R4.1 — Gmsh integration contract (no external binary in tests).
//
// Covered:
//   1. deterministic .geo generation (element order, physical groups, size
//      fields, named selections),
//   2. mesh execution through an injected runner and parsing back into an
//      EngineeringStudy with topology and metadata checks,
//   3. availability probing and the recorded distribution decision.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import {
  buildGmshGeo,
  detectGmshInstall,
  gmshDistributionDecision,
  GmshMeshError,
  runGmshMesh,
  type GmshRunner,
} from '@/core/engineering/v2/gmsh';
import { createDesktopGmshRunner, createUploadGmshRunner } from '@/core/engineering/v2/gmshRunner';
import type { EngineeringGeometry } from '@/core/engineering/types';

const GEOMETRY: EngineeringGeometry = {
  schema: 'ergalics.geometry/v1',
  sourceFormat: 'step',
  entities: [
    { id: 'bottom', kind: 'polyline', points: [[0, 0, 0], [1, 0, 0]], closed: false },
    { id: 'circle', kind: 'circle', points: [[0.5, 0.5, 0], [0.5, 0.5, 0.5], [0.5, 0.5, 1]] },
  ],
  bounds: [0, 0, 0, 1, 1, 1],
  layers: ['0'],
  metadata: { name: 'fixture-box' },
};

const TET4_MSH = `\
$MeshFormat
2.2 0 8
$EndMeshFormat
$PhysicalNames
1
3 1 "fixture-volume"
$EndPhysicalNames
$Nodes
4
1 0 0 0
2 1 0 0
3 0 1 0
4 0 0 1
$EndNodes
$Elements
2
1 4 1 1 1 2 3 4
2 2 1 2 1 2
$EndElements
`;

class FakeGmshRunner implements GmshRunner {
  lastGeo: string | null = null;

  constructor(
    private readonly response: { msh?: string; log?: string; available?: boolean } = { msh: TET4_MSH, log: 'ok' },
  ) {}

  async run(): Promise<{ msh: string; log: string }> {
    if (this.response.msh === undefined) throw new GmshMeshError('gmsh binary not found');
    return { msh: this.response.msh, log: this.response.log ?? '' };
  }

  async detect(): Promise<{ available: boolean; status: 'available' | 'unavailable'; version: string; message: string }> {
    const available = this.response.available ?? true;
    return {
      available,
      status: available ? 'available' : 'unavailable',
      version: '4.12.2',
      message: available ? 'gmsh on PATH' : 'gmsh not found',
    };
  }
}

describe('gmsh geo generation', () => {
  it('writes element order, physical groups and named selections deterministically', () => {
    const options = {
      dimension: 3 as const,
      elementOrder: 2 as const,
      meshSize: 0.1,
      sizeFieldName: 'global-size',
      physicalGroups: [{ dimension: 3 as const, tag: 1, name: 'fixture-volume', entities: [1] }],
      namedSelections: { top: [2] },
    };
    const first = buildGmshGeo(GEOMETRY, options);
    const second = buildGmshGeo(GEOMETRY, options);
    expect(first).toBe(second);
    expect(first).toContain('Mesh.ElementOrder = 2;');
    expect(first).toContain('Physical Volume(1)');
    expect(first).toContain('"fixture-volume"');
    expect(first).toContain('Field[1].V = 0.1;');
    expect(first).toContain('Background Field = 1;');
    expect(first).toContain('Physical Line(1000) = {2};');
    expect(first).toContain('"top"');
    expect(first.endsWith('\n')).toBe(true);
  });

  it('rejects unsupported dimensions and element orders', () => {
    expect(() => buildGmshGeo(GEOMETRY, { dimension: 2 as unknown as 3, elementOrder: 2 })).toThrow(/only 3D meshing/);
    expect(() => buildGmshGeo(GEOMETRY, { dimension: 3, elementOrder: 3 as unknown as 1 })).toThrow(/invalid element order/);
  });
});

describe('gmsh runner integration', () => {
  it('parses a runner-produced mesh and records topology metadata', async () => {
    const runner = new FakeGmshRunner();
    const study = await runGmshMesh(GEOMETRY, { dimension: 3, elementOrder: 1 }, runner, { executable: 'gmsh' });
    expect(study.mesh.elements.some((element) => element.type === 'tet4')).toBe(true);
    expect(study.metadata['generator']).toBe('ergalics-v2-gmsh');
    expect(study.metadata['elementOrder']).toBe('1');
    expect(study.metadata['elementTopology']).toBe('tet4');
    expect(study.metadata['volumeElementCount']).toBe('1');
    expect(study.geometry?.schema).toBe('ergalics.geometry/v1');
  });

  it('rejects a mesh whose volume topology does not match elementOrder', async () => {
    const runner = new FakeGmshRunner({ msh: TET4_MSH, log: 'ok' });
    await expect(
      runGmshMesh(GEOMETRY, { dimension: 3, elementOrder: 2 }, runner),
    ).rejects.toThrow(GmshMeshError);
  });

  it('rejects an empty mesh payload', async () => {
    const runner = new FakeGmshRunner({ msh: '', log: '' });
    await expect(
      runGmshMesh(GEOMETRY, { dimension: 3, elementOrder: 1 }, runner),
    ).rejects.toThrow(/no .msh text/);
  });

  it('probes availability through an injected runner', async () => {
    const available = await detectGmshInstall({ runner: new FakeGmshRunner({ available: true }) });
    expect(available.available).toBe(true);
    expect(available.version).toBe('4.12.2');
    const unavailable = await detectGmshInstall({ runner: new FakeGmshRunner({ available: false }) });
    expect(unavailable.available).toBe(false);
    const unknown = await detectGmshInstall();
    expect(unknown.status).toBe('unknown');
  });
});

describe('gmsh runners', () => {
  it('desktop runner narrows IPC payloads', async () => {
    const runner = createDesktopGmshRunner({
      invoke: async (channel) => {
        expect(['gmsh:run', 'gmsh:detect']).toContain(channel);
        return { ok: true, msh: TET4_MSH, log: 'desktop', available: true, status: 'available', version: '4.12.2' };
      },
    });
    const result = await runner.run('// geo', { executable: 'gmsh' });
    expect(result.msh).toBe(TET4_MSH);
    const detection = await runner.detect!();
    expect(detection.available).toBe(true);
  });

  it('desktop runner surfaces IPC errors', async () => {
    const runner = createDesktopGmshRunner({ invoke: async () => ({ ok: false, error: 'binary missing' }) });
    await expect(runner.run('// geo')).rejects.toThrow(/binary missing/);
  });

  it('upload runner consumes user-supplied .msh text', async () => {
    const runner = createUploadGmshRunner(TET4_MSH);
    const result = await runner.run('');
    expect(result.msh).toBe(TET4_MSH);
  });
});

describe('gmsh distribution decision', () => {
  it('does not redistribute the GPL binary', () => {
    const decision = gmshDistributionDecision();
    expect(decision.choice).toBe('user-installed-external-runner');
    expect(decision.distributeBinary).toBe(false);
    expect(decision.execution).toBe('external-process');
    expect(decision.reason).toContain('GPL');
  });
});
