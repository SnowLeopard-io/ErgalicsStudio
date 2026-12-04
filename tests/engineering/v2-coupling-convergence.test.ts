// ==========================================================================
// V2 / R3.1 + R3.3 — coupling, convergence and reporting contract.
//
// Covered:
//   1. the geometric stiffness of a prestressed membrane (symmetry, sparsity,
//      and the frequency shift under compression/tension),
//   2. the step dependency graph (ordering, cycle detection, bridges),
//   3. the convergence study (refinement ladder, rate, Richardson extrapolate),
//   4. the self-contained HTML verification report (hash, metrics, findings).
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import {
  assembleGeometricStiffness2D,
  bridgeStepOutput,
  bridgeThermalToStructural,
  buildStepDependencyGraph,
  solvePrestressedModal,
  solveCoupledChain,
  topologicalOrder,
  validateStepGraph,
  type CoupledStep,
} from '@/core/engineering/v2/coupling';
import {
  characteristicMeshSize,
  convergenceStudyFromLevels,
  convergenceStudyOnPlanarMesh,
  refinePlanarMeshLevels,
} from '@/core/engineering/v2/convergence';
import { buildV2HtmlReport } from '@/core/engineering/v2/htmlReport';
import { makeStudy } from '@/core/engineering';
import type {
  EngineeringCase,
  EngineeringField,
  EngineeringStep,
  EngineeringStudy,
} from '@/core/engineering/types';

function buildStudy(): EngineeringStudy {
  const planar = rectStructuredMesh(1, 0.2, 4, 1);
  const nodes = planar.nodes;
  const study = makeStudy('prestress-fixture', 'gmsh', {
    nodes: Array.from({ length: nodes.length / 2 }, (_, index) => ({
      id: index,
      x: nodes[index * 2]!,
      y: nodes[index * 2 + 1]!,
      z: 0,
    })),
    elements: planar.elements.map((element, index) => ({
      id: index,
      type: 'tri3' as const,
      nodes: [element.a, element.b, element.c],
      group: 0,
    })),
    groups: [{
      dimension: 0,
      tag: 0,
      name: 'left-support',
      members: Array.from({ length: nodes.length / 2 }, (_, index) => index)
        .filter((index) => Math.abs(nodes[index * 2]!) < 1e-9),
    }],
    bounds: [0, 0, 0, 1, 0.2, 0],
  }, {
    boundaryConditions: [{
      name: 'left-fixed',
      kind: 'displacement',
      target: { dimension: 0, tag: 0 },
      components: { 0: 0, 1: 0 },
    }, {
      name: 'left-temperature',
      kind: 'temperature',
      target: { dimension: 0, tag: 0 },
      components: { 0: 10 },
    }],
    cases: [{
      name: 'modal',
      steps: [{
        id: 'modal-1',
        name: 'Modal analysis',
        kind: 'modal',
        solver: { algorithm: 'cg', tolerance: 1e-9, maxIterations: 500, modeCount: 3 },
      }],
      design: { parameters: [], points: [] },
    }],
  });
  return study;
}

function axialDisplacementField(study: EngineeringStudy, strain: number): EngineeringField {
  const nodes = study.mesh.nodes;
  const values = new Float64Array(nodes.length * 3);
  for (let i = 0; i < nodes.length; i += 1) {
    values[i * 3] = strain * nodes[i]!.x;
  }
  return { name: 'displacement', location: 'node', components: 3, values, unit: 'm' };
}

