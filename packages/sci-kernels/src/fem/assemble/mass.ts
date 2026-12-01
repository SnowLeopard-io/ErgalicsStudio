// ==========================================================================
// FEM core — consistent P1 mass matrices for vector-valued (solid) fields.
//
// Scalar P1 mass is `assembleP1Mass` (stiffness.ts) / `addP1Mass` (heat.ts).
// For a 2-DOF-per-node elastic field the consistent mass is block diagonal in
// the displacement components:
//
//   M_e = ρ·A·(1/12) · [[2,1,1],[1,2,1],[1,1,2]] ⊗ I₂
//
// i.e. the same scalar P1 mass pattern replicated per displacement component,
// with no cross-coupling between ux and uy. Assembled energy is positive
// definite for ρ > 0, so the generalized eigen problem (K, M) is well posed.
// ==========================================================================

import { CsrBuilder, Coefficient, coefficientAt } from './stiffness';
import { PlanarMesh } from '../mesh/types';

/**
 * Add the 2-DOF-per-node consistent P1 mass matrix into `builder`
 * (size 2·nodeCount). `density` is the mass per unit volume (default 1) and
 * may vary per element tag. DOF ordering matches the elasticity module:
 * `[ux0, uy0, ux1, uy1, ...]`.
 */
export function addP1VectorMass(mesh: PlanarMesh, density: Coefficient, builder: CsrBuilder): void {
  const nodes = mesh.nodes;
  for (const el of mesh.elements) {
    const ax = nodes[el.a * 2]!;
    const ay = nodes[el.a * 2 + 1]!;
    const bx = nodes[el.b * 2]!;
    const by = nodes[el.b * 2 + 1]!;
    const cx = nodes[el.c * 2]!;
    const cy = nodes[el.c * 2 + 1]!;
    const area = Math.abs(0.5 * ((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)));
    const rho = coefficientAt(density, el.tag);
    const idx = [el.a, el.b, el.c];
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        const scalar = rho * area * (i === j ? 1 / 6 : 1 / 12);
        // Same scalar entry on both displacement components.
        builder.add(2 * idx[i]!, 2 * idx[j]!, scalar);
        builder.add(2 * idx[i]! + 1, 2 * idx[j]! + 1, scalar);
      }
    }
  }
}

/** Build a standalone 2-DOF consistent P1 mass matrix over the mesh. */
export function assembleP1VectorMass(mesh: PlanarMesh, density: Coefficient = 1): ReturnType<CsrBuilder['toCsr']> {
  const n = mesh.nodes.length >> 1;
  const builder = new CsrBuilder(2 * n, 2 * n);
  addP1VectorMass(mesh, density, builder);
  return builder.toCsr();
}

/** Build a standalone 2-DOF lumped (diagonal) mass matrix: row-summed P1. */
export function assembleP1VectorLumpedMass(mesh: PlanarMesh, density: Coefficient = 1): ReturnType<CsrBuilder['toCsr']> {
  const n = mesh.nodes.length >> 1;
  // Row sum of the consistent mass gives the classic nodal lump: ρ·A/3 per
  // node per element, shared by both displacement components.
  const nodal = new Float64Array(n);
  const nodes = mesh.nodes;
  for (const el of mesh.elements) {
    const ax = nodes[el.a * 2]!;
    const ay = nodes[el.a * 2 + 1]!;
    const bx = nodes[el.b * 2]!;
    const by = nodes[el.b * 2 + 1]!;
    const cx = nodes[el.c * 2]!;
    const cy = nodes[el.c * 2 + 1]!;
    const area = Math.abs(0.5 * ((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)));
    const share = (coefficientAt(density, el.tag) * area) / 3;
    nodal[el.a] = nodal[el.a]! + share;
    nodal[el.b] = nodal[el.b]! + share;
    nodal[el.c] = nodal[el.c]! + share;
  }
  const builder = new CsrBuilder(2 * n, 2 * n);
  for (let i = 0; i < n; i += 1) {
    builder.add(2 * i, 2 * i, nodal[i]!);
    builder.add(2 * i + 1, 2 * i + 1, nodal[i]!);
  }
  return builder.toCsr();
}
