// ==========================================================================
// Ergalics Studio — modal analysis (free vibration, 2-D structural)
//
// Assembles the constrained stiffness and consistent mass matrices of the
// planar P1 triangle mesh, solves the generalized eigenproblem
// K·φ = ω²·M·φ with the Lanczos kernel, and returns one nodal displacement
// field per mode (unit max displacement, `time` = natural frequency in Hz)
// so the post-processing view can animate the mode shapes directly.
// ==========================================================================

import {
  csrFromTriplets,
} from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { generalizedLanczosEigenpairs } from '@ergalics/sci-kernels/fem/solve/lanczos';
import { p1Basis } from '@ergalics/sci-kernels/fem/assemble/basis';
import { nodeCount, triangleSignedArea, type PlanarMesh } from '@ergalics/sci-kernels/fem/mesh/types';
import { coefficientByTag } from './materials';
import { SOLVER_NAME, SOLVER_VERSION, targetNodeIndices } from './solve';
import { toPlanarMesh } from './mesh';
import type {
  EngineeringField,
  EngineeringMesh,
  EngineeringStep,
  EngineeringStudy,
  EngineeringSolveResult,
} from './types';

/** Assemble the free-vibration (K, M) pair after Dirichlet elimination.
 *  Displacement BCs fix the listed DOFs (values are irrelevant for the
 *  eigenproblem — supports are rigid). Loads are ignored entirely. */
