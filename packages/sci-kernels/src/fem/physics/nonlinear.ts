// ==========================================================================
// FEM core — Total Lagrangian geometric nonlinearity for P1 triangles
// (plane strain / plane stress) with a Saint-Venant–Kirchhoff material.
//
// Kinematics: F = I + ∇₀u, Green–Lagrange strain E = ½(FᵀF − I) (constant
// per P1 element), second Piola stress S = C:E with the reduced plane
// constitutive matrix. The internal force and tangent are integrated exactly
// over the reference configuration:
//
//   f_int = ∫ B_Lᵀ·S dV₀          (B_L: dE/du including the quadratic terms)
//   K_T   = ∫ (B_Lᵀ·C·B_L + Gᵀ·S̄·G) dV₀
//           (material tangent + geometric stiffness G·S̄·Gᵀ)
//
// For vanishing load the linearisation reproduces the small-strain P1
// elasticity solution; under tension the response stiffens (verified in
// tests). External loads are reference-configuration (dead) loads.
// ==========================================================================

import { CsrBuilder } from '../assemble/stiffness';
import { assembleEdgeLoad, selectBoundaryEdges } from '../assemble/load';
import { DofValue } from '../bc/dirichlet';
import { PlanarMesh, nodeCount } from '../mesh/types';
import { p1Basis } from '../assemble/basis';
import { CgOptions } from '../solve/cg';
import { newtonSolve } from '../solve/newton';
import { constitutiveMatrix, DisplacementConstraint, PlaneState, TractionSpec } from './elasticity';

export interface TotalLagrangianProblem {
  mesh: PlanarMesh;
  /** Young's modulus (default 1). */
  E?: number;
  /** Poisson ratio (default 0.3). */
  nu?: number;
  /** Plane stress (default) or plane strain. */
  state?: PlaneState;
  /** Out-of-plane thickness (default 1). */
  thickness?: number;
  /** Fixed displacement supports. */
  constraints?: DisplacementConstraint[];
  /** Surface tractions on boundary edge tags (reference configuration). */
  tractions?: TractionSpec[];
  /** Constant body force per unit reference volume. */
  bodyForce?: { fx?: number; fy?: number };
  /** Nodal point loads. */
  pointLoads?: Array<{ node: number; fx: number; fy: number }>;
  /** Number of load increments (default 1). */
  loadSteps?: number;
  /** Newton tolerance (default 1e-9). */
  tol?: number;
  /** Newton iterations per increment (default 50). */
  maxIter?: number;
  /** CG options for the tangent solve. */
  cg?: CgOptions;
}

export interface FemTotalLagrangianResult {
  mesh: PlanarMesh;
  /** Nodal displacement [ux0, uy0, ux1, ...]. */
  displacement: Float64Array;
  /** Per-element Green–Lagrange strain [E11, E22, γ12], flat 3·nElem. */
  elementStrain: Float64Array;
  /** Per-element second Piola stress [S11, S22, S12], flat 3·nElem. */
  elementStress: Float64Array;
  maxDisplacement: number;
  iterations: number;
  residual: number;
  converged: boolean;
  incrementIterations: number[];
}

/**
 * Solve a finite-deformation (Total Lagrangian, SVK) problem with
 * load-stepped Newton–Raphson.
 */
