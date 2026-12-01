// ==========================================================================
// FEM core — Poisson physics: −∇·(k∇u) = f with piecewise-constant k
// (multi-material via element physical tags), Dirichlet / Neumann BCs.
//
// Analytic reference case (unit square, k = 1):
//   u = sin(πx)·sin(πy),  f = 2π²·sin(πx)·sin(πy),  u = 0 on ∂Ω.
// ==========================================================================

import {
  Coefficient,
  CsrBuilder,
  CsrMatrix,
  coefficientAt,
  assembleP1Stiffness,
} from '../assemble/stiffness';
import { SourceFn, assembleSourceVector, assembleEdgeLoad, EdgeSelector, selectBoundaryEdges } from '../assemble/load';
import { DofValue, applyDirichlet, enforceDirichletValues, selectEdgeNodes, selectNodesByPredicate, selectTaggedNodes } from '../bc/dirichlet';
import { PlanarMesh, nodeCount, nodeX, nodeY } from '../mesh/types';
import { CgOptions } from '../solve/cg';
import { solveStationarySystem, solveStationarySystemAsync, StationarySolveStats, WarmStartProvider } from '../solve/stationary';
import { FemScalarResult } from './types';

export interface DirichletSpec {
  /** Boundary edge tags whose nodes get the prescribed value. */
  edgeTags?: number[];
  /** Explicit node tags to constrain. */
  nodeTags?: number[];
  /** Explicit node indices to constrain. */
  nodes?: number[];
  /** Prescribed value (constant or coordinate-dependent). */
  value: number | ((x: number, y: number) => number);
}

export interface NeumannSpec {
  edges: EdgeSelector;
  /** Outward flux g (constant or point-evaluated). */
  flux: number | ((x: number, y: number) => number);
}

export interface PoissonProblem {
  mesh: PlanarMesh;
  /** Conductivity k (constant | per-tag record | tag → k). Default 1. */
  k?: Coefficient;
  /** Source term f(x, y, tag). Default 0. */
  source?: SourceFn;
  dirichlet?: DirichletSpec;
  /** One or several prescribed outward-flux edge groups. */
  neumann?: NeumannSpec | NeumannSpec[];
  cg?: CgOptions;
}

/** Collect the constrained DOFs of a Dirichlet spec against the mesh. */
export function dirichletDofs(mesh: PlanarMesh, spec: DirichletSpec): DofValue[] {
  const valueOf = (x: number, y: number): number =>
    typeof spec.value === 'number' ? spec.value : spec.value(x, y);
  const dofs: DofValue[] = [];
  if (spec.edgeTags && spec.edgeTags.length > 0) {
    for (const n of selectEdgeNodes(mesh, spec.edgeTags)) {
      dofs.push({ dof: n, value: valueOf(nodeX(mesh, n), nodeY(mesh, n)) });
    }
  }
  if (spec.nodeTags) {
    for (const tag of spec.nodeTags) {
      for (const n of selectTaggedNodes(mesh, tag)) {
        dofs.push({ dof: n, value: valueOf(nodeX(mesh, n), nodeY(mesh, n)) });
      }
    }
  }
  if (spec.nodes) {
    for (const n of spec.nodes) {
      dofs.push({ dof: n, value: valueOf(nodeX(mesh, n), nodeY(mesh, n)) });
    }
  }
  return dofs;
}

/** Convenience selector: nodes matching a coordinate predicate. */
export function selectNodes(mesh: PlanarMesh, predicate: (x: number, y: number) => boolean): number[] {
  return selectNodesByPredicate(mesh, predicate);
}

/** Validated + assembled Poisson system (Dirichlet already eliminated). */
interface AssembledPoisson {
  mesh: PlanarMesh;
  k: Coefficient;
  K: CsrMatrix;
  load: Float64Array;
  dofs: DofValue[];
}

/** Validate inputs and assemble the constrained Poisson system. */
function assemblePoissonSystem(problem: PoissonProblem): AssembledPoisson {
  const { mesh } = problem;
  const n = nodeCount(mesh);
  const k = problem.k ?? 1;
  // k ≤ 0 or non-finite yields a singular/indefinite system whose zero
  // solution would look valid; reject it at the boundary.
  const tags = new Set<number>();
  for (const el of mesh.elements) tags.add(el.tag);
  if (tags.size === 0) tags.add(0);
  for (const tag of tags) {
    const value = coefficientAt(k, tag);
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`fem: conductivity must be positive and finite (element tag ${tag})`);
    }
  }
  // Direct assembly — no builder round-trip (the old path assembled a full
  // CSR and then re-copied every triplet into a second builder).
  const K = assembleP1Stiffness(mesh, k);
  const load = assembleSourceVector(mesh, problem.source ?? (() => 0));
  const neumann = problem.neumann
    ? (Array.isArray(problem.neumann) ? problem.neumann : [problem.neumann])
    : [];
  for (const spec of neumann) {
    const selected = selectBoundaryEdges(mesh, spec.edges);
    const flux = assembleEdgeLoad(mesh, selected, spec.flux);
    for (let i = 0; i < n; i += 1) load[i] = load[i]! + flux[i]!;
  }
  const dofs = problem.dirichlet ? dirichletDofs(mesh, problem.dirichlet) : [];
  applyDirichlet(K, load, dofs);
  return { mesh, k, K, load, dofs };
}

