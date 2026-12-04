// ==========================================================================
// FEM core — total-Lagrangian (geometrically nonlinear) 3-D solid solver
// with optional J2 elasto-plasticity.
//
// Kinematics
// ----------
// Total Lagrangian: the nodes stay attached to the material points, the
// deformation gradient and the Green–Lagrange strain are
//
//     F(X) = I + Σ_a u_a ⊗ ∇N_a(X)
//     E   = ½ (FᵀF − I)
//
// and the stress measure is the second Piola–Kirchhoff stress S = C : E.
//
// Internal force
// --------------
//     f_int = ∫ B_Lᵀ S dV0
//
// with the *exact* derivative of the Green strain
//
//     B_L[(i,j), 3a+k] = ½ ( ∂N_a/∂X_i · F_kj + F_ki · ∂N_a/∂X_j )
//
// In the Voigt form used here (engineering shear) this reads
//
//     row 0 (E_xx): g_ax F_kx
//     row 1 (E_yy): g_ay F_ky
//     row 2 (E_zz): g_az F_kz
//     row 3 (2E_xy): g_ax F_ky + g_ay F_kx
//     row 4 (2E_yz): g_ay F_kz + g_az F_ky
//     row 5 (2E_zx): g_az F_kx + g_ax F_kz
//
// The "w = Fᵀ∇N_a" form that circulates in the literature is *not* the exact
// derivative of E; using it produces a non-symmetric tangent. Both the strain
//–displacement matrix above and the geometric stiffness below were verified
// against a finite-difference Jacobian of the internal force.
//
// Consistent tangent
// ------------------
//     K_T = ∫ ( B_Lᵀ C B_L + Gᵀ S̄ G ) dV0
//
// with the initial-stress (geometric) part
//
//     K_geo[(b,n),(a,k)] = δ_kn · ∫ Σ_ij S̄_ij ∂N_a/∂X_i ∂N_b/∂X_j dV0
//
// (δ_kn is required: the derivative of B_L w.r.t. the displacement carries
// the Kronecker delta of the component index.)
//
// Elasto-plasticity
// -----------------
// The J2 return mapping of `physics/plasticity.ts` is reused: it maps a total
// strain onto the stress and returns a consistent 6×6 tangent together with
// the updated plastic state. Every Gauss point owns one state; the state is
// committed only when a load increment has converged, so the intermediate
// Newton trial states are discarded. The plastic strain lives in the same
// (Green) strain space as the total strain, which makes the model a
// "total-strain" plasticity written on the Green strain.
//
// Driver
// ------
// The load is ramped over `loadSteps` increments and every increment is
// solved by the shared Newton driver of `solve/newton.ts`
// (`newtonSolve`), which eliminates the Dirichlet DOFs and commits the
// material state once the increment has converged.
//
// Voigt conventions
// -----------------
//   strain = [εxx,εyy,εzz,γxy,γyz,γzx]   (engineering shear)
//   stress = [σxx,σyy,σzz,τxy,τyz,τzx]   (tensor shear)
// The Green strain is stored in the engineering-shear form (2E_xy), so the
// same isotropic stiffness matrix as the linear solver can be used.
// ==========================================================================

import { CgOptions } from '../solve/cg';
import { newtonSolve } from '../solve/newton';
import { DofValue } from '../bc/dirichlet';
import { CsrBuilder, CsrMatrix } from '../assemble/stiffness';
import { ElementMaterial, assembleSolidBodyForce } from '../assemble/quadratic3d';
import { SolidElementKind, SolidMesh, solidNodeCount } from '../mesh/elements';
import { NodeConstraint3D } from './elasticity3d';
import {
  J2Material,
  J2State,
  initialJ2State,
  isotropicElasticMatrix,
  j2ReturnMapping,
} from './plasticity';
import {
  HEX_QUADRATURE_2,
  HEX_QUADRATURE_3,
  TET_QUADRATURE_DEGREE2,
  TET_QUADRATURE_DEGREE4,
  elementJacobian,
} from '../mesh/quadratic3d';

// ---- problem / result description -----------------------------------------