export function assembleModalSystem(
  planar: PlanarMesh,
  mesh: EngineeringMesh,
  study: EngineeringStudy,
  planeState: 'plane-stress' | 'plane-strain',
  thickness: number,
): { K: ReturnType<typeof csrFromTriplets>; M: ReturnType<typeof csrFromTriplets>; n: number; freeCount: number } {
  const n = nodeCount(planar);
  const ndof = 2 * n;
  const elementTags = new Set<number>();
  for (const element of planar.elements) elementTags.add(element.tag);
  const tags = elementTags.size > 0 ? [...elementTags] : [0];
  const E = coefficientByTag(study.materials, study.materialAssignment, 'E', 2.1e11, tags);
  const nu = coefficientByTag(study.materials, study.materialAssignment, 'nu', 0.3, tags);
  const rho = coefficientByTag(study.materials, study.materialAssignment, 'rho', 7850, tags);
  const pick = (value: number | Record<number, number>, tag: number, fallback: number): number =>
    typeof value === 'number' ? value : value[tag] ?? fallback;

  // Plane constitutive matrix (same reduction as the static solver).
  const dxxOf = (tag: number): number => {
    const e = pick(E, tag, 2.1e11);
    const v = pick(nu, tag, 0.3);
    return planeState === 'plane-stress' ? e / (1 - v * v) : (e / ((1 + v) * (1 - 2 * v))) * (1 - v);
  };
  const dxyOf = (tag: number): number => {
    const e = pick(E, tag, 2.1e11);
    const v = pick(nu, tag, 0.3);
    return planeState === 'plane-stress' ? (e / (1 - v * v)) * v : (e / ((1 + v) * (1 - 2 * v))) * v;
  };
  const dssOf = (tag: number): number => {
    const e = pick(E, tag, 2.1e11);
    const v = pick(nu, tag, 0.3);
    return planeState === 'plane-stress' ? (e / (1 - v * v)) * (1 - v) / 2 : (e / ((1 + v) * (1 - 2 * v))) * (1 - 2 * v) / 2;
  };
  const rhoOf = (tag: number): number => pick(rho, tag, 7850);

  const fixed = new Uint8Array(ndof);
  for (const condition of study.boundaryConditions) {
    if (condition.kind !== 'displacement') continue;
    for (const node of targetNodeIndices(mesh, condition.target)) {
      if (condition.components[0] !== undefined) fixed[2 * node] = 1;
      if (condition.components[1] !== undefined) fixed[2 * node + 1] = 1;
    }
  }
  if (fixed.every((v) => v === 0)) {
    throw new Error('modal analysis needs at least one displacement constraint to remove rigid-body modes');
  }

  // Build the global K and M, then eliminate the constrained rows/cols by
  // dropping every triplet that touches a fixed dof (the eigenproblem lives
  // on the free block only).
  const kRow: number[] = [];
  const kCol: number[] = [];
  const kVal: number[] = [];
  const mRow: number[] = [];
  const mCol: number[] = [];
  const mVal: number[] = [];
  const nodes = planar.nodes;
  const fixedCount = [...fixed].reduce((sum, v) => sum + v, 0);
  const freeCount = ndof - fixedCount;
  // Compact free-dof numbering: fully constrained nodes would leave zero rows
  // in M (singular), so the eigenproblem lives on a tight free index map.
  const freeMap = new Int32Array(ndof).fill(-1);
  let next = 0;
  for (let dof = 0; dof < ndof; dof += 1) {
    if (!fixed[dof]) {
      freeMap[dof] = next;
      next += 1;
    }
  }
  const push = (row: number[], col: number[], val: number[], r: number, c: number, v: number): void => {
    const fr = freeMap[r]!;
    const fc = freeMap[c]!;
    if (fr < 0 || fc < 0) return;
    row.push(fr);
    col.push(fc);
    val.push(v);
  };
  for (const element of planar.elements) {
    const basis = p1Basis(
      nodes[element.a * 2]!, nodes[element.a * 2 + 1]!,
      nodes[element.b * 2]!, nodes[element.b * 2 + 1]!,
      nodes[element.c * 2]!, nodes[element.c * 2 + 1]!,
    );
    const area = Math.abs(triangleSignedArea(nodes, element.a, element.b, element.c));
    if (!(area > 0) || !Number.isFinite(area)) continue;
    const g = basis.grad;
    const gx = [g[0]!, g[2]!, g[4]!];
    const gy = [g[1]!, g[3]!, g[5]!];
    const ids = [element.a, element.b, element.c];
    const weight = area * thickness;
    const dxx = dxxOf(element.tag);
    const dxy = dxyOf(element.tag);
    const dss = dssOf(element.tag);
    // Consistent mass: ρ·t·A/12 · [[2,1,1],[1,2,1],[1,1,2]] per component.
    const massBase = rhoOf(element.tag) * thickness * area / 12;
    const massPattern = [2, 1, 1, 1, 2, 1, 1, 1, 2];
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        // Linear strain-displacement rows: [gX, 0], [0, gY], [gY, gX];
        // ke(a,b) = t·A·B_aᵀ·D·B_b with D = [[dxx,dxy,0],[dxy,dyy,0],[0,0,dss]].
        const bix = gx[i]!;
        const biy = gy[i]!;
        const bjx = gx[j]!;
        const bjy = gy[j]!;
        const ke11 = weight * (bix * dxx * bjx + biy * dss * bjy);
        const ke12 = weight * (bix * dxy * bjy + biy * dss * bjx);
        const ke21 = weight * (biy * dxy * bjx + bix * dss * bjy);
        const ke22 = weight * (biy * dxx * bjy + bix * dss * bjx);
        const mass = massBase * massPattern[i * 3 + j]!;
        push(kRow, kCol, kVal, 2 * ids[i]!, 2 * ids[j]!, ke11);
        push(kRow, kCol, kVal, 2 * ids[i]! + 1, 2 * ids[j]! + 1, ke22);
        push(kRow, kCol, kVal, 2 * ids[i]!, 2 * ids[j]! + 1, ke12);
        push(kRow, kCol, kVal, 2 * ids[i]! + 1, 2 * ids[j]!, ke21);
        push(mRow, mCol, mVal, 2 * ids[i]!, 2 * ids[j]!, mass);
        push(mRow, mCol, mVal, 2 * ids[i]! + 1, 2 * ids[j]! + 1, mass);
      }
    }
  }

  const K = csrFromTriplets(freeCount, freeCount, Int32Array.from(kRow), Int32Array.from(kCol), Float64Array.from(kVal));
  const M = csrFromTriplets(freeCount, freeCount, Int32Array.from(mRow), Int32Array.from(mCol), Float64Array.from(mVal));
  return { K, M, n: ndof, freeCount };
}

