// ==========================================================================
// FEM core — 3-D linear elasticity with isoparametric Hex8 (trilinear brick)
// elements: 2×2×2 Gauss quadrature, 24-DOF element stiffness, isotropic D.
//
// Strain/displacement relation (engineering shear), per node a:
//   εxx = Σ dNa/dx·ux,  εyy = Σ dNa/dy·uy,  εzz = Σ dNa/dz·uz,
//   γxy = Σ (dNa/dy·ux + dNa/dx·uy),  γyz = …,  γzx = ….
// ke = Σ_gp w·detJ·Bᵀ·D·B.
//
// The trilinear Hex8 element reproduces any linear displacement field exactly,
// which makes it pass the constant-strain patch test (verified in tests).
// ==========================================================================

import { CsrBuilder, CsrMatrix } from '../assemble/stiffness';
import { DofValue, applyDirichlet, enforceDirichletValues } from '../bc/dirichlet';
import { CgOptions } from '../solve/cg';
import { solveStationarySystem } from '../solve/stationary';
import { HexMesh, Hex8Element, hexNodeCount } from '../mesh/hex';

/** Isotropic 3-D elastic stiffness (6×6, engineering-shear Voigt). */
export function isotropicD3D(E: number, nu: number): Float64Array {
  const mu = E / (2 * (1 + nu));
  const lambda = (E * nu) / ((1 + nu) * (1 - 2 * nu));
  const D = new Float64Array(36);
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) D[i * 6 + j] = lambda + (i === j ? 2 * mu : 0);
    D[i * 6 + i] = lambda + 2 * mu;
  }
  for (let i = 3; i < 6; i += 1) D[i * 6 + i] = mu;
  return D;
}

// Local node natural coordinates (Hex8 ordering).
const NODE_XI = [-1, 1, 1, -1, -1, 1, 1, -1];
const NODE_ETA = [-1, -1, 1, 1, -1, -1, 1, 1];
const NODE_ZETA = [-1, -1, -1, -1, 1, 1, 1, 1];

