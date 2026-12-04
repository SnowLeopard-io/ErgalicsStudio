// ==========================================================================
// FEM core — thermal → structural coupling verification (R1.3).
//
//   - Free thermal expansion: a uniformly heated body expands by α·ΔT·L and
//     carries no stress. The rigid-body modes are suppressed by three
//     minimal supports placed at the exact free-expansion displacement, so
//     the discrete solution stays the exact one.
//   - Fully restrained thermal expansion: the body develops the compressive
//     hydrostatic stress −E·α·ΔT/(1 − 2ν).
//   - Two-step coupling: the steady-state thermal field of the planar
//     Poisson channel is mapped onto the 3-D structure mesh and gives the
//     same answer as prescribing the temperature field directly.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { hexNodeCount, rectHexMesh } from '@ergalics/sci-kernels/fem/mesh/hex';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import { solvePoisson } from '@ergalics/sci-kernels/fem/physics/poisson';
import { NodeConstraint3D } from '@ergalics/sci-kernels/fem/physics/elasticity3d';
import {
  solveElasticity3DWithThermalLoad,
} from '@ergalics/sci-kernels/fem/physics/structural3dLoads';
import {
  interpolatePlanarField,
  solveCoupledThermalStructural,
  solveThermalStructuralCoupling,
} from '@ergalics/sci-kernels/fem/physics/thermalStructural';

const E = 210000;
const nu = 0.3;
const alpha = 1.2e-5;
const deltaT = 100;

/**
 * Three non-collinear nodes pinned at the exact free-expansion
 * displacement: they suppress the six rigid-body modes without perturbing
 * the uniformly heated state u = α·ΔT·(x, y, z).
 */
function freeExpansionSupports(mesh: ReturnType<typeof rectHexMesh>): NodeConstraint3D[] {
  const n = hexNodeCount(mesh);
  const picks: number[] = [];
  for (let i = 0; i < n && picks.length < 3; i += 1) {
    const x = mesh.nodes[i * 3]!, y = mesh.nodes[i * 3 + 1]!, z = mesh.nodes[i * 3 + 2]!;
    if (picks.length === 0) {
      picks.push(i);
      continue;
    }
    if (picks.length === 1) {
      const a = picks[0]!;
      const d = Math.hypot(
        x - mesh.nodes[a * 3]!,
        y - mesh.nodes[a * 3 + 1]!,
        z - mesh.nodes[a * 3 + 2]!,
      );
      if (d > 1e-12) picks.push(i);
      continue;
    }
    const a = picks[0]!, b = picks[1]!;
    const ux = mesh.nodes[b * 3]! - mesh.nodes[a * 3]!;
    const uy = mesh.nodes[b * 3 + 1]! - mesh.nodes[a * 3 + 1]!;
    const uz = mesh.nodes[b * 3 + 2]! - mesh.nodes[a * 3 + 2]!;
    const vx = x - mesh.nodes[a * 3]!, vy = y - mesh.nodes[a * 3 + 1]!, vz = z - mesh.nodes[a * 3 + 2]!;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    if (Math.hypot(cx, cy, cz) > 1e-12) picks.push(i);
  }
  expect(picks.length).toBe(3);
  const strain = alpha * deltaT;
  return picks.map((node) => ({
    nodes: [node],
    ux: strain * mesh.nodes[node * 3]!,
    uy: strain * mesh.nodes[node * 3 + 1]!,
    uz: strain * mesh.nodes[node * 3 + 2]!,
  }));
}

