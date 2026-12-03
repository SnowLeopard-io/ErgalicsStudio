// ==========================================================================
// FEM core — P2 (6-node quadratic triangle) assembly.
//
// Reference triangle {(0,0),(1,0),(0,1)} with barycentric λ0 = 1−ξ−η,
// λ1 = ξ, λ2 = η. Node layout matches `P2Mesh`: [a, b, c, ab, bc, ca],
//
//   N0 = λ0(2λ0−1)      N3 = 4λ0λ1
//   N1 = λ1(2λ1−1)      N4 = 4λ1λ2
//   N2 = λ2(2λ2−1)      N5 = 4λ2λ0
//
// Integration: 6-point degree-4 symmetric quadrature (weights sum to 1 on
// the unit reference triangle; the physical factor is 2·area = |det J|).
// ==========================================================================

import { CsrBuilder, Coefficient, coefficientAt } from './stiffness';
import { P2Mesh, p2NodeCount } from '../mesh/p2';
import { edgeKey } from '../mesh/types';
import { constitutiveMatrix, PlaneState } from '../physics/elasticity';
// Dunavant degree-4: 3 permutations of (0.81684..., 0.09158..., 0.09158...)
// with weight 0.10995... and 3 permutations of (0.44595..., 0.44595...,
// 0.10810...) with weight 0.22338....
const Q_A = 0.816847572980459;
const Q_B = 0.091576213509771;
const Q_C = 0.445948490915965;
const Q_D = 0.10810301816807;
const W_A = 0.109951743655322;
const W_B = 0.223381589678011;

/** Barycentric (λ0, λ1, λ2) and weight of the 6 quadrature points. */
const QUAD: Array<[number, number, number, number]> = [
  [Q_A, Q_B, Q_B, W_A],
  [Q_B, Q_A, Q_B, W_A],
  [Q_B, Q_B, Q_A, W_A],
  [Q_C, Q_C, Q_D, W_B],
  [Q_C, Q_D, Q_C, W_B],
  [Q_D, Q_C, Q_C, W_B],
];

export interface P2Shape {
  /** Shape values at the point, layout [a, b, c, ab, bc, ca]. */
  n: Float64Array;
  /** Physical gradients ∂N/∂x. */
  gx: Float64Array;
  /** Physical gradients ∂N/∂y. */
  gy: Float64Array;
  /** Reference (ξ, η) coordinates. */
  xi: number;
  eta: number;
}

/**
 * Evaluate P2 shape functions and physical gradients at a point inside the
 * triangle (x0,y0)-(x1,y1)-(x2,y2) (CCW). No clipping: points must be inside
 * or on the boundary (quadrature points always are).
 */
export function p2ShapeAt(
  x0: number, y0: number,
  x1: number, y1: number,
  x2: number, y2: number,
  px: number, py: number,
): P2Shape {
  const bx = x1 - x0;
  const by = y1 - y0;
  const cx = x2 - x0;
  const cy = y2 - y0;
  const det = bx * cy - by * cx; // 2·area, positive for CCW
  const dx = px - x0;
  const dy = py - y0;
  const xi = (cy * dx - cx * dy) / det;
  const eta = (bx * dy - by * dx) / det;
  const l0 = 1 - xi - eta;
  const l1 = xi;
  const l2 = eta;

  const n = new Float64Array(6);
  n[0] = l0 * (2 * l0 - 1);
  n[1] = l1 * (2 * l1 - 1);
  n[2] = l2 * (2 * l2 - 1);
  n[3] = 4 * l0 * l1;
  n[4] = 4 * l1 * l2;
  n[5] = 4 * l2 * l0;

  // Reference gradients (∂/∂ξ, ∂/∂η), then chain rule to physical.
  const dxi = [
    -(4 * l0 - 1),
    4 * l1 - 1,
    0,
    4 * (l0 - l1),
    4 * l2,
    -4 * l2,
  ];
  const deta = [
    -(4 * l0 - 1),
    0,
    4 * l2 - 1,
    -4 * l1,
    4 * l1,
    4 * (l0 - l2),
  ];
  const gx = new Float64Array(6);
  const gy = new Float64Array(6);
  for (let i = 0; i < 6; i += 1) {
    gx[i] = (cy * dxi[i]! - by * deta[i]!) / det;
    gy[i] = (bx * deta[i]! - cx * dxi[i]!) / det;
  }
  return { n, gx, gy, xi, eta };
}