/** Invert a 3×3 matrix (row-major); returns null for a singular Jacobian. */
function invert3(J: Float64Array): Float64Array | null {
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

/** Fill the 6×24 strain-displacement matrix at the given Cartesian gradients. */
function fillB(B: Float64Array, dNdx: Float64Array, dNdy: Float64Array, dNdz: Float64Array): void {
  B.fill(0);
  for (let a = 0; a < 8; a += 1) {
    const col = 3 * a;
    const dx = dNdx[a]!;
    const dy = dNdy[a]!;
    const dz = dNdz[a]!;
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

/**
 * Add the 24×24 stiffness of every Hex8 element into `builder` (3 DOF/node,
 * dof = 3·node + component). `tagModulus` / `tagNu` allow per-element tags.
 */
export function addHex8Stiffness(
  mesh: HexMesh,
  E: number | ((tag: number) => number),
  nu: number | ((tag: number) => number),
  builder: CsrBuilder,
): void {
  const nodes = mesh.nodes;
  const gauss = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
  const dN = new Float64Array(8);
  const dNdx = new Float64Array(8);
  const dNdy = new Float64Array(8);
  const J = new Float64Array(9);
  const B = new Float64Array(6 * 24);
  const ke = new Float64Array(24 * 24);

  for (const el of mesh.elements) {
    const eMod = typeof E === 'function' ? E(el.tag) : E;
    const eNu = typeof nu === 'function' ? nu(el.tag) : nu;
    const D = isotropicD3D(eMod, eNu);
    ke.fill(0);
    for (const xi of gauss) {
      for (const eta of gauss) {
        for (const zeta of gauss) {
          // Shape-function natural derivatives and node coordinates.
          J.fill(0);
          for (let a = 0; a < 8; a += 1) {
            const xa = NODE_XI[a]!, ya = NODE_ETA[a]!, za = NODE_ZETA[a]!;
            const px = nodes[el.nodes[a]! * 3]!;
            const py = nodes[el.nodes[a]! * 3 + 1]!;
            const pz = nodes[el.nodes[a]! * 3 + 2]!;
            // dN/dξ, dN/dη, dN/dζ scaled by the natural factors.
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
            // Stash natural derivatives for the inverse-Jacobian pass.
            dN[a] = dxi; // temporarily
            dNdx[a] = deta;
            dNdy[a] = dzeta;
          }
          const detJ = J[0]! * (J[4]! * J[8]! - J[5]! * J[7]!) - J[1]! * (J[3]! * J[8]! - J[5]! * J[6]!) + J[2]! * (J[3]! * J[7]! - J[4]! * J[6]!);
          const inv = invert3(J);
          if (!inv || detJ <= 0) {
            throw new Error('fem: degenerate Hex8 Jacobian (negative or zero volume)');
          }
          // dNa/dx = J⁻¹·[dNa/dξ, dNa/dη, dNa/dζ].
          const cartX = new Float64Array(8);
          const cartY = new Float64Array(8);
          const cartZ = new Float64Array(8);
          for (let a = 0; a < 8; a += 1) {
            const gxi = dN[a]!; // dN/dξ
            const geta = dNdx[a]!; // dN/dη
            const gzeta = dNdy[a]!; // dN/dζ
            cartX[a] = inv[0]! * gxi + inv[1]! * geta + inv[2]! * gzeta;
            cartY[a] = inv[3]! * gxi + inv[4]! * geta + inv[5]! * gzeta;
            cartZ[a] = inv[6]! * gxi + inv[7]! * geta + inv[8]! * gzeta;
          }
          fillB(B, cartX, cartY, cartZ);
          // ke += w · detJ · Bᵀ·D·B  (Gauss weights are all 1).
          const scale = detJ;
          // Compute DB (6×24) once, then ke = Bᵀ·(DB)·scale.
          const DB = new Float64Array(6 * 24);
          for (let r = 0; r < 6; r += 1) {
            for (let c = 0; c < 24; c += 1) {
              let s = 0;
              for (let k = 0; k < 6; k += 1) s += D[r * 6 + k]! * B[k * 24 + c]!;
              DB[r * 24 + c] = s;
            }
          }
          for (let a = 0; a < 24; a += 1) {
            for (let b = 0; b < 24; b += 1) {
              let s = 0;
              for (let k = 0; k < 6; k += 1) s += B[k * 24 + a]! * DB[k * 24 + b]!;
              ke[a * 24 + b] = ke[a * 24 + b]! + scale * s;
            }
          }
        }
      }
    }
    for (let a = 0; a < 8; a += 1) {
      for (let b = 0; b < 8; b += 1) {
        const rowNode = el.nodes[a]!;
        const colNode = el.nodes[b]!;
        for (let ca = 0; ca < 3; ca += 1) {
          for (let cb = 0; cb < 3; cb += 1) {
            const value = ke[(3 * a + ca) * 24 + (3 * b + cb)]!;
            if (value !== 0) builder.add(3 * rowNode + ca, 3 * colNode + cb, value);
          }
        }
      }
    }
  }
}

export interface NodeConstraint3D {
  nodes: number[];
  ux?: number;
  uy?: number;
  uz?: number;
}

export interface Elasticity3DProblem {
  mesh: HexMesh;
  E?: number | ((tag: number) => number);
  nu?: number | ((tag: number) => number);
  constraints?: NodeConstraint3D[];
  pointLoads?: Array<{ node: number; fx: number; fy: number; fz: number }>;
  bodyForce?: { fx?: number; fy?: number; fz?: number };
  cg?: CgOptions;
}

export interface FemElasticity3DResult {
  mesh: HexMesh;
  /** Nodal displacement [ux0,uy0,uz0, ux1,...]. */
  displacement: Float64Array;
  /** Per-element strain [εxx,εyy,εzz,γxy,γyz,γzx], flat 6·nElem. */
  elementStrain: Float64Array;
  /** Per-element stress, flat 6·nElem. */
  elementStress: Float64Array;
  maxDisplacement: number;
  iterations: number;
  residual: number;
}

/**
 * Solve a 3-D linear elasticity problem on a Hex8 mesh with Dirichlet
 * supports and nodal point loads / constant body force.
 */
export function solveElasticity3D(problem: Elasticity3DProblem): FemElasticity3DResult {
  const { mesh } = problem;
  const n = hexNodeCount(mesh);
  const ndof = 3 * n;
  const E = problem.E ?? 1;
  const nu = problem.nu ?? 0.3;
  const builder = new CsrBuilder(ndof, ndof);
  addHex8Stiffness(mesh, E, nu, builder);
  const K = builder.toCsr();

  const load = new Float64Array(ndof);
  if (problem.bodyForce) {
    const fx = problem.bodyForce.fx ?? 0;
    const fy = problem.bodyForce.fy ?? 0;
    const fz = problem.bodyForce.fz ?? 0;
    // Element volume via the Jacobian at the centroid (ζ = ξ = η = 0 ⇔ 8·detJ
    // for a brick; we approximate by averaging the Gauss-point detJ).
    for (const el of mesh.elements) {
      const vol = hexVolume(mesh, el);
      const share = vol / 8;
      for (const node of el.nodes) {
        load[3 * node] = load[3 * node]! + fx * share;
        load[3 * node + 1] = load[3 * node + 1]! + fy * share;
        load[3 * node + 2] = load[3 * node + 2]! + fz * share;
      }
    }
  }
  for (const pl of problem.pointLoads ?? []) {
    load[3 * pl.node] = load[3 * pl.node]! + pl.fx;
    load[3 * pl.node + 1] = load[3 * pl.node + 1]! + pl.fy;
    load[3 * pl.node + 2] = load[3 * pl.node + 2]! + pl.fz;
  }

  const dofs: DofValue[] = [];
  for (const c of problem.constraints ?? []) {
    for (const node of c.nodes) {
      if (c.ux !== undefined) dofs.push({ dof: 3 * node, value: c.ux });
      if (c.uy !== undefined) dofs.push({ dof: 3 * node + 1, value: c.uy });
      if (c.uz !== undefined) dofs.push({ dof: 3 * node + 2, value: c.uz });
    }
  }
  applyDirichlet(K, load, dofs);
  const solved = solveStationarySystem(K, load, problem.cg);
  enforceDirichletValues(solved.solution, dofs);

  const elementStrain = recoverHex8Strain(mesh, solved.solution);
  const elementStress = new Float64Array(elementStrain.length);
  for (let e = 0; e < mesh.elements.length; e += 1) {
    const tag = mesh.elements[e]!.tag;
    const eMod = typeof E === 'function' ? E(tag) : E;
    const eNu = typeof nu === 'function' ? nu(tag) : nu;
    const D = isotropicD3D(eMod, eNu);
    for (let r = 0; r < 6; r += 1) {
      let s = 0;
      for (let c = 0; c < 6; c += 1) s += D[r * 6 + c]! * elementStrain[e * 6 + c]!;
      elementStress[e * 6 + r] = s;
    }
  }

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

/** Element volume from the 2×2×2 Gauss quadrature. */
function hexVolume(mesh: HexMesh, el: Hex8Element): number {
  const nodes = mesh.nodes;
  const g = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
  let volume = 0;
  for (const xi of g) {
    for (const eta of g) {
      for (const zeta of g) {
        let jx0 = 0, jx1 = 0, jx2 = 0;
        let jy0 = 0, jy1 = 0, jy2 = 0;
        let jz0 = 0, jz1 = 0, jz2 = 0;
        for (let a = 0; a < 8; a += 1) {
          const xa = NODE_XI[a]!, ya = NODE_ETA[a]!, za = NODE_ZETA[a]!;
          const px = nodes[el.nodes[a]! * 3]!;
          const py = nodes[el.nodes[a]! * 3 + 1]!;
          const pz = nodes[el.nodes[a]! * 3 + 2]!;
          const dxi = (xa * (1 + ya * eta) * (1 + za * zeta)) / 8;
          const deta = (ya * (1 + xa * xi) * (1 + za * zeta)) / 8;
          const dzeta = (za * (1 + xa * xi) * (1 + ya * eta)) / 8;
          jx0 += dxi * px; jy0 += dxi * py; jz0 += dxi * pz;
          jx1 += deta * px; jy1 += deta * py; jz1 += deta * pz;
          jx2 += dzeta * px; jy2 += dzeta * py; jz2 += dzeta * pz;
        }
        const det = jx0 * (jy1 * jz2 - jz1 * jy2) - jy0 * (jx1 * jz2 - jz1 * jx2) + jz0 * (jx1 * jy2 - jy1 * jx2);
        volume += Math.abs(det);
      }
    }
  }
  return volume;
}

/**
 * Per-element strain at the element centroid. For the trilinear Hex8 a linear
 * displacement field has constant strain, so the centroid value is exact.
 */
export function recoverHex8Strain(mesh: HexMesh, displacement: ArrayLike<number>): Float64Array {
  const nE = mesh.elements.length;
  const strain = new Float64Array(nE * 6);
  const nodes = mesh.nodes;
  for (let e = 0; e < nE; e += 1) {
    const el = mesh.elements[e]!;
    // Centroid shape-function derivatives via the Jacobian at ξ=η=ζ=0.
    const J = new Float64Array(9);
    const dxi = new Float64Array(8);
    const deta = new Float64Array(8);
    const dzeta = new Float64Array(8);
    for (let a = 0; a < 8; a += 1) {
      const xa = NODE_XI[a]!, ya = NODE_ETA[a]!, za = NODE_ZETA[a]!;
      const px = nodes[el.nodes[a]! * 3]!;
      const py = nodes[el.nodes[a]! * 3 + 1]!;
      const pz = nodes[el.nodes[a]! * 3 + 2]!;
      dxi[a] = xa / 8;
      deta[a] = ya / 8;
      dzeta[a] = za / 8;
      J[0] = J[0]! + dxi[a]! * px;
      J[1] = J[1]! + dxi[a]! * py;
      J[2] = J[2]! + dxi[a]! * pz;
      J[3] = J[3]! + deta[a]! * px;
      J[4] = J[4]! + deta[a]! * py;
      J[5] = J[5]! + deta[a]! * pz;
      J[6] = J[6]! + dzeta[a]! * px;
      J[7] = J[7]! + dzeta[a]! * py;
      J[8] = J[8]! + dzeta[a]! * pz;
    }
    const inv = invert3(J);
    if (!inv) continue;
    const cartX = new Float64Array(8);
    const cartY = new Float64Array(8);
    const cartZ = new Float64Array(8);
    for (let a = 0; a < 8; a += 1) {
      cartX[a] = inv[0]! * dxi[a]! + inv[1]! * deta[a]! + inv[2]! * dzeta[a]!;
      cartY[a] = inv[3]! * dxi[a]! + inv[4]! * deta[a]! + inv[5]! * dzeta[a]!;
      cartZ[a] = inv[6]! * dxi[a]! + inv[7]! * deta[a]! + inv[8]! * dzeta[a]!;
    }
    const B = new Float64Array(6 * 24);
    fillB(B, cartX, cartY, cartZ);
    for (let r = 0; r < 6; r += 1) {
      let s = 0;
      for (let c = 0; c < 24; c += 1) {
        const node = el.nodes[Math.floor(c / 3)]!;
        s += B[r * 24 + c]! * displacement[3 * node + (c % 3)]!;
      }
      strain[e * 6 + r] = s;
    }
  }
  return strain;
}

/** von Mises equivalent stress of a 6-component Voigt stress state. */
export function vonMises3D(s: ArrayLike<number>, offset = 0): number {
  const sx = s[offset]!, sy = s[offset + 1]!, sz = s[offset + 2]!;
  const txy = s[offset + 3]!, tyz = s[offset + 4]!, tzx = s[offset + 5]!;
  return Math.sqrt(
    0.5 * ((sx - sy) ** 2 + (sy - sz) ** 2 + (sz - sx) ** 2) + 3 * (txy * txy + tyz * tyz + tzx * tzx),
  );
}

export type { CsrMatrix };
