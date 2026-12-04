// ==========================================================================
// Verification suite of the geometrically nonlinear 3-D solid solver (R1.2).
//
// Covered
//   1. the consistent tangent of the total-Lagrangian formulation against a
//      finite-difference Jacobian of the internal force (this is what pins
//      down the geometric stiffness),
//   2. the convergence of a uniaxial tension case with plastic necking,
//   3. a load/unload path that returns to the undeformed state without any
//      residual drift,
//   4. the agreement with the small-strain linear elasticity solution.
//
// Conventions
//   - The Newton driver of `solve/newton.ts` ramps the load over the load
//     increments; `loadFactors` allows a non-monotonic path (the unloading
//     path of test 3 uses [1, 0.5, 0]).
//   - The J2 material of `physics/plasticity.ts` is used for the plastic
//     case; its yield condition reads ||dev(σ)|| = √(2/3)·(σy0 + H·εp_eq),
//     i.e. the von Mises stress never exceeds the current yield stress.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import {
  SolidMesh,
  hexMeshToSolid,
  toHex20Mesh,
} from '@ergalics/sci-kernels/fem/mesh/elements';
import { rectHexMesh } from '@ergalics/sci-kernels/fem/mesh/hex';
import { solveElasticity3DQuadratic } from '@ergalics/sci-kernels/fem/physics/elasticity3dQuadratic';
import {
  evaluateNonlinearInternalForceAndTangent,
  solveNonlinearElasticity3D,
  solveNonlinearPlasticity3D,
} from '@ergalics/sci-kernels/fem/physics/nonlinear3d';

// ---- helpers ---------------------------------------------------------------

/** Von Mises stress of a 6-component Voigt stress. */
function vonMises(stress: ArrayLike<number>, offset: number): number {
  const sxx = stress[offset]!;
  const syy = stress[offset + 1]!;
  const szz = stress[offset + 2]!;
  const sxy = stress[offset + 3]!;
  const syz = stress[offset + 4]!;
  const szx = stress[offset + 5]!;
  return Math.sqrt(
    0.5 * ((sxx - syy) ** 2 + (syy - szz) ** 2 + (szz - sxx) ** 2) +
      3 * (sxy * sxy + syz * syz + szx * szx),
  );
}

/** Nodes of a bar that are clamped (x = 0) and of its loaded end (x = L). */
function barEnds(mesh: SolidMesh, length: number): { clamp: number[]; tip: number[] } {
  const clamp: number[] = [];
  const tip: number[] = [];
  for (let i = 0; i < mesh.nodes.length / 3; i += 1) {
    const x = mesh.nodes[i * 3]!;
    if (Math.abs(x) < 1e-12) clamp.push(i);
    if (Math.abs(x - length) < 1e-12) tip.push(i);
  }
  return { clamp, tip };
}

/**
 * Bar with a reduced cross-section in its second half: the geometric
 * imperfection concentrates the plastic flow (the necking) in the thin part.
 */
function notchedBar(
  nx: number,
  ny: number,
  nz: number,
  length: number,
  width: number,
  thin: number,
): SolidMesh {
  const id = (i: number, j: number, k: number): number => (k * (ny + 1) + j) * (nx + 1) + i;
  const scale = (i: number): number => (i < nx / 2 ? 1 : thin);
  const coords: number[] = [];
  for (let k = 0; k <= nz; k += 1) {
    for (let j = 0; j <= ny; j += 1) {
      for (let i = 0; i <= nx; i += 1) {
        const s = scale(i);
        coords.push((i * length) / nx, (j * s * width) / ny, (k * s * width) / nz);
      }
    }
  }
  const elements = [];
  for (let k = 0; k < nz; k += 1) {
    for (let j = 0; j < ny; j += 1) {
      for (let i = 0; i < nx; i += 1) {
        elements.push({
          nodes: [
            id(i, j, k), id(i + 1, j, k), id(i + 1, j + 1, k), id(i, j + 1, k),
            id(i, j, k + 1), id(i + 1, j, k + 1), id(i + 1, j + 1, k + 1), id(i, j + 1, k + 1),
          ],
          tag: 0,
        });
      }
    }
  }
  return {
    kind: 'hex8',
    nodes: Float64Array.from(coords),
    nodeTags: new Int32Array(coords.length / 3),
    elements,
  };
}

