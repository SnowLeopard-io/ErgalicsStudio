// ==========================================================================
// FEM core — shape functions and quadrature rules of the quadratic 3-D solid
// elements (Tet10 and Hex20), plus the Jacobians of the isoparametric map.
//
// Tet10
// -----
// The ten-node quadratic tetrahedron uses the barycentric (simplex) shape
// functions
//   N_i    = L_i·(2L_i − 1)          (i = 0..3, the corners)
//   N_mid = 4·L_i·L_j                (the six edge mid-points)
// with L_0 + L_1 + L_2 + L_3 = 1. The natural coordinates used here are
//   L_1 = ξ, L_2 = η, L_3 = ζ, L_0 = 1 − ξ − η − ζ,
// i.e. the reference tetrahedron has its vertices at (0,0,0), (1,0,0),
// (0,1,0) and (0,0,1) and a unit volume of 1/6.
//
// Hex20
// -----
// The twenty-node quadratic hexahedron is the serendipity element: the eight
// corners carry the trilinear bubble
//   N_i = (1/8)(1+ξξ_i)(1+ηη_i)(1+ζζ_i)(ξξ_i + ηη_i + ζζ_i − 2)
// and the twelve edge mid-points carry
//   N = (1/4)(1 − s²)(1 + t·t_m)(1 + u·u_m)
// where s is the natural coordinate running along the edge. The local node
// ordering is the one documented in `mesh/elements.ts`.
//
// Quadrature
// ----------
// The tetrahedron uses a five-point rule of degree four (the Hammer rule);
// it integrates every polynomial up to degree four exactly, which covers the
// cubic integrand of a quadratic element stiffness and the quartic
// integrand of its consistent mass matrix. (A four-point rule of degree
// three does not exist for the tetrahedron: the symmetric four-point
// families are limited to degree two.) The hexahedron uses the 3×3×3
// Gauss–Legendre rule, exact up to degree seven.
// ==========================================================================

import { SolidElementKind } from './elements';

/** Shape-function values and natural derivatives of a Tet10 element. */
export interface Tet10ShapeResult {
  /** Shape-function values (10 entries). */
  n: number[];
  /** ∂N_a/∂L_k — dL[k][a] (4 barycentric rows of 10 entries). */
  dL: number[][];
  /** ∂N_a/∂ξ. */
  dxi: number[];
  /** ∂N_a/∂η. */
  deta: number[];
  /** ∂N_a/∂ζ. */
  dzeta: number[];
}

/** Shape-function values and natural derivatives of a Hex20 element. */
export interface Hex20ShapeResult {
  /** Shape-function values (20 entries). */
  n: number[];
  /** ∂N_a/∂ξ. */
  dxi: number[];
  /** ∂N_a/∂η. */
  deta: number[];
  /** ∂N_a/∂ζ. */
  dzeta: number[];
}

/** One point of a tetrahedron quadrature rule (barycentric + absolute weight). */
export interface TetQuadraturePoint {
  /** Barycentric coordinates (L0..L3). */
  L: number[];
  /** Absolute weight — the reference tetrahedron has volume 1/6. */
  weight: number;
}

/** One point of a hexahedron quadrature rule (natural + absolute weight). */
export interface HexQuadraturePoint {
  xi: number;
  eta: number;
  zeta: number;
  /** Absolute weight — the reference cube has volume 8. */
  weight: number;
}

/** Jacobian of an isoparametric element at one quadrature point. */
export interface ElementJacobian {
  /** Determinant of the Jacobian (six times the element volume per point). */
  det: number;
  /** Inverse Jacobian, row-major 3×3. */
  inverse: Float64Array;
  /** Cartesian gradients ∂N_a/∂x, ∂N_a/∂y, ∂N_a/∂z (one array per node). */
  gradX: Float64Array;
  gradY: Float64Array;
  gradZ: Float64Array;
}

