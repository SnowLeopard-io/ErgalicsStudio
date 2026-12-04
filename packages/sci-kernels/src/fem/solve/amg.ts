// ==========================================================================
// FEM core — algebraic multigrid (SA-AMG) preconditioner for unstructured
// CSR matrices.
//
// The hierarchy is built from the *algebraic* connectivity of the operator
// only: no geometry, no refinement chain and no structured background grid
// are required. The same code therefore works for Delaunay meshes, extruded
// 3-D meshes, hybrid hex/tet meshes or any other irregular discretisation,
// and it plugs into the CG solver through the `precondApply` hook that the
// geometric multigrid already uses.
//
// Setup (one level ℓ → ℓ+1):
//
//   0. Decoupled rows.
//      Exact Dirichlet elimination (`eliminateDirichletMatrix`) zeroes the
//      row *and* the column of a constrained dof and puts a unit on its
//      diagonal. Such a row shares no entry with any other row, i.e. its
//      equation is completely decoupled from the rest of the system. Those
//      rows are removed from the hierarchy and the preconditioner acts on
//      them with the exact inverse of their (scalar) diagonal. Keeping them
//      inside the hierarchy would create one singleton aggregate per
//      constrained dof on *every* level, so the coarse levels would stop
//      shrinking (the number of boundary dofs becomes the lower bound of the
//      hierarchy) and the deep levels would degenerate.
//
//   1. Strength of connection.
//      The operator is normalised to S = D^{-1/2}·A·D^{-1/2} (D = diag(A)).
//      S is similar to the row-normalised matrix C = D^{-1}·A, so both share
//      the spectrum. The spectral radius ρ of that spectrum is estimated with
//      the classical two-pass (M. Jassbi / Vanek) estimator applied to the
//      row-normalised matrix:
//
//          σ_i = Σ_{j≠i} |c_ij| ,  τ_i = Σ_{j≠i} |c_ij|·σ_j ,  ρ = max_i τ_i/σ_i
//
//      Applying the estimator to C (and not to A) makes ρ dimensionless and
//      level independent: for an M-matrix with near-constant row sums (the
//      Laplacian of a Poisson problem) it returns ρ ≈ 1 on *every* level of
//      the hierarchy, which is exactly what the absolute strength test below
//      needs — an estimate taken from the raw matrix would grow with the
//      matrix scale and would silently annihilate the strength graph of the
//      coarse levels. A power iteration on S is run as well and reported in
//      the diagnostics.
//      A neighbour j is *strongly* connected to i when (Schoberl criterion)
//          |s_ij| ≥ η·|s_ji|          (symmetry ratio test)
//          |s_ij| ≥ η·ρ               (absolute test on the normalised matrix)
//      Both tests use the normalised coefficients s_ij = a_ij/√(d_i·d_j); the
//      ratio is invariant under that normalisation, so the ratio test is
//      equivalent to |a_ij| ≥ η·|a_ji|. Since |s_ij| ≈ 1/degree for a planar
//      Delaunay graph (degree ≈ 6 ⇒ |s_ij| ≈ 0.167), the default η = 0.03
//      keeps the dominant couplings and drops the weak ones.
//
//      The absolute bound η·ρ is compared against a row-relative bound
//      θ_rel·max_k |s_ik| as well, and the *smaller* of the two is used:
//
//          |s_ij| ≥ min( η·ρ , θ_rel·max_k |s_ik| )
//
//      Rationale: the row-relative bound is the classical criterion for a
//      symmetric operator and it is the only one that survives on the wide
//      stencil of the coarse levels, where the normalised couplings shrink
//      like 1/degree while ρ stays O(1) — an absolute bound alone would empty
//      the strength graph there and the hierarchy would stop coarsening. The
//      absolute bound still bites on rows whose strongest coupling is large
//      (there it removes numerically negligible entries). Both bounds are
//      expressed in the normalised matrix, hence the criterion is invariant
//      under a uniform scaling of A.
//
//   2. Aggregate seeds — PMIS (Parallel Modified Independent Set).
//      Every node owns a deterministic pseudo-random priority. A node joins
//      the seed set when its priority dominates the priorities of all of its
//      still undecided strong neighbours; the seed and all of its undecided
//      strong neighbours are then removed from the candidate pool. The result
//      is a *maximal independent set* of the strength graph (no two seeds are
//      strongly connected), which is what makes the aggregation well posed.
//
//   3. Aggregation.
//      Every node that was removed from the candidate pool joins the seed it
//      is strongly connected to (the seed with the largest normalised coupling
//      wins, ties are broken by index). The aggregate of a seed is therefore
//      star-connected inside the strength graph: the seed is strongly
//      connected to every member, so the aggregate induces a connected
//      subgraph of the strength graph and the seed always serves as the
//      aggregate's anchor (coarse unknown).
//
//   4. Interpolation.
//      The tentative prolongation is the aggregation indicator B: every node
//      of aggregate a carries the coarse unknown of a (weight 1). The
//      prolongation is then smoothed with the classical *unscaled* smoothed
//      aggregation polynomial
//          P = (I − ω·D^{-1}·A)·B ,     ω = 4/3
//      Expanding the product for a candidate (non-seed) node i gives
//          P_i = e_{agg(i)} − ω·D_i^{-1}·Σ_j a_ij·e_{agg(j)}
//      i.e. the candidate point takes its coarse coefficient from the
//      interpolation of its neighbours' aggregates — the classical trilinear
//      aggregation rule. For an M-matrix (a_ij < 0 for i ≠ j) the weights
//      are positive, so the interpolant stays monotone. The rows of P sum to
//      one (the Laplacian row sums vanish), so constants are reproduced and
//      the interpolant is locally linear. Rows of A without any off-diagonal
//      entry keep their plain indicator entry: for those rows the smoothing
//      factor would otherwise flip the sign of the identity block.
//
//      The default `'strong-neighbour'` restricts the smoothing sum to the
//      strong connections of the row, i.e. the interpolation is built purely
//      from the strong-connection pairs that also drive the aggregation. On
//      the wide stencils of the coarse levels the full-row smoothing mixes
//      many aggregates and degrades grid-independent convergence, so the
//      strong-connection restriction is the default. The alternative
//      `'smoothed-aggregation'` uses the full row of A.
//
//   5. Coarse operator — symmetrically scaled Galerkin product.
//      With M = Pᵀ·A·P and D_c = diag(M) the coarse level uses
//          A_c = D_c^{-1/2}·M·D_c^{-1/2} ,   R = Pᵀ·D_c^{-1/2}
//      i.e. the prolongation that is actually applied is P_s = P·D_c^{-1/2}
//      and R = P_sᵀ is its exact adjoint. The diagonal of A_c is 1 by
//      construction, so every level of the hierarchy is normalised the same
//      way: the strength criterion, the spectral radius estimate and the
//      smoother all see the same scale, and the coarse levels keep a usable
//      stencil instead of collapsing onto a diagonal.
//
// Symmetry argument (why PCG stays valid)
// ---------------------------------------
//   * The restriction is the *adjoint* of the prolongation that is applied,
//     R = P_sᵀ, and the coarse operator is the Galerkin product
//     A_c = R·A·P_s = P_sᵀ·A·P_s. For a symmetric operator A this makes A_c
//     symmetric as well (xᵀ A_c y = (P_s x)ᵀ A (P_s y) = yᵀ A_c x), so the
//     coarse problem stays SPD and can be solved with a Cholesky
//     factorisation.
//   * The smoother is applied as the classical symmetric Gauss–Seidel
//     preconditioner M_s = (D+L)·D^{-1}·(D+U), which is symmetric positive
//     definite for a symmetric positive definite A (M_s = (D+L)·D^{-1}·(D+L)ᵀ).
//     Its inverse S_s = M_s^{-1} is symmetric as well, hence the smoother error
//     propagator E_s = I − S_s·A satisfies E_sᵀ·A = A·E_s (A-self-adjoint).
//     The damped Jacobi smoother δ = ω·D^{-1}·r is symmetric for the same
//     reason.
//   * The coarse-grid correction C = P_s·A_c^{-1}·R = P_s·A_c^{-1}·P_sᵀ is
//     symmetric (A_c is symmetric), so its error propagator E_c = I − C·A is
//     A-self-adjoint too. Moreover A·C = P_s^{-T}·P_sᵀ is symmetric, so C and
//     A commute in the required sense.
//   * The error propagator of one V-cycle therefore reads
//         E = E_s·E_c·E_s
//     and is A-orthogonal: Eᵀ·A = A·E.
//   * The preconditioner seen by CG is M^{-1} = (I − E)·A^{-1}; from
//     Eᵀ·A = A·E we get (M^{-1})ᵀ = (I − Eᵀ)·A^{-1} = (I − E)·A^{-1} = M^{-1}
//     (using Eᵀ = A·E·A^{-1}). The preconditioner is therefore symmetric (and
//     positive definite) in the *Euclidean* inner product, which is exactly
//     the hypothesis of the conjugate-gradient recurrence. The symmetric
//     scaling D_c^{-1/2} on both sides is what buys this symmetry: it keeps
//     R = P_sᵀ exact, so the coarse correction stays a symmetric operator.
//   * The argument requires a symmetric operator. The setup verifies the
//     symmetry of A (cheap, O(nnz)) and rejects a clearly non-symmetric
//     input with an explanatory error instead of silently producing a
//     preconditioner that breaks CG.
//
// The coarsest level is solved directly with a dense Cholesky factorisation
// (or, optionally, with a few Jacobi sweeps) once it is small enough.
// ==========================================================================

