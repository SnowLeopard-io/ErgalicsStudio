// ==========================================================================
// FEM core — 3-D Hex8 elasticity verification.
//
//   - Rigid-body modes carry zero strain energy (K·u ≈ 0 for translations and
//     infinitesimal rotations).
//   - Constant-strain patch test: prescribing the exact linear uniaxial-stress
//     field on all boundary nodes must reproduce it at the interior node and
//     recover σxx = E·ε with σyy = σzz = τ = 0.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { rectHexMesh, hexNodeCount, hexNodeX, hexNodeY, hexNodeZ, selectHexNodes } from '@ergalics/sci-kernels/fem/mesh/hex';
import { addHex8Stiffness, solveElasticity3D, vonMises3D } from '@ergalics/sci-kernels/fem/physics/elasticity3d';
import { CsrBuilder, csrMulVec } from '@ergalics/sci-kernels/fem/assemble/stiffness';

describe('fem 3-D elasticity: Hex8 rigid-body modes', () => {
  it('translations and rotations carry zero strain energy', () => {
    const mesh = rectHexMesh(1, 1, 1, 2, 2, 2);
    const n = hexNodeCount(mesh);
    const builder = new CsrBuilder(3 * n, 3 * n);
    addHex8Stiffness(mesh, 1, 0.3, builder);
    const K = builder.toCsr();

    const check = (u: Float64Array): number => {
      const out = new Float64Array(3 * n);
      csrMulVec(K, u, out);
      let m = 0;
      for (let i = 0; i < out.length; i += 1) m = Math.max(m, Math.abs(out[i]!));
      return m;
    };

    const tx = new Float64Array(3 * n);
    const ty = new Float64Array(3 * n);
    const tz = new Float64Array(3 * n);
    const rz = new Float64Array(3 * n);
    for (let i = 0; i < n; i += 1) {
      tx[3 * i] = 1;
      ty[3 * i + 1] = 1;
      tz[3 * i + 2] = 1;
      // Rotation about z: u = (−y, x, 0).
      rz[3 * i] = -hexNodeY(mesh, i);
      rz[3 * i + 1] = hexNodeX(mesh, i);
    }
    expect(check(tx)).toBeLessThan(1e-10);
    expect(check(ty)).toBeLessThan(1e-10);
    expect(check(tz)).toBeLessThan(1e-10);
    expect(check(rz)).toBeLessThan(1e-10);
  });
});

describe('fem 3-D elasticity: Hex8 constant-strain patch test', () => {
  it('reproduces a uniaxial-stress linear field exactly', () => {
    const nx = 2, ny = 2, nz = 2;
    const mesh = rectHexMesh(2, 1, 1, nx, ny, nz);
    const E = 200000;
    const nu = 0.3;
    const eps = 1e-3;
    const interior = 13; // nodeId(1,1,1) in the 3×3×3 grid
    expect(hexNodeX(mesh, interior)).toBeCloseTo(1, 12);
    expect(hexNodeY(mesh, interior)).toBeCloseTo(0.5, 12);
    expect(hexNodeZ(mesh, interior)).toBeCloseTo(0.5, 12);

    // All boundary nodes: x∈{0,2} or y∈{0,1} or z∈{0,1}.
    const boundary = selectHexNodes(
      mesh,
      (x, y, z) => Math.abs(x) < 1e-12 || Math.abs(x - 2) < 1e-12 ||
        Math.abs(y) < 1e-12 || Math.abs(y - 1) < 1e-12 ||
        Math.abs(z) < 1e-12 || Math.abs(z - 1) < 1e-12,
    );
    expect(boundary).not.toContain(interior);
    expect(boundary.length).toBe(hexNodeCount(mesh) - 1);

    const exact = (x: number, y: number, z: number): [number, number, number] => [
      eps * x,
      -nu * eps * y,
      -nu * eps * z,
    ];
    const constraints = boundary.map((node) => {
      const [ux, uy, uz] = exact(hexNodeX(mesh, node), hexNodeY(mesh, node), hexNodeZ(mesh, node));
      return { nodes: [node], ux, uy, uz };
    });

    const r = solveElasticity3D({ mesh, E, nu, constraints, cg: { tol: 1e-12, maxIter: 5000 } });
    expect(r.residual).toBeLessThan(1e-8);

    // Interior node reproduces the exact linear field.
    const [ux, uy, uz] = exact(hexNodeX(mesh, interior), hexNodeY(mesh, interior), hexNodeZ(mesh, interior));
    expect(r.displacement[3 * interior]!).toBeCloseTo(ux, 9);
    expect(r.displacement[3 * interior + 1]!).toBeCloseTo(uy, 9);
    expect(r.displacement[3 * interior + 2]!).toBeCloseTo(uz, 9);

    // Every element sees the uniform uniaxial stress σxx = E·ε.
    const sigma = E * eps;
    for (let e = 0; e < mesh.elements.length; e += 1) {
      expect(r.elementStrain[e * 6]!).toBeCloseTo(eps, 9);
      expect(r.elementStrain[e * 6 + 1]!).toBeCloseTo(-nu * eps, 9);
      expect(r.elementStrain[e * 6 + 2]!).toBeCloseTo(-nu * eps, 9);
      expect(r.elementStress[e * 6]!).toBeCloseTo(sigma, 3);
      expect(Math.abs(r.elementStress[e * 6 + 1]!)).toBeLessThan(1e-3);
      expect(Math.abs(r.elementStress[e * 6 + 2]!)).toBeLessThan(1e-3);
      expect(Math.abs(r.elementStress[e * 6 + 3]!)).toBeLessThan(1e-3);
      // von Mises equals the axial stress for a uniaxial state.
      expect(vonMises3D(r.elementStress, e * 6)).toBeCloseTo(sigma, 2);
    }
  });
});
