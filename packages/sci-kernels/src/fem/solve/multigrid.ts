// ==========================================================================
// FEM core — geometric multigrid preconditioner for structured triangle
// hierarchies.
//
// The hierarchy is built top-down from a coarse `PlanarMesh`: every level is
// one uniform red refinement of the previous one, so the prolongation from
// level ℓ to ℓ + 1 is exact linear interpolation:
//   - the first `nodeCount(coarse)` fine nodes ARE the coarse nodes (same
//     order — redRefineOnce preserves them), prolongation weight 1;
//   - every other fine node is the midpoint of a coarse edge, prolongation
//     weight ½ from each parent.
// Restriction is the adjoint Pᵀ, which makes the preconditioner symmetric —
// a requirement for use inside CG. Coarse-grid operators are assembled
// directly on each level's mesh by the caller-provided `assemble` callback
// (typically the same stiffness assembly as the finest system, with Dirichlet
// supports already eliminated).
//
// Smoothing: symmetric Gauss–Seidel (forward + backward sweep) with damped
// Jacobi as the alternative. The coarsest level is solved exactly with the
// sparse LDLᵀ factorization (factored once at build time). The result plugs
// into CG via its `precondApply` hook and also works for block systems
// (vector DOFs: dofPerNode > 1) because interpolation is defined per node
// and replicated across the node's DOF block.
// ==========================================================================

import { CsrMatrix, csrMulVec } from '../assemble/stiffness';
import { PlanarMesh, nodeCount } from '../mesh/types';
import { redRefineOnce } from '../mesh/refine';
import { ldltFactor, ldltSolve, LdltFactorization } from './direct';

export type MgSmoother = 'sgs' | 'jacobi';

export interface MultigridOptions {
  /** Total number of levels including the coarsest (default 4). */
  levels?: number;
  /** Smoothing sweeps before the coarse correction (default 2). */
  preSmooth?: number;
  /** Smoothing sweeps after the coarse correction (default 2). */
  postSmooth?: number;
  /** Smoother flavour (default `'sgs'`). */
  smoother?: MgSmoother;
  /** Damped-Jacobi relaxation factor (default 2/3). */
  omega?: number;
}

export interface GeometricMultigrid {
  /** Finest mesh of the hierarchy. */
  finest: PlanarMesh;
  /** Total levels (finest included). */
  levels: number;
  /** DOFs per node of the assembled system. */
  dofPerNode: number;
  /** Node count of the coarsest level. */
  coarsestNodes: number;
  /** Node count of the finest level. */
  finestNodes: number;
  /** Apply M⁻¹ to a finest-level residual (allocates the output vector). */
  apply(r: ArrayLike<number>): Float64Array;
}

interface MgLevel {
  A: CsrMatrix;
  dof: number;
  /** Fine-node count of this level. */
  nodes: number;
  /** Node count of the level one step coarser (undefined at the bottom). */
  coarseNodes?: number;
  /** Per fine node ≥ coarseNodes: the two coarse parents (flattened). */
  parents?: Int32Array;
  // Smoother data (levels above the coarsest only).
  diag?: Float64Array;
  // V-cycle scratch buffers. x/rf/ef are finest-level sized for their own
  // level; rc/ec are sized for the NEXT COARSER level.
  x?: Float64Array;
  rf?: Float64Array;
  ef?: Float64Array;
  rc?: Float64Array;
  // Exact solve at the bottom level.
  factor?: LdltFactorization;
}

/**
 * Reproduce redRefineOnce's deterministic midpoint creation order to recover,
 * for every fine node that is a midpoint, the two coarse endpoints of the
 * edge it bisects. Boundary-edge splits never create new nodes (their
 * midpoints already exist after the element loop), so replaying the element
 * edges alone reproduces the exact node numbering.
 */
function midpointParents(coarse: PlanarMesh, fineNodeCount: number): Int32Array {
  const parents = new Int32Array(fineNodeCount * 2).fill(-1);
  const midpoint = new Map<string, number>();
  let next = nodeCount(coarse);
  const midOf = (a: number, b: number): number => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    const hit = midpoint.get(key);
    if (hit !== undefined) return hit;
    const id = next;
    next += 1;
    midpoint.set(key, id);
    parents[id * 2] = Math.min(a, b);
    parents[id * 2 + 1] = Math.max(a, b);
    return id;
  };
  for (const el of coarse.elements) {
    midOf(el.a, el.b);
    midOf(el.b, el.c);
    midOf(el.c, el.a);
  }
  if (next !== fineNodeCount) {
    throw new Error('fem: multigrid hierarchy is not a red-refinement chain (node counts disagree)');
  }
  return parents;
}

