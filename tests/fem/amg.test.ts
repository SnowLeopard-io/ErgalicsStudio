// ==========================================================================
// FEM core — formal verification of the algebraic multigrid (SA-AMG)
// preconditioner: exact-solution recovery on a structured Poisson system,
// convergence on an unstructured Delaunay mesh, hierarchy diagnostics,
// Euclidean symmetry of the preconditioner, and grid-independent PCG
// iteration counts across three problem sizes.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import { bowyerWatson } from '@ergalics/sci-kernels/fem/mesh/delaunay';
import {
  nodeCount,
  nodeX,
  nodeY,
  rebuildBoundaryEdges,
  type PlanarMesh,
} from '@ergalics/sci-kernels/fem/mesh/types';
import {
  assembleP1Stiffness,
  csrMulVec,
  type CsrMatrix,
} from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { applyDirichlet } from '@ergalics/sci-kernels/fem/bc/dirichlet';
import { conjugateGradient } from '@ergalics/sci-kernels/fem/solve/cg';
import {
  amgDiagnostics,
  buildAlgebraicMultigrid,
} from '@ergalics/sci-kernels/fem/solve/amg';

type ExactField = (x: number, y: number) => number;

/** Deterministic 32-bit LCG in [0, 1), so every test is reproducible. */
function deterministicRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Dofs carried by at least one boundary edge. */
function boundaryDofs(mesh: PlanarMesh): number[] {
  const found = new Set<number>();
  for (const edge of mesh.boundaryEdges) {
    found.add(edge.a);
    found.add(edge.b);
  }
  return [...found].sort((a, b) => a - b);
}

/**
 * Assemble −Δu = f with strong Dirichlet conditions. The RHS is built from
 * `A·exact` *before* elimination, so imposing the exact boundary values keeps
 * the reduced system consistent and `exact` is its discrete solution.
 */
function poissonSystem(
  mesh: PlanarMesh,
  exact: ExactField,
): { A: CsrMatrix; f: Float64Array; truth: Float64Array } {
  const A = assembleP1Stiffness(mesh, 1);
  const n = nodeCount(mesh);
  const truth = new Float64Array(n);
  for (let i = 0; i < n; i += 1) truth[i] = exact(nodeX(mesh, i), nodeY(mesh, i));
  const f = new Float64Array(n);
  csrMulVec(A, truth, f);
  applyDirichlet(
    A,
    f,
    boundaryDofs(mesh).map((dof) => ({ dof, value: truth[dof]! })),
  );
  return { A, f, truth };
}

/** Unstructured Delaunay triangulation of uniformly random points in [0,1]². */
function randomDelaunayMesh(n: number, seed: number): PlanarMesh {
  const rand = deterministicRandom(seed);
  const nodes = new Float64Array(n * 2);
  for (let i = 0; i < n; i += 1) {
    nodes[i * 2] = rand();
    nodes[i * 2 + 1] = rand();
  }
  const elements = bowyerWatson(nodes, n).map((tri) => ({
    a: tri.a,
    b: tri.b,
    c: tri.c,
    tag: 0,
  }));
  return {
    nodes,
    nodeTags: new Int32Array(n),
    elements,
    boundaryEdges: rebuildBoundaryEdges({ nodes, elements }),
  };
}

function maxAbsError(solution: ArrayLike<number>, truth: ArrayLike<number>): number {
  let worst = 0;
  for (let i = 0; i < truth.length; i += 1) {
    worst = Math.max(worst, Math.abs(solution[i]! - truth[i]!));
  }
  return worst;
}

function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += a[i]! * b[i]!;
  return sum;
}

/** Shared assertions on the per-level diagnostics of a hierarchy. */
function expectShrinkingHierarchy(mg: ReturnType<typeof buildAlgebraicMultigrid>): void {
  const diag = amgDiagnostics(mg);
  expect(mg.levels).toBeGreaterThanOrEqual(2);
  expect(diag.levels).toHaveLength(mg.levels);
  expect(diag.finestSize).toBe(mg.finestSize);
  expect(diag.coarsestSize).toBe(mg.coarsestSize);
  for (let i = 1; i < diag.levels.length; i += 1) {
    expect(diag.levels[i]!.size).toBeLessThan(diag.levels[i - 1]!.size);
  }
  for (const info of diag.levels) {
    expect(Number.isFinite(info.condition)).toBe(true);
    expect(info.condition).toBeGreaterThanOrEqual(1);
    expect(Number.isFinite(info.spectralRadius)).toBe(true);
    expect(info.spectralRadius).toBeGreaterThan(0);
  }
}

