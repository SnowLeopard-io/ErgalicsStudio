// ==========================================================================
// FEM core — 3-D small-strain J2 (von Mises) plasticity on Hex8 bricks with
// linear isotropic hardening, driven by the generic Newton solver.
//
// Each element carries 2×2×2 Gauss-point material states (plastic strain +
// equivalent plastic strain). A Newton evaluation computes, per Gauss point:
//   - total strain ε = B·u  (6-component engineering-shear Voigt),
//   - radial return σ = RETURN(ε, state_committed) with consistent tangent,
//   - internal force f_int += w·detJ·Bᵀ·σ and tangent K_T += w·detJ·Bᵀ·C_ep·B.
// Trial states are committed only once the load increment has converged.
//
// In the elastic limit (σy → ∞) the solver reproduces the linear Hex8
// elasticity solution; beyond yield the von Mises stress is capped at
// σy0 + H·εp_eq (both verified in tests).
// ==========================================================================

import { CsrBuilder } from '../assemble/stiffness';
import { DofValue } from '../bc/dirichlet';
import { HexMesh, hexNodeCount } from '../mesh/hex';
import { CgOptions } from '../solve/cg';
import { newtonSolve } from '../solve/newton';
import { initialJ2State, j2ReturnMapping, J2Material, J2State } from './plasticity';
import { NodeConstraint3D } from './elasticity3d';

// Local node natural coordinates (Hex8 ordering, same as elasticity3d).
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
    B[0 * 24 + col] = dx;
    B[3 * 24 + col] = dy;
    B[5 * 24 + col] = dz;
    B[1 * 24 + col + 1] = dy;
    B[3 * 24 + col + 1] = dx;
    B[4 * 24 + col + 1] = dz;
    B[2 * 24 + col + 2] = dz;
    B[4 * 24 + col + 2] = dy;
    B[5 * 24 + col + 2] = dx;
  }
}

export interface FaceTractionSpec {
  /** Boundary face tags (rectHexMesh convention: 1 x=0, 2 x=w, 3 y=0, 4 y=h, 5 z=0, 6 z=d). */
  faces: number[];
  /** Traction components (force per area). */
  tx?: number;
  ty?: number;
  tz?: number;
}

export interface Plasticity3DProblem {
  mesh: HexMesh;
  /** Elastoplastic material (E, ν, σy0, H). ν must lie in (−1, 0.5). */
  material: J2Material;
  /** Fixed displacement supports. */
  constraints?: NodeConstraint3D[];
  /** Surface tractions on boundary face tags. */
  tractions?: FaceTractionSpec[];
  /** Constant body force per unit volume. */
  bodyForce?: { fx?: number; fy?: number; fz?: number };
  /** Nodal point loads. */
  pointLoads?: Array<{ node: number; fx: number; fy: number; fz: number }>;
  /** Number of load increments (default 1). */
  loadSteps?: number;
  /** Newton tolerance (default 1e-9). */
  tol?: number;
  /** Newton iterations per increment (default 50). */
  maxIter?: number;
  /** CG options for the tangent solve. */
  cg?: CgOptions;
}

export interface FemPlasticity3DResult {
  mesh: HexMesh;
  /** Nodal displacement [ux0, uy0, uz0, ux1, ...]. */
  displacement: Float64Array;
  /** Per-element average stress [σxx,σyy,σzz,τxy,τyz,τzx], flat 6·nElem. */
  elementStress: Float64Array;
  /** Per-element average equivalent plastic strain. */
  equivalentPlasticStrain: Float64Array;
  maxDisplacement: number;
  iterations: number;
  residual: number;
  converged: boolean;
  incrementIterations: number[];
}

/** Area of a bilinear quadrilateral face (0.5·|d₁×d₂| from the diagonals). */
function quadArea(mesh: HexMesh, quad: ArrayLike<number>): number {
  const nodes = mesh.nodes;
  const a = quad[0]!, b = quad[1]!, c = quad[2]!, d = quad[3]!;
  const d1x = nodes[c * 3]! - nodes[a * 3]!;
  const d1y = nodes[c * 3 + 1]! - nodes[a * 3 + 1]!;
  const d1z = nodes[c * 3 + 2]! - nodes[a * 3 + 2]!;
  const d2x = nodes[d * 3]! - nodes[b * 3]!;
  const d2y = nodes[d * 3 + 1]! - nodes[b * 3 + 1]!;
  const d2z = nodes[d * 3 + 2]! - nodes[b * 3 + 2]!;
  const cx = d1y * d2z - d1z * d2y;
  const cy = d1z * d2x - d1x * d2z;
  const cz = d1x * d2y - d1y * d2x;
  return 0.5 * Math.hypot(cx, cy, cz);
}

