// ==========================================================================
// FEM core — shared Hex8 kernel helpers (geometry, local faces, B matrix).
//
// Read-only utility module for the R1.3 load assembly (surface loads, remote
// forces, thermal initial strains). It exposes
//
//   - the local Hex8 face table (node order, outward natural normal, in-plane
//     natural axes) used to orient the *follower* face normal;
//   - the face-count owner map (which element owns a given boundary face);
//   - the Jacobian / cofactor evaluation;
//   - the 6×24 strain-displacement matrix B.
//
// `physics/elasticity3d.ts` keeps its own private copies of the shape
// functions; this module only *adds* the face-orientation and B-matrix
// helpers that the new load modules need, so the existing solver is left
// untouched.
//
// Local face table
// ----------------
// The node order of every entry matches `mesh/hex.ts` exactly, so the
// quads stored in `HexMesh.boundaryFaces` are already in that order. The
// stored order is *not* consistently wound (the ζ = −1 face is wound
// counter-clockwise seen from +ζ while the ζ = +1 face is wound
// counter-clockwise seen from +ζ as well), hence the outward direction is
// recovered from the element geometry instead of the stored winding:
//
//   n_cart ∝ det(J)·J⁻ᵀ·n_ref = cof(J)·n_ref
//
// with n_ref the natural outward normal of the local face. The magnitude of
// that vector is the surface area Jacobian of the face parametrisation.
// ==========================================================================

import { Hex8Element, HexMesh } from '../mesh/hex';

/** Local node natural coordinates (Hex8 ordering, same as elasticity3d.ts). */
export const HEX8_NODE_XI = [-1, 1, 1, -1, -1, 1, 1, -1];
export const HEX8_NODE_ETA = [-1, -1, 1, 1, -1, -1, 1, 1];
export const HEX8_NODE_ZETA = [-1, -1, -1, -1, 1, 1, 1, 1];

/** Natural-axis index: 0 = ξ, 1 = η, 2 = ζ. */
export type Hex8Axis = 0 | 1 | 2;

/** Description of one local Hex8 face. */
export interface Hex8LocalFace {
  /** Local node indices in the face's cyclic order (identical to mesh/hex.ts). */
  nodes: [number, number, number, number];
  /** Outward unit normal expressed in natural coordinates. */
  naturalNormal: [number, number, number];
  /** Natural axis carrying the in-plane coordinate u. */
  uAxis: Hex8Axis;
  /** Sign of the u natural coordinate along the face. */
  uSign: number;
  /** Natural axis carrying the in-plane coordinate v. */
  vAxis: Hex8Axis;
  /** Sign of the v natural coordinate along the face. */
  vSign: number;
  /** Natural axis that is constant on the face. */
  fixedAxis: Hex8Axis;
  /** Constant natural coordinate of the face (+1 / −1). */
  fixedValue: number;
}

/**
 * The six local Hex8 faces.
 *
 * The (u, v) parametrisation of a face is affine in the two in-plane natural
 * coordinates, and the four face nodes are ordered so that the bilinear shape
 * functions N1..N4 (counter-clockwise on the reference square) map onto the
 * local node order listed here.
 */
export const HEX8_LOCAL_FACES: readonly Hex8LocalFace[] = [
  // ζ = −1 (bottom): u = ξ, v = η.
  { nodes: [0, 1, 2, 3], naturalNormal: [0, 0, -1], uAxis: 0, uSign: 1, vAxis: 1, vSign: 1, fixedAxis: 2, fixedValue: -1 },
  // ζ = +1 (top): u = ξ, v = η.
  { nodes: [4, 5, 6, 7], naturalNormal: [0, 0, 1], uAxis: 0, uSign: 1, vAxis: 1, vSign: 1, fixedAxis: 2, fixedValue: 1 },
  // η = −1: u = ξ, v = ζ.
  { nodes: [0, 1, 5, 4], naturalNormal: [0, -1, 0], uAxis: 0, uSign: 1, vAxis: 2, vSign: 1, fixedAxis: 1, fixedValue: -1 },
  // ξ = +1: u = η, v = ζ.
  { nodes: [1, 2, 6, 5], naturalNormal: [1, 0, 0], uAxis: 1, uSign: 1, vAxis: 2, vSign: 1, fixedAxis: 0, fixedValue: 1 },
  // η = +1: u = −ξ, v = ζ.
  { nodes: [2, 3, 7, 6], naturalNormal: [0, 1, 0], uAxis: 0, uSign: -1, vAxis: 2, vSign: 1, fixedAxis: 1, fixedValue: 1 },
  // ξ = −1: u = −η, v = ζ.
  { nodes: [3, 0, 4, 7], naturalNormal: [-1, 0, 0], uAxis: 1, uSign: -1, vAxis: 2, vSign: 1, fixedAxis: 0, fixedValue: -1 },
];