/** Read one entry of a CSR matrix (0 when the entry is not stored). */
function csrEntry(
  matrix: { rowPtr: Int32Array; colIdx: Int32Array; values: Float64Array },
  row: number,
  col: number,
): number {
  for (let k = matrix.rowPtr[row]!; k < matrix.rowPtr[row + 1]!; k += 1) {
    if (matrix.colIdx[k] === col) return matrix.values[k]!;
  }
  return 0;
}

// ---- the test suite --------------------------------------------------------

describe('R1.2 — geometrically nonlinear 3-D solid solver', () => {
  it('builds a consistent tangent (finite-difference check of the geometric stiffness)', () => {
    const hex = rectHexMesh(1.1, 0.9, 1.3, 1, 1, 1);
    const mesh = hexMeshToSolid(hex);
    const ndof = 3 * (mesh.nodes.length / 3);
    const displacement = new Float64Array(ndof);
    for (let i = 0; i < ndof; i += 1) displacement[i] = 0.01 * Math.sin(2.7 * (i + 1));

    const { tangent } = evaluateNonlinearInternalForceAndTangent(displacement, mesh, {
      E: 1000,
      nu: 0.3,
    });

    // The analytic tangent must be the Jacobian of the internal force.
    const eps = 1e-7;
    let maxDifference = 0;
    for (let col = 0; col < ndof; col += 1) {
      const up = Float64Array.from(displacement);
      up[col] = up[col]! + eps;
      const um = Float64Array.from(displacement);
      um[col] = um[col]! - eps;
      const fp = evaluateNonlinearInternalForceAndTangent(up, mesh, { E: 1000, nu: 0.3 }).force;
      const fm = evaluateNonlinearInternalForceAndTangent(um, mesh, { E: 1000, nu: 0.3 }).force;
      for (let row = 0; row < ndof; row += 1) {
        const fd = (fp[row]! - fm[row]!) / (2 * eps);
        maxDifference = Math.max(maxDifference, Math.abs(fd - csrEntry(tangent, row, col)));
      }
    }
    // The finite-difference truncation error is O(eps²).
    expect(maxDifference).toBeLessThan(1e-5);

    // The tangent of a conservative system is symmetric.
    let asymmetry = 0;
    for (let row = 0; row < ndof; row += 1) {
      for (let col = 0; col < ndof; col += 1) {
        asymmetry = Math.max(
          asymmetry,
          Math.abs(csrEntry(tangent, row, col) - csrEntry(tangent, col, row)),
        );
      }
    }
    expect(asymmetry).toBeLessThan(1e-8 * Math.max(1, csrEntry(tangent, 0, 0)));
  }, 120000);

  it('converges a uniaxial tension case with plastic necking', () => {
    const length = 4;
    const width = 1;
    const E = 200000;
    const nu = 0.3;
    const yieldStress = 250;
    const hardening = 1000;
    const mesh = notchedBar(8, 2, 2, length, width, 0.6);
    const { clamp, tip } = barEnds(mesh, length);

    // A total axial force between the yield force of the thin section
    // (0.6²·σy = 90) and the one of the thick section (1²·σy = 250): only the
    // thin part yields, so the plastic flow localises there.
    const force = 120;
    const pointLoads = tip.map((node) => ({ node, fx: force / tip.length, fy: 0, fz: 0 }));

    const result = solveNonlinearPlasticity3D({
      mesh,
      E,
      nu,
      constraints: [{ nodes: clamp, ux: 0, uy: 0, uz: 0 }],
      pointLoads,
      loadSteps: 8,
      plasticity: { E, nu, yieldStress, hardening },
    });

    expect(result.converged).toBe(true);
    expect(result.iterations).toBeGreaterThan(0);
    expect(result.incrementIterations.length).toBe(8);
    expect(result.residual).toBeLessThan(1e-8);

    // The bar yielded: the accumulated equivalent plastic strain is positive.
    const plastic = result.equivalentPlasticStrain;
    expect(Math.max(...plastic)).toBeGreaterThan(1e-4);

    // The necking localises in the thin half of the bar (the imperfection).
    // The elements are ordered with the x index running fastest.
    const mean = (values: number[]): number =>
      values.reduce((sum, v) => sum + v, 0) / Math.max(1, values.length);
    const thinPart = plastic.filter((_, index) => index % 8 >= 4);
    const thickPart = plastic.filter((_, index) => index % 8 < 4);
    expect(mean(thinPart)).toBeGreaterThan(3 * mean(thickPart));
    expect(Math.max(...thinPart)).toBeGreaterThan(Math.max(...thickPart));

    // The yield criterion is respected at every Gauss point.
    expect(result.plasticStates.length).toBe(result.gaussStress.length / 6);
    for (let g = 0; g < result.plasticStates.length; g += 1) {
      const eqp = result.plasticStates[g]!.equivalentPlasticStrain;
      const limit = yieldStress + hardening * eqp;
      expect(vonMises(result.gaussStress, g * 6)).toBeLessThanOrEqual(limit * (1 + 1e-9) + 1e-6);
    }
  }, 300000);

  it('returns to the undeformed state on a load/unload path', () => {
    const length = 4;
    const width = 1;
    const E = 200000;
    const nu = 0.3;
    const hex = rectHexMesh(length, width, width, 4, 2, 2);
    const mesh = toHex20Mesh(hex);
    const { clamp, tip } = barEnds(mesh, length);

    const pointLoads = tip.map((node) => ({ node, fx: 5000 / tip.length, fy: 0, fz: 0 }));
    const loaded = solveNonlinearElasticity3D({
      mesh,
      E,
      nu,
      constraints: [{ nodes: clamp, ux: 0, uy: 0, uz: 0 }],
      pointLoads,
      loadSteps: 4,
    });
    expect(loaded.converged).toBe(true);
    expect(loaded.maxDisplacement).toBeGreaterThan(0);

    // Unload: the load factor goes 1 → 0.5 → 0.25 → 0 while the converged
    // state of the loading phase is the initial guess.
    const unloaded = solveNonlinearElasticity3D({
      mesh,
      E,
      nu,
      constraints: [{ nodes: clamp, ux: 0, uy: 0, uz: 0 }],
      pointLoads,
      loadSteps: 3,
      loadFactors: [0.5, 0.25, 0],
      initial: loaded.displacement,
    });
    expect(unloaded.converged).toBe(true);
    // No residual drift: the structure is back at the undeformed state.
    expect(unloaded.maxDisplacement / loaded.maxDisplacement).toBeLessThan(1e-6);
  }, 300000);

  it('agrees with the small-strain linear elasticity solution', () => {
    const length = 4;
    const width = 1;
    const E = 200000;
    const nu = 0.3;
    const hex = rectHexMesh(length, width, width, 3, 2, 2);
    const mesh = toHex20Mesh(hex);
    const { clamp, tip } = barEnds(mesh, length);

    // A small axial force: the geometric correction of the total-Lagrangian
    // solution is of the order of the axial strain (σ/E), so the deviation
    // from the small-strain solution stays below 1e-3.
    const pointLoads = tip.map((node) => ({ node, fx: 50 / tip.length, fy: 0, fz: 0 }));
    const constraints = [{ nodes: clamp, ux: 0, uy: 0, uz: 0 }];

    const linear = solveElasticity3DQuadratic({ mesh, E, nu, constraints, pointLoads });
    const nonlinear = solveNonlinearElasticity3D({
      mesh,
      E,
      nu,
      constraints,
      pointLoads,
      loadSteps: 4,
    });
    expect(nonlinear.converged).toBe(true);

    // Relative deviation of the whole displacement field.
    let reference = 0;
    for (let i = 0; i < linear.displacement.length; i += 1) {
      reference = Math.max(reference, Math.abs(linear.displacement[i]!));
    }
    let difference = 0;
    for (let i = 0; i < linear.displacement.length; i += 1) {
      difference = Math.max(
        difference,
        Math.abs(nonlinear.displacement[i]! - linear.displacement[i]!),
      );
    }
    expect(difference / reference).toBeLessThan(1e-3);
  }, 300000);
});