/**
 * Tetrahedron quadrature rule of degree four (five points). The weights are
 * absolute, i.e. they sum to the reference volume 1/6. One weight is
 * negative (the centroid), which is harmless because the rule integrates
 * every polynomial of degree ≤ 4 exactly.
 */
export const TET_QUADRATURE_DEGREE4: TetQuadraturePoint[] = [
  { L: [0.25, 0.25, 0.25, 0.25], weight: -2 / 15 },
  { L: [0.5, 1 / 6, 1 / 6, 1 / 6], weight: 3 / 40 },
  { L: [1 / 6, 0.5, 1 / 6, 1 / 6], weight: 3 / 40 },
  { L: [1 / 6, 1 / 6, 0.5, 1 / 6], weight: 3 / 40 },
  { L: [1 / 6, 1 / 6, 1 / 6, 0.5], weight: 3 / 40 },
];

/**
 * Tetrahedron quadrature rule of degree two (four points, Keast rule). It
 * is used for the linear tetrahedron, whose stiffness integrand is at most
 * quadratic. The weights are absolute (they sum to 1/6).
 */
export const TET_QUADRATURE_DEGREE2: TetQuadraturePoint[] = [
  { L: [0.5854101966249695, 0.1381966011250105, 0.1381966011250105, 0.1381966011250105], weight: 1 / 24 },
  { L: [0.1381966011250105, 0.5854101966249695, 0.1381966011250105, 0.1381966011250105], weight: 1 / 24 },
  { L: [0.1381966011250105, 0.1381966011250105, 0.5854101966249695, 0.1381966011250105], weight: 1 / 24 },
  { L: [0.1381966011250105, 0.1381966011250105, 0.1381966011250105, 0.5854101966249695], weight: 1 / 24 },
];

/** 2×2×2 Gauss–Legendre rule of the reference cube (absolute weights). */
export const HEX_QUADRATURE_2: HexQuadraturePoint[] = (() => {
  const g = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
  const out: HexQuadraturePoint[] = [];
  for (const xi of g) {
    for (const eta of g) {
      for (const zeta of g) out.push({ xi, eta, zeta, weight: 1 });
    }
  }
  return out;
})();

/** 3×3×3 Gauss–Legendre rule of the reference cube (absolute weights). */
export const HEX_QUADRATURE_3: HexQuadraturePoint[] = (() => {
  const g = [-Math.sqrt(3 / 5), 0, Math.sqrt(3 / 5)];
  const w = [5 / 9, 8 / 9, 5 / 9];
  const out: HexQuadraturePoint[] = [];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      for (let k = 0; k < 3; k += 1) {
        out.push({ xi: g[i]!, eta: g[j]!, zeta: g[k]!, weight: w[i]! * w[j]! * w[k]! });
      }
    }
  }
  return out;
})();

// Local natural coordinates of the twenty Hex20 nodes (Hex8 ordering for the
// corners, then the twelve edge mid-points).
const HEX20_XI = [-1, 1, 1, -1, -1, 1, 1, -1, 0, 1, 0, -1, 0, 1, 0, -1, -1, 1, 1, -1];
const HEX20_ETA = [-1, -1, 1, 1, -1, -1, 1, 1, -1, 0, 1, 0, -1, 0, 1, 0, -1, -1, 1, 1];
const HEX20_ZETA = [-1, -1, -1, -1, 1, 1, 1, 1, -1, -1, -1, -1, 1, 1, 1, 1, 0, 0, 0, 0];

/**
 * Tet10 shape functions evaluated at the barycentric point `L`.
 *
 * Returns the ten shape values together with the derivatives with respect to
 * the four barycentric coordinates (dL[k][a] = ∂N_a/∂L_k) and with respect
 * to the natural coordinates (ξ,η,ζ) implied by L1 = ξ, L2 = η, L3 = ζ.
 */