/**
 * Run a modal analysis step. Loads are ignored; displacement BCs become
 * rigid supports. Fields `mode1..modeN` are nodal vector displacement shapes
 * (components 3, z = 0, unit max) with `time` = natural frequency (Hz).
 */
export function solveModalEngineering(
  study: EngineeringStudy,
  step: EngineeringStep,
): EngineeringSolveResult {
  const planar = toPlanarMesh(study.mesh);
  if (!planar) {
    throw new Error('modal analysis needs a planar (2-D) mesh');
  }
  const planeState = step.solver.planeState ?? 'plane-stress';
  const thickness = step.solver.thickness ?? 1;
  const modeCount = Math.max(1, Math.min(step.solver.modeCount ?? 6, 20));
  const { K, M, n, freeCount } = assembleModalSystem(planar, study.mesh, study, planeState, thickness);
  const requested = Math.min(modeCount, Math.max(1, freeCount - 1));
  const eig = generalizedLanczosEigenpairs(K, M, { count: requested, tol: Math.min(step.solver.tolerance, 1e-8) });

  const fields: EngineeringField[] = [];
  const metrics: Record<string, number> = {};
  const modes = eig.eigenvalues.length;
  const nodeTotal = nodeCount(planar);
  for (let m = 0; m < modes; m += 1) {
    const omega = Math.sqrt(Math.max(eig.eigenvalues[m] ?? 0, 0));
    const frequency = omega / (2 * Math.PI);
    // Scale the mode to unit max displacement for consistent animation.
    let maxAmp = 0;
    for (let i = 0; i < n; i += 1) maxAmp = Math.max(maxAmp, Math.abs(eig.eigenvectors[i * modes + m] ?? 0));
    const scale = maxAmp > 0 ? 1 / maxAmp : 1;
    const values = new Float64Array(nodeTotal * 3);
    for (let i = 0; i < nodeTotal; i += 1) {
      values[i * 3] = fixedOr(eig.eigenvectors, i * 2, modes, m) * scale;
      values[i * 3 + 1] = fixedOr(eig.eigenvectors, i * 2 + 1, modes, m) * scale;
      values[i * 3 + 2] = 0;
    }
    fields.push({
      name: `mode${m + 1}`,
      location: 'node',
      components: 3,
      values,
      time: frequency,
      unit: 'm',
    });
    metrics[`freq_mode${m + 1}`] = frequency;
    metrics[`period_mode${m + 1}`] = frequency > 0 ? 1 / frequency : 0;
  }
  metrics.modeCount = modes;
  metrics.nodeCount = study.mesh.nodes.length;
  metrics.elementCount = study.mesh.elements.length;
  return {
    schema: 'ergalics.engineering-result/v1',
    stepId: step.id,
    stepName: step.name,
    kind: 'modal',
    solvedAt: Date.now(),
    fields,
    metrics,
    iterations: modes,
    residual: 0,
    solver: {
      name: SOLVER_NAME,
      version: SOLVER_VERSION,
      algorithm: 'p1-lanczos',
      tolerance: step.solver.tolerance,
    },
  };
}

/** Eigenvalue entry accessor: eigenvectors are column-major n × m. */
function fixedOr(vectors: Float64Array, dof: number, modes: number, mode: number): number {
  // Fixed DOFs were eliminated from the eigenproblem: they stay at zero.
  const value = vectors[dof * modes + mode];
  return value !== undefined && Number.isFinite(value) ? value : 0;
}