/** Boundary-value problem of the geometrically nonlinear solid solver. */
export interface NonlinearElasticity3DProblem {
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
  /** Constant body force per unit reference volume (a dead load). */
  bodyForce?: { fx?: number; fy?: number; fz?: number };
  /** J2 material — when present the response is elasto-plastic. */
  plasticity?: J2Material;
  /** Number of load increments (default 1). */
  loadSteps?: number;
  /**
   * Multiplier of the external load at every load increment. When it is
   * omitted the load is ramped linearly from 0 to 1. A descending list
   * (e.g. `[1, 0.5, 0]`) realises an unloading path; the length must match
   * `loadSteps`.
   */
  loadFactors?: number[];
  /** Newton relative-residual tolerance (default 1e-10). */
  tol?: number;
  /** Newton iteration cap per increment (default 50). */
  maxIter?: number;
  /** CG options for the tangent solve. */
  cg?: CgOptions;
  /**
   * Initial displacement (default zero). Passing the converged state of a
   * previous solve continues the analysis from that state — this is how an
   * unloading path is realised (solve with the reversed load and the loaded
   * state as the initial guess).
   */
  initial?: ArrayLike<number>;
}

/** Problem of the elasto-plastic variant (J2 material mandatory). */
export interface NonlinearPlasticity3DProblem extends NonlinearElasticity3DProblem {
  /** J2 material with yield stress and linear isotropic hardening. */
  plasticity: J2Material;
}

/** Result of the geometrically nonlinear solid solve. */
export interface FemNonlinear3DResult {
  /** The mesh the solution was computed on. */
  mesh: SolidMesh;
  /** Nodal displacement [ux0,uy0,uz0, ux1,...]. */
  displacement: Float64Array;
  /** Per-element Green strain (6 per element, Gauss-point average). */
  elementStrain: Float64Array;
  /** Per-element stress (6 per element, Gauss-point average). */
  elementStress: Float64Array;
  /** Per-Gauss-point Green strain (6 per Gauss point). */
  gaussStrain: Float64Array;
  /** Per-Gauss-point stress (6 per Gauss point). */
  gaussStress: Float64Array;
  /** Largest nodal displacement magnitude. */
  maxDisplacement: number;
  /** Total number of Newton iterations (all increments). */
  iterations: number;
  /** Final relative residual of the Newton loop. */
  residual: number;
  /** True when every load increment converged. */
  converged: boolean;
  /** Newton iterations spent in each load increment. */
  incrementIterations: number[];
  /** Accumulated equivalent plastic strain per element (max over Gauss points). */
  equivalentPlasticStrain: number[];
  /** Committed plastic state of every Gauss point (empty for an elastic run). */
  plasticStates: J2State[];
}

// ---- internal helpers ------------------------------------------------------

/** Value of a per-tag material coefficient. */
function materialValue(material: ElementMaterial, tag: number): number {
  return typeof material === 'function' ? material(tag) : material;
}

/** One Gauss point of the reference configuration. */
interface ElementGaussPoint {
  /** Weight times the Jacobian determinant (the reference volume measure). */
  wdet: number;
  /** Cartesian gradients ∂N_a/∂x of the shape functions. */
  gx: Float64Array;
  gy: Float64Array;
  gz: Float64Array;
}

/** Everything that only depends on the reference configuration. */
interface ElementCache {
  nodes: number[];
  E: number;
  nu: number;
  points: ElementGaussPoint[];
}

/** Quadrature points of an element kind in the natural coordinates. */
function quadratureFor(
  kind: SolidElementKind,
): Array<{ natural: number[]; weight: number }> {
  if (kind === 'tet4') {
    return TET_QUADRATURE_DEGREE2.map((q) => ({
      natural: [q.L[1]!, q.L[2]!, q.L[3]!],
      weight: q.weight,
    }));
  }
  if (kind === 'tet10') {
    return TET_QUADRATURE_DEGREE4.map((q) => ({
      natural: [q.L[1]!, q.L[2]!, q.L[3]!],
      weight: q.weight,
    }));
  }
  if (kind === 'hex8') {
    return HEX_QUADRATURE_2.map((q) => ({
      natural: [q.xi, q.eta, q.zeta],
      weight: q.weight,
    }));
  }
  return HEX_QUADRATURE_3.map((q) => ({
    natural: [q.xi, q.eta, q.zeta],
    weight: q.weight,
  }));
}