export function tet10Shape(L: number[]): Tet10ShapeResult {
  const l0 = L[0]!;
  const l1 = L[1]!;
  const l2 = L[2]!;
  const l3 = L[3]!;

  const n = new Array<number>(10).fill(0);
  n[0] = l0 * (2 * l0 - 1);
  n[1] = l1 * (2 * l1 - 1);
  n[2] = l2 * (2 * l2 - 1);
  n[3] = l3 * (2 * l3 - 1);
  n[4] = 4 * l0 * l1;
  n[5] = 4 * l1 * l2;
  n[6] = 4 * l2 * l0;
  n[7] = 4 * l0 * l3;
  n[8] = 4 * l1 * l3;
  n[9] = 4 * l2 * l3;

  // dL[k][a] = ∂N_a/∂L_k
  const dL: number[][] = [
    new Array<number>(10).fill(0),
    new Array<number>(10).fill(0),
    new Array<number>(10).fill(0),
    new Array<number>(10).fill(0),
  ];
  dL[0]![0] = 4 * l0 - 1;
  dL[1]![1] = 4 * l1 - 1;
  dL[2]![2] = 4 * l2 - 1;
  dL[3]![3] = 4 * l3 - 1;
  dL[0]![4] = 4 * l1; dL[1]![4] = 4 * l0;
  dL[1]![5] = 4 * l2; dL[2]![5] = 4 * l1;
  dL[2]![6] = 4 * l0; dL[0]![6] = 4 * l2;
  dL[0]![7] = 4 * l3; dL[3]![7] = 4 * l0;
  dL[1]![8] = 4 * l3; dL[3]![8] = 4 * l1;
  dL[2]![9] = 4 * l3; dL[3]![9] = 4 * l2;

  // L0 = 1 − ξ − η − ζ ⇒ ∂/∂ξ = ∂/∂L1 − ∂/∂L0, and cyclically.
  const dxi = new Array<number>(10).fill(0);
  const deta = new Array<number>(10).fill(0);
  const dzeta = new Array<number>(10).fill(0);
  for (let a = 0; a < 10; a += 1) {
    dxi[a] = dL[1]![a]! - dL[0]![a]!;
    deta[a] = dL[2]![a]! - dL[0]![a]!;
    dzeta[a] = dL[3]![a]! - dL[0]![a]!;
  }
  return { n, dL, dxi, deta, dzeta };
}

/**
 * Tet10 shape functions at the natural coordinates (ξ,η,ζ), i.e. with
 * L1 = ξ, L2 = η, L3 = ζ and L0 = 1 − ξ − η − ζ.
 */
export function tet10ShapeNatural(xi: number, eta: number, zeta: number): Tet10ShapeResult {
  return tet10Shape([1 - xi - eta - zeta, xi, eta, zeta]);
}

/**
 * Hex20 shape functions evaluated at (ξ,η,ζ) ∈ [−1,1]³.
 */
