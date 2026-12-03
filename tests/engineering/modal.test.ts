// ==========================================================================
// 模态分析（自由振动）链路校验
//
// 覆盖：模态字段输出契约、频率排序与缩放律（f ∝ √E）、约束缺失报错。
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import { nodeCount, nodeX, nodeY, type PlanarMesh } from '@ergalics/sci-kernels/fem/mesh/types';
import {
  makeStudy,
  meshBounds,
  makeStep,
  solveEngineeringStudy,
  type EngineeringElement,
  type EngineeringGroup,
  type EngineeringMaterial,
  type EngineeringMesh,
  type EngineeringStudy,
  type EngineeringSolveResult,
} from '../../apps/studio/src/core/engineering';

function toEngineeringMesh(planar: PlanarMesh, nodeGroups: EngineeringGroup[] = []): EngineeringMesh {
  const nodes = Array.from({ length: nodeCount(planar) }, (_, i) => ({
    id: i + 1,
    x: nodeX(planar, i),
    y: nodeY(planar, i),
    z: 0,
  }));
  const elements: EngineeringElement[] = planar.elements.map((element, i) => ({
    id: i + 1,
    type: 'tri3',
    nodes: [element.a, element.b, element.c],
    group: element.tag,
  }));
  return { nodes, elements, groups: [...nodeGroups], bounds: meshBounds(nodes) };
}

function nodeGroup(tag: number, name: string, members: number[]): EngineeringGroup {
  return { dimension: 0, tag, name, members };
}

function nodesWhere(planar: PlanarMesh, predicate: (x: number, y: number) => boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < nodeCount(planar); i += 1) {
    if (predicate(nodeX(planar, i), nodeY(planar, i))) out.push(i);
  }
  return out;
}

const STEEL: EngineeringMaterial = { name: 'steel', properties: { E: 2e11, nu: 0.3, rho: 7850 } };

function cantileverStudy(E: number, modes = 4): EngineeringStudy {
  const planar = rectStructuredMesh(2, 0.4, 16, 4);
  const mesh = toEngineeringMesh(planar, [
    nodeGroup(11, 'left', nodesWhere(planar, (x) => Math.abs(x) < 1e-9)),
  ]);
  return makeStudy('modal-verify', 'gmsh', mesh, {
    materials: [{ name: 'steel', properties: { E, nu: 0.3, rho: 7850 } }],
    boundaryConditions: [
      { name: 'fix-left', kind: 'displacement', target: { dimension: 0, tag: 11 }, components: { 0: 0, 1: 0 } },
    ],
    cases: [{
      name: 'case-1',
      steps: [makeStep('Modal', 'modal', { modeCount: modes, tolerance: 1e-10 })],
      design: { parameters: [], points: [] },
    }],
  });
}

describe('工程模态分析', () => {
  it('solves mode fields with unit max displacement and ascending positive frequencies', () => {
    const result: EngineeringSolveResult = solveEngineeringStudy(cantileverStudy(STEEL.properties.E as number));
    expect(result.kind).toBe('modal');
    expect(result.fields.length).toBeGreaterThanOrEqual(4);
    for (let m = 0; m < result.fields.length; m += 1) {
      const field = result.fields[m]!;
      expect(field.name).toBe(`mode${m + 1}`);
      expect(field.location).toBe('node');
      expect(field.components).toBe(3);
      let maxAmp = 0;
      for (const value of field.values) maxAmp = Math.max(maxAmp, Math.abs(value));
      expect(maxAmp).toBeCloseTo(1, 6);
      const frequency = field.time ?? 0;
      expect(frequency).toBeGreaterThan(0);
      if (m > 0) expect(frequency).toBeGreaterThan(result.fields[m - 1]!.time ?? 0);
    }
    expect(result.metrics.modeCount).toBe(result.fields.length);
  });

  it('scales frequencies with sqrt(E) for the same mesh and density', () => {
    const soft = solveEngineeringStudy(cantileverStudy(2e11));
    const stiff = solveEngineeringStudy(cantileverStudy(8e11));
    const ratio = (stiff.fields[0]!.time ?? 0) / (soft.fields[0]!.time ?? 0);
    expect(ratio).toBeCloseTo(Math.sqrt(4), 3);
  });

  it('rejects a study without displacement constraints', () => {
    const planar = rectStructuredMesh(1, 1, 4, 4);
    const mesh = toEngineeringMesh(planar);
    const study = makeStudy('free-free', 'gmsh', mesh, {
      materials: [STEEL],
      cases: [{
        name: 'case-1',
        steps: [makeStep('Modal', 'modal')],
        design: { parameters: [], points: [] },
      }],
    });
    expect(() => solveEngineeringStudy(study)).toThrow(/constraint/);
  });
});