/** Pre-compute the reference configuration of every element. */
function buildElementCaches(mesh: SolidMesh, E: ElementMaterial, nu: ElementMaterial): ElementCache[] {
  const caches: ElementCache[] = [];
  for (const el of mesh.elements) {
    const n = el.nodes.length;
    const coords = new Float64Array(n * 3);
    for (let a = 0; a < n; a += 1) {
      const node = el.nodes[a]!;
      coords[a * 3] = mesh.nodes[node * 3]!;
      coords[a * 3 + 1] = mesh.nodes[node * 3 + 1]!;
      coords[a * 3 + 2] = mesh.nodes[node * 3 + 2]!;
    }
    const points: ElementGaussPoint[] = [];
    for (const qp of quadratureFor(mesh.kind)) {
      const jac = elementJacobian(mesh.kind, coords, qp.natural);
      points.push({ wdet: qp.weight * jac.det, gx: jac.gradX, gy: jac.gradY, gz: jac.gradZ });
    }
    caches.push({
      nodes: [...el.nodes],
      E: materialValue(E, el.tag),
      nu: materialValue(nu, el.tag),
      points,
    });
  }
  return caches;
}

/** Number of Gauss points of the whole mesh. */
function countGaussPoints(caches: ElementCache[]): number {
  let total = 0;
  for (const cache of caches) total += cache.points.length;
  return total;
}

/** Internal force, consistent tangent and Gauss-point state of a displacement. */
interface InternalEvaluation {
  /** Internal force (length ndof). */
  force: Float64Array;
  /** Consistent tangent ∂f_int/∂u. */
  tangent: CsrMatrix;
  /** Green strain per Gauss point (6 per point). */
  gaussStrain: Float64Array;
  /** Stress per Gauss point (6 per point). */
  gaussStress: Float64Array;
  /** Trial plastic state per Gauss point (only filled for a plastic run). */
  trialStates: J2State[];
}

/**
 * Assemble the internal force and the consistent tangent at the given
 * displacement. `committed` holds the plastic state of every Gauss point that
 * has been accepted by a converged load increment; the returned `trialStates`
 * are the states of the current displacement and must not be persisted before
 * the increment converged.
 */