describe('fem AMG: correctness on a structured Poisson problem', () => {
  it('recovers the exact discrete solution with AMG-preconditioned CG', () => {
    const mesh = rectStructuredMesh(1, 1, 16, 16);
    const { A, f, truth } = poissonSystem(mesh, (x, y) =>
      Math.sin(Math.PI * x) * Math.sin(Math.PI * y),
    );
    const mg = buildAlgebraicMultigrid(A);
    const result = conjugateGradient(A, f, {
      tol: 1e-12,
      maxIter: 20000,
      precondApply: (r) => mg.apply(r),
    });

    expect(result.converged).toBe(true);
    expect(result.residual).toBeLessThan(1e-10);
    expect(maxAbsError(result.solution, truth)).toBeLessThan(1e-8);
    expectShrinkingHierarchy(mg);
  });
});

describe('fem AMG: unstructured Delaunay mesh', () => {
  it('converges to the exact discrete solution of a random point-set system', () => {
    const mesh = randomDelaunayMesh(700, 20260404);
    const { A, f, truth } = poissonSystem(mesh, (x, y) => x * (1 - x) * y * (1 - y));
    const mg = buildAlgebraicMultigrid(A);
    const result = conjugateGradient(A, f, {
      tol: 1e-12,
      maxIter: 20000,
      precondApply: (r) => mg.apply(r),
    });

    expect(result.converged).toBe(true);
    expect(result.residual).toBeLessThan(1e-10);
    expect(maxAbsError(result.solution, truth)).toBeLessThan(1e-8);
    expectShrinkingHierarchy(mg);
  });
});

describe('fem AMG: preconditioner symmetry', () => {
  it('applies a Euclidean-symmetric positive-definite operator', () => {
    const mesh = rectStructuredMesh(1, 1, 12, 12);
    const { A, f } = poissonSystem(mesh, (x, y) => x * (1 - x) * y * (1 - y));
    expect(f.length).toBeGreaterThan(0);
    const mg = buildAlgebraicMultigrid(A);
    const rand = deterministicRandom(31415926);
    const r = new Float64Array(A.rows);
    const s = new Float64Array(A.rows);
    for (let i = 0; i < A.rows; i += 1) {
      r[i] = rand() - 0.5;
      s[i] = rand() - 0.5;
    }

    const zr = mg.apply(r);
    const zs = mg.apply(s);
    const lhs = dot(r, zs);
    const rhs = dot(s, zr);
    const scale = Math.max(Math.abs(lhs), Math.abs(rhs));
    expect(scale).toBeGreaterThan(0);
    expect(Math.abs(lhs - rhs) / scale).toBeLessThan(1e-9);
    expect(dot(r, zr)).toBeGreaterThan(0);
    expect(dot(s, zs)).toBeGreaterThan(0);
  });
});

describe('fem AMG: grid-independent convergence', () => {
  it('keeps PCG iteration counts far below plain CG across three sizes', () => {
    // 22², 45² and 90² nodes -> 484 / 2025 / 8100 dofs (about 500/2000/8000).
    const gridSizes = [21, 44, 89];
    const iterationCounts: number[] = [];
    for (const nx of gridSizes) {
      const mesh = rectStructuredMesh(1, 1, nx, nx);
      // The lowest sine mode is an exact eigenvector of this uniform
      // triangulation, so plain CG would converge in one iteration. Use a
      // polynomial field that vanishes on the boundary but is not an
      // eigenvector of the stiffness operator.
      const { A, f } = poissonSystem(mesh, (x, y) =>
        x * (1 - x) * y * (1 - y) * (1 + x + 2 * y),
      );
      const plain = conjugateGradient(A, f, { tol: 1e-10, maxIter: 20000 });
      const mg = buildAlgebraicMultigrid(A);
      const preconditioned = conjugateGradient(A, f, {
        tol: 1e-10,
        maxIter: 20000,
        precondApply: (r) => mg.apply(r),
      });

      expect(plain.converged).toBe(true);
      expect(preconditioned.converged).toBe(true);
      expect(preconditioned.iterations * 4).toBeLessThan(plain.iterations);
      iterationCounts.push(preconditioned.iterations);
      console.log(
        `grid ${nx}x${nx}: dofs=${A.rows} levels=${mg.levels} ` +
          `plainCG=${plain.iterations} AMG-PCG=${preconditioned.iterations}`,
      );
    }

    const smallest = iterationCounts[0]!;
    const largest = iterationCounts[iterationCounts.length - 1]!;
    expect(largest / smallest).toBeLessThanOrEqual(1.8);
    expect(largest).toBeLessThan(40);
  });
});
