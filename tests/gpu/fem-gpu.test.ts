// GPU FEM layer: CPU-fallback solver correctness, COO→CSR reduction, CSR
// slot mapping, and WGSL kernel contract sanity (no GPU device in Node).

import { describe, expect, it } from 'vitest';
import {
  rectStructuredMesh,
  applyDirichlet,
  selectEdgeNodes,
  conjugateGradient,
} from '../../packages/sci-kernels/src/fem';
import {
  cooReduceToCsr,
  createFemGpuSolver,
  femP1AssemblyWGSL,
  spmvWGSL,
  dotReduceWGSL,
  vectorKernelsWGSL,
  type CooEntry,
} from '../../packages/sci-kernels/src/gpu/fem-gpu';
import { nodeCount } from '../../packages/sci-kernels/src/fem/mesh/types';

describe('COO → CSR reduction', () => {
  it('sums duplicate entries and builds a sorted CSR matrix', () => {
    const entries: CooEntry[] = [
      { row: 0, col: 1, value: 2 },
      { row: 1, col: 1, value: 4 },
      { row: 0, col: 1, value: 3 }, // duplicate → 5
      { row: 1, col: 0, value: -1 },
      { row: 0, col: 0, value: 10 },
    ];
    const A = cooReduceToCsr(entries, 2, 2);
    expect(A.rows).toBe(2);
    expect(Array.from(A.rowPtr)).toEqual([0, 2, 4]);
    expect(Array.from(A.colIdx)).toEqual([0, 1, 0, 1]);
    expect(Array.from(A.values)).toEqual([10, 5, -1, 4]);
  });

  it('drops entries cancelled to zero', () => {
    const A = cooReduceToCsr(
      [
        { row: 0, col: 0, value: 1 },
        { row: 0, col: 0, value: -1 },
        { row: 1, col: 1, value: 7 },
      ],
      2,
      2,
    );
    expect(A.rowPtr[1]).toBe(0);
    expect(A.rowPtr[2]).toBe(1);
    expect(A.values[0]).toBe(7);
  });

  it('rejects out-of-bounds entries', () => {
    expect(() => cooReduceToCsr([{ row: 5, col: 0, value: 1 }], 2, 2)).toThrow();
    expect(() => cooReduceToCsr([{ row: 0, col: -1, value: 1 }], 2, 2)).toThrow();
  });
});

describe('GPU FEM solver (CPU fallback backend)', () => {
  it('reports the CPU backend when WebGPU is unavailable', async () => {
    const mesh = rectStructuredMesh(1, 1, 4, 4);
    const solver = await createFemGpuSolver(mesh);
    // Node has no WebGPU; the factory must transparently fall back.
    expect(solver.backend).toBe('cpu');
    expect(solver.size).toBe(nodeCount(mesh));
  });

  it('solves an SPD system through the uniform interface', async () => {
    const mesh = rectStructuredMesh(1, 1, 8, 8);
    // Dirichlet-eliminated Poisson problem, same as the CPU reference.
    const n = nodeCount(mesh);
    const bnd = selectEdgeNodes(mesh, [1, 2, 3, 4]);
    // Build the Laplacian via COO entries on a unit grid.
    const entries: CooEntry[] = [];
    const nodes = mesh.nodes;
    for (const el of mesh.elements) {
      const ax = nodes[el.a * 2]!, ay = nodes[el.a * 2 + 1]!;
      const bx = nodes[el.b * 2]!, by = nodes[el.b * 2 + 1]!;
      const cx = nodes[el.c * 2]!, cy = nodes[el.c * 2 + 1]!;
      const area = Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
      const gx = [(by - cy) / (2 * area), (cy - ay) / (2 * area), (ay - by) / (2 * area)];
      const gy = [(cx - bx) / (2 * area), (ax - cx) / (2 * area), (bx - ax) / (2 * area)];
      const ids = [el.a, el.b, el.c];
      for (let i = 0; i < 3; i += 1) {
        for (let j = 0; j < 3; j += 1) {
          entries.push({ row: ids[i]!, col: ids[j]!, value: area * (gx[i]! * gx[j]! + gy[i]! * gy[j]!) });
        }
      }
    }
    const A0 = cooReduceToCsr(entries, n, n);
    const f = new Float64Array(n).fill(1);
    const dofValues = bnd.map((node) => ({ dof: node, value: 0 }));
    const A: typeof A0 = {
      rows: A0.rows, cols: A0.cols,
      rowPtr: A0.rowPtr, colIdx: A0.colIdx, values: Float64Array.from(A0.values),
    };
    applyDirichlet(A, f, dofValues);

    const solver = await createFemGpuSolver(mesh, { assemble: () => A });
    const result = await solver.solve(f, { tol: 1e-12, maxIter: 20000 });
    const reference = conjugateGradient(A, f, { tol: 1e-12, maxIter: 20000 });
    expect(result.converged).toBe(true);
    let err = 0;
    for (let i = 0; i < n; i += 1) err = Math.max(err, Math.abs(result.solution[i]! - reference.solution[i]!));
    expect(err).toBeLessThan(1e-9);
    solver.dispose();
  });
});

describe('WGSL kernel contracts', () => {
  it('assembly kernel declares the documented bind group and COO layout', () => {
    const code = femP1AssemblyWGSL();
    expect(code).toContain('@binding(2) var<storage, read_write> coo: array<f32>');
    expect(code).toContain('@compute @workgroup_size(64)');
    // 9 triplets × 3 fields per element.
    expect(code).toContain('27u * e');
  });

  it('spmv kernel reads the full CSR tuple', () => {
    const code = spmvWGSL();
    for (const binding of ['values', 'colIdx', 'rowPtr', 'x', 'y']) {
      expect(code).toContain(binding);
    }
    expect(code).toContain('rowPtr[row + 1u]');
  });

  it('dot kernel uses a workgroup shared-memory reduction', () => {
    const code = dotReduceWGSL();
    expect(code).toContain('var<workgroup> shared');
    expect(code).toContain('workgroupBarrier()');
    expect(code).toContain('partials[wid.x]');
  });

  it('vector kernels expose the three entry points', () => {
    const code = vectorKernelsWGSL();
    expect(code).toContain('fn axpy(');
    expect(code).toContain('fn xpay(');
    expect(code).toContain('fn copy(');
  });
});
