// ==========================================================================
// FEM core — P2 (6-node quadratic triangle) verification.
//
//   - quadrature + partition of unity;
//   - quadratic reproduction: −Δu = −4 with u = x²+y² solved exactly;
//   - convergence: P2 beats P1 on the same base mesh and refinement shows
//     the expected superconvergent error drop for u = sin(πx)sin(πy);
//   - mass/source consistency: M·1 equals the load vector of f = 1;
//   - elasticity: linear displacement fields reproduced exactly, with the
//     uniaxial traction stress recovered to machine precision.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import { toP2Mesh, p2NodeCount, p2NodesOnBoundary, P2Mesh } from '@ergalics/sci-kernels/fem/mesh/p2';
import { nodeCount, nodeX, nodeY } from '@ergalics/sci-kernels/fem/mesh/types';
import {
  p2ShapeAt,
  assembleP2Stiffness,
  assembleP2Mass,
  assembleP2Source,
  assembleP2Elasticity,
  assembleP2EdgeLoad,
  p2L2Error,
  p2MeshArea,
} from '@ergalics/sci-kernels/fem/assemble/p2';
import { assembleP1Stiffness } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { assembleSourceVector } from '@ergalics/sci-kernels/fem/assemble/load';
import { applyDirichlet, DofValue } from '@ergalics/sci-kernels/fem/bc/dirichlet';
import { solveStationarySystem } from '@ergalics/sci-kernels/fem/solve/stationary';
import { l2Error } from '@ergalics/sci-kernels/fem/post/stress';
import { csrMulVec } from '@ergalics/sci-kernels/fem/assemble/stiffness';

function dirichletAll(mesh: P2Mesh, value: (x: number, y: number) => number): DofValue[] {
  const nodes = p2NodesOnBoundary(mesh, 'all');
  const nodesArr = mesh.nodes;
  return nodes.map((n) => ({ dof: n, value: value(nodesArr[n * 2]!, nodesArr[n * 2 + 1]!) }));
}

describe('fem p2: basis + quadrature', () => {
  it('partition of unity and gradient consistency at random points', () => {
    const mesh = rectStructuredMesh(2, 1, 3, 2);
    const p2 = toP2Mesh(mesh);
    const el = p2.elements[4]!;
    const [x0, y0, x1, y1, x2, y2] = [
      p2.nodes[el.a * 2]!, p2.nodes[el.a * 2 + 1]!,
      p2.nodes[el.b * 2]!, p2.nodes[el.b * 2 + 1]!,
      p2.nodes[el.c * 2]!, p2.nodes[el.c * 2 + 1]!,
    ];
    // Barycentric spot checks (inside the triangle).
    for (const [xi, eta] of [[0.2, 0.3], [0.5, 0.1], [1 / 3, 1 / 3], [0.05, 0.9]] as const) {
      const px = x0 + xi * (x1 - x0) + eta * (x2 - x0);
      const py = y0 + xi * (y1 - y0) + eta * (y2 - y0);
      const s = p2ShapeAt(x0, y0, x1, y1, x2, y2, px, py);
      let sum = 0;
      for (let i = 0; i < 6; i += 1) sum += s.n[i]!;
      expect(sum).toBeCloseTo(1, 12);
      // Gradient of the linear field x: ∂x/∂x = 1, ∂x/∂y = 0.
      let dx = 0;
      let dy = 0;
      for (let i = 0; i < 6; i += 1) {
        dx += s.gx[i]! * p2.nodes[([el.a, el.b, el.c, el.ab, el.bc, el.ca] as const)[i]! * 2]!;
        dy += s.gy[i]! * p2.nodes[([el.a, el.b, el.c, el.ab, el.bc, el.ca] as const)[i]! * 2]!;
      }
      expect(dx).toBeCloseTo(1, 10);
      expect(dy).toBeCloseTo(0, 10);
    }
  });

  it('area via degree-4 rule matches the rectangle exactly', () => {
    const p2 = toP2Mesh(rectStructuredMesh(2.5, 1.75, 4, 3));
    expect(p2MeshArea(p2)).toBeCloseTo(2.5 * 1.75, 12);
  });
});