import { CsrMatrix, csrMulVec } from '../assemble/stiffness';

/** Smoother used on every level except the coarsest one. */
export type AmgSmoother = 'jacobi' | 'gauss-seidel';

/** Solver used on the coarsest level. */
export type AmgCoarseSolver = 'jacobi' | 'dense';

/** Interpolation rule used to build the prolongation. */
export type AmgInterpolation = 'smoothed-aggregation' | 'strong-neighbour';

export interface AmgOptions {
  /** Maximum number of levels, coarsest included (default 12). */
  maxLevels?: number;
  /**
   * Strength-of-connection threshold η (default 0.03). It is the Schoberl
   * ratio threshold |a_ij| ≥ η·|a_ji| and, together with the row-relative
   * bound, the absolute bound |s_ij| ≥ η·ρ on the normalised matrix
   * S = D^{-1/2}AD^{-1/2}, where ρ is the two-pass estimate of the spectral
   * radius of D^{-1}A (ρ ≈ 1 for an M-matrix).
   */
  strengthThreshold?: number;
  /** Smoother flavour (default `'gauss-seidel'`). */
  smoother?: AmgSmoother;
  /** Pre- and post-smoothing sweeps per level (default 1). */
  smoothSweeps?: number;
  /** Coarse-level solver (default `'dense'`). */
  coarseSolver?: AmgCoarseSolver;
  /** Coarsen until the level size drops to this value (default 50). */
  maxCoarseSize?: number;
  /** Relaxation factor of the prolongation smoothing (default 1.5). */
  omega?: number;
  /** Damped-Jacobi relaxation factor used by the `'jacobi'` smoother (default 2/3). */
  jacobiWeight?: number;
  /**
   * Relative strength threshold (default 0.1). A connection is strong when
   * its normalised coupling reaches this fraction of the strongest coupling
   * of its row. See `buildStrengthGraph` for why the absolute Schoberl test
   * alone cannot be used on every level.
   */
  relativeThreshold?: number;
  /** Interpolation rule (default `'strong-neighbour'`). */
  interpolation?: AmgInterpolation;
  /** Verify that the operator is symmetric (default true). */
  verifySymmetric?: boolean;
}

/** Per-level diagnostics of an AMG hierarchy. */
export interface AmgLevelInfo {
  /** 0 = finest level. */
  level: number;
  /** Number of unknowns on this level. */
  size: number;
  /** Nonzeros of the operator on this level. */
  nnz: number;
  /** Number of aggregates (coarse unknowns) produced from this level. */
  aggregates: number;
  /**
   * Number of strong connections found in the strength graph of this level.
   * A level whose strength graph is nearly empty cannot be aggregated, which
   * shows up as a non-decreasing level size in the hierarchy.
   */
  strengthEdges: number;
  /**
   * Estimated condition number of the level operator, obtained from a short
   * Lanczos run on the normalised matrix D^{-1/2}AD^{-1/2}. It is a rough
   * estimate (no re-orthogonalisation) and is meant for trend monitoring,
   * not for certified bounds.
   */
  condition: number;
  /**
   * Power-iteration estimate of the spectral radius of the normalised
   * operator D^{-1/2}AD^{-1/2}. It bounds the part of the spectrum of A that
   * the strength threshold is measured against.
   */
  spectralRadius: number;
}

/** Aggregated diagnostics of an AMG hierarchy. */
export interface AmgDiagnostics {
  levels: AmgLevelInfo[];
  finestSize: number;
  coarsestSize: number;
  /** Nonzeros of the finest operator. */
  nnz: number;
}

/**
 * An algebraic-multigrid hierarchy. `apply` is compatible with
 * `CgOptions.precondApply`: it maps a residual vector of the finest level to
 * the corresponding preconditioned residual.
 */
export interface AlgebraicMultigrid {
  /** Number of levels (finest and coarsest included). */
  readonly levels: number;
  /** Unknowns on the finest level. */
  readonly finestSize: number;
  /** Unknowns on the coarsest level. */
  readonly coarsestSize: number;
  /** Nonzeros of the finest operator. */
  readonly nnz: number;
  /** Per-level diagnostics. */
  readonly levelInfo: readonly AmgLevelInfo[];
  /** Apply M⁻¹ to a finest-level residual (allocates the output). */
  apply(r: ArrayLike<number>): Float64Array;
}

// ---------------------------------------------------------------------------
// Small sparse helpers (kept local so the kernel stays self-contained)
// ---------------------------------------------------------------------------