function evaluateInternal(
  displacement: ArrayLike<number>,
  ndof: number,
  caches: ElementCache[],
  committed: J2State[],
  plasticity: J2Material | undefined,
): InternalEvaluation {
  const builder = new CsrBuilder(ndof, ndof);
  const force = new Float64Array(ndof);
  const totalPoints = committed.length;
  const gaussStrain = new Float64Array(totalPoints * 6);
  const gaussStress = new Float64Array(totalPoints * 6);
  const trialStates: J2State[] = new Array<J2State>(totalPoints);

  const F = new Float64Array(9);
  // Scratch buffers for the strain–displacement matrix; the largest element of
  // the supported family (Hex20) carries 20 nodes = 60 degrees of freedom.
  const BL = new Float64Array(6 * 60);
  const DB = new Float64Array(6 * 60);

  let gp = 0;
  for (const cache of caches) {
    const nodes = cache.nodes;
    const n = nodes.length;
    const ndl = 3 * n;
    if (ndl > 60) {
      throw new Error(`fem: nonlinear solid solver supports at most 20 nodes per element, got ${n}`);
    }
    const ue = new Float64Array(ndl);
    for (let a = 0; a < n; a += 1) {
      const node = nodes[a]!;
      ue[3 * a] = displacement[3 * node]!;
      ue[3 * a + 1] = displacement[3 * node + 1]!;
      ue[3 * a + 2] = displacement[3 * node + 2]!;
    }
    const ke = new Float64Array(ndl * ndl);
    const fLoc = new Float64Array(ndl);
    const D = isotropicElasticMatrix(cache.E, cache.nu);
    const material: J2Material | undefined = plasticity
      ? {
          E: cache.E,
          nu: cache.nu,
          yieldStress: plasticity.yieldStress,
          hardening: plasticity.hardening,
        }
      : undefined;

    for (const point of cache.points) {
      // --- deformation gradient F = I + Σ_a u_a ⊗ ∇N_a -------------------
      F[0] = 1; F[1] = 0; F[2] = 0;
      F[3] = 0; F[4] = 1; F[5] = 0;
      F[6] = 0; F[7] = 0; F[8] = 1;
      for (let a = 0; a < n; a += 1) {
        const ux = ue[3 * a]!;
        const uy = ue[3 * a + 1]!;
        const uz = ue[3 * a + 2]!;
        const gx = point.gx[a]!;
        const gy = point.gy[a]!;
        const gz = point.gz[a]!;
        F[0] = F[0]! + ux * gx;
        F[1] = F[1]! + ux * gy;
        F[2] = F[2]! + ux * gz;
        F[3] = F[3]! + uy * gx;
        F[4] = F[4]! + uy * gy;
        F[5] = F[5]! + uy * gz;
        F[6] = F[6]! + uz * gx;
        F[7] = F[7]! + uz * gy;
        F[8] = F[8]! + uz * gz;
      }

      // --- Green strain (engineering shear Voigt) ------------------------
      const ev = new Float64Array(6);
      ev[0] = 0.5 * (F[0]! * F[0]! + F[3]! * F[3]! + F[6]! * F[6]! - 1);
      ev[1] = 0.5 * (F[1]! * F[1]! + F[4]! * F[4]! + F[7]! * F[7]! - 1);
      ev[2] = 0.5 * (F[2]! * F[2]! + F[5]! * F[5]! + F[8]! * F[8]! - 1);
      ev[3] = F[0]! * F[1]! + F[3]! * F[4]! + F[6]! * F[7]!;
      ev[4] = F[1]! * F[2]! + F[4]! * F[5]! + F[7]! * F[8]!;
      ev[5] = F[2]! * F[0]! + F[5]! * F[3]! + F[8]! * F[6]!;

      // --- stress and material tangent ----------------------------------
      let stress: Float64Array;
      let tangent: Float64Array;
      if (material) {
        const returned = j2ReturnMapping(material, ev, committed[gp]!);
        stress = returned.stress;
        tangent = returned.tangent;
        trialStates[gp] = returned.state;
      } else {
        stress = new Float64Array(6);
        for (let i = 0; i < 6; i += 1) {
          let sum = 0;
          for (let j = 0; j < 6; j += 1) sum += D[i * 6 + j]! * ev[j]!;
          stress[i] = sum;
        }
        tangent = D;
      }
      for (let r = 0; r < 6; r += 1) {
        gaussStrain[gp * 6 + r] = ev[r]!;
        gaussStress[gp * 6 + r] = stress[r]!;
      }

      // --- strain–displacement matrix B_L --------------------------------
      for (let a = 0; a < n; a += 1) {
        const gx = point.gx[a]!;
        const gy = point.gy[a]!;
        const gz = point.gz[a]!;
        for (let k = 0; k < 3; k += 1) {
          const col = 3 * a + k;
          const fkx = F[k * 3]!;
          const fky = F[k * 3 + 1]!;
          const fkz = F[k * 3 + 2]!;
          BL[0 * ndl + col] = gx * fkx;
          BL[1 * ndl + col] = gy * fky;
          BL[2 * ndl + col] = gz * fkz;
          BL[3 * ndl + col] = gx * fky + gy * fkx;
          BL[4 * ndl + col] = gy * fkz + gz * fky;
          BL[5 * ndl + col] = gz * fkx + gx * fkz;
        }
      }

      // --- internal force contribution ------------------------------------
      for (let c = 0; c < ndl; c += 1) {
        let sum = 0;
        for (let r = 0; r < 6; r += 1) sum += BL[r * ndl + c]! * stress[r]!;
        fLoc[c] = fLoc[c]! + point.wdet * sum;
      }

      // --- material part of the tangent: B_Lᵀ C B_L ------------------------
      for (let r = 0; r < 6; r += 1) {
        for (let c = 0; c < ndl; c += 1) {
          let sum = 0;
          for (let k = 0; k < 6; k += 1) sum += tangent[r * 6 + k]! * BL[k * ndl + c]!;
          DB[r * ndl + c] = sum;
        }
      }
      for (let a = 0; a < ndl; a += 1) {
        for (let b = 0; b < ndl; b += 1) {
          let sum = 0;
          for (let k = 0; k < 6; k += 1) sum += BL[k * ndl + a]! * DB[k * ndl + b]!;
          ke[a * ndl + b] = ke[a * ndl + b]! + point.wdet * sum;
        }
      }

      // --- geometric (initial stress) part: Gᵀ S̄ G ------------------------
      const sxx = stress[0]!;
      const syy = stress[1]!;
      const szz = stress[2]!;
      const sxy = stress[3]!;
      const syz = stress[4]!;
      const szx = stress[5]!;
      for (let a = 0; a < n; a += 1) {
        const gax = point.gx[a]!;
        const gay = point.gy[a]!;
        const gaz = point.gz[a]!;
        for (let b = 0; b < n; b += 1) {
          const gbx = point.gx[b]!;
          const gby = point.gy[b]!;
          const gbz = point.gz[b]!;
          // Σ_ij S̄_ij ∂N_a/∂X_i ∂N_b/∂X_j
          const gsum =
            sxx * gax * gbx +
            syy * gay * gby +
            szz * gaz * gbz +
            sxy * (gax * gby + gay * gbx) +
            syz * (gay * gbz + gaz * gby) +
            szx * (gaz * gbx + gax * gbz);
          for (let i = 0; i < 3; i += 1) {
            ke[(3 * a + i) * ndl + (3 * b + i)] =
              ke[(3 * a + i) * ndl + (3 * b + i)]! + point.wdet * gsum;
          }
        }
      }
      gp += 1;
    }

    // --- scatter the element matrices into the global system --------------
    for (let a = 0; a < n; a += 1) {
      const rowNode = nodes[a]!;
      for (let b = 0; b < n; b += 1) {
        const colNode = nodes[b]!;
        for (let ca = 0; ca < 3; ca += 1) {
          for (let cb = 0; cb < 3; cb += 1) {
            builder.add(
              3 * rowNode + ca,
              3 * colNode + cb,
              ke[(3 * a + ca) * ndl + (3 * b + cb)]!,
            );
          }
        }
      }
      for (let c = 0; c < 3; c += 1) {
        force[3 * rowNode + c] = force[3 * rowNode + c]! + fLoc[3 * a + c]!;
      }
    }
  }

  return { force, tangent: builder.toCsr(), gaussStrain, gaussStress, trialStates };
}