describe('fem thermal-structural coupling: free thermal expansion', () => {
  it('expands by α·ΔT·L and stays stress free', () => {
    const mesh = rectHexMesh(1, 1, 1, 3, 3, 3);
    const n = hexNodeCount(mesh);
    const temperature = new Float64Array(n).fill(deltaT);
    const result = solveElasticity3DWithThermalLoad({
      mesh,
      E,
      nu,
      alpha,
      referenceTemperature: 0,
      temperature,
      constraints: freeExpansionSupports(mesh),
      cg: { tol: 1e-13 },
    });
    expect(result.residual).toBeLessThan(1e-8);

    // u = α·ΔT·x everywhere (relative error below 1e-8).
    const strain = alpha * deltaT;
    let worst = 0;
    for (let i = 0; i < n; i += 1) {
      const exact = [
        strain * mesh.nodes[i * 3]!,
        strain * mesh.nodes[i * 3 + 1]!,
        strain * mesh.nodes[i * 3 + 2]!,
      ];
      for (let c = 0; c < 3; c += 1) {
        const scale = Math.max(Math.abs(exact[c]!), strain);
        worst = Math.max(worst, Math.abs(result.displacement[3 * i + c]! - exact[c]!) / scale);
      }
    }
    expect(worst).toBeLessThan(1e-8);

    // The mechanical strain is the thermal one and the stress vanishes.
    for (let e = 0; e < mesh.elements.length; e += 1) {
      expect(result.elementStrain[e * 6]!).toBeCloseTo(strain, 10);
      expect(result.elementStrain[e * 6 + 1]!).toBeCloseTo(strain, 10);
      expect(result.elementStrain[e * 6 + 2]!).toBeCloseTo(strain, 10);
      expect(result.elementThermalStrain[e * 6]!).toBeCloseTo(strain, 12);
      for (let r = 0; r < 6; r += 1) {
        expect(Math.abs(result.elementStress[e * 6 + r]!)).toBeLessThan(1e-6);
      }
    }
  });
});

describe('fem thermal-structural coupling: restrained thermal expansion', () => {
  it('develops the compressive stress −E·α·ΔT/(1 − 2ν)', () => {
    const mesh = rectHexMesh(1, 1, 1, 2, 2, 2);
    const n = hexNodeCount(mesh);
    const temperature = new Float64Array(n).fill(deltaT);
    const all = Array.from({ length: n }, (_, i) => i);
    const result = solveElasticity3DWithThermalLoad({
      mesh,
      E,
      nu,
      alpha,
      referenceTemperature: 0,
      temperature,
      constraints: [{ nodes: all, ux: 0, uy: 0, uz: 0 }],
      cg: { tol: 1e-13 },
    });
    // The body cannot expand: it is in a hydrostatic compressive state.
    const exact = (-E * alpha * deltaT) / (1 - 2 * nu);
    for (let i = 0; i < n; i += 1) {
      expect(result.displacement[3 * i]!).toBeCloseTo(0, 12);
      expect(result.displacement[3 * i + 1]!).toBeCloseTo(0, 12);
      expect(result.displacement[3 * i + 2]!).toBeCloseTo(0, 12);
    }
    for (let e = 0; e < mesh.elements.length; e += 1) {
      expect(result.elementStress[e * 6]!).toBeCloseTo(exact, 8);
      expect(result.elementStress[e * 6 + 1]!).toBeCloseTo(exact, 8);
      expect(result.elementStress[e * 6 + 2]!).toBeCloseTo(exact, 8);
      expect(result.elementStress[e * 6 + 3]!).toBeCloseTo(0, 8);
      expect(result.elementStress[e * 6 + 4]!).toBeCloseTo(0, 8);
      expect(result.elementStress[e * 6 + 5]!).toBeCloseTo(0, 8);
      // The mechanical strain vanishes, the total strain is the thermal one.
      expect(result.elementStrain[e * 6]!).toBeCloseTo(0, 10);
      expect(result.elementThermalStrain[e * 6]!).toBeCloseTo(alpha * deltaT, 12);
    }
  });
});