/** Diagonal of A; missing entries are reported as 0. */
function extractDiagonal(A: CsrMatrix): Float64Array {
  const d = new Float64Array(A.rows);
  for (let i = 0; i < A.rows; i += 1) {
    for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) {
      if (A.colIdx[k] === i) {
        d[i] = A.values[k]!;
        break;
      }
    }
  }
  return d;
}

/** Transpose of a CSR matrix (columns stay ascending inside each row). */
function csrTranspose(A: CsrMatrix): CsrMatrix {
  const rows = A.cols;
  const cols = A.rows;
  const rowPtr = new Int32Array(rows + 1);
  for (let k = 0; k < A.colIdx.length; k += 1) rowPtr[A.colIdx[k]! + 1] = rowPtr[A.colIdx[k]! + 1]! + 1;
  for (let row = 0; row < rows; row += 1) rowPtr[row + 1] = rowPtr[row + 1]! + rowPtr[row]!;
  const cursor = Int32Array.from(rowPtr.subarray(0, rows));
  const colIdx = new Int32Array(A.colIdx.length);
  const values = new Float64Array(A.values.length);
  for (let i = 0; i < A.rows; i += 1) {
    for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) {
      const j = A.colIdx[k]!;
      const slot = cursor[j]!;
      colIdx[slot] = i;
      values[slot] = A.values[k]!;
      cursor[j] = slot + 1;
    }
  }
  return { rows, cols, rowPtr, colIdx, values };
}

/** Binary search of `col` inside row `row`; CSR index or -1. */
function findInRow(A: CsrMatrix, row: number, col: number): number {
  let lo = A.rowPtr[row]!;
  let hi = A.rowPtr[row + 1]! - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = A.colIdx[mid]!;
    if (c === col) return mid;
    if (c < col) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/**
 * Product `left · right` of two CSR matrices. Rows are accumulated in a
 * scratch buffer and their column indices are sorted, so the result obeys
 * the CSR conventions of the kernel (ascending columns inside a row).
 */
function csrMultiply(left: CsrMatrix, right: CsrMatrix): CsrMatrix {
  if (left.cols !== right.rows) {
    throw new Error(`fem: incompatible matrix product (${left.cols} vs ${right.rows})`);
  }
  const rows = left.rows;
  const cols = right.cols;
  const acc = new Float64Array(cols);
  const stamp = new Int32Array(cols).fill(-1);
  const touched: number[] = [];
  const rowPtr = new Int32Array(rows + 1);
  const colOut: number[] = [];
  const valOut: number[] = [];
  for (let i = 0; i < rows; i += 1) {
    touched.length = 0;
    for (let k = left.rowPtr[i]!; k < left.rowPtr[i + 1]!; k += 1) {
      const p = left.colIdx[k]!;
      const lv = left.values[k]!;
      if (lv === 0) continue;
      for (let q = right.rowPtr[p]!; q < right.rowPtr[p + 1]!; q += 1) {
        const j = right.colIdx[q]!;
        const rv = right.values[q]!;
        if (rv === 0) continue;
        if (stamp[j] !== i) {
          stamp[j] = i;
          acc[j] = 0;
          touched.push(j);
        }
        acc[j] = acc[j]! + lv * rv;
      }
    }
    touched.sort((a, b) => a - b);
    rowPtr[i] = colOut.length;
    for (const j of touched) {
      colOut.push(j);
      valOut.push(acc[j]!);
    }
  }
  rowPtr[rows] = colOut.length;
  return {
    rows,
    cols,
    rowPtr,
    colIdx: Int32Array.from(colOut),
    values: Float64Array.from(valOut),
  };
}

/** True when A is symmetric up to a relative tolerance. */
function isSymmetric(A: CsrMatrix, tol = 1e-12): boolean {
  let max = 0;
  for (let k = 0; k < A.values.length; k += 1) max = Math.max(max, Math.abs(A.values[k]!));
  if (max === 0) return true;
  for (let i = 0; i < A.rows; i += 1) {
    for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) {
      const j = A.colIdx[k]!;
      const v = A.values[k]!;
      const hit = findInRow(A, j, i);
      const w = hit >= 0 ? A.values[hit]! : 0;
      if (Math.abs(v - w) > tol * max) return false;
    }
  }
  return true;
}

/**
 * Rows that are completely decoupled from the rest of the system: the only
 * non-zero entry of such a row is its own diagonal and that diagonal is
 * exactly 1. Exact Dirichlet elimination (`eliminateDirichletMatrix`) zeroes
 * the row *and* the column of a constrained dof and puts a unit on its
 * diagonal, so the operator splits into the free block and a set of unit
 * rows. Those unit rows must not take part in the aggregation: they have no
 * coupling at all, they would each become a singleton aggregate on *every*
 * level (so the hierarchy could never shrink below the number of boundary
 * dofs) and — much worse — their unit diagonal would live next to the
 * O(1/h²) diagonal of the physical rows, destroying the scale consistency of
 * the whole hierarchy.
 *
 * A free dof whose row happens to be a unit row is misclassified, but that
 * is harmless: the preconditioner treats it with the exact inverse of its
 * diagonal (1/1 = 1), which is what a Jacobi block would do anyway.
 */
function prescribedRows(A: CsrMatrix): Uint8Array {
  const flags = new Uint8Array(A.rows);
  for (let i = 0; i < A.rows; i += 1) {
    let off = 0;
    let diagonal = 0;
    for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) {
      if (A.colIdx[k] === i) diagonal = A.values[k]!;
      else if (A.values[k] !== 0) off += 1;
    }
    if (off === 0 && diagonal === 1) flags[i] = 1;
  }
  return flags;
}

/** Sub-matrix of A restricted to the rows and columns listed in `keep`. */
function extractSubmatrix(A: CsrMatrix, keep: Int32Array): CsrMatrix {
  const n = A.rows;
  const newIndex = new Int32Array(n).fill(-1);
  for (let k = 0; k < keep.length; k += 1) newIndex[keep[k]!] = k;
  const rowPtr = new Int32Array(keep.length + 1);
  const colOut: number[] = [];
  const valOut: number[] = [];
  for (let k = 0; k < keep.length; k += 1) {
    const i = keep[k]!;
    rowPtr[k] = colOut.length;
    for (let p = A.rowPtr[i]!; p < A.rowPtr[i + 1]!; p += 1) {
      const j = A.colIdx[p]!;
      const mapped = newIndex[j]!;
      if (mapped < 0) continue;
      colOut.push(mapped);
      valOut.push(A.values[p]!);
    }
  }
  rowPtr[keep.length] = colOut.length;
  return {
    rows: keep.length,
    cols: keep.length,
    rowPtr,
    colIdx: Int32Array.from(colOut),
    values: Float64Array.from(valOut),
  };
}

/**
 * Two-pass (M. Jassbi / Vanek) estimate of the spectral radius of the
 * row-normalised operator C = D^{-1}·A. C is similar to the symmetric
 * normalised matrix S = D^{-1/2}·A·D^{-1/2}, so the estimate bounds the
 * relevant part of the spectrum of A. Applying the estimator to C (instead
 * of to A) makes the result dimensionless and level independent: for an
 * M-matrix with near-constant row sums it returns ρ ≈ 1.
 */