/** Assemble the external load vector (body force + concentrated forces). */
function assembleExternalLoad(
  mesh: SolidMesh,
  ndof: number,
  problem: NonlinearElasticity3DProblem,
): Float64Array {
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
  return load;
}

/** Expand the node constraints into the DOF values of the Newton driver. */
function constraintDofs(problem: NonlinearElasticity3DProblem): DofValue[] {
  const dofs: DofValue[] = [];
  for (const c of problem.constraints ?? []) {
    for (const node of c.nodes) {
      if (c.ux !== undefined) dofs.push({ dof: 3 * node, value: c.ux });
      if (c.uy !== undefined) dofs.push({ dof: 3 * node + 1, value: c.uy });
      if (c.uz !== undefined) dofs.push({ dof: 3 * node + 2, value: c.uz });
    }
  }
  return dofs;
}

// ---- public API ------------------------------------------------------------

/**
 * Solve a geometrically nonlinear (total Lagrangian) 3-D solid problem.
 *
 * The load is ramped over `loadSteps` increments; every increment is solved
 * by the shared Newton driver. With `plasticity` set, the material is the J2
 * elasto-plastic model of `physics/plasticity.ts` and every Gauss point keeps
 * its own plastic state, which is committed when the increment converges.
 *
 * Throws when an increment does not converge within `maxIter`.
 */
