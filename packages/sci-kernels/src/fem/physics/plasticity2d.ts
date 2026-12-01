// ==========================================================================
// FEM core — plane-strain elastoplastic FE solver (small strain, J2 with
// linear isotropic hardening) built on the generic Newton driver.
//
// Each P1 triangle carries a constant strain state and a committed material
// state (plastic strain + equivalent plastic strain). A Newton increment
// evaluates, per element:
//   - total strain ε = B·u   (εzz = γyz = γzx = 0 for plane strain),
//   - radial return σ = RETURN(ε, εp_committed) with consistent tangent C_ep,
//   - internal force f_int = ∫ Bᵀ·σ dΩ and tangent K_T = ∫ Bᵀ·C_ep^red·B dΩ,
// then solves the global residual R = f_int − λ·f_ext with the Newton driver.
// The trial material state is committed only once the increment converges.
//
// In the elastic limit (σy → ∞) the solver reproduces the linear plane-strain
// elasticity solution exactly; beyond yield it softens the load–displacement
// response (verified in tests).
// ==========================================================================

import { CsrBuilder } from '../assemble/stiffness';
import { assembleEdgeLoad, selectBoundaryEdges } from '../assemble/load';
import { DofValue } from '../bc/dirichlet';
import { PlanarMesh, nodeCount } from '../mesh/types';
import { p1Basis } from '../assemble/basis';
import { recoverElementStrain } from '../post/stress';
import { CgOptions } from '../solve/cg';
import { newtonSolve } from '../solve/newton';
import { DisplacementConstraint, TractionSpec } from './elasticity';
import { initialJ2State, j2ReturnMapping, J2Material, J2State } from './plasticity';

