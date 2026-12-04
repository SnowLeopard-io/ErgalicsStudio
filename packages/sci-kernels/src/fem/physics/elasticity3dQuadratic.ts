// ==========================================================================
// FEM core — 3-D linear elasticity on the quadratic solid elements
// (Tet10 / Hex20, with Tet4 / Hex8 dispatched to the same interface).
//
// The solver reuses the generic quadratic-element assembler and the shared
// boundary-condition / linear-solve helpers of the FEM kernel:
//
//   K = Σ_e Σ_gp w·detJ·Bᵀ·D·B          (3 DOF per node)
//   K·u = f                              (f = body force + point loads)
//   u  = CG⁻¹(K, f)                      (Dirichlet data imposed by elimination)
//
// Stress recovery
// ----------------
// The strain and the stress of an element are recovered at the element
// centroid (the origin of the reference cube for the hexahedra, the
// barycentric point (¼,¼,¼) for the tetrahedra). For a linear displacement
// field the centroid value is exact for the linear elements; for the
// quadratic elements it is the value of the (smooth) stress field at the
// element centre.
// ==========================================================================

import { CgOptions } from '../solve/cg';
import { solveStationarySystem } from '../solve/stationary';
import { DofValue, applyDirichlet, enforceDirichletValues } from '../bc/dirichlet';
import { isotropicD3D } from './elasticity3d';
import { NodeConstraint3D } from './elasticity3d';
import {
  ElementMaterial,
  assembleQuadratic3DStiffness,
  assembleSolidBodyForce,
} from '../assemble/quadratic3d';
import { SolidMesh, solidNodeCount } from '../mesh/elements';
import {
  elementCentroidNatural,
  elementStrainFromDisplacement,
} from '../mesh/quadratic3d';

/** Boundary-value problem on a quadratic solid mesh. */
export interface Elasticity3DQuadraticProblem {
  /** Solid mesh (tet4 / tet10 / hex8 / hex20). */
  mesh: SolidMesh;
  /** Young's modulus, constant or per element tag. */
  E?: ElementMaterial;
  /** Poisson ratio, constant or per element tag. */
  nu?: ElementMaterial;
  /** Dirichlet supports (node indices refer to the global node numbering). */
  constraints?: NodeConstraint3D[];
  /** Concentrated nodal forces. */
  pointLoads?: Array<{ node: number; fx: number; fy: number; fz: number }>;
  /** Constant body force per unit reference volume. */
  bodyForce?: { fx?: number; fy?: number; fz?: number };
  /** CG options for the linear solve. */
  cg?: CgOptions;
}

/** Result of the quadratic 3-D linear elasticity solve. */
export interface FemElasticity3DQuadraticResult {
  mesh: SolidMesh;
  /** Nodal displacement [ux0,uy0,uz0, ux1,...]. */
  displacement: Float64Array;
  /** Per-element strain [εxx,εyy,εzz,γxy,γyz,γzx], flat 6·nElem (centroid). */
  elementStrain: Float64Array;
  /** Per-element stress, flat 6·nElem (centroid). */
  elementStress: Float64Array;
  /** Largest nodal displacement magnitude. */
  maxDisplacement: number;
  /** CG iterations. */
  iterations: number;
  /** Final relative residual of the linear solve. */
  residual: number;
}

/**
 * Solve a 3-D linear elasticity problem on a solid mesh with quadratic
 * (or linear) elements.
 */
export function solveElasticity3DQuadratic(
  problem: Elasticity3DQuadraticProblem,
): FemElasticity3DQuadraticResult {
  const { mesh } = problem;
  const nodeCount = solidNodeCount(mesh);
  const ndof = 3 * nodeCount;
  const E = problem.E ?? 1;
  const nu = problem.nu ?? 0.3;

  const K = assembleQuadratic3DStiffness(mesh, E, nu);

  const load = new Float64Array(ndof);
  if (problem.bodyForce) {
    const body = assembleSolidBodyForce(
      mesh,
      problem.bodyForce.fx ?? 0,
      problem.bodyForce.fy ?? 0,
      problem.bodyForce.fz ?? 0,
    );
    for (let i = 0; i < ndof; i += 1) load[i] = load[i]! + body[i]!;
  }
  for (const pl of problem.pointLoads ?? []) {
    load[3 * pl.node] = load[3 * pl.node]! + pl.fx;
    load[3 * pl.node + 1] = load[3 * pl.node + 1]! + pl.fy;
    load[3 * pl.node + 2] = load[3 * pl.node + 2]! + pl.fz;
  }

  const dofs: DofValue[] = [];
  for (const c of problem.constraints ?? []) {
    for (const node of c.nodes) {
      if (c.ux !== undefined) dofs.push({ dof: 3 * node, value: c.ux });
      if (c.uy !== undefined) dofs.push({ dof: 3 * node + 1, value: c.uy });
      if (c.uz !== undefined) dofs.push({ dof: 3 * node + 2, value: c.uz });
    }
  }
  applyDirichlet(K, load, dofs);
  const solved = solveStationarySystem(K, load, problem.cg);
  enforceDirichletValues(solved.solution, dofs);

  const { strain, stress } = recoverSolidStress(mesh, solved.solution, E, nu);

  let maxDisp = 0;
  for (let i = 0; i < nodeCount; i += 1) {
    maxDisp = Math.max(maxDisp, Math.hypot(
      solved.solution[3 * i]!,
      solved.solution[3 * i + 1]!,
      solved.solution[3 * i + 2]!,
    ));
  }

  return {
    mesh,
    displacement: solved.solution,
    elementStrain: strain,
    elementStress: stress,
    maxDisplacement: maxDisp,
    iterations: solved.iterations,
    residual: solved.residual,
  };
}

/**
 * Recover the strain and the stress of every element at its centroid.
 */
export function recoverSolidStress(
  mesh: SolidMesh,
  displacement: ArrayLike<number>,
  E: ElementMaterial,
  nu: ElementMaterial,
): { strain: Float64Array; stress: Float64Array } {
  const nElem = mesh.elements.length;
  const strain = new Float64Array(nElem * 6);
  const stress = new Float64Array(nElem * 6);
  const natural = elementCentroidNatural(mesh.kind);
  for (let e = 0; e < nElem; e += 1) {
    const el = mesh.elements[e]!;
    const nodeCount = el.nodes.length;
    const coords = new Float64Array(nodeCount * 3);
    const ue = new Float64Array(nodeCount * 3);
    for (let a = 0; a < nodeCount; a += 1) {
      const n = el.nodes[a]!;
      coords[a * 3] = mesh.nodes[n * 3]!;
      coords[a * 3 + 1] = mesh.nodes[n * 3 + 1]!;
      coords[a * 3 + 2] = mesh.nodes[n * 3 + 2]!;
      ue[a * 3] = displacement[3 * n]!;
      ue[a * 3 + 1] = displacement[3 * n + 1]!;
      ue[a * 3 + 2] = displacement[3 * n + 2]!;
    }
    const eps = elementStrainFromDisplacement(mesh.kind, coords, natural, ue);
    for (let r = 0; r < 6; r += 1) strain[e * 6 + r] = eps[r]!;
    const eMod = typeof E === 'function' ? E(el.tag) : E;
    const eNu = typeof nu === 'function' ? nu(el.tag) : nu;
    const D = isotropicD3D(eMod, eNu);
    for (let r = 0; r < 6; r += 1) {
      let s = 0;
      for (let c = 0; c < 6; c += 1) s += D[r * 6 + c]! * eps[c]!;
      stress[e * 6 + r] = s;
    }
  }
  return { strain, stress };
}
