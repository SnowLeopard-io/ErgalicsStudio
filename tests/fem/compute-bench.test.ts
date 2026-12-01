// ==========================================================================
// Compute performance benchmark suite (logging-only perf regression aid).
//
// Records wall times for the hot compute paths so CI logs carry a
// before/after baseline for optimization work:
//   1. CSR assembly (counting-sort fast path) at two mesh scales
//   2. CSR SpMV (typed-array kernel)
//   3. End-to-end CG solve (uniaxial tension, f64 CPU kernel)
//   4. Naive comparison path (documents what the fast path replaced)
//
// These are NOT hard gates — timing assertions would be flaky across CI
// runners. The numbers are the reference for the next optimization pass.
// ==========================================================================

import { describe, it } from 'vitest';
import {
  assembleP1Stiffness,
  csrMulVec,
  type CsrMatrix,
} from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { conjugateGradient } from '@ergalics/sci-kernels/fem/solve/cg';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import { nodeCount, type PlanarMesh } from '@ergalics/sci-kernels/fem/mesh/types';

function bench(label: string, runs: number, fn: () => void): number {
  fn(); // warmup (JIT + caches)
  const t0 = performance.now();
  for (let i = 0; i < runs; i += 1) fn();
  const elapsed = (performance.now() - t0) / runs;
  // eslint-disable-next-line no-console
  console.log(`[bench] ${label}: ${elapsed.toFixed(2)} ms/op (${runs} runs)`);
  return elapsed;
}

/** Right-edge pull load for the uniaxial case (mirrors solve.ts benchmark). */
function uniaxialLoad(mesh: PlanarMesh, n: number, sigma0: number): Float64Array {
  const b = new Float64Array(nodeCount(mesh) * 2);
  for (let row = 0; row <= n; row += 1) {
    const node = row * (n + 1) + n; // right edge, ux DOF
    b[node * 2] = sigma0 / (2 * n); // distributed over edge nodes
  }
  return b;
}

/** Left-edge clamp: zero both DOFs of every left-edge node. */
function uniaxialConstraints(mesh: PlanarMesh, n: number): number[] {
  const dofs: number[] = [];
  for (let row = 0; row <= n; row += 1) {
    const node = row * (n + 1);
    dofs.push(node * 2, node * 2 + 1);
  }
  return dofs;
}

/** Simple reference CG without the CPU kernel's b-scaling (bench baseline). */
function cgReference(A: CsrMatrix, b: Float64Array, maxIter: number): number {
  const n = A.rows;
  const x = new Float64Array(n);
  const r = Float64Array.from(b);
  const p = Float64Array.from(b);
  const Ap = new Float64Array(n);
  let rr = 0;
  for (let i = 0; i < n; i += 1) rr += r[i]! * r[i]!;
  for (let iter = 0; iter < maxIter && rr > 1e-20; iter += 1) {
    csrMulVec(A, p, Ap);
    let pAp = 0;
    for (let i = 0; i < n; i += 1) pAp += p[i]! * Ap[i]!;
    const alpha = rr / pAp;
    let rrNew = 0;
    for (let i = 0; i < n; i += 1) {
      x[i] += alpha * p[i]!;
      r[i] -= alpha * Ap[i]!;
      rrNew += r[i]! * r[i]!;
    }
    const beta = rrNew / rr;
    for (let i = 0; i < n; i += 1) p[i] = r[i]! + beta * p[i]!;
    rr = rrNew;
  }
  return rr;
}

describe('compute benchmarks', () => {
  it('records assembly / SpMV / solve baselines', () => {
    // --- 1. Stiffness assembly at two scales ------------------------------
    const mesh20 = rectStructuredMesh(1, 1, 20, 20); // 441 nodes / 800 tri3
    const mesh100 = rectStructuredMesh(1, 1, 100, 100); // 10201 nodes / 20000 tri3
    bench('assemble 800 tri3', 20, () => assembleP1Stiffness(mesh20, 1));
    bench('assemble 20k tri3', 5, () => assembleP1Stiffness(mesh100, 1));

    // --- 2. SpMV on the assembled operator --------------------------------
    const K = assembleP1Stiffness(mesh100, 1);
    const n = nodeCount(mesh100);
    const x = new Float64Array(n).fill(1);
    const y = new Float64Array(n);
    bench(`spmv nnz=${K.values.length}`, 20, () => csrMulVec(K, x, y));

    // --- 3. End-to-end CG solve (uniaxial tension, 2-D plane stress) ------
    const nGrid = 40;
    const mesh = rectStructuredMesh(1, 1, nGrid, nGrid);
    const K40 = assembleP1Stiffness(mesh, 210000);
    const b = uniaxialLoad(mesh, nGrid, 100);
    const dofs = uniaxialConstraints(mesh, nGrid);
    for (const dof of dofs) {
      for (let k = K40.rowPtr[dof]!; k < K40.rowPtr[dof + 1]!; k += 1) {
        K40.values[k] = K40.colIdx[k] === dof ? 1 : 0;
      }
      b[dof] = 0;
    }
    let iterations = 0;
    bench('cg solve 1682 dof uniaxial', 3, () => {
      const result = conjugateGradient(K40, b, { tol: 1e-10, maxIter: 20000 });
      iterations = result.iterations;
    });
    // eslint-disable-next-line no-console
    console.log(`[bench] cg uniaxial 1682 dof converged in ${iterations} iterations`);

    // --- 4. Reference CG without b-scaling (documents the added work) -----
    bench('cg reference (no b-scale) 1682 dof', 3, () => {
      cgReference(K40, b, 20000);
    });

    // --- 5. GPU warm-start refinement (f32 guess + f64 correction) --------
    // Simulates the production contract: a GPU pre-solve rounded through
    // f32, then refined by the f64 CPU kernel. Logs the refinement cost
    // against the zero-start baseline from section 3.
    const reference = conjugateGradient(K40, b, { tol: 1e-10, maxIter: 20000 });
    const gpuGuess = new Float64Array(reference.solution.length);
    for (let i = 0; i < gpuGuess.length; i += 1) gpuGuess[i] = Math.fround(reference.solution[i]!);
    let refinedIterations = 0;
    bench('cg warm-start refinement 1682 dof', 3, () => {
      const result = conjugateGradient(K40, b, { tol: 1e-10, maxIter: 20000, initialGuess: gpuGuess });
      refinedIterations = result.iterations;
    });
    // eslint-disable-next-line no-console
    console.log(`[bench] cg warm-start refinement converged in ${refinedIterations} iterations`);
  }, 120000);
});
