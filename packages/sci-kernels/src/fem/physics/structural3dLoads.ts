// ==========================================================================
// FEM core — 3-D linear elasticity with engineering loads.
//
// Two solve entry points are provided; both are built on the *existing*
// Hex8 kernels (`addHex8Stiffness`, `isotropicD3D`, `recoverHex8Strain` from
// `physics/elasticity3d.ts`, `solveStationarySystem` from
// `solve/stationary.ts`), which are imported read-only:
//
//   solveElasticity3DWithFaceLoads — surface pressures (follower normal),
//     follower-frame tractions, global-frame tractions, remote (rigid-end)
//     forces, nodal point loads, body force and lumped point masses.
//
//   solveElasticity3DWithThermalLoad — the same load set plus a thermal
//     strain ε_th = α·ΔT acting as an initial strain. The initial strain
//     enters the equilibrium equation through
//
//         f_th = ∫ Bᵀ·D·ε_th dV,   K·u = f_ext + f_th,
//
//     so a heated body expands when it is free and develops the compressive
//     stress −E·α·ΔT/(1 − 2ν) when it is fully restrained.
//
// The reported stress of a thermally loaded model is the *mechanical* stress
// σ = D·(ε − ε_th): the total strain ε is reported in `elementStrain` and the
// thermal part in `elementThermalStrain`.
// ==========================================================================

import { CsrBuilder } from '../assemble/stiffness';
import { DofValue, applyDirichlet, enforceDirichletValues } from '../bc/dirichlet';
import { Hex8Element, HexMesh, hexNodeCount } from '../mesh/hex';
import { CgOptions } from '../solve/cg';
import { solveStationarySystem } from '../solve/stationary';
import {
  FemElasticity3DResult,
  NodeConstraint3D,
  addHex8Stiffness,
  isotropicD3D,
  recoverHex8Strain,
} from '../physics/elasticity3d';
import {
  FacePressureSpec,
  FaceTractionSpec3D,
  GlobalTractionSpec3D,
  assembleFacePressureLoad3D,
  assembleFaceTraction3D,
  assembleGlobalTraction3D,
} from '../assemble/faceLoad';
import {
  PointMassSpec,
  RemoteForceSpec,
  addPointMassToMatrix,
  assembleRemoteForce,
} from '../assemble/remoteLoad';
import {
  Hex8JacobianData,
  createHex8JacobianData,
  hex8BMatrix,
  hex8Jacobian,
} from '../assemble/hex8Kernel';

/** A 3-D elasticity problem with engineering (surface / remote) loads. */
export interface Structural3DLoadsProblem {
  mesh: HexMesh;
  /** Young's modulus (constant | per-element tag). Default 1. */
  E?: number | ((tag: number) => number);
  /** Poisson ratio (constant | per-element tag). Default 0.3. */
  nu?: number | ((tag: number) => number);
  /** Fixed displacement supports. */
  constraints?: NodeConstraint3D[];
  /** Nodal point loads. */
  pointLoads?: Array<{ node: number; fx: number; fy: number; fz: number }>;
  /** Constant body force per unit volume. */
  bodyForce?: { fx?: number; fy?: number; fz?: number };
  /** Surface pressures (positive = compressive) on boundary face tags. */
  pressures?: FacePressureSpec | FacePressureSpec[];
  /** Tractions in the rotating local surface frame. */
  faceTractions?: FaceTractionSpec3D | FaceTractionSpec3D[];
  /** Tractions in the fixed global x/y/z frame. */
  globalTractions?: GlobalTractionSpec3D | GlobalTractionSpec3D[];
  /** Remote (rigid-end) forces. */
  remoteForces?: RemoteForceSpec | RemoteForceSpec[];
  /** Lumped point masses added to the diagonal of the system matrix. */
  pointMasses?: PointMassSpec | PointMassSpec[];
  /** CG options for the stationary solve. */
  cg?: CgOptions;
}

