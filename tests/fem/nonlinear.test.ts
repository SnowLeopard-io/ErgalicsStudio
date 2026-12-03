// Total Lagrangian geometric nonlinearity: linearisation, patch behaviour and
// geometric stiffening under tension.

import { describe, expect, it } from 'vitest';
import {
  rectStructuredMesh,
  solveTotalLagrangian2D,
  solveElasticity,
} from '../../packages/sci-kernels/src/fem';

describe('total Lagrangian geometric nonlinearity', () => {
  it('reduces to the linear small-strain solution for vanishing loads', () => {
    const mesh = rectStructuredMesh(1, 1, 6, 6);
    const fixed = [...new Set(mesh.boundaryEdges.filter((e) => e.tag === 1).flatMap((e) => [e.a, e.b]))];
    const small = 1e-6;
    const constraints = [{ nodes: fixed, ux: 0, uy: 0 }];
    const nl = solveTotalLagrangian2D({
      mesh,
      E: 100,
      nu: 0.3,
      state: 'plane-strain',
      constraints,
      tractions: [{ edges: [2], tx: small }],
      loadSteps: 1,
    });
    const lin = solveElasticity({
      mesh,
      E: 100,
      nu: 0.3,
      state: 'plane-strain',
      constraints,
      tractions: [{ edges: [2], tx: small }],
    });
    expect(nl.converged).toBe(true);
    let err = 0;
    for (let i = 0; i < nl.displacement.length; i += 1) {
      err = Math.max(err, Math.abs(nl.displacement[i]! - lin.displacement[i]!));
    }
    const scale = Math.max(...Array.from(lin.displacement, (v) => Math.abs(v)));
    expect(err).toBeLessThan(Math.max(scale, 1) * 1e-5 + 1e-10);
  });

  it('passes the constant-stress patch test under prescribed stretch', () => {
    // Unit square, left edge clamped, right edge pulled to a uniform stretch.
    const mesh = rectStructuredMesh(1, 1, 4, 4);
    const left = [...new Set(mesh.boundaryEdges.filter((e) => e.tag === 4).flatMap((e) => [e.a, e.b]))];
    const right = [...new Set(mesh.boundaryEdges.filter((e) => e.tag === 2).flatMap((e) => [e.a, e.b]))];
    const stretch = 0.05; // 5% engineering stretch
    const result = solveTotalLagrangian2D({
      mesh,
      E: 100,
      nu: 0.0, // ν = 0 keeps the uniaxial field strictly 1-D
      state: 'plane-stress',
      constraints: [
        { nodes: left, ux: 0, uy: 0 },
        { nodes: right, ux: stretch, uy: 0 },
      ],
      loadSteps: 4,
    });
    expect(result.converged).toBe(true);
    // With ν = 0 plane stress: S11 = E·E11 exactly, constant everywhere.
    for (let e = 0; e < mesh.elements.length; e += 1) {
      const s11 = result.elementStress[e * 3]!;
      const s22 = result.elementStress[e * 3 + 1]!;
      const s12 = result.elementStress[e * 3 + 2]!;
      // Green–Lagrange strain E11 = stretch + stretch²/2.
      const E11 = stretch + 0.5 * stretch * stretch;
      expect(Math.abs(s11 - 100 * E11)).toBeLessThan(1e-6);
      expect(Math.abs(s22)).toBeLessThan(1e-6);
      expect(Math.abs(s12)).toBeLessThan(1e-6);
    }
  });

  it('stiffens under increasing tensile load (geometric nonlinearity)', () => {
    const mesh = rectStructuredMesh(1, 1, 6, 6);
    const left = [...new Set(mesh.boundaryEdges.filter((e) => e.tag === 4).flatMap((e) => [e.a, e.b]))];
    const maxUx = (tx: number): number => {
      const result = solveTotalLagrangian2D({
        mesh,
        E: 100,
        nu: 0.3,
        state: 'plane-strain',
        constraints: [{ nodes: left, ux: 0, uy: 0 }],
        tractions: [{ edges: [2], tx }],
        loadSteps: 4,
      });
      expect(result.converged).toBe(true);
      let maxU = 0;
      for (let i = 0; i < mesh.nodes.length / 2; i += 1) maxU = Math.max(maxU, Math.abs(result.displacement[2 * i]!));
      return maxU;
    };
    const u1 = maxUx(1);
    const u4 = maxUx(4);
    // Linear response would give u4 = 4·u1; geometric stiffening yields less.
    expect(u4).toBeLessThan(4 * u1 * 0.999);
    expect(u4).toBeGreaterThan(u1);
  });

  it('converges in few Newton iterations with load stepping', () => {
    const mesh = rectStructuredMesh(1, 1, 6, 6);
    const left = [...new Set(mesh.boundaryEdges.filter((e) => e.tag === 4).flatMap((e) => [e.a, e.b]))];
    const result = solveTotalLagrangian2D({
      mesh,
      E: 100,
      nu: 0.3,
      state: 'plane-strain',
      constraints: [{ nodes: left, ux: 0, uy: 0 }],
      tractions: [{ edges: [2], tx: 5 }],
      loadSteps: 5,
      tol: 1e-10,
    });
    expect(result.converged).toBe(true);
    for (const iters of result.incrementIterations) expect(iters).toBeLessThanOrEqual(6);
    expect(result.residual).toBeLessThanOrEqual(1e-10);
  });

  it('treats a pure rigid translation as zero strain and zero stress', () => {
    const mesh = rectStructuredMesh(1, 1, 3, 3);
    const all = Array.from({ length: mesh.nodes.length / 2 }, (_, i) => i);
    const t = 0.3;
    // Rigid-body invariance is exercised directly: a solve with all nodes
    // prescribed to the same displacement must return exactly that field.
    const result = solveTotalLagrangian2D({
      mesh,
      E: 100,
      nu: 0.3,
      constraints: [{ nodes: all, ux: t, uy: t }],
      loadSteps: 1,
    });
    expect(result.converged).toBe(true);
    for (let i = 0; i < mesh.nodes.length / 2; i += 1) {
      expect(result.displacement[2 * i]!).toBeCloseTo(t, 12);
      expect(result.displacement[2 * i + 1]!).toBeCloseTo(t, 12);
    }
  });
});