/** Flat element dof list [a, b, c, ab, bc, ca] for a P2 element. */
function elementDofs(el: { a: number; b: number; c: number; ab: number; bc: number; ca: number }): number[] {
  return [el.a, el.b, el.c, el.ab, el.bc, el.ca];
}

/**
 * Assemble the P2 scalar stiffness K_ij = ∫ k ∇Ni·∇Nj dΩ. `k` may vary per
 * element physical tag. Symmetric positive definite for k > 0.
 */
export function assembleP2Stiffness(mesh: P2Mesh, k: Coefficient = 1): ReturnType<CsrBuilder['toCsr']> {
  const n = p2NodeCount(mesh);
  const builder = new CsrBuilder(n, n);
  const nodes = mesh.nodes;
  const ke = new Float64Array(36);
  for (const el of mesh.elements) {
    const keCoef = coefficientAt(k, el.tag);
    const [x0, y0, x1, y1, x2, y2] = [
      nodes[el.a * 2]!, nodes[el.a * 2 + 1]!,
      nodes[el.b * 2]!, nodes[el.b * 2 + 1]!,
      nodes[el.c * 2]!, nodes[el.c * 2 + 1]!,
    ];
    ke.fill(0);
    for (const [l0, l1, l2, w] of QUAD) {
      const px = x0 * l0 + x1 * l1 + x2 * l2;
      const py = y0 * l0 + y1 * l1 + y2 * l2;
      const s = p2ShapeAt(x0, y0, x1, y1, x2, y2, px, py);
      const weight = (w * Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0))) / 2;
      for (let i = 0; i < 6; i += 1) {
        for (let j = i; j < 6; j += 1) {
          const v = weight * keCoef * (s.gx[i]! * s.gx[j]! + s.gy[i]! * s.gy[j]!);
          ke[i * 6 + j]! += v;
          if (j !== i) ke[j * 6 + i]! += v;
        }
      }
    }
    const dofs = elementDofs(el);
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < 6; j += 1) {
        builder.add(dofs[i]!, dofs[j]!, ke[i * 6 + j]!);
      }
    }
  }
  return builder.toCsr();
}

/**
 * Assemble the P2 consistent mass matrix M_ij = ∫ ρ Ni Nj dΩ
 * (`density` may vary per element tag, default 1).
 */
export function assembleP2Mass(
  mesh: P2Mesh,
  density: Coefficient = 1,
): ReturnType<CsrBuilder['toCsr']> {
  const n = p2NodeCount(mesh);
  const builder = new CsrBuilder(n, n);
  const nodes = mesh.nodes;
  const me = new Float64Array(36);
  for (const el of mesh.elements) {
    const rho = coefficientAt(density, el.tag);
    const [x0, y0, x1, y1, x2, y2] = [
      nodes[el.a * 2]!, nodes[el.a * 2 + 1]!,
      nodes[el.b * 2]!, nodes[el.b * 2 + 1]!,
      nodes[el.c * 2]!, nodes[el.c * 2 + 1]!,
    ];
    me.fill(0);
    for (const [l0, l1, l2, w] of QUAD) {
      const px = x0 * l0 + x1 * l1 + x2 * l2;
      const py = y0 * l0 + y1 * l1 + y2 * l2;
      const s = p2ShapeAt(x0, y0, x1, y1, x2, y2, px, py);
      const weight = (w * rho * Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0))) / 2;
      for (let i = 0; i < 6; i += 1) {
        for (let j = i; j < 6; j += 1) {
          const v = weight * s.n[i]! * s.n[j]!;
          me[i * 6 + j]! += v;
          if (j !== i) me[j * 6 + i]! += v;
        }
      }
    }
    const dofs = elementDofs(el);
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < 6; j += 1) {
        builder.add(dofs[i]!, dofs[j]!, me[i * 6 + j]!);
      }
    }
  }
  return builder.toCsr();
}