/** A 3-D elasticity problem with engineering loads and a thermal strain. */
export interface Elasticity3DThermalLoadProblem extends Structural3DLoadsProblem {
  /** Nodal temperature on the structure mesh (one entry per node). */
  temperature: ArrayLike<number>;
  /**
   * Coefficient of thermal expansion (constant | per-element tag). The
   * thermal strain is isotropic: ε_th = α·(T − T_ref).
   */
  alpha?: number | ((tag: number) => number);
  /** Reference temperature (default 0). */
  referenceTemperature?: number;
}

/** Result of a thermally loaded 3-D elasticity solve. */
export interface Elasticity3DThermalResult extends FemElasticity3DResult {
  /** Nodal temperature change ΔT = T − T_ref. */
  temperatureChange: Float64Array;
  /** Per-element thermal strain [εxx, εyy, εzz, γxy, γyz, γzx], flat 6·nElem. */
  elementThermalStrain: Float64Array;
}

/** 2×2×2 Gauss rule on the reference cube (all weights equal 1). */
const HEX_GAUSS = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];

/** Material constants of one element. */
function elementMaterial(
  E: number | ((tag: number) => number),
  nu: number | ((tag: number) => number),
  tag: number,
): { mod: number; poisson: number; D: Float64Array } {
  const mod = typeof E === 'function' ? E(tag) : E;
  const poisson = typeof nu === 'function' ? nu(tag) : nu;
  return { mod, poisson, D: isotropicD3D(mod, poisson) };
}

/** Volume of a Hex8 element from the 2×2×2 Gauss quadrature. */
function hexElementVolume(mesh: HexMesh, el: Hex8Element, jac: Hex8JacobianData): number {
  let volume = 0;
  for (const xi of HEX_GAUSS) {
    for (const eta of HEX_GAUSS) {
      for (const zeta of HEX_GAUSS) {
        hex8Jacobian(mesh, el, xi, eta, zeta, jac);
        volume += Math.abs(jac.detJ);
      }
    }
  }
  return volume;
}

/**
 * Assemble the thermal (initial strain) load vector f_th = ∫ Bᵀ·D·ε_th dV and
 * the per-element thermal strain.
 *
 * The thermal strain is taken constant over the element: for the trilinear
 * Hex8 the centroid value of the interpolated temperature field is the average
 * of its eight nodal values, so this is exact for a uniform ΔT and a
 * first-order approximation of the temperature gradient.
 */
export function assembleHex8ThermalLoad(
  mesh: HexMesh,
  temperature: ArrayLike<number>,
  referenceTemperature: number,
  alpha: number | ((tag: number) => number),
  E: number | ((tag: number) => number),
  nu: number | ((tag: number) => number),
): { load: Float64Array; thermalStrain: Float64Array } {
  const n = hexNodeCount(mesh);
  const load = new Float64Array(3 * n);
  const thermalStrain = new Float64Array(mesh.elements.length * 6);
  const jac = createHex8JacobianData();
  const B = new Float64Array(6 * 24);
  const gauss = HEX_GAUSS;

  mesh.elements.forEach((el, e) => {
    const { mod, poisson } = elementMaterial(E, nu, el.tag);
    const alphaValue = typeof alpha === 'function' ? alpha(el.tag) : alpha;
    if (!Number.isFinite(alphaValue)) throw new Error('fem: thermal expansion coefficient must be finite');
    // Element-average temperature change (exact centroid value of the
    // interpolated field for a trilinear Hex8).
    let deltaT = 0;
    for (const node of el.nodes) deltaT += temperature[node]! - referenceTemperature;
    deltaT /= 8;
    const eps = alphaValue * deltaT;
    // ε_th = [eps, eps, eps, 0, 0, 0] → σ_th = D·ε_th is hydrostatic.
    const mu = mod / (2 * (1 + poisson));
    const lambda = (mod * poisson) / ((1 + poisson) * (1 - 2 * poisson));
    const hydro = (3 * lambda + 2 * mu) * eps;
    const sigmaTh = [hydro, hydro, hydro, 0, 0, 0];
    thermalStrain[e * 6] = eps;
    thermalStrain[e * 6 + 1] = eps;
    thermalStrain[e * 6 + 2] = eps;

    for (const xi of gauss) {
      for (const eta of gauss) {
        for (const zeta of gauss) {
          hex8Jacobian(mesh, el, xi, eta, zeta, jac);
          if (!(jac.detJ > 0)) {
            throw new Error(`fem: degenerate Hex8 Jacobian in element ${e}`);
          }
          hex8BMatrix(xi, eta, zeta, B, jac);
          for (let a = 0; a < 8; a += 1) {
            const node = el.nodes[a]!;
            for (let c = 0; c < 3; c += 1) {
              const dof = 3 * node + c;
              let sum = 0;
              for (let r = 0; r < 6; r += 1) sum += B[r * 24 + 3 * a + c]! * sigmaTh[r]!;
              load[dof] = load[dof]! + jac.detJ * sum;
            }
          }
        }
      }
    }
  });

  return { load, thermalStrain };
}