describe('prestressed modal analysis', () => {
  const study = buildStudy();

  it('builds a symmetric, sparse geometric stiffness matrix', () => {
    const kg = assembleGeometricStiffness2D(
      rectStructuredMesh(1, 0.2, 4, 1),
      axialDisplacementField(study, 1e-3),
      { thickness: 0.01 },
    );
    expect(kg.rows).toBeGreaterThan(0);
    const entries = new Map<string, number>();
    for (let i = 0; i < kg.rows; i += 1) {
      for (let k = kg.rowPtr[i]!; k < kg.rowPtr[i + 1]!; k += 1) {
        entries.set(`${i}_${kg.colIdx[k]}`, kg.values[k]!);
      }
    }
    let asymmetry = 0;
    for (const [key, value] of entries) {
      const [row, col] = key.split('_');
      const reverse = entries.get(`${col}_${row}`) ?? 0;
      asymmetry = Math.max(asymmetry, Math.abs(value - reverse));
    }
    expect(asymmetry).toBeLessThan(1e-12);
    expect(kg.rowPtr[kg.rows]!).toBeGreaterThan(0);
  });

  it('lowers the frequency under compression and raises it under tension', () => {
    const field = axialDisplacementField(study, 1e-3);
    const baseline = solvePrestressedModal(study, { displacement: field, loadFactor: 0, modeCount: 3 });
    const compressed = solvePrestressedModal(study, { displacement: field, loadFactor: 5e8, modeCount: 3 });
    const tensioned = solvePrestressedModal(study, { displacement: field, loadFactor: -5e8, modeCount: 3 });
    expect(baseline.frequenciesHz[0]).toBeGreaterThan(0);
    expect(compressed.frequenciesHz[0]).toBeLessThan(baseline.frequenciesHz[0]);
    expect(tensioned.frequenciesHz[0]).toBeGreaterThan(baseline.frequenciesHz[0]);
    expect(compressed.metrics.loadFactor).toBeCloseTo(5e8, 0);
  });
});

describe('coupled step graph', () => {
  const steps: CoupledStep[] = [
    {
      id: 'heat',
      name: 'Steady heat',
      kind: 'steady-heat',
      solver: { algorithm: 'cg', tolerance: 1e-8, maxIterations: 500 },
    },
    {
      id: 'static',
      name: 'Static structural',
      kind: 'static-structural',
      solver: { algorithm: 'cg', tolerance: 1e-8, maxIterations: 500 },
      dependsOn: ['heat'],
    },
    {
      id: 'modal',
      name: 'Prestressed modal',
      kind: 'modal',
      solver: { algorithm: 'cg', tolerance: 1e-8, maxIterations: 500 },
      dependsOn: ['static'],
    },
  ];

  it('orders a valid chain and validates the graph', () => {
    const graph = buildStepDependencyGraph(steps);
    expect(topologicalOrder(graph)).toEqual(['heat', 'static', 'modal']);
    const validation = validateStepGraph(graph);
    expect(validation.ok).toBe(true);
    expect(graph.links).toEqual([
      { fromStepId: 'heat', toStepId: 'static', channel: 'temperature' },
      { fromStepId: 'static', toStepId: 'modal', channel: 'displacement' },
    ]);
  });

  it('detects cycles and unknown dependencies', () => {
    const cyclic = buildStepDependencyGraph([
      { ...steps[0]!, dependsOn: ['static'] },
      { ...steps[1]!, dependsOn: ['heat'] },
    ]);
    expect(() => topologicalOrder(cyclic)).toThrow(/cycle/);
    const unknown = buildStepDependencyGraph([{ ...steps[0]!, dependsOn: ['missing'] }]);
    const validation = validateStepGraph(unknown);
    expect(validation.ok).toBe(false);
    expect(validation.issues.some((issue) => issue.code === 'unknown-dependency')).toBe(true);
  });

  it('bridges the thermal output into the structural input', () => {
    const result = {
      schema: 'ergalics.engineering-result/v1' as const,
      stepId: 'heat',
      stepName: 'Steady heat',
      kind: 'steady-heat' as const,
      solvedAt: 0,
      fields: [{
        name: 'temperature',
        location: 'node' as const,
        components: 1,
        values: new Float64Array([10, 20, 30]),
        unit: 'K',
      }],
      metrics: {},
      iterations: 1,
      residual: 0,
      solver: { name: 'ergalics-fem', version: '1.0.0', algorithm: 'cg', tolerance: 1e-8 },
    };
    const bridge = bridgeThermalToStructural(result);
    expect(bridge.channel).toBe('temperature');
    expect(bridge.fields).toHaveLength(1);
    expect(bridgeStepOutput(result, 'stress').fields).toHaveLength(0);
  });

  it('runs a coupled chain in dependency order', () => {
    const study = buildStudy();
    const analysisCase: EngineeringCase = {
      name: 'chain',
      steps: steps.map((step) => ({ ...step })),
      design: { parameters: [], points: [] },
    };
    const chain = solveCoupledChain(study, analysisCase);
    expect(chain.order).toEqual(['heat', 'static', 'modal']);
    expect(chain.steps).toHaveLength(3);
    expect(chain.steps[1]!.inputs['heat']?.channel).toBe('temperature');
    expect(chain.steps[2]!.inputs['static']?.channel).toBe('displacement');
  });
});