export function hex20Shape(xi: number, eta: number, zeta: number): Hex20ShapeResult {
  const n = new Array<number>(20).fill(0);
  const dxi = new Array<number>(20).fill(0);
  const deta = new Array<number>(20).fill(0);
  const dzeta = new Array<number>(20).fill(0);

  for (let a = 0; a < 8; a += 1) {
    const xm = HEX20_XI[a]!;
    const ym = HEX20_ETA[a]!;
    const zm = HEX20_ZETA[a]!;
    const ax = 1 + xi * xm;
    const ay = 1 + eta * ym;
    const az = 1 + zeta * zm;
    const bubble = xi * xm + eta * ym + zeta * zm - 2;
    n[a] = (ax * ay * az * bubble) / 8;
    dxi[a] = (xm * ay * az * bubble + ax * ay * az * xm) / 8;
    deta[a] = (ax * ym * az * bubble + ax * ay * az * ym) / 8;
    dzeta[a] = (ax * ay * zm * bubble + ax * ay * az * zm) / 8;
  }

  for (let a = 8; a < 20; a += 1) {
    const xm = HEX20_XI[a]!;
    const ym = HEX20_ETA[a]!;
    const zm = HEX20_ZETA[a]!;
    if (xm === 0) {
      // The edge runs along ξ.
      const ax = 1 - xi * xi;
      const ay = 1 + eta * ym;
      const az = 1 + zeta * zm;
      n[a] = (ax * ay * az) / 4;
      dxi[a] = (-2 * xi * ay * az) / 4;
      deta[a] = (ax * ym * az) / 4;
      dzeta[a] = (ax * ay * zm) / 4;
    } else if (ym === 0) {
      // The edge runs along η.
      const ax = 1 + xi * xm;
      const ay = 1 - eta * eta;
      const az = 1 + zeta * zm;
      n[a] = (ax * ay * az) / 4;
      dxi[a] = (xm * ay * az) / 4;
      deta[a] = (-2 * eta * ax * az) / 4;
      dzeta[a] = (zm * ax * ay) / 4;
    } else {
      // The edge runs along ζ.
      const ax = 1 + xi * xm;
      const ay = 1 + eta * ym;
      const az = 1 - zeta * zeta;
      n[a] = (ax * ay * az) / 4;
      dxi[a] = (xm * ay * az) / 4;
      deta[a] = (ym * ax * az) / 4;
      dzeta[a] = (-2 * zeta * ax * ay) / 4;
    }
  }
  return { n, dxi, deta, dzeta };
}

/** Trilinear (Hex8) shape functions at (ξ,η,ζ) ∈ [−1,1]³. */
export function hex8Shape(xi: number, eta: number, zeta: number): Hex20ShapeResult {
  const n = new Array<number>(8).fill(0);
  const dxi = new Array<number>(8).fill(0);
  const deta = new Array<number>(8).fill(0);
  const dzeta = new Array<number>(8).fill(0);
  for (let a = 0; a < 8; a += 1) {
    const xm = HEX20_XI[a]!;
    const ym = HEX20_ETA[a]!;
    const zm = HEX20_ZETA[a]!;
    const ax = 1 + xi * xm;
    const ay = 1 + eta * ym;
    const az = 1 + zeta * zm;
    n[a] = (ax * ay * az) / 8;
    dxi[a] = (xm * ay * az) / 8;
    deta[a] = (ax * ym * az) / 8;
    dzeta[a] = (ax * ay * zm) / 8;
  }
  return { n, dxi, deta, dzeta };
}

/** Linear (Tet4) shape functions at the barycentric point `L`. */
export function tet4Shape(L: number[]): Tet10ShapeResult {
  const l0 = L[0]!;
  const l1 = L[1]!;
  const l2 = L[2]!;
  const l3 = L[3]!;
  const n = [l0, l1, l2, l3];
  const dL = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ];
  const dxi = [-1, 1, 0, 0];
  const deta = [-1, 0, 1, 0];
  const dzeta = [-1, 0, 0, 1];
  return { n, dL, dxi, deta, dzeta };
}

/** Invert a 3×3 matrix (row-major); returns null for a singular matrix. */
export function invert3x3(J: Float64Array): Float64Array | null {
  const a = J[0]!, b = J[1]!, c = J[2]!;
  const d = J[3]!, e = J[4]!, f = J[5]!;
  const g = J[6]!, h = J[7]!, i = J[8]!;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (det === 0 || !Number.isFinite(det)) return null;
  const inv = new Float64Array(9);
  inv[0] = (e * i - f * h) / det;
  inv[1] = (c * h - b * i) / det;
  inv[2] = (b * f - c * e) / det;
  inv[3] = (f * g - d * i) / det;
  inv[4] = (a * i - c * g) / det;
  inv[5] = (c * d - a * f) / det;
  inv[6] = (d * h - e * g) / det;
  inv[7] = (b * g - a * h) / det;
  inv[8] = (a * e - b * d) / det;
  return inv;
}

