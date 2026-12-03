// ==========================================================================
// Property-based invariants (fast-check)
//
// Randomized invariants over the pure FEM kernels and the deterministic
// design-space expander. Each property encodes a mathematical contract that
// must hold for ALL inputs in the generator's domain, not just curated cases.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { csrFromTriplets, csrMulVec } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { ldltFactor, ldltSolve, solveDirectSystem } from '@ergalics/sci-kernels/fem/solve/direct';
import { conjugateGradient } from '@ergalics/sci-kernels/fem/solve/cg';
import { redRefineOnce } from '@ergalics/sci-kernels/fem/mesh/refine';
import { triangleSignedArea, type PlanarMesh } from '@ergalics/sci-kernels/fem/mesh/types';
import { expandDesign, parameterLevels, type EngineeringDesignParameter } from '../../apps/studio/src/core/engineering/cases';

/** Build a random SPD matrix A = BᵀB + n·I from a random n×n B. */
function randomSpd(entries: number[]): { A: ReturnType<typeof csrFromTriplets>; b: Float64Array } {
  const n = Math.round(Math.sqrt(entries.length / 2));
  const B: number[][] = [];
  for (let i = 0; i < n; i += 1) {
    B.push(entries.slice(i * n, (i + 1) * n));
  }
  const row: number[] = [];
  const col: number[] = [];
  const val: number[] = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j <= i; j += 1) {
      let dot = 0;
      for (let k = 0; k < n; k += 1) dot += B[k]![i]! * B[k]![j]!;
      const v = i === j ? dot + n : dot;
      if (v !== 0 || i === j) {
        row.push(i);
        col.push(j);
        val.push(v);
        if (i !== j) {
          row.push(j);
          col.push(i);
          val.push(v);
        }
      }
    }
  }
  return {
    A: csrFromTriplets(n, n, Int32Array.from(row), Int32Array.from(col), Float64Array.from(val)),
    b: Float64Array.from(entries.slice(n * n, n * n + n)),
  };
}

const spdArb = fc
  .array(fc.float({ min: -2, max: 2, noNaN: true }), { minLength: 4, maxLength: 64 })
  .map((entries) => {
    // Pad to an exact n² + n length so randomSpd can slice deterministically.
    const n = Math.max(2, Math.floor(Math.sqrt(entries.length / 2)));
    const filled = entries.slice(0, n * n + n);
    while (filled.length < n * n + n) filled.push(0.5);
    return randomSpd(filled);
  });

describe('property: sparse direct LDLᵀ', () => {
  it('solves K·x = b with a small relative residual for random SPD systems', () => {
    const property = fc.property(spdArb, ({ A, b }) => {
      const { solution, residual, converged } = solveDirectSystem(A, b, { ordering: 'rcm' });
      expect(converged).toBe(true);
      const bNorm = Math.sqrt(b.reduce((sum, v) => sum + v * v, 0));
      expect(residual).toBeLessThanOrEqual(1e-6 * Math.max(bNorm, 1e-30) + 1e-9);
      expect(solution.every(Number.isFinite)).toBe(true);
    });
    fc.assert(property);
  });

  it('produces a factorization whose solve matches the unpermuted system', () => {
    const property = fc.property(spdArb, ({ A, b }) => {
      const F = ldltFactor(A, 'rcm');
      const fp = new Float64Array(A.rows);
      for (let k = 0; k < A.rows; k += 1) fp[k] = b[F.perm[k]!]!;
      const y = ldltSolve(F, fp);
      const x = new Float64Array(A.rows);
      for (let k = 0; k < A.rows; k += 1) x[F.perm[k]!] = y[k]!;
      const Ax = new Float64Array(A.rows);
      csrMulVec(A, x, Ax);
      for (let i = 0; i < A.rows; i += 1) {
        expect(Ax[i]!).toBeCloseTo(b[i]!, 6);
      }
    });
    fc.assert(property);
  });
});