/** Extract the matrix diagonal; throws when a row has no diagonal entry. */
function matrixDiagonal(A: CsrMatrix): Float64Array {
  const diag = new Float64Array(A.rows).fill(Number.NaN);
  for (let i = 0; i < A.rows; i += 1) {
    for (let p = A.rowPtr[i]!; p < A.rowPtr[i + 1]!; p += 1) {
      if (A.colIdx[p] === i) {
        diag[i] = A.values[p]!;
        break;
      }
    }
    if (!Number.isFinite(diag[i]!)) {
      throw new Error(`fem: multigrid smoother requires a structural diagonal (row ${i} is missing one)`);
    }
  }
  return diag;
}

/**
 * Build the red-refinement hierarchy and per-level operators. `coarseMesh`
 * is the coarsest level; `assemble` must return the (SPD, BC-eliminated)
 * matrix for a given mesh. `dofPerNode` is inferred from the finest matrix
 * and must be identical on every level.
 */
export function buildGeometricMultigrid(
  coarseMesh: PlanarMesh,
  assemble: (mesh: PlanarMesh) => CsrMatrix,
  options: MultigridOptions = {},
): GeometricMultigrid {
  const levels = options.levels ?? 4;
  if (levels < 1) throw new Error('fem: multigrid needs at least one level');
  const pre = options.preSmooth ?? 2;
  const post = options.postSmooth ?? 2;
  const smoother: MgSmoother = options.smoother ?? 'sgs';
  const omega = options.omega ?? 2 / 3;

  // Meshes top-down: level 0 = coarsest, level levels-1 = finest.
  const meshes: PlanarMesh[] = [coarseMesh];
  for (let l = 1; l < levels; l += 1) meshes.push(redRefineOnce(meshes[l - 1]!));

  const mgLevels: MgLevel[] = meshes.map((mesh) => {
    const A = assemble(mesh);
    return {
      A,
      dof: 1,
      nodes: nodeCount(mesh),
      x: new Float64Array(A.rows),
      rf: new Float64Array(A.rows),
      ef: new Float64Array(A.rows),
    };
  });

  const finestIndex = mgLevels.length - 1;
  const finestA = mgLevels[finestIndex]!.A;
  const dof = (finestA.rows / nodeCount(meshes[finestIndex]!)) | 0;
  if (finestA.rows !== dof * nodeCount(meshes[finestIndex]!)) {
    throw new Error('fem: multigrid matrix size is not a multiple of the finest node count');
  }
  for (const l of mgLevels) {
    l.dof = dof;
    if (l.A.rows !== l.nodes * dof) {
      throw new Error('fem: multigrid assembly must use the same DOF layout on every level');
    }
  }

  // Interpolation data, smoother data and coarse-sized scratch for every
  // level above the bottom.
  for (let l = 1; l < mgLevels.length; l += 1) {
    const level = mgLevels[l]!;
    const coarse = mgLevels[l - 1]!;
    level.coarseNodes = nodeCount(meshes[l - 1]!);
    level.parents = midpointParents(meshes[l - 1]!, level.nodes);
    level.diag = matrixDiagonal(level.A);
    level.rc = new Float64Array(coarse.A.rows);
  }
  // Exact solve at the bottom level.
  mgLevels[0]!.factor = ldltFactor(mgLevels[0]!.A, 'rcm');

  // --- interpolation / restriction (per node, replicated over DOF blocks) --

  /** out = P·x (prolongation, coarse → fine) for the given level. */
  const prolong = (level: MgLevel, x: Float64Array, out: Float64Array): void => {
    const cn = level.coarseNodes!;
    const dofL = level.dof;
    for (let v = 0; v < cn; v += 1) {
      for (let d = 0; d < dofL; d += 1) out[v * dofL + d] = x[v * dofL + d]!;
    }
    const parents = level.parents!;
    for (let m = cn; m < level.nodes; m += 1) {
      const a = parents[m * 2]!;
      const b = parents[m * 2 + 1]!;
      for (let d = 0; d < dofL; d += 1) {
        out[m * dofL + d] = 0.5 * (x[a * dofL + d]! + x[b * dofL + d]!);
      }
    }
  };

  /** out = Pᵀ·y (adjoint restriction, fine → coarse) for the given level. */
  const restrict = (level: MgLevel, y: Float64Array, out: Float64Array): void => {
    const cn = level.coarseNodes!;
    const dofL = level.dof;
    for (let v = 0; v < cn; v += 1) {
      for (let d = 0; d < dofL; d += 1) out[v * dofL + d] = y[v * dofL + d]!;
    }
    const parents = level.parents!;
    for (let m = cn; m < level.nodes; m += 1) {
      const a = parents[m * 2]!;
      const b = parents[m * 2 + 1]!;
      for (let d = 0; d < dofL; d += 1) {
        const w = 0.5 * y[m * dofL + d]!;
        out[a * dofL + d] = out[a * dofL + d]! + w;
        out[b * dofL + d] = out[b * dofL + d]! + w;
      }
    }
  };

  // --- smoothers ------------------------------------------------------------

  /** One symmetric Gauss–Seidel sweep (forward + backward) on A·x ≈ r. */
  const sgsSweep = (A: CsrMatrix, diag: Float64Array, r: Float64Array, x: Float64Array): void => {
    const n = A.rows;
    for (let i = 0; i < n; i += 1) {
      let sum = r[i]!;
      for (let p = A.rowPtr[i]!; p < A.rowPtr[i + 1]!; p += 1) {
        const j = A.colIdx[p]!;
        if (j === i) continue;
        sum -= A.values[p]! * x[j]!;
      }
      x[i] = sum / diag[i]!;
    }
    // Backward sweep — together with the forward pass this is the symmetric
    // (two-sided) smoothing that preserves CG compatibility.
    for (let i = n - 1; i >= 0; i -= 1) {
      let sum = r[i]!;
      for (let p = A.rowPtr[i]!; p < A.rowPtr[i + 1]!; p += 1) {
        const j = A.colIdx[p]!;
        if (j === i) continue;
        sum -= A.values[p]! * x[j]!;
      }
      x[i] = sum / diag[i]!;
    }
  };

  /** One damped Jacobi sweep on A·x ≈ r (`work` must be level-sized). */
  const jacobiSweep = (A: CsrMatrix, diag: Float64Array, r: Float64Array, x: Float64Array, work: Float64Array): void => {
    const n = A.rows;
    for (let i = 0; i < n; i += 1) {
      let sum = r[i]!;
      for (let p = A.rowPtr[i]!; p < A.rowPtr[i + 1]!; p += 1) {
        const j = A.colIdx[p]!;
        if (j !== i) sum -= A.values[p]! * x[j]!;
      }
      work[i] = x[i]! + omega * (sum / diag[i]! - x[i]!);
    }
    x.set(work);
  };

  // --- V-cycle ---------------------------------------------------------------

  /**
   * One V-cycle at `level`: returns an approximate solution of A·e = r.
   * The returned array is either the level's own scratch buffer `x` (valid
   * until the next cycle at this level) or a fresh array at the bottom.
   */
  const cycle = (level: MgLevel, r: Float64Array): Float64Array => {
    if (level.factor) {
      // ldltSolve operates in factorization (permuted) space: permute the
      // RHS, solve, then map back to the original dof order.
      const F = level.factor;
      const fp = new Float64Array(r.length);
      for (let k = 0; k < r.length; k += 1) fp[k] = r[F.perm[k]!]!;
      const y = ldltSolve(F, fp);
      const out = new Float64Array(r.length);
      for (let k = 0; k < r.length; k += 1) out[F.perm[k]!] = y[k]!;
      return out;
    }
    const diag = level.diag!;
    const x = level.x!;
    const rf = level.rf!;
    x.fill(0);
    for (let s = 0; s < pre; s += 1) {
      if (smoother === 'jacobi') jacobiSweep(level.A, diag, r, x, level.ef!);
      else sgsSweep(level.A, diag, r, x);
    }
    // Residual of the smoothed iterate: rf = r − A·x.
    csrMulVec(level.A, x, rf);
    for (let i = 0; i < rf.length; i += 1) rf[i] = r[i]! - rf[i]!;
    // Coarse correction: recurse on the restricted residual.
    const coarseIndex = mgLevels.indexOf(level) - 1;
    const coarse = mgLevels[coarseIndex]!;
    const rc = level.rc!;
    rc.fill(0);
    restrict(level, rf, rc);
    const ec = cycle(coarse, rc);
    const ef = level.ef!;
    ef.fill(0);
    prolong(level, ec, ef);
    for (let i = 0; i < x.length; i += 1) x[i] = x[i]! + ef[i]!;
    for (let s = 0; s < post; s += 1) {
      if (smoother === 'jacobi') jacobiSweep(level.A, diag, r, x, rf);
      else sgsSweep(level.A, diag, r, x);
    }
    return x;
  };

  const finestLevel = mgLevels[finestIndex]!;

  return {
    finest: meshes[finestIndex]!,
    levels: mgLevels.length,
    dofPerNode: dof,
    coarsestNodes: nodeCount(meshes[0]!),
    finestNodes: nodeCount(meshes[finestIndex]!),
    apply(r: ArrayLike<number>): Float64Array {
      if (r.length !== finestA.rows) {
        throw new Error(`fem: multigrid residual length ${r.length} does not match the finest system size ${finestA.rows}`);
      }
      return Float64Array.from(cycle(finestLevel, Float64Array.from(r as ArrayLike<number>)));
    },
  };
}