/** Determinant of a 3×3 matrix (row-major). */
export function det3x3(J: Float64Array): number {
  const a = J[0]!, b = J[1]!, c = J[2]!;
  const d = J[3]!, e = J[4]!, f = J[5]!;
  const g = J[6]!, h = J[7]!, i = J[8]!;
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}

/**
 * Jacobian of a Tet10 element at the natural coordinates (ξ,η,ζ).
 * `coords` holds the ten node coordinates (30 entries).
 */
export function tet10Jacobian(coords: Float64Array, xi: number, eta: number, zeta: number): ElementJacobian {
  const shape = tet10ShapeNatural(xi, eta, zeta);
  const J = new Float64Array(9);
  for (let a = 0; a < 10; a += 1) {
    const px = coords[a * 3]!;
    const py = coords[a * 3 + 1]!;
    const pz = coords[a * 3 + 2]!;
    const gx = shape.dxi[a]!;
    const gy = shape.deta[a]!;
    const gz = shape.dzeta[a]!;
    J[0] = J[0]! + gx * px; J[1] = J[1]! + gx * py; J[2] = J[2]! + gx * pz;
    J[3] = J[3]! + gy * px; J[4] = J[4]! + gy * py; J[5] = J[5]! + gy * pz;
    J[6] = J[6]! + gz * px; J[7] = J[7]! + gz * py; J[8] = J[8]! + gz * pz;
  }
  return finishJacobian(J, shape.dxi, shape.deta, shape.dzeta, 10);
}

/**
 * Jacobian of a Hex20 element at the natural coordinates (ξ,η,ζ).
 * `coords` holds the twenty node coordinates (60 entries).
 */
export function hex20Jacobian(coords: Float64Array, xi: number, eta: number, zeta: number): ElementJacobian {
  const shape = hex20Shape(xi, eta, zeta);
  const J = new Float64Array(9);
  for (let a = 0; a < 20; a += 1) {
    const px = coords[a * 3]!;
    const py = coords[a * 3 + 1]!;
    const pz = coords[a * 3 + 2]!;
    const gx = shape.dxi[a]!;
    const gy = shape.deta[a]!;
    const gz = shape.dzeta[a]!;
    J[0] = J[0]! + gx * px; J[1] = J[1]! + gx * py; J[2] = J[2]! + gx * pz;
    J[3] = J[3]! + gy * px; J[4] = J[4]! + gy * py; J[5] = J[5]! + gy * pz;
    J[6] = J[6]! + gz * px; J[7] = J[7]! + gz * py; J[8] = J[8]! + gz * pz;
  }
  return finishJacobian(J, shape.dxi, shape.deta, shape.dzeta, 20);
}

/**
 * Generic Jacobian evaluation for the supported solid element kinds.
 * `natural` holds (ξ,η,ζ) in the reference coordinates of the element.
 */
export function elementJacobian(
  kind: SolidElementKind,
  coords: Float64Array,
  natural: number[],
): ElementJacobian {
  const xi = natural[0]!;
  const eta = natural[1]!;
  const zeta = natural[2]!;
  if (kind === 'hex20') return hex20Jacobian(coords, xi, eta, zeta);
  if (kind === 'hex8') {
    const shape = hex8Shape(xi, eta, zeta);
    const J = new Float64Array(9);
    for (let a = 0; a < 8; a += 1) {
      const px = coords[a * 3]!;
      const py = coords[a * 3 + 1]!;
      const pz = coords[a * 3 + 2]!;
      const gx = shape.dxi[a]!;
      const gy = shape.deta[a]!;
      const gz = shape.dzeta[a]!;
      J[0] = J[0]! + gx * px; J[1] = J[1]! + gx * py; J[2] = J[2]! + gx * pz;
      J[3] = J[3]! + gy * px; J[4] = J[4]! + gy * py; J[5] = J[5]! + gy * pz;
      J[6] = J[6]! + gz * px; J[7] = J[7]! + gz * py; J[8] = J[8]! + gz * pz;
    }
    return finishJacobian(J, shape.dxi, shape.deta, shape.dzeta, 8);
  }
  if (kind === 'tet10') return tet10Jacobian(coords, xi, eta, zeta);
  // Linear tetrahedron.
  const shape = tet4Shape([1 - xi - eta - zeta, xi, eta, zeta]);
  const J = new Float64Array(9);
  for (let a = 0; a < 4; a += 1) {
    const px = coords[a * 3]!;
    const py = coords[a * 3 + 1]!;
    const pz = coords[a * 3 + 2]!;
    const gx = shape.dxi[a]!;
    const gy = shape.deta[a]!;
    const gz = shape.dzeta[a]!;
    J[0] = J[0]! + gx * px; J[1] = J[1]! + gx * py; J[2] = J[2]! + gx * pz;
    J[3] = J[3]! + gy * px; J[4] = J[4]! + gy * py; J[5] = J[5]! + gy * pz;
    J[6] = J[6]! + gz * px; J[7] = J[7]! + gz * py; J[8] = J[8]! + gz * pz;
  }
  return finishJacobian(J, shape.dxi, shape.deta, shape.dzeta, 4);
}