describe('property: conjugate gradient', () => {
  it('converges with residual within tolerance for random SPD systems', () => {
    const property = fc.property(spdArb, ({ A, b }) => {
      const result = conjugateGradient(A, b, { tol: 1e-8, maxIter: 5000 });
      expect(result.converged).toBe(true);
      const Ax = new Float64Array(A.rows);
      csrMulVec(A, result.solution, Ax);
      for (let i = 0; i < A.rows; i += 1) {
        expect(Ax[i]!).toBeCloseTo(b[i]!, 5);
      }
    });
    fc.assert(property);
  });

  it('is invariant to a positive scaling of the system (same normalized solution)', () => {
    const property = fc.property(spdArb, fc.float({ min: 0.5, max: 50, noNaN: true }), ({ A, b }, scale) => {
      const n = A.rows;
      const row: number[] = [];
      const col: number[] = [];
      const val: number[] = [];
      for (let i = 0; i < n; i += 1) {
        for (let p = A.rowPtr[i]!; p < A.rowPtr[i + 1]!; p += 1) {
          row.push(i);
          col.push(A.colIdx[p]!);
          val.push(A.values[p]! * scale);
        }
      }
      const A2 = csrFromTriplets(n, n, Int32Array.from(row), Int32Array.from(col), Float64Array.from(val));
      const b2 = Float64Array.from(b, (v) => v * scale);
      const x1 = conjugateGradient(A, b, { tol: 1e-10, maxIter: 5000 }).solution;
      const x2 = conjugateGradient(A2, b2, { tol: 1e-10, maxIter: 5000 }).solution;
      for (let i = 0; i < n; i += 1) expect(x2[i]!).toBeCloseTo(x1[i]!, 6);
    });
    fc.assert(property);
  });
});

describe('property: red refinement', () => {
  it('preserves total area and puts original nodes first', () => {
    // A single random non-degenerate triangle.
    const triArb = fc
      .record({
        ax: fc.float({ min: -5, max: 5, noNaN: true }),
        ay: fc.float({ min: -5, max: 5, noNaN: true }),
        dx: fc.float({ min: 0.5, max: 5, noNaN: true }),
        dy: fc.float({ min: -2, max: 2, noNaN: true }),
        ex: fc.float({ min: -2, max: 2, noNaN: true }),
        ey: fc.float({ min: 0.5, max: 5, noNaN: true }),
      })
      .map(({ ax, ay, dx, dy, ex, ey }) => ({
        nodes: Float64Array.from([ax, ay, ax + dx, ay + dy, ax + ex, ay + ey]),
      }));
    const property = fc.property(triArb, ({ nodes }) => {
      const original: PlanarMesh = {
        nodes,
        nodeTags: new Int32Array(3),
        elements: [{ a: 0, b: 1, c: 2, tag: 0 }],
        boundaryEdges: [],
      };
      const area0 = Math.abs(triangleSignedArea(nodes, 0, 1, 2));
      fc.pre(Number.isFinite(area0) && area0 > 1e-4);
      const refined = redRefineOnce(original);
      // Original nodes keep their indices; midpoints are appended.
      for (let i = 0; i < 3; i += 1) {
        expect(refined.nodes[i * 2]).toBe(nodes[i * 2]);
        expect(refined.nodes[i * 2 + 1]).toBe(nodes[i * 2 + 1]);
      }
      expect(refined.elements.length).toBe(4);
      let areaSum = 0;
      for (const element of refined.elements) {
        areaSum += Math.abs(triangleSignedArea(refined.nodes, element.a, element.b, element.c));
      }
      expect(areaSum).toBeCloseTo(area0, 8);
    });
    fc.assert(property);
  });
});

describe('property: deterministic design space', () => {
  const paramArb: fc.Arbitrary<EngineeringDesignParameter> = fc
    .record({
      name: fc.constant('p'),
      min: fc.float({ min: -10, max: 10, noNaN: true }),
      max: fc.float({ min: -10, max: 10, noNaN: true }),
      levels: fc.integer({ min: 1, max: 12 }),
    })
    .map((p) => ({ ...p, max: Math.max(p.min, p.max) }));

  it('full-factorial expansion enumerates exactly the grid product', () => {
    const property = fc.property(
      fc.array(paramArb, { minLength: 1, maxLength: 3 }),
      (parameters) => {
        // Unique names: duplicate names would collide in the point param map.
        const named = parameters.map((p, i) => ({ ...p, name: `${p.name}${i}` }));
        const design = { parameters: named, points: [] };
        const points = expandDesign(design);
        const expected = named.reduce((count, p) => count * Math.max(1, p.levels), 1);
        expect(points.length).toBe(expected);
        // Every (rounded) level value of every parameter appears in the
        // expansion, and all values stay inside [min, max].
        for (const p of named) {
          const values = parameterLevels(p);
          const seen = new Set(points.map((point) => point.params[p.name]));
          for (const v of values) expect(seen.has(v)).toBe(true);
          for (const point of points) {
            const v = point.params[p.name]!;
            expect(v).toBeGreaterThanOrEqual(p.min - 1e-9);
            expect(v).toBeLessThanOrEqual(p.max + 1e-9);
          }
        }
      },
    );
    fc.assert(property);
  });

  it('is deterministic: two expansions of the same space are identical', () => {
    const property = fc.property(
      fc.array(paramArb, { minLength: 1, maxLength: 3 }),
      (parameters) => {
        const design = { parameters, points: [] };
        const a = expandDesign(design);
        const b = expandDesign(design);
        expect(a).toEqual(b);
      },
    );
    fc.assert(property);
  });
});