describe('fem p2: poisson', () => {
  it('reproduces the quadratic field u = x²+y² exactly', () => {
    const p2 = toP2Mesh(rectStructuredMesh(2, 1.5, 4, 3));
    const K = assembleP2Stiffness(p2, 1);
    const f = assembleP2Source(p2, () => -4);
    const bc = dirichletAll(p2, (x, y) => x * x + y * y);
    applyDirichlet(K, f, bc);
    const u = solveStationarySystem(K, f, { tol: 1e-13, maxIter: 20000 }).solution;
    const err = p2L2Error(p2, u, (x, y) => x * x + y * y);
    expect(err).toBeLessThan(1e-9);
  });

  it('P2 dominates P1 for a smooth field and converges superlinearly', () => {
    const exact = (x: number, y: number) => Math.sin(Math.PI * x) * Math.sin(Math.PI * y);
    const rhs = (x: number, y: number) =>
      2 * Math.PI * Math.PI * Math.sin(Math.PI * x) * Math.sin(Math.PI * y);

    const base = rectStructuredMesh(1, 1, 6, 6);
    const p2 = toP2Mesh(base);

    // P1 reference on the same base mesh.
    const K1 = assembleP1Stiffness(base, 1);
    const f1 = assembleSourceVector(base, rhs);
    const bc1: DofValue[] = [];
    for (let i = 0; i < nodeCount(base); i += 1) {
      if (isBoundary(base, i)) bc1.push({ dof: i, value: 0 });
    }
    applyDirichlet(K1, f1, bc1);
    const u1 = solveStationarySystem(K1, f1, { tol: 1e-12, maxIter: 20000 }).solution;
    const err1 = l2Error(base, u1, exact);

    // P2 on the same base mesh (zero Dirichlet includes edge mids).
    const K2 = assembleP2Stiffness(p2, 1);
    const f2 = assembleP2Source(p2, rhs);
    const bc2 = dirichletAll(p2, () => 0);
    applyDirichlet(K2, f2, bc2);
    const u2 = solveStationarySystem(K2, f2, { tol: 1e-13, maxIter: 40000 }).solution;
    const err2 = p2L2Error(p2, u2, exact);

    expect(err2).toBeLessThan(err1 / 10);

    // Refined base mesh: h → h/2 ⇒ error drops by ≈8 (O(h³)).
    const fine = toP2Mesh(rectStructuredMesh(1, 1, 12, 12));
    const Kf = assembleP2Stiffness(fine, 1);
    const ff = assembleP2Source(fine, rhs);
    applyDirichlet(Kf, ff, dirichletAll(fine, () => 0));
    const uf = solveStationarySystem(Kf, ff, { tol: 1e-13, maxIter: 80000 }).solution;
    const errFine = p2L2Error(fine, uf, exact);
    expect(errFine / err2).toBeLessThan(1 / 4);
  });

  it('consistent mass applied to ones matches the constant source vector', () => {
    const p2 = toP2Mesh(rectStructuredMesh(2, 1, 5, 4));
    const M = assembleP2Mass(p2, 1);
    const ones = new Float64Array(p2NodeCount(p2)).fill(1);
    const mOnes = new Float64Array(p2NodeCount(p2));
    csrMulVec(M, ones, mOnes);
    const srcOnes = assembleP2Source(p2, () => 1);
    let maxDiff = 0;
    for (let i = 0; i < mOnes.length; i += 1) {
      maxDiff = Math.max(maxDiff, Math.abs(mOnes[i]! - srcOnes[i]!));
    }
    expect(maxDiff).toBeLessThan(1e-13);
  });
});

describe('fem p2: elasticity', () => {
  it('reproduces the linear uniaxial field exactly with the right stress', () => {
    const W = 2;
    const H = 1;
    const base = rectStructuredMesh(W, H, 4, 2);
    const p2 = toP2Mesh(base);
    const E = 200000;
    const nu = 0.3;
    const t = 100;

    const K = assembleP2Elasticity(p2, E, nu, 'plane-strain');
    // Traction on the right edge (tag 2), quadratic consistent load.
    const rightEdges = base.boundaryEdges.filter((e) => e.tag === 2);
    const f = assembleP2EdgeLoad(p2, rightEdges, t, 0);
    // Clamp the left edge (ux = 0) plus one node against sliding.
    const leftNodes = p2NodesOnBoundary(p2, [4]);
    const leftDofs = leftNodes.map((n) => ({ dof: 2 * n, value: 0 }));
    const anchor = p2NodesOnBoundary(p2, [1])[0]!;
    applyDirichlet(K, f, [...leftDofs, { dof: 2 * anchor + 1, value: 0 }]);
    const u = solveStationarySystem(K, f, { tol: 1e-12, maxIter: 50000 }).solution;

    // Linear field: every mid-edge node is the average of its vertices.
    for (const el of p2.elements) {
      for (const [mid, p, q] of [
        [el.ab, el.a, el.b],
        [el.bc, el.b, el.c],
        [el.ca, el.c, el.a],
      ] as const) {
        for (const comp of [0, 1]) {
          const linear = 0.5 * (u[2 * p + comp]! + u[2 * q + comp]!);
          expect(Math.abs(u[2 * mid + comp]! - linear)).toBeLessThan(1e-8);
        }
      }
    }

    // Stress recovery at an element centroid: σxx = traction.
    const el = p2.elements[3]!;
    const [x0, y0, x1, y1, x2, y2] = [
      p2.nodes[el.a * 2]!, p2.nodes[el.a * 2 + 1]!,
      p2.nodes[el.b * 2]!, p2.nodes[el.b * 2 + 1]!,
      p2.nodes[el.c * 2]!, p2.nodes[el.c * 2 + 1]!,
    ];
    const cx = (x0 + x1 + x2) / 3;
    const cy = (y0 + y1 + y2) / 3;
    const s = p2ShapeAt(x0, y0, x1, y1, x2, y2, cx, cy);
    const order = [el.a, el.b, el.c, el.ab, el.bc, el.ca];
    let ex = 0;
    let ey = 0;
    let gxy = 0;
    for (let i = 0; i < 6; i += 1) {
      const ux = u[2 * order[i]!]!;
      const uy = u[2 * order[i]! + 1]!;
      ex += s.gx[i]! * ux;
      ey += s.gy[i]! * uy;
      gxy += s.gx[i]! * uy + s.gy[i]! * ux;
    }
    // Plane strain D: σ = D·ε with engineering shear.
    const f0 = E / ((1 + nu) * (1 - 2 * nu));
    const sxx = f0 * ((1 - nu) * ex + nu * ey);
    const syy = f0 * (nu * ex + (1 - nu) * ey);
    void gxy;
    expect(Math.abs(sxx - t) / t).toBeLessThan(1e-8);
    expect(Math.abs(syy) / t).toBeLessThan(1e-8);
  });
});

function isBoundary(mesh: ReturnType<typeof rectStructuredMesh>, node: number): boolean {
  const set = new Set<number>();
  for (const e of mesh.boundaryEdges) {
    set.add(e.a);
    set.add(e.b);
  }
  return set.has(node);
}