/** Distributed load f(x, y, tag) → nodal vector for P2 elements. */
export function assembleP2Source(mesh: P2Mesh, f: (x: number, y: number, tag: number) => number): Float64Array {
  const n = p2NodeCount(mesh);
  const out = new Float64Array(n);
  const nodes = mesh.nodes;
  for (const el of mesh.elements) {
    const [x0, y0, x1, y1, x2, y2] = [
      nodes[el.a * 2]!, nodes[el.a * 2 + 1]!,
      nodes[el.b * 2]!, nodes[el.b * 2 + 1]!,
      nodes[el.c * 2]!, nodes[el.c * 2 + 1]!,
    ];
    const dofs = elementDofs(el);
    for (const [l0, l1, l2, w] of QUAD) {
      const px = x0 * l0 + x1 * l1 + x2 * l2;
      const py = y0 * l0 + y1 * l1 + y2 * l2;
      const s = p2ShapeAt(x0, y0, x1, y1, x2, y2, px, py);
      const weight = (w * Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0))) / 2;
      const value = f(px, py, el.tag);
      for (let i = 0; i < 6; i += 1) out[dofs[i]!]! += weight * s.n[i]! * value;
    }
  }
  return out;
}

/** L² norm of (uh − exact) over the P2 mesh, via degree-4 quadrature. */
export function p2L2Error(
  mesh: P2Mesh,
  uh: ArrayLike<number>,
  exact: (x: number, y: number) => number,
): number {
  const nodes = mesh.nodes;
  let acc = 0;
  for (const el of mesh.elements) {
    const [x0, y0, x1, y1, x2, y2] = [
      nodes[el.a * 2]!, nodes[el.a * 2 + 1]!,
      nodes[el.b * 2]!, nodes[el.b * 2 + 1]!,
      nodes[el.c * 2]!, nodes[el.c * 2 + 1]!,
    ];
    const dofs = elementDofs(el);
    for (const [l0, l1, l2, w] of QUAD) {
      const px = x0 * l0 + x1 * l1 + x2 * l2;
      const py = y0 * l0 + y1 * l1 + y2 * l2;
      const s = p2ShapeAt(x0, y0, x1, y1, x2, y2, px, py);
      let uH = 0;
      for (let i = 0; i < 6; i += 1) uH += s.n[i]! * uh[dofs[i]!]!;
      const diff = uH - exact(px, py);
      acc += ((w * diff * diff) / 2) * Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0));
    }
  }
  return Math.sqrt(acc);
}

/** Area of the mesh via the degree-4 rule (exact for polygons). */
export function p2MeshArea(mesh: P2Mesh): number {
  const nodes = mesh.nodes;
  let acc = 0;
  for (const el of mesh.elements) {
    const [x0, y0, x1, y1, x2, y2] = [
      nodes[el.a * 2]!, nodes[el.a * 2 + 1]!,
      nodes[el.b * 2]!, nodes[el.b * 2 + 1]!,
      nodes[el.c * 2]!, nodes[el.c * 2 + 1]!,
    ];
    acc += 0.5 * Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0));
  }
  return acc;
}

/**
 * Consistent traction load on P2 boundary edges (3-node quadratic edge).
 * For constant traction t over length L the end nodes receive t·L/6 each
 * and the mid node 2·t·L/3; point-evaluated tractions are integrated with
 * the 3-point edge rule. Returns a flat vector of length 2·p2NodeCount.
 */