/** Collect the Dirichlet DOFs of a set of nodal constraints. */
function constraintDofs(constraints: NodeConstraint3D[] | undefined): DofValue[] {
  const dofs: DofValue[] = [];
  for (const c of constraints ?? []) {
    for (const node of c.nodes) {
      if (c.ux !== undefined) dofs.push({ dof: 3 * node, value: c.ux });
      if (c.uy !== undefined) dofs.push({ dof: 3 * node + 1, value: c.uy });
      if (c.uz !== undefined) dofs.push({ dof: 3 * node + 2, value: c.uz });
    }
  }
  return dofs;
}

/** Assemble the external load vector of a structural problem. */
function assembleExternalLoad(mesh: HexMesh, problem: Structural3DLoadsProblem): Float64Array {
  const n = hexNodeCount(mesh);
  const load = new Float64Array(3 * n);
  if (problem.bodyForce) {
    const fx = problem.bodyForce.fx ?? 0;
    const fy = problem.bodyForce.fy ?? 0;
    const fz = problem.bodyForce.fz ?? 0;
    const jac = createHex8JacobianData();
    for (const el of mesh.elements) {
      const share = hexElementVolume(mesh, el, jac) / 8;
      for (const node of el.nodes) {
        load[3 * node] = load[3 * node]! + fx * share;
        load[3 * node + 1] = load[3 * node + 1]! + fy * share;
        load[3 * node + 2] = load[3 * node + 2]! + fz * share;
      }
    }
  }
  if (problem.pressures) {
    assembleFacePressureLoad3D(mesh, problem.pressures, load);
  }
  if (problem.faceTractions) {
    assembleFaceTraction3D(mesh, problem.faceTractions, load);
  }
  if (problem.globalTractions) {
    assembleGlobalTraction3D(mesh, problem.globalTractions, load);
  }
  if (problem.remoteForces) {
    const remotes = Array.isArray(problem.remoteForces) ? problem.remoteForces : [problem.remoteForces];
    for (const r of remotes) assembleRemoteForce(mesh, r, load);
  }
  for (const pl of problem.pointLoads ?? []) {
    load[3 * pl.node] = load[3 * pl.node]! + pl.fx;
    load[3 * pl.node + 1] = load[3 * pl.node + 1]! + pl.fy;
    load[3 * pl.node + 2] = load[3 * pl.node + 2]! + pl.fz;
  }
  return load;
}

/**
 * Solve a 3-D linear elasticity problem with surface pressures, follower and
 * global tractions, remote forces, point loads, body force and lumped point
 * masses. The result carries the same fields as `solveElasticity3D`.
 */