/** Volume of a Hex8 element via the 2×2×2 Gauss quadrature. */
function hexVolume(mesh: HexMesh, elNodes: ArrayLike<number>): number {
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
          const px = nodes[elNodes[a]! * 3]!;
          const py = nodes[elNodes[a]! * 3 + 1]!;
          const pz = nodes[elNodes[a]! * 3 + 2]!;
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
 * Solve a 3-D elastoplastic boundary-value problem with load-stepped
 * Newton–Raphson. Returns the displacement field plus per-element averaged
 * stress and equivalent plastic strain.
 */
export function solvePlasticity3D(problem: Plasticity3DProblem): FemPlasticity3DResult {
  const { mesh, material } = problem;
  if (!(material.E > 0) || !(material.nu > -1 && material.nu < 0.5)) {
    throw new Error('fem: plasticity requires E > 0 and −1 < ν < 0.5');
  }
  if (!(material.yieldStress > 0)) throw new Error('fem: plasticity requires a positive yield stress');
  const n = hexNodeCount(mesh);
  const ndof = 3 * n;
  const nGp = 8;

  // Committed material state per Gauss point (advanced once per converged step).
  let committed: J2State[] = new Array(mesh.elements.length * nGp);
  for (let i = 0; i < committed.length; i += 1) committed[i] = initialJ2State();
  const trial: J2State[] = new Array(mesh.elements.length * nGp);
  for (let i = 0; i < trial.length; i += 1) trial[i] = initialJ2State();

  // Constant external load vector: tractions + body force + point loads.
  const fext = new Float64Array(ndof);
  if (problem.tractions) {
    for (const tr of problem.tractions) {
      const wanted = new Set(tr.faces);
      for (const face of mesh.boundaryFaces) {
        if (!wanted.has(face.tag)) continue;
        const area = quadArea(mesh, face.nodes);
        const share = area / 4;
        for (const nd of face.nodes) {
          fext[3 * nd] = fext[3 * nd]! + (tr.tx ?? 0) * share;
          fext[3 * nd + 1] = fext[3 * nd + 1]! + (tr.ty ?? 0) * share;
          fext[3 * nd + 2] = fext[3 * nd + 2]! + (tr.tz ?? 0) * share;
        }
      }
    }
  }
  if (problem.bodyForce) {
    const fx = problem.bodyForce.fx ?? 0;
    const fy = problem.bodyForce.fy ?? 0;
    const fz = problem.bodyForce.fz ?? 0;
    for (const el of mesh.elements) {
      const share = hexVolume(mesh, el.nodes) / 8;
      for (const nd of el.nodes) {
        fext[3 * nd] = fext[3 * nd]! + fx * share;
        fext[3 * nd + 1] = fext[3 * nd + 1]! + fy * share;
        fext[3 * nd + 2] = fext[3 * nd + 2]! + fz * share;
      }
    }
  }
  for (const pl of problem.pointLoads ?? []) {
    fext[3 * pl.node] = fext[3 * pl.node]! + pl.fx;
    fext[3 * pl.node + 1] = fext[3 * pl.node + 1]! + pl.fy;
    fext[3 * pl.node + 2] = fext[3 * pl.node + 2]! + pl.fz;
  }

  const dofs: DofValue[] = [];
  for (const c of problem.constraints ?? []) {
    for (const node of c.nodes) {
      if (c.ux !== undefined) dofs.push({ dof: 3 * node, value: c.ux });
      if (c.uy !== undefined) dofs.push({ dof: 3 * node + 1, value: c.uy });
      if (c.uz !== undefined) dofs.push({ dof: 3 * node + 2, value: c.uz });
    }
  }

  const gauss = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
  const nodes = mesh.nodes;
  const ue = new Float64Array(24);
  const B = new Float64Array(6 * 24);
  const ke = new Float64Array(24 * 24);
  const dN = new Float64Array(8);
  const dNat = new Float64Array(8);
  const dNae = new Float64Array(8);
  const cartX = new Float64Array(8);
  const cartY = new Float64Array(8);
  const cartZ = new Float64Array(8);
  const cb = new Float64Array(6 * 24); // scratch for C_ep·B per Gauss point

  const evaluate = (u: Float64Array, lambda: number) => {
    const builder = new CsrBuilder(ndof, ndof);
    const fint = new Float64Array(ndof);
    for (let e = 0; e < mesh.elements.length; e += 1) {
      const elNodes = mesh.elements[e]!.nodes;
      // Gather the element displacement vector.
      for (let a = 0; a < 8; a += 1) {
        const node = elNodes[a]!;
        ue[3 * a] = u[3 * node]!;
        ue[3 * a + 1] = u[3 * node + 1]!;
        ue[3 * a + 2] = u[3 * node + 2]!;
      }
      ke.fill(0);
      let gp = 0;
      for (const xi of gauss) {
        for (const eta of gauss) {
          for (const zeta of gauss) {
            // Jacobian and Cartesian shape-function gradients.
            let j0 = 0, j1 = 0, j2 = 0, j3 = 0, j4 = 0, j5 = 0, j6 = 0, j7 = 0, j8 = 0;
            for (let a = 0; a < 8; a += 1) {
              const xa = NODE_XI[a]!, ya = NODE_ETA[a]!, za = NODE_ZETA[a]!;
              const px = nodes[elNodes[a]! * 3]!;
              const py = nodes[elNodes[a]! * 3 + 1]!;
              const pz = nodes[elNodes[a]! * 3 + 2]!;
              const dxi = (xa * (1 + ya * eta) * (1 + za * zeta)) / 8;
              const deta = (ya * (1 + xa * xi) * (1 + za * zeta)) / 8;
              const dzeta = (za * (1 + xa * xi) * (1 + ya * eta)) / 8;
              j0 += dxi * px; j1 += dxi * py; j2 += dxi * pz;
              j3 += deta * px; j4 += deta * py; j5 += deta * pz;
              j6 += dzeta * px; j7 += dzeta * py; j8 += dzeta * pz;
              dN[a] = dxi; dNat[a] = deta; dNae[a] = dzeta;
            }
            const J = Float64Array.from([j0, j1, j2, j3, j4, j5, j6, j7, j8]);
            const detJ = j0 * (j4 * j8 - j5 * j7) - j1 * (j3 * j8 - j5 * j6) + j2 * (j3 * j7 - j4 * j6);
            const inv = invert3(J);
            if (!inv || detJ <= 0) {
              throw new Error(`fem: degenerate Hex8 Jacobian in element ${e}`);
            }
            for (let a = 0; a < 8; a += 1) {
              cartX[a] = inv[0]! * dN[a]! + inv[1]! * dNat[a]! + inv[2]! * dNae[a]!;
              cartY[a] = inv[3]! * dN[a]! + inv[4]! * dNat[a]! + inv[5]! * dNae[a]!;
              cartZ[a] = inv[6]! * dN[a]! + inv[7]! * dNat[a]! + inv[8]! * dNae[a]!;
            }
            fillB(B, cartX, cartY, cartZ);
            // Total strain at this Gauss point.
            const strain = new Float64Array(6);
            for (let r = 0; r < 6; r += 1) {
              let s = 0;
              for (let c = 0; c < 24; c += 1) s += B[r * 24 + c]! * ue[c]!;
              strain[r] = s;
            }
            // Radial return from the committed state.
            const ret = j2ReturnMapping(material, strain, committed[e * nGp + gp]!);
            trial[e * nGp + gp] = ret.state;
            const sigma = ret.stress;
            const C = ret.tangent;
            const weight = detJ; // Gauss weights are all 1
            // Internal force: w·detJ·Bᵀ·σ.
            for (let a = 0; a < 24; a += 1) {
              let s = 0;
              for (let r = 0; r < 6; r += 1) s += B[r * 24 + a]! * sigma[r]!;
              fint[elLocalDof(elNodes, a)] = fint[elLocalDof(elNodes, a)]! + weight * s;
            }
            // Tangent: ke += w·detJ·Bᵀ·C_ep·B (via CB = C·B).
            for (let r = 0; r < 6; r += 1) {
              for (let c = 0; c < 24; c += 1) {
                let s = 0;
                for (let k = 0; k < 6; k += 1) s += C[r * 6 + k]! * B[k * 24 + c]!;
                // store CB in place of B row temporarily? Use separate buffer.
                cb[r * 24 + c] = s;
              }
            }
            for (let a = 0; a < 24; a += 1) {
              for (let b = 0; b < 24; b += 1) {
                let s = 0;
                for (let k = 0; k < 6; k += 1) s += B[k * 24 + a]! * cb[k * 24 + b]!;
                ke[a * 24 + b] = ke[a * 24 + b]! + weight * s;
              }
            }
            gp += 1;
          }
        }
      }
      // Scatter the 24×24 element tangent into the global builder.
      for (let a = 0; a < 8; a += 1) {
        for (let b = 0; b < 8; b += 1) {
          const rowNode = elNodes[a]!;
          const colNode = elNodes[b]!;
          for (let ca = 0; ca < 3; ca += 1) {
            for (let cb2 = 0; cb2 < 3; cb2 += 1) {
              const value = ke[(3 * a + ca) * 24 + (3 * b + cb2)]!;
              builder.add(3 * rowNode + ca, 3 * colNode + cb2, value);
            }
          }
        }
      }
    }
    const residual = new Float64Array(ndof);
    for (let i = 0; i < ndof; i += 1) residual[i] = fint[i]! - lambda * fext[i]!;
    return {
      residual,
      tangent: builder.toCsr(),
      commit: () => {
        const next: J2State[] = new Array(trial.length);
        for (let i = 0; i < trial.length; i += 1) {
          const state = trial[i]!;
          next[i] = {
            plasticStrain: Float64Array.from(state.plasticStrain),
            equivalentPlasticStrain: state.equivalentPlasticStrain,
          };
        }
        committed = next;
      },
    };
  };

  const solved = newtonSolve(ndof, evaluate, {
    loadSteps: problem.loadSteps ?? 1,
    dirichlet: dofs,
    tol: problem.tol ?? 1e-9,
    maxIter: problem.maxIter ?? 50,
    cg: problem.cg,
  });

  // Post-processing: recover per-Gauss-point stress at the converged state and
  // average per element.
  const displacement = solved.displacement;
  const elementStress = new Float64Array(mesh.elements.length * 6);
  const equivalentPlasticStrain = new Float64Array(mesh.elements.length);
  for (let e = 0; e < mesh.elements.length; e += 1) {
    const elNodes = mesh.elements[e]!.nodes;
    for (let a = 0; a < 8; a += 1) {
      const node = elNodes[a]!;
      ue[3 * a] = displacement[3 * node]!;
      ue[3 * a + 1] = displacement[3 * node + 1]!;
      ue[3 * a + 2] = displacement[3 * node + 2]!;
    }
    let gp = 0;
    for (const xi of gauss) {
      for (const eta of gauss) {
        for (const zeta of gauss) {
          let j0 = 0, j1 = 0, j2 = 0, j3 = 0, j4 = 0, j5 = 0, j6 = 0, j7 = 0, j8 = 0;
          for (let a = 0; a < 8; a += 1) {
            const xa = NODE_XI[a]!, ya = NODE_ETA[a]!, za = NODE_ZETA[a]!;
            const px = nodes[elNodes[a]! * 3]!;
            const py = nodes[elNodes[a]! * 3 + 1]!;
            const pz = nodes[elNodes[a]! * 3 + 2]!;
            const dxi = (xa * (1 + ya * eta) * (1 + za * zeta)) / 8;
            const deta = (ya * (1 + xa * xi) * (1 + za * zeta)) / 8;
            const dzeta = (za * (1 + xa * xi) * (1 + ya * eta)) / 8;
            j0 += dxi * px; j1 += dxi * py; j2 += dxi * pz;
            j3 += deta * px; j4 += deta * py; j5 += deta * pz;
            j6 += dzeta * px; j7 += dzeta * py; j8 += dzeta * pz;
            dN[a] = dxi; dNat[a] = deta; dNae[a] = dzeta;
          }
          const J = Float64Array.from([j0, j1, j2, j3, j4, j5, j6, j7, j8]);
          const inv = invert3(J);
          if (!inv) continue;
          for (let a = 0; a < 8; a += 1) {
            cartX[a] = inv[0]! * dN[a]! + inv[1]! * dNat[a]! + inv[2]! * dNae[a]!;
            cartY[a] = inv[3]! * dN[a]! + inv[4]! * dNat[a]! + inv[5]! * dNae[a]!;
            cartZ[a] = inv[6]! * dN[a]! + inv[7]! * dNat[a]! + inv[8]! * dNae[a]!;
          }
          fillB(B, cartX, cartY, cartZ);
          const strain = new Float64Array(6);
          for (let r = 0; r < 6; r += 1) {
            let s = 0;
            for (let c = 0; c < 24; c += 1) s += B[r * 24 + c]! * ue[c]!;
            strain[r] = s;
          }
          const ret = j2ReturnMapping(material, strain, committed[e * nGp + gp]!);
          for (let r = 0; r < 6; r += 1) elementStress[e * 6 + r] = elementStress[e * 6 + r]! + ret.stress[r]! / nGp;
          equivalentPlasticStrain[e] = equivalentPlasticStrain[e]! + ret.state.equivalentPlasticStrain / nGp;
          gp += 1;
        }
      }
    }
  }

  let maxDisp = 0;
  for (let i = 0; i < n; i += 1) {
    maxDisp = Math.max(maxDisp, Math.hypot(
      displacement[3 * i]!,
      displacement[3 * i + 1]!,
      displacement[3 * i + 2]!,
    ));
  }

  return {
    mesh,
    displacement,
    elementStress,
    equivalentPlasticStrain,
    maxDisplacement: maxDisp,
    iterations: solved.iterations,
    residual: solved.residual,
    converged: solved.converged,
    incrementIterations: solved.incrementIterations,
  };
}

/** Global dof of local element dof a (row-major over nodes). */
function elLocalDof(elNodes: ArrayLike<number>, a: number): number {
  return 3 * elNodes[Math.floor(a / 3)]! + (a % 3);
}