export function assembleP2EdgeLoad(
  mesh: P2Mesh,
  edges: Array<{ a: number; b: number; tag?: number }>,
  tx: number | ((x: number, y: number) => number) = 0,
  ty: number | ((x: number, y: number) => number) = 0,
  thickness = 1,
): Float64Array {
  const n = p2NodeCount(mesh);
  const out = new Float64Array(2 * n);
  const nodes = mesh.nodes;
  // 3-point Gauss–Legendre on [0, 1] mapped to the edge, exact to degree 5.
  const GP = [
    [0.112701665379258, 5 / 18],
    [0.5, 4 / 9],
    [0.887298334620742, 5 / 18],
  ];
  for (const e of edges) {
    const mid = mesh.edgeMid.get(edgeKey(e.a, e.b));
    if (mid === undefined) continue;
    const ax = nodes[e.a * 2]!;
    const ay = nodes[e.a * 2 + 1]!;
    const bx = nodes[e.b * 2]!;
    const by = nodes[e.b * 2 + 1]!;
    const length = Math.hypot(bx - ax, by - ay);
    // Quadratic edge shape values at parameter s: N0, Nmid, N1. The edge is
    // straight, so evaluating the geometry along a→b coincides with the P2
    // edge (the mid node lies on the segment).
    for (const [sRaw, wRaw] of GP) {
      const s = sRaw!;
      const w = wRaw!;
      const px = ax + (bx - ax) * s;
      const py = ay + (by - ay) * s;
      const n0 = 2 * s * s - 3 * s + 1;
      const nMid = 4 * s * (1 - s);
      const n1 = s * (2 * s - 1);
      const fx = (typeof tx === 'function' ? tx(px, py) : tx) * thickness * w * length;
      const fy = (typeof ty === 'function' ? ty(px, py) : ty) * thickness * w * length;
      out[2 * e.a]! += fx * n0;
      out[2 * e.a + 1]! += fy * n0;
      out[2 * mid]! += fx * nMid;
      out[2 * mid + 1]! += fy * nMid;
      out[2 * e.b]! += fx * n1;
      out[2 * e.b + 1]! += fy * n1;
    }
  }
  return out;
}

/**
 * Assemble the P2 vector-Laplace/elasticity stiffness on 12-dof elements:
 * K = ∫ Bᵀ·D·B dΩ with the 3×3 plane D matrix. Dof layout is interleaved
 * (ux, uy) per P2 node. Used by elasticity and by vector test problems.
 */
export function assembleP2Elasticity(
  mesh: P2Mesh,
  E: number,
  nu: number,
  state: PlaneState = 'plane-stress',
  thickness = 1,
): ReturnType<CsrBuilder['toCsr']> {
  const n = p2NodeCount(mesh);
  const ndof = 2 * n;
  const builder = new CsrBuilder(ndof, ndof);
  const D = constitutiveMatrix(E, nu, state);
  const nodes = mesh.nodes;
  const ke = new Float64Array(144);
  const B = new Float64Array(36); // 3 rows × 12 columns
  for (const el of mesh.elements) {
    const [x0, y0, x1, y1, x2, y2] = [
      nodes[el.a * 2]!, nodes[el.a * 2 + 1]!,
      nodes[el.b * 2]!, nodes[el.b * 2 + 1]!,
      nodes[el.c * 2]!, nodes[el.c * 2 + 1]!,
    ];
    ke.fill(0);
    const dofs = elementDofs(el).flatMap((d) => [2 * d, 2 * d + 1]);
    for (const [l0, l1, l2, w] of QUAD) {
      const px = x0 * l0 + x1 * l1 + x2 * l2;
      const py = y0 * l0 + y1 * l1 + y2 * l2;
      const s = p2ShapeAt(x0, y0, x1, y1, x2, y2, px, py);
      const weight = (w * thickness * Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0))) / 2;
      // B (3×12), rows εx / εy / γxy over interleaved (ux, uy) dofs.
      B.fill(0);
      for (let i = 0; i < 6; i += 1) {
        const cx = 2 * i;
        B[0 * 12 + cx]! = s.gx[i]!;       // εx row: ∂ux
        B[1 * 12 + cx + 1]! = s.gy[i]!;   // εy row: ∂uy
        B[2 * 12 + cx]! = s.gy[i]!;       // γxy row: ∂ux + ∂uy
        B[2 * 12 + cx + 1]! = s.gx[i]!;
      }
      // ke += Bᵀ·D·B.
      for (let r = 0; r < 3; r += 1) {
        for (let c = 0; c < 3; c += 1) {
          const drc = D[r * 3 + c]!;
          if (drc === 0) continue;
          for (let a = 0; a < 12; a += 1) {
            const bra = B[r * 12 + a]!;
            if (bra === 0) continue;
            for (let b = 0; b < 12; b += 1) {
              const bcb = B[c * 12 + b]!;
              if (bcb === 0) continue;
              ke[a * 12 + b]! += weight * bra * drc * bcb;
            }
          }
        }
      }
    }
    for (let i = 0; i < 12; i += 1) {
      for (let j = 0; j < 12; j += 1) {
        builder.add(dofs[i]!, dofs[j]!, ke[i * 12 + j]!);
      }
    }
  }
  return builder.toCsr();
}