describe('mesh convergence study', () => {
  it('builds a refinement ladder with halving h', () => {
    const base = rectStructuredMesh(1, 1, 2, 2);
    const meshes = refinePlanarMeshLevels(base, 3);
    expect(meshes).toHaveLength(3);
    expect(meshes[1]!.nodes.length / 2).toBeGreaterThan(meshes[0]!.nodes.length / 2);
    expect(meshes[2]!.nodes.length / 2).toBeGreaterThan(meshes[1]!.nodes.length / 2);
    expect(characteristicMeshSize(meshes[1]!)).toBeLessThan(characteristicMeshSize(meshes[0]!));
  });

  it('recovers a second-order rate and extrapolates the continuum value', () => {
    // Exact value 2, truncation error h^2 — a textbook second-order scheme.
    const levels = [0.1, 0.05, 0.025].map((h) => ({ h, value: 2 + h * h }));
    const study = convergenceStudyFromLevels(levels, { tolerance: 1e-3 });
    expect(study.converged).toBe(true);
    expect(study.rates[0]).toBeCloseTo(2, 6);
    expect(study.extrapolatedValue).toBeCloseTo(2, 8);
    expect(study.levels[0]!.h).toBeCloseTo(0.025, 12);
  });

  it('flags a non-converged ladder', () => {
    const study = convergenceStudyFromLevels([
      { h: 0.1, value: 10 },
      { h: 0.05, value: 20 },
    ], { tolerance: 1e-3 });
    expect(study.converged).toBe(false);
    expect(study.finestChange).toBeCloseTo(0.5, 12);
  });

  it('runs the study on a planar mesh ladder', () => {
    const base = rectStructuredMesh(1, 1, 2, 2);
    const study = convergenceStudyOnPlanarMesh(base, 3, (mesh) => ({ value: 2 + 0.01 / mesh.elements.length }));
    expect(study.levels).toHaveLength(3);
    expect(study.levels[0]!.elements).toBeGreaterThan(study.levels[1]!.elements!);
    expect(study.converged).toBe(true);
  });
});

describe('v2 html report', () => {
  it('renders a self-contained report with hash, metrics and findings', () => {
    const study = buildStudy();
    const result = {
      schema: 'ergalics.engineering-result/v1' as const,
      stepId: 'modal-1',
      stepName: 'Modal analysis',
      kind: 'modal' as const,
      solvedAt: 0,
      fields: [],
      metrics: { modeCount: 3, freq_mode1: 123.45 },
      iterations: 3,
      residual: 0,
      solver: { name: 'ergalics-fem', version: '1.0.0', algorithm: 'p1-lanczos', tolerance: 1e-8 },
    };
    const convergence = convergenceStudyFromLevels([
      { h: 0.1, value: 2.01 },
      { h: 0.05, value: 2.0025 },
      { h: 0.025, value: 2.000625 },
    ]);
    const report = buildV2HtmlReport({
      study,
      result,
      convergence,
      note: 'verification chain',
      appVersion: '2.2.0',
      extraMetrics: { custom: 1 },
    });
    expect(report.html).toContain('<!doctype html>');
    expect(report.html).toContain('verification chain');
    expect(report.html).toContain('2.2.0');
    expect(report.html).toContain(fingerprintHash(report.fingerprint.meshHash));
    expect(report.html).toContain('123.45');
    expect(report.html).toContain('error');
    expect(report.html).toContain('warning');
    expect(report.html).not.toMatch(/src="https?:\/\//);
    expect(report.html).toContain('<svg class="convergence"');
  });
});

function fingerprintHash(hash: string): string {
  return hash.slice(0, 12);
}