/** Invert the Jacobian and transform the natural gradients to Cartesian ones. */
function finishJacobian(
  J: Float64Array,
  dNaturalXi: number[],
  dNaturalEta: number[],
  dNaturalZeta: number[],
  nodeCount: number,
): ElementJacobian {
  const det = det3x3(J);
  const inverse = invert3x3(J);
  if (!inverse || det <= 0) {
    throw new Error('fem: degenerate solid element Jacobian (negative or zero volume)');
  }
  const gradX = new Float64Array(nodeCount);
  const gradY = new Float64Array(nodeCount);
  const gradZ = new Float64Array(nodeCount);
  for (let a = 0; a < nodeCount; a += 1) {
    const gx = dNaturalXi[a]!;
    const gy = dNaturalEta[a]!;
    const gz = dNaturalZeta[a]!;
    gradX[a] = inverse[0]! * gx + inverse[1]! * gy + inverse[2]! * gz;
    gradY[a] = inverse[3]! * gx + inverse[4]! * gy + inverse[5]! * gz;
    gradZ[a] = inverse[6]! * gx + inverse[7]! * gy + inverse[8]! * gz;
  }
  return { det, inverse, gradX, gradY, gradZ };
}

/**
 * Natural coordinates of the element centroid: the origin for the
 * hexahedra and the barycentric centroid (¼,¼,¼) for the tetrahedra.
 */
export function elementCentroidNatural(kind: SolidElementKind): number[] {
  if (kind === 'tet4' || kind === 'tet10') return [0.25, 0.25, 0.25];
  return [0, 0, 0];
}

/**
 * Small-strain strain at one point of an element (6-component
 * engineering-shear Voigt vector).
 *
 * `coords` holds the element node coordinates (3 per node) and `ue` the
 * element displacement vector (3 per node, interleaved ux,uy,uz).
 */
export function elementStrainFromDisplacement(
  kind: SolidElementKind,
  coords: Float64Array,
  natural: number[],
  ue: ArrayLike<number>,
): Float64Array {
  const jac = elementJacobian(kind, coords, natural);
  const nodeCount = coords.length / 3;
  const strain = new Float64Array(6);
  for (let a = 0; a < nodeCount; a += 1) {
    const ux = ue[3 * a]!;
    const uy = ue[3 * a + 1]!;
    const uz = ue[3 * a + 2]!;
    const gx = jac.gradX[a]!;
    const gy = jac.gradY[a]!;
    const gz = jac.gradZ[a]!;
    strain[0] = strain[0]! + gx * ux;
    strain[1] = strain[1]! + gy * uy;
    strain[2] = strain[2]! + gz * uz;
    strain[3] = strain[3]! + gy * ux + gx * uy;
    strain[4] = strain[4]! + gz * uy + gy * uz;
    strain[5] = strain[5]! + gz * ux + gx * uz;
  }
  return strain;
}