export function solveElasticity3DWithFaceLoads(problem: Structural3DLoadsProblem): FemElasticity3DResult {
  const { mesh } = problem;
  const n = hexNodeCount(mesh);
  const ndof = 3 * n;
  const E = problem.E ?? 1;
  const nu = problem.nu ?? 0.3;
  const builder = new CsrBuilder(ndof, ndof);
  addHex8Stiffness(mesh, E, nu, builder);
  let K = builder.toCsr();
  if (problem.pointMasses) K = addPointMassToMatrix(K, problem.pointMasses);

  const load = assembleExternalLoad(mesh, problem);
  const dofs = constraintDofs(problem.constraints);
  applyDirichlet(K, load, dofs);
  const solved = solveStationarySystem(K, load, problem.cg);
  enforceDirichletValues(solved.solution, dofs);

  const elementStrain = recoverHex8Strain(mesh, solved.solution);
  const elementStress = new Float64Array(elementStrain.length);
  mesh.elements.forEach((el, e) => {
    const { D } = elementMaterial(E, nu, el.tag);
    for (let r = 0; r < 6; r += 1) {
      let s = 0;
      for (let c = 0; c < 6; c += 1) s += D[r * 6 + c]! * elementStrain[e * 6 + c]!;
      elementStress[e * 6 + r] = s;
    }
  });

  let maxDisp = 0;
  for (let i = 0; i < n; i += 1) {
    maxDisp = Math.max(maxDisp, Math.hypot(
      solved.solution[3 * i]!,
      solved.solution[3 * i + 1]!,
      solved.solution[3 * i + 2]!,
    ));
  }

  return {
    mesh,
    displacement: solved.solution,
    elementStrain,
    elementStress,
    maxDisplacement: maxDisp,
    iterations: solved.iterations,
    residual: solved.residual,
  };
}

/**
 * Solve a 3-D linear elasticity problem with an additional thermal strain
 * ε_th = α·(T − T_ref) (isotropic expansion).
 *
 * The thermal strain enters the equilibrium equation as an initial strain
 * (f_th = ∫ Bᵀ·D·ε_th dV), so a free body expands by α·ΔT·L and a fully
 * restrained body develops the compressive stress −E·α·ΔT/(1 − 2ν).
 */
export function solveElasticity3DWithThermalLoad(
  problem: Elasticity3DThermalLoadProblem,
): Elasticity3DThermalResult {
  const { mesh } = problem;
  const nodeCount = hexNodeCount(mesh);
  const ndof = 3 * nodeCount;
  if (problem.temperature.length < nodeCount) {
    throw new Error(
      `fem: temperature field too short (${problem.temperature.length} < ${nodeCount} entries)`,
    );
  }
  const E = problem.E ?? 1;
  const nu = problem.nu ?? 0.3;
  const referenceTemperature = problem.referenceTemperature ?? 0;
  const alpha = problem.alpha ?? 0;

  const builder = new CsrBuilder(ndof, ndof);
  addHex8Stiffness(mesh, E, nu, builder);
  let K = builder.toCsr();
  if (problem.pointMasses) K = addPointMassToMatrix(K, problem.pointMasses);

  const load = assembleExternalLoad(mesh, problem);
  const thermal = assembleHex8ThermalLoad(
    mesh,
    problem.temperature,
    referenceTemperature,
    alpha,
    E,
    nu,
  );
  for (let i = 0; i < ndof; i += 1) load[i] = load[i]! + thermal.load[i]!;

  const dofs = constraintDofs(problem.constraints);
  applyDirichlet(K, load, dofs);
  const solved = solveStationarySystem(K, load, problem.cg);
  enforceDirichletValues(solved.solution, dofs);

  const elementStrain = recoverHex8Strain(mesh, solved.solution);
  const elementStress = new Float64Array(elementStrain.length);
  mesh.elements.forEach((el, e) => {
    const { D } = elementMaterial(E, nu, el.tag);
    for (let r = 0; r < 6; r += 1) {
      let s = 0;
      for (let c = 0; c < 6; c += 1) {
        s += D[r * 6 + c]! * (elementStrain[e * 6 + c]! - thermal.thermalStrain[e * 6 + c]!);
      }
      elementStress[e * 6 + r] = s;
    }
  });

  const temperatureChange = new Float64Array(nodeCount);
  for (let i = 0; i < nodeCount; i += 1) {
    temperatureChange[i] = problem.temperature[i]! - referenceTemperature;
  }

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
    elementStrain,
    elementStress,
    maxDisplacement: maxDisp,
    iterations: solved.iterations,
    residual: solved.residual,
    temperatureChange,
    elementThermalStrain: thermal.thermalStrain,
  };
}