/** Undirected key of a face given its node indices. */
export function hex8FaceKey(nodes: ArrayLike<number>): string {
  const sorted = Array.from(nodes).sort((a, b) => a - b);
  return sorted.join('_');
}

/** Owner of a face (element index + local face index) and its multiplicity. */
export interface Hex8FaceOwner {
  /** Index of the element owning the face. */
  element: number;
  /** Index of the local face inside that element. */
  localFace: number;
  /** Number of elements sharing the face (1 = boundary face). */
  count: number;
}

/**
 * Map every Hex8 face of the mesh to its owner element and local face index.
 * Interior faces are shared by two elements (count = 2); boundary faces appear
 * exactly once (count = 1).
 */
export function buildHex8FaceOwners(mesh: HexMesh): Map<string, Hex8FaceOwner> {
  const owners = new Map<string, Hex8FaceOwner>();
  mesh.elements.forEach((el, e) => {
    HEX8_LOCAL_FACES.forEach((face, f) => {
      const key = hex8FaceKey(face.nodes.map((i) => el.nodes[i]!));
      const existing = owners.get(key);
      if (existing) existing.count += 1;
      else owners.set(key, { element: e, localFace: f, count: 1 });
    });
  });
  return owners;
}

/** Jacobian data of one Hex8 element at one natural point. */
export interface Hex8JacobianData {
  /** J[r·3+c] = ∂x_c/∂ξ_r (row-major, natural rows). */
  J: Float64Array;
  /** Determinant of J (positive for a correctly oriented element). */
  detJ: number;
  /** Inverse of J (row-major). */
  inv: Float64Array;
  /** Cofactor matrix detJ·J⁻ᵀ (row-major); its columns are surface normals. */
  cof: Float64Array;
}

/** Allocate an empty Jacobian scratch record. */
export function createHex8JacobianData(): Hex8JacobianData {
  return {
    J: new Float64Array(9),
    detJ: 0,
    inv: new Float64Array(9),
    cof: new Float64Array(9),
  };
}

/** Invert a 3×3 matrix (row-major); returns false for a singular Jacobian. */
function invert3(J: Float64Array, out: Float64Array): boolean {
  const a = J[0]!, b = J[1]!, c = J[2]!;
  const d = J[3]!, e = J[4]!, f = J[5]!;
  const g = J[6]!, h = J[7]!, i = J[8]!;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (det === 0 || !Number.isFinite(det)) return false;
  out[0] = (e * i - f * h) / det;
  out[1] = (c * h - b * i) / det;
  out[2] = (b * f - c * e) / det;
  out[3] = (f * g - d * i) / det;
  out[4] = (a * i - c * g) / det;
  out[5] = (c * d - a * f) / det;
  out[6] = (d * h - e * g) / det;
  out[7] = (b * g - a * h) / det;
  out[8] = (a * e - b * d) / det;
  return true;
}

/**
 * Evaluate the Hex8 Jacobian, its inverse and its cofactor matrix at the
 * natural point (ξ, η, ζ). A non-positive determinant means a degenerate or
 * inverted element and is reported through `detJ`.
 */