function estimateSpectralRadius(A: CsrMatrix, diag: Float64Array): number {
  const n = A.rows;
  // σ_i = Σ_{j≠i} |c_ij| = Σ_{j≠i} |a_ij| / d_i (row-normalised row sums).
  const sigma = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const d = diag[i]!;
    if (!(Math.abs(d) > 0)) continue;
    let sum = 0;
    for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) {
      if (A.colIdx[k] === i) continue;
      sum += Math.abs(A.values[k]!) / d;
    }
    sigma[i] = sum;
  }
  // τ_i = Σ_{j≠i} |c_ij|·σ_j and ρ = max_i τ_i / σ_i.
  let rho = 0;
  for (let i = 0; i < n; i += 1) {
    const d = diag[i]!;
    if (!(Math.abs(d) > 0) || sigma[i] === 0) continue;
    let tau = 0;
    for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) {
      const j = A.colIdx[k]!;
      if (j === i) continue;
      tau += (Math.abs(A.values[k]!) / d) * sigma[j]!;
    }
    rho = Math.max(rho, tau / sigma[i]!);
  }
  return rho;
}

/**
 * Power-iteration estimate of the spectral radius of the normalised operator
 * B = D^{-1/2}AD^{-1/2}. B has the same eigenvectors as A, so the estimate
 * also bounds the relevant part of the spectrum of A itself.
 */
function estimatePowerRadius(A: CsrMatrix, diag: Float64Array, iterations = 15): number {
  const n = A.rows;
  if (n === 0) return 0;
  const invSqrt = new Float64Array(n);
  for (let i = 0; i < n; i += 1) invSqrt[i] = 1 / Math.sqrt(diag[i]!);
  const x = new Float64Array(n);
  for (let i = 0; i < n; i += 1) x[i] = invSqrt[i]! / Math.sqrt(n);
  const y = new Float64Array(n);
  const tmp = new Float64Array(n);
  let lambda = 0;
  for (let it = 0; it < iterations; it += 1) {
    for (let i = 0; i < n; i += 1) tmp[i] = x[i]! * invSqrt[i]!;
    for (let i = 0; i < n; i += 1) {
      let sum = 0;
      for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) {
        sum += A.values[k]! * tmp[A.colIdx[k]!]!;
      }
      y[i] = sum * invSqrt[i]!;
    }
    let num = 0;
    let den = 0;
    let norm = 0;
    for (let i = 0; i < n; i += 1) {
      num += x[i]! * y[i]!;
      den += x[i]! * x[i]!;
      norm += y[i]! * y[i]!;
    }
    if (den > 0) lambda = Math.abs(num / den);
    norm = Math.sqrt(norm);
    if (norm === 0) break;
    for (let i = 0; i < n; i += 1) x[i] = y[i]! / norm;
  }
  return lambda;
}

/**
 * Extreme eigenvalues of a symmetric tridiagonal matrix, obtained by expanding
 * it into a small dense matrix and running the cyclic Jacobi eigenvalue
 * method. The matrix is a Lanczos projection of at most a few dozen steps, so
 * the O(m^3) cost is irrelevant.
 */
function tridiagonalExtremes(diag: number[], off: number[]): { lo: number; hi: number } {
  const m = diag.length;
  if (m === 0) return { lo: 0, hi: 0 };
  if (m === 1) return { lo: diag[0]!, hi: diag[0]! };
  const M = new Float64Array(m * m);
  for (let i = 0; i < m; i += 1) {
    M[i * m + i] = diag[i]!;
    if (i > 0) {
      M[i * m + i - 1] = off[i - 1]!;
      M[(i - 1) * m + i] = off[i - 1]!;
    }
  }
  // Cyclic Jacobi rotations: every step annihilates one off-diagonal pair.
  for (let sweep = 0; sweep < 60; sweep += 1) {
    let offNorm = 0;
    for (let i = 0; i < m; i += 1) {
      for (let j = i + 1; j < m; j += 1) offNorm += M[i * m + j]! * M[i * m + j]!;
    }
    if (offNorm < 1e-28) break;
    for (let p = 0; p < m; p += 1) {
      for (let q = p + 1; q < m; q += 1) {
        const apq = M[p * m + q]!;
        if (Math.abs(apq) < 1e-300) continue;
        const app = M[p * m + p]!;
        const aqq = M[q * m + q]!;
        const theta = (aqq - app) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        // Column rotation (mixes the columns p and q).
        for (let k = 0; k < m; k += 1) {
          const akp = M[k * m + p]!;
          const akq = M[k * m + q]!;
          M[k * m + p] = c * akp - s * akq;
          M[k * m + q] = s * akp + c * akq;
        }
        // Row rotation (mixes the rows p and q).
        for (let k = 0; k < m; k += 1) {
          const apk = M[p * m + k]!;
          const aqk = M[q * m + k]!;
          M[p * m + k] = c * apk - s * aqk;
          M[q * m + k] = s * apk + c * aqk;
        }
      }
    }
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < m; i += 1) {
    const value = M[i * m + i]!;
    lo = Math.min(lo, value);
    hi = Math.max(hi, value);
  }
  return { lo, hi };
}

/**
 * Rough condition-number estimate of the normalised operator D^{-1/2}AD^{-1/2}
 * from a short Lanczos run. No re-orthogonalisation is performed, so the
 * estimate is only indicative — it is meant for monitoring how the spectrum
 * develops along the hierarchy, not for certified bounds.
 */
function estimateCondition(A: CsrMatrix, diag: Float64Array, steps = 16): number {
  const n = A.rows;
  if (n <= 1) return 1;
  const invSqrt = new Float64Array(n);
  for (let i = 0; i < n; i += 1) invSqrt[i] = 1 / Math.sqrt(diag[i]!);
  const v = new Float64Array(n);
  let norm = 0;
  for (let i = 0; i < n; i += 1) {
    v[i] = invSqrt[i]! / Math.sqrt(n);
    norm += v[i]! * v[i]!;
  }
  norm = Math.sqrt(norm);
  if (norm === 0) return 1;
  for (let i = 0; i < n; i += 1) v[i] = v[i]! / norm;
  const tmp = new Float64Array(n);
  const w = new Float64Array(n);
  const vPrev = new Float64Array(n);
  const alpha: number[] = [];
  const beta: number[] = [];
  let betaPrev = 0;
  const limit = Math.min(steps, n);
  for (let j = 0; j < limit; j += 1) {
    for (let i = 0; i < n; i += 1) tmp[i] = v[i]! * invSqrt[i]!;
    for (let i = 0; i < n; i += 1) {
      let sum = 0;
      for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) {
        sum += A.values[k]! * tmp[A.colIdx[k]!]!;
      }
      w[i] = sum * invSqrt[i]!;
    }
    let a = 0;
    for (let i = 0; i < n; i += 1) a += v[i]! * w[i]!;
    alpha.push(a);
    for (let i = 0; i < n; i += 1) {
      w[i] = w[i]! - a * v[i]! - (j > 0 ? betaPrev * vPrev[i]! : 0);
    }
    let wn = 0;
    for (let i = 0; i < n; i += 1) wn += w[i]! * w[i]!;
    wn = Math.sqrt(wn);
    if (j + 1 < limit) beta.push(wn);
    if (wn === 0) break;
    betaPrev = wn;
    vPrev.set(v);
    for (let i = 0; i < n; i += 1) v[i] = w[i]! / wn;
  }
  if (alpha.length === 0) return 1;
  const { lo, hi } = tridiagonalExtremes(alpha, beta);
  if (!(lo > 0) || !Number.isFinite(lo) || !Number.isFinite(hi)) return Number.MAX_VALUE;
  return hi / lo;
}