/** Nodal values → per-element gradients and flux, plus solver diagnostics. */
function finishPoisson(assembled: AssembledPoisson, solved: StationarySolveStats): FemScalarResult {
  const { mesh, k, dofs } = assembled;
  enforceDirichletValues(solved.solution, dofs);

  // Per-element gradients and flux.
  const nE = mesh.elements.length;
  const elementGradients = new Float64Array(nE * 2);
  const elementFlux = new Float64Array(nE * 2);
  const u = solved.solution;
  const nodes = mesh.nodes;
  for (let e = 0; e < nE; e += 1) {
    const el = mesh.elements[e]!;
    const x0 = nodes[el.a * 2]!;
    const y0 = nodes[el.a * 2 + 1]!;
    const x1 = nodes[el.b * 2]!;
    const y1 = nodes[el.b * 2 + 1]!;
    const x2 = nodes[el.c * 2]!;
    const y2 = nodes[el.c * 2 + 1]!;
    const det = 2 * 0.5 * ((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0));
    const u0 = u[el.a]!;
    const u1 = u[el.b]!;
    const u2 = u[el.c]!;
    // ∇u = Σ ui ∇λi with ∇λ0 = (y1−y2, x2−x1)/det etc.
    const gx = (u0 * (y1 - y2) + u1 * (y2 - y0) + u2 * (y0 - y1)) / det;
    const gy = (u0 * (x2 - x1) + u1 * (x0 - x2) + u2 * (x1 - x0)) / det;
    elementGradients[e * 2] = gx;
    elementGradients[e * 2 + 1] = gy;
    const ke = coefficientAt(k, el.tag);
    elementFlux[e * 2] = -ke * gx;
    elementFlux[e * 2 + 1] = -ke * gy;
  }
  return {
    mesh,
    values: u,
    elementGradients,
    elementFlux,
    iterations: solved.iterations,
    residual: solved.residual,
  };
}

/**
 * Solve −∇·(k∇u) = f with the given boundary conditions. Returns nodal
 * values, per-element gradients and the flux −k∇u.
 */
export function solvePoisson(problem: PoissonProblem): FemScalarResult {
  const assembled = assemblePoissonSystem(problem);
  const solved = solveStationarySystem(assembled.K, assembled.load, problem.cg);
  return finishPoisson(assembled, solved);
}

export interface PoissonAsyncProblem extends PoissonProblem {
  /** Optional fast pre-solve (e.g. f32 GPU CG) producing the initial iterate. */
  warmStart?: WarmStartProvider;
}

/**
 * Async Poisson solve: consults the optional warm-start provider after
 * assembly (so it can size-gate on the true system), then refines with the
 * f64 CPU CG. Results and errors are identical to `solvePoisson`.
 */
export async function solvePoissonAsync(problem: PoissonAsyncProblem): Promise<FemScalarResult> {
  const assembled = assemblePoissonSystem(problem);
  const solved = await solveStationarySystemAsync(assembled.K, assembled.load, {
    ...problem.cg,
    warmStart: problem.warmStart,
  });
  return finishPoisson(assembled, solved);
}

/**
 * Add the Poisson stiffness ∫ k ∇λi·∇λj dΩ into a builder (shared helper so
 * the heat module can assemble M + θΔt·K with one sparsity pattern).
 */
export function addPoissonStiffness(mesh: PlanarMesh, k: Coefficient, builder: CsrBuilder): void {
  const assembled: CsrMatrix = assembleP1Stiffness(mesh, k);
  for (let row = 0; row < assembled.rows; row += 1) {
    for (let idx = assembled.rowPtr[row]!; idx < assembled.rowPtr[row + 1]!; idx += 1) {
      builder.add(row, assembled.colIdx[idx]!, assembled.values[idx]!);
    }
  }
}

// ---- analytic reference case ----------------------------------------------

export const POISSON_SINE_CASE = {
  /** Domain: unit square, k = 1, u = 0 on the whole boundary. */
  domain: 'unit-square' as const,
  k: 1,
  exact: (x: number, y: number): number => Math.sin(Math.PI * x) * Math.sin(Math.PI * y),
  source: (x: number, y: number): number =>
    2 * Math.PI * Math.PI * Math.sin(Math.PI * x) * Math.sin(Math.PI * y),
};