export function hex8Jacobian(
  mesh: HexMesh,
  el: Hex8Element,
  xi: number,
  eta: number,
  zeta: number,
  out: Hex8JacobianData,
): void {
  const nodes = mesh.nodes;
  const J = out.J;
  J.fill(0);
  for (let a = 0; a < 8; a += 1) {
    const xa = HEX8_NODE_XI[a]!, ya = HEX8_NODE_ETA[a]!, za = HEX8_NODE_ZETA[a]!;
    const px = nodes[el.nodes[a]! * 3]!;
    const py = nodes[el.nodes[a]! * 3 + 1]!;
    const pz = nodes[el.nodes[a]! * 3 + 2]!;
    const dxi = (xa * (1 + ya * eta) * (1 + za * zeta)) / 8;
    const deta = (ya * (1 + xa * xi) * (1 + za * zeta)) / 8;
    const dzeta = (za * (1 + xa * xi) * (1 + ya * eta)) / 8;
    J[0] = J[0]! + dxi * px;
    J[1] = J[1]! + dxi * py;
    J[2] = J[2]! + dxi * pz;
    J[3] = J[3]! + deta * px;
    J[4] = J[4]! + deta * py;
    J[5] = J[5]! + deta * pz;
    J[6] = J[6]! + dzeta * px;
    J[7] = J[7]! + dzeta * py;
    J[8] = J[8]! + dzeta * pz;
  }
  const det = J[0]! * (J[4]! * J[8]! - J[5]! * J[7]!)
    - J[1]! * (J[3]! * J[8]! - J[5]! * J[6]!)
    + J[2]! * (J[3]! * J[7]! - J[4]! * J[6]!);
  out.detJ = det;
  if (!invert3(J, out.inv)) {
    out.inv.fill(0);
    out.cof.fill(0);
    return;
  }
  // The classical Jacobian is Ḃ = Jᵀ (its rows are the Cartesian components),
  // so its cofactor matrix is cof(Ḃ) = det(Ḃ)·Ḃ⁻ᵀ = detJ·J⁻¹. Its columns are
  // the surface normals of the element:
  //   cof[:, 0] = ∂x/∂η × ∂x/∂ζ,  cof[:, 1] = ∂x/∂ζ × ∂x/∂ξ,
  //   cof[:, 2] = ∂x/∂ξ × ∂x/∂η.
  for (let i = 0; i < 9; i += 1) out.cof[i] = det * out.inv[i]!;
}

/**
 * Natural derivatives of the Hex8 shape functions at a natural point.
 * `dxi`, `deta` and `dzeta` have length 8.
 */
export function hex8NaturalGradients(
  xi: number,
  eta: number,
  zeta: number,
  dxi: Float64Array,
  deta: Float64Array,
  dzeta: Float64Array,
): void {
  for (let a = 0; a < 8; a += 1) {
    const xa = HEX8_NODE_XI[a]!, ya = HEX8_NODE_ETA[a]!, za = HEX8_NODE_ZETA[a]!;
    dxi[a] = (xa * (1 + ya * eta) * (1 + za * zeta)) / 8;
    deta[a] = (ya * (1 + xa * xi) * (1 + za * zeta)) / 8;
    dzeta[a] = (za * (1 + xa * xi) * (1 + ya * eta)) / 8;
  }
}

/**
 * Fill the 6×24 strain-displacement matrix B (engineering-shear Voigt) of one
 * Hex8 element at a natural point. The layout is identical to the one used by
 * `physics/elasticity3d.ts`:
 *   εxx = Σ dNa/dx·ux,  γxy = Σ (dNa/dy·ux + dNa/dx·uy), …
 *
 * The Cartesian shape-function gradients are taken from the inverse Jacobian
 * carried by `jac`, so the element geometry must be evaluated first.
 */
export function hex8BMatrix(
  xi: number,
  eta: number,
  zeta: number,
  B: Float64Array,
  jac: Hex8JacobianData,
): void {
  const dxi = new Float64Array(8);
  const deta = new Float64Array(8);
  const dzeta = new Float64Array(8);
  hex8NaturalGradients(xi, eta, zeta, dxi, deta, dzeta);
  const inv = jac.inv;
  const cartX = new Float64Array(8);
  const cartY = new Float64Array(8);
  const cartZ = new Float64Array(8);
  for (let a = 0; a < 8; a += 1) {
    const gxi = dxi[a]!, geta = deta[a]!, gzeta = dzeta[a]!;
    cartX[a] = inv[0]! * gxi + inv[1]! * geta + inv[2]! * gzeta;
    cartY[a] = inv[3]! * gxi + inv[4]! * geta + inv[5]! * gzeta;
    cartZ[a] = inv[6]! * gxi + inv[7]! * geta + inv[8]! * gzeta;
  }
  B.fill(0);
  for (let a = 0; a < 8; a += 1) {
    const col = 3 * a;
    const dx = cartX[a]!, dy = cartY[a]!, dz = cartZ[a]!;
    // ux
    B[0 * 24 + col] = dx;
    B[3 * 24 + col] = dy;
    B[5 * 24 + col] = dz;
    // uy
    B[1 * 24 + col + 1] = dy;
    B[3 * 24 + col + 1] = dx;
    B[4 * 24 + col + 1] = dz;
    // uz
    B[2 * 24 + col + 2] = dz;
    B[4 * 24 + col + 2] = dy;
    B[5 * 24 + col + 2] = dx;
  }
}