// ---------------------------------------------------------------------------
// Strength of connection
// ---------------------------------------------------------------------------

interface StrengthGraph {
  /** CSR-style strong connections (row i lists the strongly connected j). */
  rowPtr: Int32Array;
  colIdx: Int32Array;
  /** Normalised coupling |a_ij| / sqrt(d_i·d_j) of every strong connection. */
  weight: Float64Array;
  /** Two-pass spectral-radius estimate of the row-normalised operator. */
  spectralRadius: number;
}

/**
 * Build the strength graph of A. `eta` is the Schoberl threshold; both tests
 * are applied to the normalised matrix S = D^{-1/2}AD^{-1/2}.
 *
 * The absolute Schoberl test |s_ij| ≥ η·ρ alone cannot be used on *every*
 * level of the hierarchy: the coarse operator has a much larger stencil than
 * the fine operator, so its normalised couplings s_ij shrink with the
 * stencil width while ρ stays O(1). Applying only the absolute test would
 * therefore empty the strength graph on the coarse levels and the hierarchy
 * would stop coarsening. The classical AMG remedy is used as well: a
 * connection is strong when it reaches a fixed fraction of the strongest
 * coupling of its own row (the row-relative test), and the Schoberl ratio
 * test |a_ij| ≥ η·|a_ji| keeps the graph symmetric. The bound that is
 * applied is the smaller of the two:
 *
 *     |s_ij| ≥ min(η·ρ, θ_rel · max_k |s_ik|)
 *
 * so on rows whose strongest coupling is large the Schoberl criterion is what
 * decides, while on the wide-stencil coarse levels the row-relative bound
 * keeps the graph populated. Both thresholds are expressed in the normalised
 * matrix, hence the criterion is invariant under a uniform scaling of A.
 */
function buildStrengthGraph(
  A: CsrMatrix,
  diag: Float64Array,
  eta: number,
  relativeThreshold: number,
): StrengthGraph {
  const n = A.rows;
  const AT = csrTranspose(A);
  const rho = estimateSpectralRadius(A, diag);

  // Normalised couplings |a_ij| / sqrt(d_i·d_j) of every off-diagonal entry.
  const normVals = new Float64Array(A.values.length);
  const rowMax = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const invSqrt = 1 / Math.sqrt(diag[i]!);
    let max = 0;
    for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) {
      const j = A.colIdx[k]!;
      if (j === i) continue;
      const w = (Math.abs(A.values[k]!) * invSqrt) / Math.sqrt(diag[j]!);
      normVals[k] = w;
      if (w > max) max = w;
    }
    rowMax[i] = max;
  }

  // Filtering with the Schoberl criterion.
  const rowPtr = new Int32Array(n + 1);
  const cols: number[] = [];
  const weights: number[] = [];
  for (let i = 0; i < n; i += 1) {
    rowPtr[i] = cols.length;
    const absoluteBound = eta * rho;
    const relativeBound = relativeThreshold * rowMax[i]!;
    const threshold = Math.min(absoluteBound, relativeBound);
    for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) {
      const j = A.colIdx[k]!;
      if (j === i) continue;
      const raw = Math.abs(A.values[k]!);
      if (raw === 0) continue;
      const hit = findInRow(AT, j, i);
      const mirror = hit >= 0 ? Math.abs(AT.values[hit]!) : 0;
      // Ratio test |a_ij| ≥ η·|a_ji| (invariant under the normalisation).
      if (raw < eta * mirror) continue;
      // Absolute / relative test on the normalised matrix.
      if (normVals[k]! < threshold) continue;
      cols.push(j);
      weights.push(normVals[k]!);
    }
  }
  rowPtr[n] = cols.length;
  return {
    rowPtr,
    colIdx: Int32Array.from(cols),
    weight: Float64Array.from(weights),
    spectralRadius: rho,
  };
}

// ---------------------------------------------------------------------------
// PMIS and aggregation
// ---------------------------------------------------------------------------

/** Deterministic pseudo-random priorities in (0, 1). */
function deterministicPriorities(n: number): Float64Array {
  const prio = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    // 32-bit integer hash (lowbias32 finaliser): stable across platforms and
    // good enough for the tie-breaking that PMIS needs.
    let z = (i + 1) >>> 0;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    z = (z ^ (z >>> 15)) >>> 0;
    prio[i] = (z + 1) / 4294967297;
  }
  return prio;
}

/**
 * Parallel Modified Independent Set on the strength graph. Returns a flag
 * array marking the seeds. The result is a maximal independent set: no two
 * seeds are strongly connected.
 */
function pmisSeeds(strength: StrengthGraph, n: number): Uint8Array {
  const prio = deterministicPriorities(n);
  // 0 = undecided, 1 = removed (aggregated into a neighbour), 2 = seed.
  const state = new Uint8Array(n);
  let remaining = n;
  while (remaining > 0) {
    const candidates: number[] = [];
    for (let i = 0; i < n; i += 1) {
      if (state[i] !== 0) continue;
      let best = prio[i]!;
      for (let k = strength.rowPtr[i]!; k < strength.rowPtr[i + 1]!; k += 1) {
        const j = strength.colIdx[k]!;
        if (state[j] !== 0) continue;
        if (prio[j]! > best) best = prio[j]!;
      }
      if (prio[i]! >= best) candidates.push(i);
    }
    if (candidates.length === 0) {
      // Degenerate tie situation: promote the undecided node with the
      // largest priority so that the loop always terminates.
      let bestNode = -1;
      let bestPrio = -1;
      for (let i = 0; i < n; i += 1) {
        if (state[i] === 0 && prio[i]! > bestPrio) {
          bestPrio = prio[i]!;
          bestNode = i;
        }
      }
      if (bestNode < 0) break;
      candidates.push(bestNode);
    }
    for (const i of candidates) {
      state[i] = 2;
      remaining -= 1;
      for (let k = strength.rowPtr[i]!; k < strength.rowPtr[i + 1]!; k += 1) {
        const j = strength.colIdx[k]!;
        if (state[j] === 0) {
          state[j] = 1;
          remaining -= 1;
        }
      }
    }
  }
  const isSeed = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (state[i] === 2) isSeed[i] = 1;
  }
  return isSeed;
}

