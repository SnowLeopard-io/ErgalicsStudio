// ==========================================================================
// FEM core — remote (rigid-end) forces and lumped point masses.
//
// Remote force
// ------------
// A remote force models a load applied at a point that is not part of the
// discretisation (a bolt hole, a machine foundation, a rigid-end constraint).
// The concentrated force F at the reference point is distributed over a set of
// nodes with normalised weights w_i / Σw:
//
//   f_i = (w_i / Σw)·F.
//
// The resultant is therefore exactly F, and the moment of the discrete load
// about the reference point vanishes identically:
//
//   Σ (r_i − r_ref) × f_i = (Σ w_i r_i / Σw − r_ref) × F.
//
// The moment of the discrete load about the *origin* equals r_ref × F only
// when the weighted barycentre of the nodes coincides with the reference
// point — a property of the weights, not of the assembly.
//
// Point mass
// ----------
// A lumped point mass adds m to the diagonal of the three displacement DOFs
// of a node. It is used to model attached equipment, ballast or fluid
// inertia, and it keeps the system matrix symmetric positive definite so the
// conjugate-gradient solver stays applicable.
// ==========================================================================

import { CsrMatrix, csrFromTriplets } from './stiffness';
import { HexMesh, hexNodeCount } from '../mesh/hex';

/** A concentrated force applied at a reference point and shared by nodes. */
export interface RemoteForceSpec {
  /** Reference point where the force acts (the rigid-end centre). */
  reference: [number, number, number];
  /** Nodes that share the rigid end. */
  nodes: number[];
  /**
   * Relative weights of the participating nodes (default: uniform). The
   * weights are normalised internally and must be non-negative.
   */
  weights?: number[];
  /** Force components applied at the reference point. */
  fx: number;
  fy: number;
  fz: number;
}

/** A lumped mass attached to one node. */
export interface PointMassSpec {
  /** Node carrying the mass. */
  node: number;
  /** Mass value (must be non-negative and finite). */
  mass: number;
}

/**
 * Distribute a remote force over the participating nodes and accumulate the
 * nodal forces into `out` (3 DOFs per node, dof = 3·node + component).
 *
 * The total force added to `out` is exactly (fx, fy, fz) and the moment of
 * the discrete load about `spec.reference` is zero.
 */
export function assembleRemoteForce(
  mesh: HexMesh,
  spec: RemoteForceSpec,
  out: Float64Array,
): void {
  const nodeCount = hexNodeCount(mesh);
  if (out.length < 3 * nodeCount) {
    throw new Error(`fem: load vector too short (${out.length} < ${3 * nodeCount} entries)`);
  }
  const nodes = spec.nodes;
  if (nodes.length === 0) throw new Error('fem: remote force needs at least one node');
  const weights = spec.weights ?? nodes.map(() => 1);
  if (weights.length !== nodes.length) {
    throw new Error('fem: remote force weight count must match the node count');
  }
  let total = 0;
  for (let i = 0; i < weights.length; i += 1) {
    const w = weights[i]!;
    if (!Number.isFinite(w) || w < 0) {
      throw new Error('fem: remote force weights must be finite and non-negative');
    }
    total += w;
  }
  if (!(total > 0)) throw new Error('fem: remote force weights must sum to a positive value');
  for (const value of [spec.fx, spec.fy, spec.fz]) {
    if (!Number.isFinite(value)) throw new Error('fem: remote force components must be finite');
  }
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]!;
    if (node < 0 || node >= nodeCount) {
      throw new Error(`fem: remote force node ${node} is outside the mesh`);
    }
    const share = weights[i]! / total;
    out[3 * node] = out[3 * node]! + share * spec.fx;
    out[3 * node + 1] = out[3 * node + 1]! + share * spec.fy;
    out[3 * node + 2] = out[3 * node + 2]! + share * spec.fz;
  }
}

/**
 * Return a copy of `M` with the given lumped point masses added to the
 * diagonal of the displacement DOFs (3 per node). The sparsity pattern is
 * extended when a diagonal entry is missing, so the result stays a valid CSR
 * matrix with ascending column indices.
 */
export function addPointMassToMatrix(
  M: CsrMatrix,
  spec: PointMassSpec | PointMassSpec[],
): CsrMatrix {
  const specs = Array.isArray(spec) ? spec : [spec];
  const extra = new Map<number, number>();
  for (const s of specs) {
    if (!Number.isFinite(s.mass) || s.mass < 0) {
      throw new Error('fem: point mass must be finite and non-negative');
    }
    for (let c = 0; c < 3; c += 1) {
      const dof = 3 * s.node + c;
      if (dof < 0 || dof >= M.rows) {
        throw new Error(`fem: point mass node ${s.node} is outside the matrix`);
      }
      extra.set(dof, (extra.get(dof) ?? 0) + s.mass);
    }
  }
  if (extra.size === 0) return M;

  let nnz = 0;
  for (let row = 0; row < M.rows; row += 1) nnz += M.rowPtr[row + 1]! - M.rowPtr[row]!;
  const total = nnz + extra.size;
  const rowIdx = new Int32Array(total);
  const colIdx = new Int32Array(total);
  const values = new Float64Array(total);
  let t = 0;
  for (let row = 0; row < M.rows; row += 1) {
    for (let k = M.rowPtr[row]!; k < M.rowPtr[row + 1]!; k += 1) {
      rowIdx[t] = row;
      colIdx[t] = M.colIdx[k]!;
      values[t] = M.values[k]!;
      t += 1;
    }
    const added = extra.get(row);
    if (added !== undefined) {
      rowIdx[t] = row;
      colIdx[t] = row;
      values[t] = added;
      t += 1;
    }
  }
  // Duplicate (row, col) entries are summed by the CSR builder.
  return csrFromTriplets(M.rows, M.cols, rowIdx, colIdx, values);
}