describe('fem thermal-structural coupling: two-step workflow', () => {
  it('the steady-state thermal field drives the structural step', () => {
    // Planar thermal model on [0, 2]² with u = 0 on the boundary and the
    // analytic source of u = sin(πx/2)·sin(πy/2).
    const planar = rectStructuredMesh(2, 2, 16, 16);
    const poisson = {
      mesh: planar,
      k: 1,
      source: (x: number, y: number): number =>
        (Math.PI ** 2 / 2) * Math.sin((Math.PI * x) / 2) * Math.sin((Math.PI * y) / 2),
      dirichlet: { edgeTags: [1, 2, 3, 4], value: 0 },
    };
    const thermalField = solvePoisson(poisson);
    // The planar solution reproduces the analytic sine field (P1 elements on a
    // 16×16 mesh: the nodal error stays below 1 % of the local amplitude).
    for (let i = 0; i < planar.nodes.length / 2; i += 1) {
      const x = planar.nodes[i * 2]!, y = planar.nodes[i * 2 + 1]!;
      const exact = Math.sin((Math.PI * x) / 2) * Math.sin((Math.PI * y) / 2);
      const value = thermalField.values[i]!;
      if (exact === 0) {
        expect(value).toBeCloseTo(0, 12);
      } else {
        expect(Math.abs(value - exact)).toBeLessThan(0.01 * Math.abs(exact) + 1e-3);
      }
    }

    // 3-D structure sharing the (x, y) footprint of the thermal model.
    const mesh = rectHexMesh(2, 2, 1, 4, 4, 2);
    const n = hexNodeCount(mesh);
    const temperature = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      temperature[i] = interpolatePlanarField(
        planar,
        thermalField.values,
        mesh.nodes[i * 3]!,
        mesh.nodes[i * 3 + 1]!,
      );
    }

    const constraints: NodeConstraint3D[] = [{ nodes: [0], ux: 0, uy: 0, uz: 0 }];
    const direct = solveElasticity3DWithThermalLoad({
      mesh,
      E,
      nu,
      alpha,
      referenceTemperature: 0,
      temperature,
      constraints,
      cg: { tol: 1e-12 },
    });
    const coupled = solveThermalStructuralCoupling({
      mesh,
      E,
      nu,
      alpha,
      referenceTemperature: 0,
      thermal: { poisson },
      constraints,
      cg: { tol: 1e-12 },
    });

    // The coupled temperature field is the mapped one.
    for (let i = 0; i < n; i += 1) {
      expect(coupled.temperature[i]!).toBeCloseTo(temperature[i]!, 12);
    }
    // ... and the structural response is identical.
    for (let i = 0; i < 3 * n; i += 1) {
      expect(coupled.displacement[i]!).toBeCloseTo(direct.displacement[i]!, 12);
    }
    for (let e = 0; e < mesh.elements.length; e += 1) {
      for (let r = 0; r < 6; r += 1) {
        expect(coupled.elementStress[e * 6 + r]!).toBeCloseTo(direct.elementStress[e * 6 + r]!, 8);
      }
    }
    // The coupling wrapper returns the same result.
    const wrapper = solveCoupledThermalStructural({
      mesh,
      E,
      nu,
      alpha,
      referenceTemperature: 0,
      thermal: { poisson },
      constraints,
      cg: { tol: 1e-12 },
    });
    for (let i = 0; i < 3 * n; i += 1) {
      expect(wrapper.displacement[i]!).toBeCloseTo(coupled.displacement[i]!, 12);
    }
  });

  it('accepts a transient thermal field as well', () => {
    const planar = rectStructuredMesh(2, 2, 6, 6);
    const heat = {
      mesh: planar,
      k: 1,
      heatCapacity: 1,
      dt: 0.05,
      steps: 20,
      theta: 1,
      initial: (): number => 0,
      source: (x: number, y: number): number => 10 * Math.sin((Math.PI * x) / 2) * Math.sin((Math.PI * y) / 2),
      dirichlet: { edgeTags: [1, 2, 3, 4], value: 0 },
    };
    const mesh = rectHexMesh(2, 2, 1, 2, 2, 1);
    const result = solveThermalStructuralCoupling({
      mesh,
      E,
      nu,
      alpha,
      thermal: { heat },
      constraints: [{ nodes: [0], ux: 0, uy: 0, uz: 0 }],
      cg: { tol: 1e-12 },
    });
    // The heated region expands: the centre of the top face moves up.
    expect(result.maxDisplacement).toBeGreaterThan(0);
    let hottest = 0;
    for (let i = 0; i < result.temperature.length; i += 1) {
      hottest = Math.max(hottest, result.temperature[i]!);
    }
    expect(hottest).toBeGreaterThan(0);
  });
});