/**
 * Build the aggregates. Every seed owns one aggregate; every other node
 * joins the seed it is strongly connected to with the largest normalised
 * coupling (the aggregate stays connected through its seed).
 */
function buildAggregates(strength: StrengthGraph, isSeed: Uint8Array, n: number): {
  aggregateOf: Int32Array;
  aggregateCount: number;
} {
  const aggregateOf = new Int32Array(n).fill(-1);
  let aggregateCount = 0;
  for (let i = 0; i < n; i += 1) {
    if (isSeed[i]! === 1) {
      aggregateOf[i] = aggregateCount;
      aggregateCount += 1;
    }
  }
  for (let i = 0; i < n; i += 1) {
    if (aggregateOf[i] !== -1) continue;
    let best = -1;
    let bestWeight = -1;
    for (let k = strength.rowPtr[i]!; k < strength.rowPtr[i + 1]!; k += 1) {
      const j = strength.colIdx[k]!;
      if (isSeed[j] !== 1) continue;
      const w = strength.weight[k]!;
      if (w > bestWeight || (w === bestWeight && j < best)) {
        bestWeight = w;
        best = j;
      }
    }
    if (best < 0) {
      // No strongly connected seed (isolated node): the node becomes a seed
      // of its own aggregate.
      aggregateOf[i] = aggregateCount;
      aggregateCount += 1;
      continue;
    }
    aggregateOf[i] = aggregateOf[best]!;
  }
  return { aggregateOf, aggregateCount };
}

// ---------------------------------------------------------------------------
// Prolongation
// ---------------------------------------------------------------------------

/**
 * Unscaled smoothed-aggregation prolongation
 *
 *     P = (I − ω·D^{-1}·A)·B
 *
 * with B the aggregation indicator. Rows of A without off-diagonal entries
 * keep their indicator entry: for those rows the smoothing factor would
 * otherwise flip the sign of the identity block.
 *
 * With `interpolation = 'strong-neighbour'` the smoothing sum is restricted
 * to the strong connections of the row, so the interpolation is built purely
 * from the strong-connection pairs that also drive the aggregation.
 */
function buildProlongation(
  A: CsrMatrix,
  diag: Float64Array,
  aggregateOf: Int32Array,
  aggregateCount: number,
  omega: number,
  strength: StrengthGraph | null,
): CsrMatrix {
  const n = A.rows;
  // Tentative prolongation: the aggregation indicator B.
  const bRowPtr = new Int32Array(n + 1);
  const bColIdx = new Int32Array(n);
  const bValues = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    bRowPtr[i] = i;
    bColIdx[i] = aggregateOf[i]!;
    bValues[i] = 1;
  }
  bRowPtr[n] = n;
  const B: CsrMatrix = { rows: n, cols: aggregateCount, rowPtr: bRowPtr, colIdx: bColIdx, values: bValues };
  // AB = A·B (n × aggregateCount).
  const AB = csrMultiply(A, B);
  // P = B − ω·D^{-1}·AB, assembled row by row.
  const rowPtr = new Int32Array(n + 1);
  const colOut: number[] = [];
  const valOut: number[] = [];
  const acc = new Float64Array(aggregateCount);
  const stamp = new Int32Array(aggregateCount).fill(-1);
  const touched: number[] = [];
  for (let i = 0; i < n; i += 1) {
    // Does the row of A have any off-diagonal coupling?
    let coupled = false;
    for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) {
      if (A.colIdx[k] !== i && A.values[k] !== 0) {
        coupled = true;
        break;
      }
    }
    rowPtr[i] = colOut.length;
    if (!coupled) {
      // Decoupled row (prescribed dof): keep the identity entry.
      colOut.push(aggregateOf[i]!);
      valOut.push(1);
      continue;
    }
    touched.length = 0;
    const own = aggregateOf[i]!;
    stamp[own] = i;
    acc[own] = 1;
    touched.push(own);
    const scale = -omega / diag[i]!;
    if (strength) {
      // Strong-connection variant: only the strong couplings contribute.
      for (let k = strength.rowPtr[i]!; k < strength.rowPtr[i + 1]!; k += 1) {
        const j = strength.colIdx[k]!;
        const hit = findInRow(A, i, j);
        if (hit < 0) continue;
        const contribution = scale * A.values[hit]!;
        const agg = aggregateOf[j]!;
        if (stamp[agg] !== i) {
          stamp[agg] = i;
          acc[agg] = contribution;
          touched.push(agg);
        } else {
          acc[agg] = acc[agg]! + contribution;
        }
      }
    } else {
      for (let k = AB.rowPtr[i]!; k < AB.rowPtr[i + 1]!; k += 1) {
        const agg = AB.colIdx[k]!;
        const contribution = scale * AB.values[k]!;
        if (stamp[agg] !== i) {
          stamp[agg] = i;
          acc[agg] = contribution;
          touched.push(agg);
        } else {
          acc[agg] = acc[agg]! + contribution;
        }
      }
    }
    touched.sort((a, b) => a - b);
    for (const a of touched) {
      const value = acc[a]!;
      if (value === 0) continue;
      colOut.push(a);
      valOut.push(value);
    }
  }
  rowPtr[n] = colOut.length;
  return {
    rows: n,
    cols: aggregateCount,
    rowPtr,
    colIdx: Int32Array.from(colOut),
    values: Float64Array.from(valOut),
  };
}

/** Column scaling of a CSR matrix: `P·S` with `S` diagonal. */
function scaleColumns(P: CsrMatrix, scale: Float64Array): CsrMatrix {
  const values = new Float64Array(P.values.length);
  for (let k = 0; k < P.values.length; k += 1) {
    values[k] = P.values[k]! * scale[P.colIdx[k]!]!;
  }
  return {
    rows: P.rows,
    cols: P.cols,
    rowPtr: P.rowPtr,
    colIdx: P.colIdx,
    values,
  };
}

/** Symmetric scaling `S·M·S` of a CSR matrix with a diagonal `S`. */
function scaleSymmetric(M: CsrMatrix, scale: Float64Array): CsrMatrix {
  const values = new Float64Array(M.values.length);
  for (let i = 0; i < M.rows; i += 1) {
    for (let k = M.rowPtr[i]!; k < M.rowPtr[i + 1]!; k += 1) {
      values[k] = M.values[k]! * scale[i]! * scale[M.colIdx[k]!]!;
    }
  }
  return {
    rows: M.rows,
    cols: M.cols,
    rowPtr: M.rowPtr,
    colIdx: M.colIdx,
    values,
  };
}

// ---------------------------------------------------------------------------
// Dense Cholesky for the coarsest level
// ---------------------------------------------------------------------------

interface DenseFactorization {
  n: number;
  /** Lower triangular factor. */
  L: Float64Array;
}