export interface PlaneStrainPlasticityProblem {
  mesh: PlanarMesh;
  /** Elastoplastic material (E, ν, σy0, H). ν must lie in (−1, 0.5). */
  material: J2Material;
  /** Out-of-plane thickness (default 1). */
  thickness?: number;
  /** Fixed displacement supports. */
  constraints?: DisplacementConstraint[];
  /** Surface tractions on boundary edge tags. */
  tractions?: TractionSpec[];
  /** Constant body force per unit volume. */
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

export interface FemPlasticity2DResult {
  mesh: PlanarMesh;
  /** Nodal displacement [ux0, uy0, ux1, ...]. */
  displacement: Float64Array;
  /** Per-element in-plane stress [σxx, σyy, τxy], flat 3·nElem. */
  elementStress: Float64Array;
  /** Per-element in-plane strain [εx, εy, γxy], flat 3·nElem. */
  elementStrain: Float64Array;
  /** Per-element accumulated equivalent plastic strain. */
  equivalentPlasticStrain: Float64Array;
  maxDisplacement: number;
  iterations: number;
  residual: number;
  converged: boolean;
  incrementIterations: number[];
}

/** In-plane Voigt indices [xx, yy, xy] within the 6-component stress vector. */
const IN_PLANE = [0, 1, 3] as const;

/**
 * Solve a plane-strain elastoplastic boundary-value problem with load-stepped
 * Newton–Raphson. Returns the displacement field plus per-element stress,
 * strain and equivalent plastic strain.
 */
export function solvePlaneStrainPlasticity(problem: PlaneStrainPlasticityProblem): FemPlasticity2DResult {
  const { mesh, material } = problem;
  if (!(material.E > 0) || !(material.nu > -1 && material.nu < 0.5)) {
    throw new Error('fem: plasticity requires E > 0 and −1 < ν < 0.5');
  }
  if (!(material.yieldStress > 0)) throw new Error('fem: plasticity requires a positive yield stress');
  const n = nodeCount(mesh);
  const ndof = 2 * n;
  const thickness = problem.thickness ?? 1;
  if (!(thickness > 0)) throw new Error('fem: plasticity thickness must be positive');

  // Committed material state per element (advanced once per converged step).
  let committed: J2State[] = mesh.elements.map(() => initialJ2State());
  const trial: J2State[] = mesh.elements.map(() => initialJ2State());

  // Build the constant external load vector (tractions + body force + points).
  const fext = new Float64Array(ndof);
  if (problem.tractions) {
    for (const tr of problem.tractions) {
      const selected = selectBoundaryEdges(mesh, tr.edges);
      const lx = assembleEdgeLoad(mesh, selected, tr.tx ?? 0, 2, 0, thickness);
      const ly = assembleEdgeLoad(mesh, selected, tr.ty ?? 0, 2, 1, thickness);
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
      const share = (area * thickness) / 3;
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
      const gx = [g[0]!, g[2]!, g[4]!];
      const gy = [g[1]!, g[3]!, g[5]!];
      const nodeIdx = [el.a, el.b, el.c];
      // Total engineering strain from nodal displacements.
      let ex = 0;
      let ey = 0;
      let gxy = 0;
      for (let a = 0; a < 3; a += 1) {
        const ux = u[2 * nodeIdx[a]!]!;
        const uy = u[2 * nodeIdx[a]! + 1]!;
        ex += ux * gx[a]!;
        ey += uy * gy[a]!;
        gxy += ux * gy[a]! + uy * gx[a]!;
      }
      // Plane strain: εzz = γyz = γzx = 0.
      const strain6 = new Float64Array([ex, ey, 0, gxy, 0, 0]);
      const ret = j2ReturnMapping(material, strain6, committed[e]!);
      trial[e] = ret.state;
      const s = ret.stress;
      const weight = basis.area * thickness;
      for (let a = 0; a < 3; a += 1) {
        const dofX = 2 * nodeIdx[a]!;
        const dofY = dofX + 1;
        fint[dofX] = fint[dofX]! + weight * (gx[a]! * s[0]! + gy[a]! * s[3]!);
        fint[dofY] = fint[dofY]! + weight * (gy[a]! * s[1]! + gx[a]! * s[3]!);
      }
      // Tangent: restrict the 6×6 consistent tangent to the in-plane block.
      const C = ret.tangent;
      // Per node the 3×2 strain-displacement matrix B_a = [[gx,0],[0,gy],[gy,gx]].
      for (let a = 0; a < 3; a += 1) {
        const bax = [gx[a]!, 0, gy[a]!];
        const bay = [0, gy[a]!, gx[a]!];
        for (let b = 0; b < 3; b += 1) {
          const bbx = [gx[b]!, 0, gy[b]!];
          const bby = [0, gy[b]!, gx[b]!];
          const block = (ba: number[], bbv: number[]): number => {
            let acc = 0;
            for (let r = 0; r < 3; r += 1) {
              for (let c = 0; c < 3; c += 1) {
                acc += ba[r]! * C[IN_PLANE[r]! * 6 + IN_PLANE[c]!]! * bbv[c]!;
              }
            }
            return acc * weight;
          };
          builder.add(2 * nodeIdx[a]!, 2 * nodeIdx[b]!, block(bax, bbx));
          builder.add(2 * nodeIdx[a]!, 2 * nodeIdx[b]! + 1, block(bax, bby));
          builder.add(2 * nodeIdx[a]! + 1, 2 * nodeIdx[b]!, block(bay, bbx));
          builder.add(2 * nodeIdx[a]! + 1, 2 * nodeIdx[b]! + 1, block(bay, bby));
        }
      }
    }
    const residual = new Float64Array(ndof);
    for (let i = 0; i < ndof; i += 1) residual[i] = fint[i]! - lambda * fext[i]!;
    return {
      residual,
      tangent: builder.toCsr(),
      commit: () => {
        const next: J2State[] = new Array(trial.length);
        for (let e = 0; e < trial.length; e += 1) {
          const state = trial[e]!;
          next[e] = {
            plasticStrain: Float64Array.from(state.plasticStrain),
            equivalentPlasticStrain: state.equivalentPlasticStrain,
          };
        }
        committed = next;
      },
    };
  };

  const solved = newtonSolve(ndof, evaluate, {
    loadSteps: problem.loadSteps ?? 1,
    dirichlet: dofs,
    tol: problem.tol ?? 1e-9,
    maxIter: problem.maxIter ?? 50,
    cg: problem.cg,
  });

  // Final post-processing from the converged displacement field.
  const displacement = solved.displacement;
  const elementStrain = recoverElementStrain(mesh, displacement);
  const elementStress = new Float64Array(mesh.elements.length * 3);
  const equivalentPlasticStrain = new Float64Array(mesh.elements.length);
  for (let e = 0; e < mesh.elements.length; e += 1) {
    const strain6 = new Float64Array([
      elementStrain[e * 3]!,
      elementStrain[e * 3 + 1]!,
      0,
      elementStrain[e * 3 + 2]!,
      0,
      0,
    ]);
    const ret = j2ReturnMapping(material, strain6, committed[e]!);
    elementStress[e * 3] = ret.stress[0]!;
    elementStress[e * 3 + 1] = ret.stress[1]!;
    elementStress[e * 3 + 2] = ret.stress[3]!;
    equivalentPlasticStrain[e] = ret.state.equivalentPlasticStrain;
  }

  let maxDisp = 0;
  for (let i = 0; i < n; i += 1) {
    maxDisp = Math.max(maxDisp, Math.hypot(displacement[2 * i]!, displacement[2 * i + 1]!));
  }

  return {
    mesh,
    displacement,
    elementStress,
    elementStrain,
    equivalentPlasticStrain,
    maxDisplacement: maxDisp,
    iterations: solved.iterations,
    residual: solved.residual,
    converged: solved.converged,
    incrementIterations: solved.incrementIterations,
  };
}
