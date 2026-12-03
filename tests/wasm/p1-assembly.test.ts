// ==========================================================================
// WASM P1 assembly kernel: WAT compiles, instantiates, matches JS reference
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import { nodeCount } from '@ergalics/sci-kernels/fem/mesh/types';
import { createP1Assembler, assembleP1Js } from '@ergalics/sci-kernels/wasm/p1-assembly';
import { cooReduceToCsr, type CooEntry } from '@ergalics/sci-kernels/gpu/fem-gpu';
import { conjugateGradient } from '@ergalics/sci-kernels/fem/solve/cg';
import { csrMulVec } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import type { PlanarMesh } from '@ergalics/sci-kernels/fem/mesh/types';

function meshElements(planar: PlanarMesh): Array<{ a: number; b: number; c: number }> {
  return planar.elements.map((element) => ({ a: element.a, b: element.b, c: element.c }));
}

/** Triplets → CooEntry list for the reducer. */
function toEntries(t: { rowIdx: Int32Array; colIdx: Int32Array; values: ArrayLike<number> }): CooEntry[] {
  const entries: CooEntry[] = [];
  for (let i = 0; i < t.rowIdx.length; i += 1) {
    entries.push({ row: t.rowIdx[i]!, col: t.colIdx[i]!, value: t.values[i]! });
  }
  return entries;
}

describe('WASM P1 assembly kernel', () => {
  it('instantiates the relaxed-SIMD module and matches the JS reference on a structured mesh', async () => {
    const planar = rectStructuredMesh(1, 1, 8, 8);
    const nodes = planar.nodes;
    const elements = meshElements(planar);
    const reference = assembleP1Js(nodes, elements);
    const assembler = await createP1Assembler();
    const result = assembler.assemble(nodes, elements);
    expect(result.rowIdx.length).toBe(elements.length * 9);
    for (let i = 0; i < reference.rowIdx.length; i += 1) {
      expect(result.rowIdx[i]).toBe(reference.rowIdx[i]);
      expect(result.colIdx[i]).toBe(reference.colIdx[i]);
      // f32 kernel vs f64 reference: tight but not exact agreement.
      const scale = Math.max(Math.abs(reference.values[i]!), 1e-12);
      expect(Math.abs(result.values[i]! - reference.values[i]!) / scale).toBeLessThan(1e-5);
    }
  }, 30000);

  it('produces a stiffness matrix that solves the Poisson patch problem', async () => {
    // Linear patch: unit square, u = x prescribed on the x = 0 and x = 1
    // columns, natural (free) on the y edges. P1 reproduces a linear field
    // exactly, so the interior solution must be u = x.
    const nx = 8;
    const ny = 8;
    const planar = rectStructuredMesh(1, 1, nx, ny);
    const total = nodeCount(planar);
    const assembler = await createP1Assembler();
    const triplets = assembler.assemble(planar.nodes, meshElements(planar));
    // Node id: j * (nx+1) + i with i the x index, j the y index.
    const stride = nx + 1;
    const dof = (i: number, j: number): number => j * stride + i;
    const fixed = new Set<number>();
    for (let j = 0; j <= ny; j += 1) {
      fixed.add(dof(0, j));
      fixed.add(dof(nx, j));
    }
    const uFixed = new Float64Array(total);
    for (let j = 0; j <= ny; j += 1) uFixed[dof(nx, j)] = 1;

    // Full matrix first: the reduced rhs needs K·u_fixed including the
    // fixed↔free coupling the free block alone cannot provide.
    const Kfull = cooReduceToCsr(toEntries(triplets), total, total);
    const KuFull = new Float64Array(total);
    csrMulVec(Kfull, uFixed, KuFull);
    const rhs = new Float64Array(total);
    for (let d = 0; d < total; d += 1) {
      if (!fixed.has(d)) rhs[d] = -KuFull[d]!;
    }

    // Free-block triplets: drop every entry touching a constrained dof.
    const row: number[] = [];
    const col: number[] = [];
    const val: number[] = [];
    for (let i = 0; i < triplets.rowIdx.length; i += 1) {
      const r = triplets.rowIdx[i]!;
      const c = triplets.colIdx[i]!;
      if (fixed.has(r) || fixed.has(c)) continue;
      row.push(r);
      col.push(c);
      val.push(triplets.values[i]!);
    }
    const K = cooReduceToCsr(toEntries({ rowIdx: Int32Array.from(row), colIdx: Int32Array.from(col), values: val }), total, total);
    // f32 assembly noise floors the achievable residual well above f64 CG
    // defaults, so solve to 1e-6 relative (still exact to ~1e-5 in u).
    const result = conjugateGradient(K, rhs, { tol: 1e-6, maxIter: 5000 });
    expect(result.converged).toBe(true);
    for (let i = 1; i < nx; i += 1) {
      for (let j = 0; j <= ny; j += 1) {
        expect(result.solution[dof(i, j)]!).toBeCloseTo(i / nx, 2);
      }
    }
  }, 30000);

  it('falls back contract: JS assembler emits 9 symmetric triplets per element', () => {
    const planar = rectStructuredMesh(0.5, 0.5, 4, 4);
    const triplets = assembleP1Js(planar.nodes, meshElements(planar));
    expect(triplets.rowIdx.length).toBe(planar.elements.length * 9);
    for (let base = 0; base < triplets.rowIdx.length; base += 9) {
      const a = triplets.rowIdx[base]!;
      const b = triplets.rowIdx[base + 1]!;
      const c = triplets.rowIdx[base + 2]!;
      expect(triplets.colIdx[base]).toBe(a);
      expect(triplets.colIdx[base + 1]).toBe(b);
      expect(triplets.colIdx[base + 2]).toBe(c);
      // Both symmetric partners present for every off-diagonal pair.
      expect(triplets.rowIdx[base + 3]).toBe(a);
      expect(triplets.colIdx[base + 3]).toBe(b);
      expect(triplets.rowIdx[base + 4]).toBe(b);
      expect(triplets.colIdx[base + 4]).toBe(a);
      expect(triplets.rowIdx[base + 5]).toBe(a);
      expect(triplets.colIdx[base + 5]).toBe(c);
      expect(triplets.rowIdx[base + 6]).toBe(c);
      expect(triplets.colIdx[base + 6]).toBe(a);
      expect(triplets.rowIdx[base + 7]).toBe(b);
      expect(triplets.colIdx[base + 7]).toBe(c);
      expect(triplets.rowIdx[base + 8]).toBe(c);
      expect(triplets.colIdx[base + 8]).toBe(b);
    }
  });
});