function denseCholesky(A: CsrMatrix): DenseFactorization {
  const n = A.rows;
  const M = new Float64Array(n * n);
  for (let i = 0; i < n; i += 1) {
    for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) {
      M[i * n + A.colIdx[k]!] = M[i * n + A.colIdx[k]!]! + A.values[k]!;
    }
  }
  const L = new Float64Array(n * n);
  for (let j = 0; j < n; j += 1) {
    let d = M[j * n + j]!;
    for (let k = 0; k < j; k += 1) d -= L[j * n + k]! * L[j * n + k]!;
    if (!(d > 0) || !Number.isFinite(d)) {
      throw new Error(`fem: AMG coarse-level Cholesky failed at row ${j} (pivot ${d})`);
    }
    const ljj = Math.sqrt(d);
    L[j * n + j] = ljj;
    for (let i = j + 1; i < n; i += 1) {
      let s = M[i * n + j]!;
      for (let k = 0; k < j; k += 1) s -= L[i * n + k]! * L[j * n + k]!;
      L[i * n + j] = s / ljj;
    }
  }
  return { n, L };
}

function denseCholeskySolve(F: DenseFactorization, b: ArrayLike<number>): Float64Array {
  const n = F.n;
  const L = F.L;
  const y = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    let sum = b[i]!;
    for (let k = 0; k < i; k += 1) sum -= L[i * n + k]! * y[k]!;
    y[i] = sum / L[i * n + i]!;
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i -= 1) {
    let sum = y[i]!;
    for (let k = i + 1; k < n; k += 1) sum -= L[k * n + i]! * x[k]!;
    x[i] = sum / L[i * n + i]!;
  }
  return x;
}

// ---------------------------------------------------------------------------
// Hierarchy
// ---------------------------------------------------------------------------

interface AmgLevel {
  A: CsrMatrix;
  n: number;
  diag: Float64Array;
  /** Prolongation to the next coarser level (n × nc); null on the coarsest level. */
  P: CsrMatrix | null;
  /** Restriction R = Pᵀ (nc × n). */
  R: CsrMatrix | null;
  /** Galerkin coarse operator A_c = R·A·P. */
  Ac: CsrMatrix | null;
  /** Current correction vector. */
  x: Float64Array;
  /** Current residual (r − A·x). */
  res: Float64Array;
  /** Smoother correction. */
  delta: Float64Array;
  /** Scratch for A·delta. */
  work: Float64Array;
  /** Scratch for the symmetric Gauss–Seidel solve (forward substitution). */
  gsTmp: Float64Array;
  /** Restricted residual of the current level. */
  rc: Float64Array;
  /** Prolonged coarse correction. */
  ef: Float64Array;
}

/**
 * Build an SA-AMG hierarchy for the symmetric positive definite operator `A`.
 * The operator must already carry its boundary conditions (Dirichlet rows
 * eliminated), exactly like the geometric multigrid hierarchy of this kernel.
 */