export function solveTotalLagrangian2D(problem: TotalLagrangianProblem): FemTotalLagrangianResult {
  const { mesh } = problem;
  const E = problem.E ?? 1;
  const nu = problem.nu ?? 0.3;
  if (!(E > 0) || !(nu > -1 && nu < 0.5)) throw new Error('fem: TL solver requires E > 0 and −1 < ν < 0.5');
  const state = problem.state ?? 'plane-stress';
  const thickness = problem.thickness ?? 1;
  if (!(thickness > 0)) throw new Error('fem: TL thickness must be positive');
  const n = nodeCount(mesh);
  const ndof = 2 * n;

  // Plane constitutive matrix ∂S/∂E in Voigt [E11, E22, γ12-eng] (3×3).
  const C = constitutiveMatrix(E, nu, state);

  // Constant reference-configuration external load.
  const fext = new Float64Array(ndof);
  if (problem.tractions) {
    for (const tr of problem.tractions) {
      const selected = selectBoundaryEdges(mesh, tr.edges);
      const tx = tr.tx ?? 0;
      const ty = tr.ty ?? 0;
      const lx = assembleEdgeLoad(mesh, selected, tx, 2, 0, thickness);
      const ly = assembleEdgeLoad(mesh, selected, ty, 2, 1, thickness);
      for (let i = 0; i < ndof; i += 1) fext[i] = fext[i]! + lx[i]! + ly[i]!;
    }
  }
  if (problem.bodyForce) {
    const fx = problem.bodyForce.fx ?? 0;
    const fy = problem.bodyForce.fy ?? 0;
    const nodes = mesh.nodes;
    for (const el of mesh.elements) {
      const area = Math.abs(
        0.5 * ((nodes[el.b * 2]! - nodes[el.a * 2]!) * (nodes[el.c * 2 + 1]! - nodes[el.a * 2 + 1]!) -
          (nodes[el.c * 2]! - nodes[el.a * 2]!) * (nodes[el.b * 2 + 1]! - nodes[el.a * 2 + 1]!)),
      );
      const share = area * thickness / 3;
      for (const nd of [el.a, el.b, el.c] as const) {
        fext[2 * nd] = fext[2 * nd]! + fx * share;
        fext[2 * nd + 1] = fext[2 * nd + 1]! + fy * share;
      }
    }
  }
  for (const pl of problem.pointLoads ?? []) {
    fext[2 * pl.node] = fext[2 * pl.node]! + pl.fx;
    fext[2 * pl.node + 1] = fext[2 * pl.node + 1]! + pl.fy;
  }

  const dofs: DofValue[] = [];
  for (const c of problem.constraints ?? []) {
    for (const node of c.nodes) {
      if (c.ux !== undefined) dofs.push({ dof: 2 * node, value: c.ux });
      if (c.uy !== undefined) dofs.push({ dof: 2 * node + 1, value: c.uy });
    }
  }

  const elementStrain = new Float64Array(mesh.elements.length * 3);
  const elementStress = new Float64Array(mesh.elements.length * 3);

  const evaluate = (u: Float64Array, lambda: number) => {
    const builder = new CsrBuilder(ndof, ndof);
    const fint = new Float64Array(ndof);
    const nodes = mesh.nodes;
    for (let e = 0; e < mesh.elements.length; e += 1) {
      const el = mesh.elements[e]!;
      const basis = p1Basis(
        nodes[el.a * 2]!, nodes[el.a * 2 + 1]!,
        nodes[el.b * 2]!, nodes[el.b * 2 + 1]!,
        nodes[el.c * 2]!, nodes[el.c * 2 + 1]!,
      );
      const g = basis.grad;
      const gX = [g[0]!, g[2]!, g[4]!]; // dNa/dX
      const gY = [g[1]!, g[3]!, g[5]!]; // dNa/dY
      const nodeIdx = [el.a, el.b, el.c];
      // Deformation gradient F = I + Σ gradN_a ⊗ u_a.
      let f11 = 1, f12 = 0, f21 = 0, f22 = 1;
      for (let a = 0; a < 3; a += 1) {
        const ux = u[2 * nodeIdx[a]!]!;
        const uy = u[2 * nodeIdx[a]! + 1]!;
        f11 += gX[a]! * ux;
        f12 += gX[a]! * uy;
        f21 += gY[a]! * ux;
        f22 += gY[a]! * uy;
      }
      // Green–Lagrange strain (engineering shear, constant per element).
      const E11 = 0.5 * (f11 * f11 + f21 * f21 - 1);
      const E22 = 0.5 * (f22 * f22 + f12 * f12 - 1);
      const g12 = f11 * f12 + f21 * f22;
      elementStrain[e * 3] = E11;
      elementStrain[e * 3 + 1] = E22;
      elementStrain[e * 3 + 2] = g12;
      // Second Piola stress S = C·E.
      const s11 = C[0]! * E11 + C[1]! * E22;
      const s22 = C[3]! * E11 + C[4]! * E22;
      const s12 = C[6]! * E11 + C[7]! * E22 + C[8]! * g12;
      elementStress[e * 3] = s11;
      elementStress[e * 3 + 1] = s22;
      elementStress[e * 3 + 2] = s12;
      const weight = basis.area * thickness;

      // Internal force f_int = w·B_Lᵀ·S with
      //   B_L(a) = [[F11 gX_a + F21 gY_a, 0],
      //             [0,                   F22 gY_a + F12 gX_a],
      //             [F12 gX_a + F22 gY_a, F11 gX_a + F21 gY_a]]
      for (let a = 0; a < 3; a += 1) {
        const blxx = f11 * gX[a]! + f21 * gY[a]!;
        const blyy = f22 * gY[a]! + f12 * gX[a]!;
        const blxyx = f12 * gX[a]! + f22 * gY[a]!;
        const blxyy = f11 * gX[a]! + f21 * gY[a]!;
        const dofX = 2 * nodeIdx[a]!;
        const dofY = dofX + 1;
        fint[dofX] = fint[dofX]! + weight * (blxx * s11 + blxyx * s12);
        fint[dofY] = fint[dofY]! + weight * (blyy * s22 + blxyy * s12);
      }
      // Tangent: material part B_Lᵀ·C·B_L + geometric part (g_a·g_b)·S̄.
      for (let a = 0; a < 3; a += 1) {
        const blaxx = f11 * gX[a]! + f21 * gY[a]!;
        const blayy = f22 * gY[a]! + f12 * gX[a]!;
        const blaxyx = f12 * gX[a]! + f22 * gY[a]!;
        const blaxyy = f11 * gX[a]! + f21 * gY[a]!;
        for (let b = 0; b < 3; b += 1) {
          const blbxx = f11 * gX[b]! + f21 * gY[b]!;
          const blbeyy = f22 * gY[b]! + f12 * gX[b]!;
          const blbyx = f12 * gX[b]! + f22 * gY[b]!;
          const blbyy = f11 * gX[b]! + f21 * gY[b]!;
          const gab = gX[a]! * gX[b]! + gY[a]! * gY[b]!;
          // Material: 2×2 block of B_aᵀ·C·B_b (B rows [E11, E22, γ12]).
          const mxx = blaxx * (C[0]! * blbxx + C[2]! * blbyx) + blaxyx * (C[6]! * blbxx + C[8]! * blbyx);
          const mxy = blaxx * (C[1]! * blbeyy + C[2]! * blbyy) + blaxyx * (C[7]! * blbeyy + C[8]! * blbyy);
          const myx = blayy * (C[3]! * blbxx + C[5]! * blbyx) + blaxyy * (C[6]! * blbxx + C[8]! * blbyx);
          const myy = blayy * (C[4]! * blbeyy + C[5]! * blbyy) + blaxyy * (C[7]! * blbeyy + C[8]! * blbyy);
          const dofA = 2 * nodeIdx[a]!;
          const dofB = 2 * nodeIdx[b]!;
          builder.add(dofA, dofB, weight * (mxx + gab * s11));
          builder.add(dofA, dofB + 1, weight * (mxy + gab * s12));
          builder.add(dofA + 1, dofB, weight * (myx + gab * s12));
          builder.add(dofA + 1, dofB + 1, weight * (myy + gab * s22));
        }
      }
    }
    const residual = new Float64Array(ndof);
    for (let i = 0; i < ndof; i += 1) residual[i] = fint[i]! - lambda * fext[i]!;
    return {
      residual,
      tangent: builder.toCsr(),
    };
  };

  const solved = newtonSolve(ndof, evaluate, {
    loadSteps: problem.loadSteps ?? 1,
    dirichlet: dofs,
    tol: problem.tol ?? 1e-9,
    maxIter: problem.maxIter ?? 50,
    cg: problem.cg,
  });

  let maxDisp = 0;
  const displacement = solved.displacement;
  for (let i = 0; i < n; i += 1) {
    maxDisp = Math.max(maxDisp, Math.hypot(displacement[2 * i]!, displacement[2 * i + 1]!));
  }

  return {
    mesh,
    displacement,
    elementStrain,
    elementStress,
    maxDisplacement: maxDisp,
    iterations: solved.iterations,
    residual: solved.residual,
    converged: solved.converged,
    incrementIterations: solved.incrementIterations,
  };
}