export function solveNonlinearElasticity3D(
  problem: NonlinearElasticity3DProblem,
): FemNonlinear3DResult {
  const { mesh } = problem;
  const nodeCount = solidNodeCount(mesh);
  const ndof = 3 * nodeCount;
  const E = problem.E ?? 1;
  const nu = problem.nu ?? 0.3;
  const plasticity = problem.plasticity;

  const caches = buildElementCaches(mesh, E, nu);
  const pointCount = countGaussPoints(caches);
  const committed: J2State[] = [];
  for (let i = 0; i < pointCount; i += 1) committed.push(initialJ2State());

  const external = assembleExternalLoad(mesh, ndof, problem);
  const dofs = constraintDofs(problem);
  const loadSteps = problem.loadSteps ?? 1;
  const factors = problem.loadFactors;
  if (factors && factors.length !== loadSteps) {
    throw new Error(
      `fem: loadFactors has ${factors.length} entries but loadSteps is ${loadSteps}`,
    );
  }
  // The Newton driver hands over λ = step/loadSteps; the load multiplier is
  // either λ itself or the user supplied factor of the current step.
  const factorOf = (lambda: number): number => {
    if (!factors) return lambda;
    const index = Math.min(factors.length - 1, Math.max(0, Math.round(lambda * loadSteps) - 1));
    return factors[index]!;
  };

  const newton = newtonSolve(
    ndof,
    (u, lambda) => {
      const factor = factorOf(lambda);
      const internal = evaluateInternal(u, ndof, caches, committed, plasticity);
      const residual = new Float64Array(ndof);
      for (let i = 0; i < ndof; i += 1) {
        residual[i] = internal.force[i]! - factor * external[i]!;
      }
      return {
        residual,
        tangent: internal.tangent,
        commit: plasticity
          ? () => {
              for (let i = 0; i < pointCount; i += 1) committed[i] = internal.trialStates[i]!;
            }
          : undefined,
      };
    },
    {
      loadSteps,
      dirichlet: dofs,
      tol: problem.tol ?? 1e-10,
      maxIter: problem.maxIter ?? 50,
      cg: problem.cg,
      initial: problem.initial,
    },
  );

  // Stress recovery at the converged state (the Gauss-point values of the
  // final evaluation; the return mapping is idempotent, so recomputing them
  // from the committed states gives the same result).
  const finalInternal = evaluateInternal(
    newton.displacement,
    ndof,
    caches,
    committed,
    plasticity,
  );

  const nElem = caches.length;
  const elementStrain = new Float64Array(nElem * 6);
  const elementStress = new Float64Array(nElem * 6);
  const equivalentPlasticStrain: number[] = new Array<number>(nElem).fill(0);
  let gp = 0;
  for (let e = 0; e < nElem; e += 1) {
    const count = caches[e]!.points.length;
    for (let r = 0; r < 6; r += 1) {
      let sumStrain = 0;
      let sumStress = 0;
      for (let k = 0; k < count; k += 1) {
        sumStrain += finalInternal.gaussStrain[(gp + k) * 6 + r]!;
        sumStress += finalInternal.gaussStress[(gp + k) * 6 + r]!;
      }
      elementStrain[e * 6 + r] = sumStrain / count;
      elementStress[e * 6 + r] = sumStress / count;
    }
    for (let k = 0; k < count; k += 1) {
      const eqp = committed[gp + k]?.equivalentPlasticStrain ?? 0;
      equivalentPlasticStrain[e] = Math.max(equivalentPlasticStrain[e]!, eqp);
    }
    gp += count;
  }

  let maxDisplacement = 0;
  for (let i = 0; i < nodeCount; i += 1) {
    maxDisplacement = Math.max(
      maxDisplacement,
      Math.hypot(
        newton.displacement[3 * i]!,
        newton.displacement[3 * i + 1]!,
        newton.displacement[3 * i + 2]!,
      ),
    );
  }

  return {
    mesh,
    displacement: newton.displacement,
    elementStrain,
    elementStress,
    gaussStrain: finalInternal.gaussStrain,
    gaussStress: finalInternal.gaussStress,
    maxDisplacement,
    iterations: newton.iterations,
    residual: newton.residual,
    converged: newton.converged,
    incrementIterations: newton.incrementIterations,
    equivalentPlasticStrain,
    plasticStates: plasticity ? committed : [],
  };
}

/**
 * Solve the elasto-plastic (J2) variant of the total-Lagrangian problem.
 * Identical to `solveNonlinearElasticity3D` except that the J2 material is
 * mandatory.
 */
export function solveNonlinearPlasticity3D(
  problem: NonlinearPlasticity3DProblem,
): FemNonlinear3DResult {
  if (!problem.plasticity) {
    throw new Error('fem: solveNonlinearPlasticity3D requires a J2 material');
  }
  return solveNonlinearElasticity3D(problem);
}

/**
 * Internal force and consistent tangent of the total-Lagrangian solid at an
 * arbitrary displacement. Useful for diagnostics and for verifying the
 * tangent against a finite-difference Jacobian.
 */
export function evaluateNonlinearInternalForceAndTangent(
  displacement: ArrayLike<number>,
  mesh: SolidMesh,
  options: { E?: ElementMaterial; nu?: ElementMaterial } = {},
): { force: Float64Array; tangent: CsrMatrix } {
  const ndof = 3 * solidNodeCount(mesh);
  const caches = buildElementCaches(mesh, options.E ?? 1, options.nu ?? 0.3);
  const committed: J2State[] = [];
  for (let i = 0; i < countGaussPoints(caches); i += 1) committed.push(initialJ2State());
  const internal = evaluateInternal(displacement, ndof, caches, committed, undefined);
  return { force: internal.force, tangent: internal.tangent };
}