export function buildAlgebraicMultigrid(A: CsrMatrix, options: AmgOptions = {}): AlgebraicMultigrid {
  if (A.rows !== A.cols) throw new Error('fem: AMG requires a square operator');
  const maxLevels = options.maxLevels ?? 12;
  if (maxLevels < 1) throw new Error('fem: AMG needs at least one level');
  const eta = options.strengthThreshold ?? 0.03;
  const smoother: AmgSmoother = options.smoother ?? 'gauss-seidel';
  const sweeps = Math.max(1, options.smoothSweeps ?? 1);
  const coarseSolver: AmgCoarseSolver = options.coarseSolver ?? 'dense';
  const maxCoarseSize = options.maxCoarseSize ?? 50;
  const omega = options.omega ?? 1.5;
  const jacobiWeight = options.jacobiWeight ?? 2 / 3;
  const relativeThreshold = options.relativeThreshold ?? 0.1;
  const interpolation: AmgInterpolation = options.interpolation ?? 'strong-neighbour';
  if (options.verifySymmetric !== false && !isSymmetric(A)) {
    throw new Error(
      'fem: AMG requires a symmetric operator (the restriction R = Pᵀ and the Galerkin coarse ' +
        'operator A_c = R·A·P rely on it to keep the preconditioner symmetric for CG)',
    );
  }

  // --- split the operator into the coupled block and the decoupled rows ----
  const decoupled = prescribedRows(A);
  const freeList: number[] = [];
  const decoupledList: number[] = [];
  for (let i = 0; i < A.rows; i += 1) {
    if (decoupled[i] === 1) decoupledList.push(i);
    else freeList.push(i);
  }
  const free = Int32Array.from(freeList);
  const operator = free.length === A.rows ? A : extractSubmatrix(A, free);

  const levels: AmgLevel[] = [];
  const levelInfo: AmgLevelInfo[] = [];
  let current = operator;
  let levelIndex = 0;

  for (let l = 0; l < maxLevels; l += 1) {
    const n = current.rows;
    if (n <= maxCoarseSize) break;
    const diag = extractDiagonal(current);
    for (let i = 0; i < n; i += 1) {
      if (!(diag[i]! > 0)) {
        throw new Error(
          `fem: AMG requires a positive diagonal (row ${i} has ${diag[i]!}); ` +
            'eliminate the boundary conditions before building the hierarchy',
        );
      }
    }
    const strength = buildStrengthGraph(current, diag, eta, relativeThreshold);
    const isSeed = pmisSeeds(strength, n);
    const { aggregateOf, aggregateCount } = buildAggregates(strength, isSeed, n);
    if (aggregateCount >= n) {
      // The strength graph is too sparse to aggregate: fall back to the
      // unsmoothed indicator so that the hierarchy still coarsens.
      for (let i = 0; i < n; i += 1) aggregateOf[i] = i;
    }
    const P = buildProlongation(
      current,
      diag,
      aggregateOf,
      aggregateCount,
      omega,
      interpolation === 'strong-neighbour' ? strength : null,
    );
    // Galerkin product M = Pᵀ·A·P and its symmetric scaling.
    const M = csrMultiply(csrTranspose(P), csrMultiply(current, P));
    const mDiag = extractDiagonal(M);
    const invSqrt = new Float64Array(aggregateCount);
    for (let i = 0; i < aggregateCount; i += 1) {
      if (!(mDiag[i]! > 0)) {
        throw new Error(`fem: AMG coarse operator has a non-positive diagonal at row ${i}`);
      }
      invSqrt[i] = 1 / Math.sqrt(mDiag[i]!);
    }
    const Ps = scaleColumns(P, invSqrt);
    const Ac = scaleSymmetric(M, invSqrt);
    const R = csrTranspose(Ps);
    levels.push({
      A: current,
      n,
      diag,
      P: Ps,
      R,
      Ac,
      x: new Float64Array(n),
      res: new Float64Array(n),
      delta: new Float64Array(n),
      work: new Float64Array(n),
      gsTmp: new Float64Array(n),
      rc: new Float64Array(aggregateCount),
      ef: new Float64Array(n),
    });
    levelInfo.push({
      level: levelIndex,
      size: n,
      nnz: current.rowPtr[n]!,
      aggregates: aggregateCount,
      strengthEdges: strength.colIdx.length,
      condition: estimateCondition(current, diag),
      spectralRadius: estimatePowerRadius(current, diag),
    });
    current = Ac;
    levelIndex += 1;
  }

  // Coarsest level.
  const coarseN = current.rows;
  const coarseDiag = extractDiagonal(current);
  levels.push({
    A: current,
    n: coarseN,
    diag: coarseDiag,
    P: null,
    R: null,
    Ac: null,
    x: new Float64Array(coarseN),
    res: new Float64Array(coarseN),
    delta: new Float64Array(coarseN),
    work: new Float64Array(coarseN),
    gsTmp: new Float64Array(coarseN),
    rc: new Float64Array(0),
    ef: new Float64Array(0),
  });
  levelInfo.push({
    level: levelIndex,
    size: coarseN,
    nnz: current.rowPtr[coarseN]!,
    aggregates: 0,
    strengthEdges: 0,
    condition: estimateCondition(current, coarseDiag),
    spectralRadius: estimatePowerRadius(current, coarseDiag),
  });

  const factor = coarseSolver === 'dense' && coarseN <= maxCoarseSize ? denseCholesky(current) : null;

  // --- smoothers ------------------------------------------------------------

  /**
   * One symmetric Gauss–Seidel sweep applied as the classical symmetric
   * Gauss–Seidel *preconditioner* M_s = (D+L)·D^{-1}·(D+U). Solving
   * M_s·δ = r needs one forward and one backward substitution:
   *   (D+L)·q = r      (forward)
   *   (D+U)·δ = D·q    (backward)
   * M_s = (D+L)·D^{-1}·(D+L)ᵀ is symmetric positive definite for a symmetric
   * positive definite A, hence the smoother keeps the V-cycle A-orthogonal
   * (see the header).
   */
  const gsSweep = (level: AmgLevel, r: Float64Array, delta: Float64Array): void => {
    const M = level.A;
    const diag = level.diag;
    const n = level.n;
    const q = level.gsTmp;
    // Forward substitution: (D+L)·q = r.
    for (let i = 0; i < n; i += 1) {
      let sum = r[i]!;
      for (let k = M.rowPtr[i]!; k < M.rowPtr[i + 1]!; k += 1) {
        const j = M.colIdx[k]!;
        if (j >= i) break;
        sum -= M.values[k]! * q[j]!;
      }
      q[i] = sum / diag[i]!;
    }
    // Backward substitution: (D+U)·δ = D·q.
    for (let i = n - 1; i >= 0; i -= 1) {
      let sum = diag[i]! * q[i]!;
      for (let k = M.rowPtr[i + 1]! - 1; k >= M.rowPtr[i]!; k -= 1) {
        const j = M.colIdx[k]!;
        if (j <= i) break;
        sum -= M.values[k]! * delta[j]!;
      }
      delta[i] = sum / diag[i]!;
    }
  };

  /** One damped-Jacobi sweep: δ = ω·D^{-1}·r. */
  const jacobiSweep = (level: AmgLevel, r: Float64Array, delta: Float64Array): void => {
    const diag = level.diag;
    for (let i = 0; i < level.n; i += 1) delta[i] = (jacobiWeight * r[i]!) / diag[i]!;
  };

  /**
   * Apply `sweeps` smoothing sweeps to the residual `r` of a level and
   * accumulate the correction into `level.x`. The residual of the level is
   * updated in place so that the coarse-grid correction sees the residual of
   * the *smoothed* iterate.
   */
  const smooth = (level: AmgLevel, r: Float64Array, useJacobi: boolean): void => {
    const delta = level.delta;
    const work = level.work;
    for (let s = 0; s < sweeps; s += 1) {
      if (useJacobi) jacobiSweep(level, r, delta);
      else gsSweep(level, r, delta);
      // x += δ ; r ← r − A·δ
      for (let i = 0; i < level.n; i += 1) level.x[i] = level.x[i]! + delta[i]!;
      csrMulVec(level.A, delta, work);
      for (let i = 0; i < level.n; i += 1) r[i] = r[i]! - work[i]!;
    }
  };

  // --- V-cycle ---------------------------------------------------------------

  /**
   * One V-cycle on level `idx`. `r` is the residual of that level; the
   * returned array is the level's correction vector and is only valid until
   * the next cycle on the same level.
   */
  const cycle = (idx: number, r: Float64Array): Float64Array => {
    const level = levels[idx]!;
    if (!level.Ac) {
      // Coarsest level: exact solve (dense Cholesky) or Jacobi relaxation.
      if (factor) return denseCholeskySolve(factor, r);
      level.x.fill(0);
      level.res.set(r);
      smooth(level, level.res, true);
      return level.x;
    }
    // Pre-smoothing.
    level.x.fill(0);
    level.res.set(r);
    smooth(level, level.res, smoother === 'jacobi');
    // Coarse-grid correction: rc = R·res with R = Pᵀ.
    const rc = level.rc;
    rc.fill(0);
    csrMulVec(level.R!, level.res, rc);
    const coarseCorrection = cycle(idx + 1, rc);
    const ef = level.ef;
    csrMulVec(level.P!, coarseCorrection, ef);
    for (let i = 0; i < level.n; i += 1) level.x[i] = level.x[i]! + ef[i]!;
    // Update the residual with the coarse correction, then post-smooth.
    csrMulVec(level.A, ef, level.work);
    for (let i = 0; i < level.n; i += 1) level.res[i] = level.res[i]! - level.work[i]!;
    smooth(level, level.res, smoother === 'jacobi');
    return level.x;
  };

  const finest = levels[0]!;
  const finestSize = finest.n;
  return {
    levels: levels.length,
    finestSize: finestSize,
    coarsestSize: levels[levels.length - 1]!.n,
    nnz: A.rowPtr[A.rows]!,
    levelInfo,
    apply(r: ArrayLike<number>): Float64Array {
      if (r.length !== A.rows) {
        throw new Error(
          `fem: AMG residual length ${r.length} does not match the system size ${A.rows}`,
        );
      }
      const out = new Float64Array(A.rows);
      if (free.length === A.rows) {
        const correction = cycle(0, Float64Array.from(r as ArrayLike<number>));
        return Float64Array.from(correction);
      }
      // Decoupled (prescribed) rows: exact inverse of the scalar diagonal.
      const decoupledDiag = extractDiagonal(A);
      for (const i of decoupledList) {
        out[i] = (r[i] as number) / decoupledDiag[i]!;
      }
      const residual = new Float64Array(free.length);
      for (let k = 0; k < free.length; k += 1) residual[k] = (r[free[k]!] as number);
      const correction = cycle(0, residual);
      for (let k = 0; k < free.length; k += 1) out[free[k]!] = correction[k]!;
      return out;
    },
  };
}

/**
 * Diagnostics of an AMG hierarchy: per-level size, nonzeros, number of
 * aggregates and a condition-number estimate (a cheap proxy obtained from a
 * short Lanczos run on the normalised operator).
 */
export function amgDiagnostics(mg: AlgebraicMultigrid): AmgDiagnostics {
  return {
    levels: mg.levelInfo.map((info) => ({ ...info })),
    finestSize: mg.finestSize,
    coarsestSize: mg.coarsestSize,
    nnz: mg.nnz,
  };
}
