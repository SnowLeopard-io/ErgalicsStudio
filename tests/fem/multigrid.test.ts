// Geometric multigrid preconditioner: correctness of the hierarchy and
// iteration-count reduction against plain CG on a Poisson problem.
//
// NOTE: the preconditioner interpolates in the HIERARCHY's node ordering, so
// the system matrix must be assembled on `mg.finest` (the red-refinement of
// the coarse mesh), not on an independently generated mesh of the same size.

import { describe, expect, it } from 'vitest';
import {
  rectStructuredMesh,
  CsrBuilder,
  CsrMatrix,
  p1Basis,
  applyDirichlet,
  selectEdgeNodes,
  conjugateGradient,
  buildGeometricMultigrid,
} from '../../packages/sci-kernels/src/fem';
import { nodeCount } from '../../packages/sci-kernels/src/fem/mesh/types';

/** P1 Laplace stiffness assembly on a planar triangle mesh. */
function assembleLaplace(mesh: ReturnType<typeof rectStructuredMesh>): CsrMatrix {
  const n = nodeCount(mesh);
  const builder = new CsrBuilder(n, n);
  for (const el of mesh.elements) {
    const basis = p1Basis(
      mesh.nodes[el.a * 2]!, mesh.nodes[el.a * 2 + 1]!,
      mesh.nodes[el.b * 2]!, mesh.nodes[el.b * 2 + 1]!,
      mesh.nodes[el.c * 2]!, mesh.nodes[el.c * 2 + 1]!,
    );
    const ke: number[][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const nodes = [el.a, el.b, el.c];
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        ke[i]![j] = basis.area * (basis.grad[i * 2]! * basis.grad[j * 2]! + basis.grad[i * 2 + 1]! * basis.grad[j * 2 + 1]!);
      }
    }
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) builder.add(nodes[i]!, nodes[j]!, ke[i]![j]!);
    }
  }
  return builder.toCsr();
}

/** Poisson matrix with u = 0 on the whole boundary (tags 1..4). */
function assemblePoisson(mesh: ReturnType<typeof rectStructuredMesh>): CsrMatrix {
  const A = assembleLaplace(mesh);
  const f = new Float64Array(A.rows).fill(1);
  const bnd = selectEdgeNodes(mesh, [1, 2, 3, 4]);
  const dofValues = bnd.map((node) => ({ dof: node, value: 0 }));
  const A2: CsrMatrix = {
    rows: A.rows, cols: A.cols,
    rowPtr: A.rowPtr, colIdx: A.colIdx, values: Float64Array.from(A.values),
  };
  applyDirichlet(A2, f, dofValues);
  return A2;
}

describe('geometric multigrid', () => {
  it('builds the expected hierarchy shape', () => {
    // Coarse 2×2 cells + 3 red refinements → finest 16×16 cells.
    const mesh = rectStructuredMesh(1, 1, 2, 2);
    const mg = buildGeometricMultigrid(mesh, assemblePoisson, { levels: 4 });
    expect(mg.levels).toBe(4);
    expect(mg.finestNodes).toBe(16 * 16 + 16 + 16 + 1);
    expect(mg.coarsestNodes).toBe(2 * 2 + 2 + 2 + 1);
    expect(mg.dofPerNode).toBe(1);
  });

  it('the V-cycle preconditioner is symmetric in the Euclidean inner product', () => {
    const mesh = rectStructuredMesh(1, 1, 2, 2);
    const mg = buildGeometricMultigrid(mesh, assemblePoisson, { levels: 3 });
    const n = nodeCount(mg.finest);
    // Sampled symmetry check: ⟨M⁻¹·e_i, e_j⟩ = ⟨e_i, M⁻¹·e_j⟩.
    let seed = 12345;
    const rand = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let t = 0; t < 8; t += 1) {
      const i = Math.floor(rand() * n);
      const j = Math.floor(rand() * n);
      const ei = new Float64Array(n);
      const ej = new Float64Array(n);
      ei[i] = 1;
      ej[j] = 1;
      const zi = mg.apply(ei);
      const zj = mg.apply(ej);
      let a = 0;
      let b = 0;
      for (let k = 0; k < n; k += 1) {
        a += zi[k]! * ej[k]!;
        b += ei[k]! * zj[k]!;
      }
      expect(Math.abs(a - b)).toBeLessThan(1e-10);
    }
  });

  it('PCG with multigrid converges and matches a reference solution', () => {
    const coarse = rectStructuredMesh(1, 1, 3, 3); // → finest 24×24 cells
    const mg = buildGeometricMultigrid(coarse, assemblePoisson, { levels: 4 });
    const A = assemblePoisson(mg.finest);
    const f = new Float64Array(A.rows).fill(1);
    const reference = conjugateGradient(A, f, { tol: 1e-12, maxIter: 20000 });
    expect(reference.converged).toBe(true);
    const result = conjugateGradient(A, f, { tol: 1e-12, maxIter: 20000, precondApply: (r) => mg.apply(r) });
    expect(result.converged).toBe(true);
    let err = 0;
    for (let i = 0; i < f.length; i += 1) {
      err = Math.max(err, Math.abs(result.solution[i]! - reference.solution[i]!));
    }
    expect(err).toBeLessThan(1e-8);
  });

  it('cuts CG iterations dramatically versus plain CG', () => {
    // Matrix MUST come from the hierarchy's own finest mesh (ordering contract).
    const coarse = rectStructuredMesh(1, 1, 4, 4);
    const mg = buildGeometricMultigrid(coarse, assemblePoisson, { levels: 4 });
    const A = assemblePoisson(mg.finest);
    const f = new Float64Array(A.rows).fill(1);
    const plain = conjugateGradient(A, f, { tol: 1e-10, maxIter: 20000 });
    const mgResult = conjugateGradient(A, f, { tol: 1e-10, maxIter: 20000, precondApply: (r) => mg.apply(r) });
    expect(plain.converged).toBe(true);
    expect(mgResult.converged).toBe(true);
    expect(mgResult.iterations).toBeLessThan(plain.iterations / 3);
  });

  it('works with the damped Jacobi smoother too', () => {
    const coarse = rectStructuredMesh(1, 1, 3, 3);
    const mg = buildGeometricMultigrid(coarse, assemblePoisson, { levels: 4, smoother: 'jacobi' });
    const A = assemblePoisson(mg.finest);
    const f = new Float64Array(A.rows).fill(1);
    const result = conjugateGradient(A, f, { tol: 1e-10, maxIter: 20000, precondApply: (r) => mg.apply(r) });
    expect(result.converged).toBe(true);
    expect(result.iterations).toBeLessThan(80);
  });

  it('tolerates a single-level hierarchy (pure direct coarse solve)', () => {
    const mesh = rectStructuredMesh(1, 1, 4, 4);
    const A = assemblePoisson(mesh);
    const f = new Float64Array(A.rows).fill(1);
    const mg = buildGeometricMultigrid(mesh, assemblePoisson, { levels: 1 });
    const result = conjugateGradient(A, f, { tol: 1e-10, precondApply: (r) => mg.apply(r) });
    expect(result.converged).toBe(true);
    expect(result.iterations).toBeLessThanOrEqual(1);
  });
});
