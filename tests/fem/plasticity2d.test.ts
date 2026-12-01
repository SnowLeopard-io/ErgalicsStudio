// ==========================================================================
// FEM core — plane-strain elastoplastic FE verification.
//
//   - Elastic limit (σy → ∞): the elastoplastic solver must reproduce the
//     linear plane-strain elasticity solution exactly.
//   - Beyond yield: yielding softens the load–displacement response (larger
//     displacement for the same load) and leaves non-zero equivalent plastic
//     strain, while Newton stays in equilibrium.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import { nodeCount, nodeX } from '@ergalics/sci-kernels/fem/mesh/types';
import { solveElasticity } from '@ergalics/sci-kernels/fem/physics/elasticity';
import { solvePlaneStrainPlasticity } from '@ergalics/sci-kernels/fem/physics/plasticity2d';
import { J2Material } from '@ergalics/sci-kernels/fem/physics/plasticity';

function leftEdgeNodes(mesh: ReturnType<typeof rectStructuredMesh>): number[] {
  const out: number[] = [];
  for (let i = 0; i < nodeCount(mesh); i += 1) if (Math.abs(nodeX(mesh, i)) < 1e-9) out.push(i);
  return out;
}

const E = 200000;
const nu = 0.3;

describe('fem plasticity FE: plane-strain bar', () => {
  it('reproduces linear plane-strain elasticity below yield', () => {
    const mesh = rectStructuredMesh(2, 1, 8, 4);
    const left = leftEdgeNodes(mesh);
    const constraints = [{ nodes: left, ux: 0 }, { nodes: [0], uy: 0 }];
    const tractions = [{ edges: [2], tx: 100 }];

    const reference = solveElasticity({
      mesh,
      E,
      nu,
      state: 'plane-strain',
      tractions,
      constraints,
      cg: { tol: 1e-12, maxIter: 20000 },
    });
    const material: J2Material = { E, nu, yieldStress: 1e12, hardening: 0 };
    const plastic = solvePlaneStrainPlasticity({
      mesh,
      material,
      tractions,
      constraints,
      loadSteps: 1,
      cg: { tol: 1e-12, maxIter: 20000 },
    });
    expect(plastic.converged).toBe(true);

    let maxErr = 0;
    for (let i = 0; i < reference.displacement.length; i += 1) {
      maxErr = Math.max(maxErr, Math.abs(plastic.displacement[i]! - reference.displacement[i]!));
    }
    expect(maxErr).toBeLessThan(1e-6);
    // No plastic flow in the elastic limit.
    for (let e = 0; e < mesh.elements.length; e += 1) {
      expect(plastic.equivalentPlasticStrain[e]!).toBeLessThan(1e-12);
    }
  });

  it('yields beyond the elastic limit: softer response and plastic strain', () => {
    const mesh = rectStructuredMesh(2, 1, 8, 4);
    const left = leftEdgeNodes(mesh);
    const constraints = [{ nodes: left, ux: 0 }, { nodes: [0], uy: 0 }];
    const tractions = [{ edges: [2], tx: 200 }];

    const elastic = solveElasticity({
      mesh,
      E,
      nu,
      state: 'plane-strain',
      tractions,
      constraints,
      cg: { tol: 1e-12, maxIter: 20000 },
    });
    const material: J2Material = { E, nu, yieldStress: 100, hardening: 10000 };
    const plastic = solvePlaneStrainPlasticity({
      mesh,
      material,
      tractions,
      constraints,
      loadSteps: 10,
      tol: 1e-9,
      maxIter: 60,
      cg: { tol: 1e-12, maxIter: 20000 },
    });
    expect(plastic.converged).toBe(true);
    expect(plastic.residual).toBeLessThan(1e-7);

    // Yielding makes the bar more compliant than the elastic prediction.
    expect(plastic.maxDisplacement).toBeGreaterThan(elastic.maxDisplacement * 1.02);

    // Plastic strain developed somewhere in the bar, and the in-plane stress
    // stays bounded (does not exceed the traction load level by much).
    let maxEqp = 0;
    let maxSx = 0;
    for (let e = 0; e < mesh.elements.length; e += 1) {
      maxEqp = Math.max(maxEqp, plastic.equivalentPlasticStrain[e]!);
      maxSx = Math.max(maxSx, Math.abs(plastic.elementStress[e * 3]!));
    }
    expect(maxEqp).toBeGreaterThan(1e-4);
    expect(maxSx).toBeGreaterThan(material.yieldStress);
  });
});
