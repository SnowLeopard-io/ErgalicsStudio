// ==========================================================================
// FEM core — 3-D surface / remote load verification (R1.3).
//
//   - Uniform internal pressure on a closed cube: the resultant force and the
//     resultant moment vanish (equilibrium), and the stress state is the
//     analytic hydrostatic one, σ = −p·I.
//   - Internal pressure on a thick cylinder: the Lamé solution is recovered
//     (σ_rr = −p at the bore, σ_rr → 0 at the outer surface, hoop stress
//     σ_θθ = A + B/r²).
//   - Cantilever loaded by a follower surface pressure: compared with the
//     Euler–Bernoulli beam solution and with the equivalent concentrated
//     force applied at the tip.
//   - Remote force: the resultant equals the applied force and the moment
//     about the reference point vanishes.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { HexMesh, hexNodeCount, rectHexMesh } from '@ergalics/sci-kernels/fem/mesh/hex';
import { CsrBuilder, CsrMatrix } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import {
  assembleFacePressureLoad3D,
  assembleFaceTraction3D,
  assembleGlobalTraction3D,
} from '@ergalics/sci-kernels/fem/assemble/faceLoad';
import { addPointMassToMatrix, assembleRemoteForce } from '@ergalics/sci-kernels/fem/assemble/remoteLoad';
import { addHex8Stiffness } from '@ergalics/sci-kernels/fem/physics/elasticity3d';
import { solveElasticity3DWithFaceLoads } from '@ergalics/sci-kernels/fem/physics/structural3dLoads';
import { NodeConstraint3D } from '@ergalics/sci-kernels/fem/physics/elasticity3d';

/** Resultant force of a nodal load vector. */
function resultantForce(mesh: HexMesh, load: Float64Array): [number, number, number] {
  let fx = 0, fy = 0, fz = 0;
  for (let i = 0; i < hexNodeCount(mesh); i += 1) {
    fx += load[3 * i]!;
    fy += load[3 * i + 1]!;
    fz += load[3 * i + 2]!;
  }
  return [fx, fy, fz];
}

/** Resultant moment of a nodal load vector about the origin. */
function resultantMoment(mesh: HexMesh, load: Float64Array): [number, number, number] {
  let mx = 0, my = 0, mz = 0;
  for (let i = 0; i < hexNodeCount(mesh); i += 1) {
    const x = mesh.nodes[i * 3]!;
    const y = mesh.nodes[i * 3 + 1]!;
    const z = mesh.nodes[i * 3 + 2]!;
    const fx = load[3 * i]!;
    const fy = load[3 * i + 1]!;
    const fz = load[3 * i + 2]!;
    mx += y * fz - z * fy;
    my += z * fx - x * fz;
    mz += x * fy - y * fx;
  }
  return [mx, my, mz];
}

/**
 * Minimal supports that suppress the six rigid-body modes without perturbing
 * the exact free-expansion state u = s(x). Three non-collinear nodes are
 * pinned at their exact free-expansion displacement, so the discrete solution
 * of a uniformly heated or uniformly pressurised body stays exact.
 */
function exactStateSupports(
  mesh: HexMesh,
  state: (x: number, y: number, z: number) => [number, number, number],
): NodeConstraint3D[] {
  const n = hexNodeCount(mesh);
  const picks: number[] = [];
  for (let i = 0; i < n && picks.length < 3; i += 1) {
    const x = mesh.nodes[i * 3]!, y = mesh.nodes[i * 3 + 1]!, z = mesh.nodes[i * 3 + 2]!;
    if (picks.length === 0) {
      picks.push(i);
      continue;
    }
    if (picks.length === 1) {
      const a = picks[0]!;
      const dx = x - mesh.nodes[a * 3]!, dy = y - mesh.nodes[a * 3 + 1]!, dz = z - mesh.nodes[a * 3 + 2]!;
      if (Math.hypot(dx, dy, dz) > 1e-12) picks.push(i);
      continue;
    }
    const a = picks[0]!, b = picks[1]!;
    const ux = mesh.nodes[b * 3]! - mesh.nodes[a * 3]!;
    const uy = mesh.nodes[b * 3 + 1]! - mesh.nodes[a * 3 + 1]!;
    const uz = mesh.nodes[b * 3 + 2]! - mesh.nodes[a * 3 + 2]!;
    const vx = x - mesh.nodes[a * 3]!, vy = y - mesh.nodes[a * 3 + 1]!, vz = z - mesh.nodes[a * 3 + 2]!;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    if (Math.hypot(cx, cy, cz) > 1e-12) picks.push(i);
  }
  expect(picks.length).toBe(3);
  return picks.map((node) => {
    const [ux, uy, uz] = state(
      mesh.nodes[node * 3]!,
      mesh.nodes[node * 3 + 1]!,
      mesh.nodes[node * 3 + 2]!,
    );
    return { nodes: [node], ux, uy, uz };
  });
}

/** Structured polar hexahedral mesh of an annular cylinder. */
function polarHexMesh(a: number, b: number, h: number, nR: number, nTheta: number, nZ: number): HexMesh {
  const coords: number[] = [];
  const nodeId = (i: number, j: number, k: number): number => (k * (nR + 1) + i) * nTheta + (j % nTheta);
  for (let k = 0; k <= nZ; k += 1) {
    for (let i = 0; i <= nR; i += 1) {
      const r = a + ((b - a) * i) / nR;
      for (let j = 0; j < nTheta; j += 1) {
        const theta = (2 * Math.PI * j) / nTheta;
        coords.push(r * Math.cos(theta), r * Math.sin(theta), (h * k) / nZ);
      }
    }
  }
  const elements = [];
  for (let k = 0; k < nZ; k += 1) {
    for (let i = 0; i < nR; i += 1) {
      for (let j = 0; j < nTheta; j += 1) {
        elements.push({
          nodes: [
            nodeId(i, j, k), nodeId(i + 1, j, k), nodeId(i + 1, j + 1, k), nodeId(i, j + 1, k),
            nodeId(i, j, k + 1), nodeId(i + 1, j, k + 1), nodeId(i + 1, j + 1, k + 1), nodeId(i, j + 1, k + 1),
          ] as [number, number, number, number, number, number, number, number],
          tag: 0,
        });
      }
    }
  }
  const mesh: HexMesh = {
    nodes: Float64Array.from(coords),
    nodeTags: new Int32Array(coords.length / 3),
    elements,
    boundaryFaces: polarBoundaryFaces(nR, nTheta, nZ),
  };
  return mesh;
}

/**
 * Boundary faces of the polar mesh with the tag convention
 * 1 = inner bore (ξ = −1), 2 = outer surface (ξ = +1), 3 = z = 0, 4 = z = h.
 */
function polarBoundaryFaces(
  nR: number,
  nTheta: number,
  nZ: number,
): HexMesh['boundaryFaces'] {
  const faces: HexMesh['boundaryFaces'] = [];
  const nodeId = (i: number, j: number, k: number): number => (k * (nR + 1) + i) * nTheta + (j % nTheta);
  const push = (quad: [number, number, number, number], tag: number): void => {
    faces.push({ nodes: quad, tag });
  };
  for (let k = 0; k < nZ; k += 1) {
    for (let i = 0; i < nR; i += 1) {
      for (let j = 0; j < nTheta; j += 1) {
        if (i === 0) {
          push([nodeId(i, j + 1, k), nodeId(i, j, k), nodeId(i, j, k + 1), nodeId(i, j + 1, k + 1)], 1);
        }
        if (i === nR - 1) {
          push([nodeId(i + 1, j, k), nodeId(i + 1, j + 1, k), nodeId(i + 1, j + 1, k + 1), nodeId(i + 1, j, k + 1)], 2);
        }
        if (k === 0) {
          push([nodeId(i, j, k), nodeId(i + 1, j, k), nodeId(i + 1, j + 1, k), nodeId(i, j + 1, k)], 3);
        }
        if (k === nZ - 1) {
          push([nodeId(i, j + 1, k + 1), nodeId(i + 1, j + 1, k + 1), nodeId(i + 1, j, k + 1), nodeId(i, j, k + 1)], 4);
        }
      }
    }
  }
  return faces;
}

describe('fem 3-D surface loads: uniform internal pressure on a closed cube', () => {
  const mesh = rectHexMesh(1, 1, 1, 3, 3, 3);
  const n = hexNodeCount(mesh);
  const p = 5;

  it('produces a self-equilibrated load vector', () => {
    const load = new Float64Array(3 * n);
    assembleFacePressureLoad3D(mesh, { faces: [1, 2, 3, 4, 5, 6], pressure: p }, load);
    const [fx, fy, fz] = resultantForce(mesh, load);
    const [mx, my, mz] = resultantMoment(mesh, load);
    // Scale of the load: 6 faces · p · area = 30.
    expect(Math.hypot(fx, fy, fz)).toBeLessThan(1e-12);
    expect(Math.hypot(mx, my, mz)).toBeLessThan(1e-12);
  });

  it('compresses the cube towards its interior (outward normals)', () => {
    const load = new Float64Array(3 * n);
    assembleFacePressureLoad3D(mesh, { faces: [1], pressure: p }, load);
    // Face 1 is x = 0: a compressive pressure pushes the face towards +x.
    let totalX = 0;
    for (let i = 0; i < n; i += 1) totalX += load[3 * i]!;
    expect(totalX).toBeGreaterThan(0);
    expect(totalX).toBeCloseTo(p * 1 * 1, 12);
  });

  it('reproduces the analytic hydrostatic stress state', () => {
    const E = 210000;
    const nu = 0.3;
    // Hydrostatic compression: ε = −p(1 − 2ν)/E in every direction.
    const c = (-p * (1 - 2 * nu)) / E;
    const result = solveElasticity3DWithFaceLoads({
      mesh,
      E,
      nu,
      pressures: { faces: [1, 2, 3, 4, 5, 6], pressure: p },
      constraints: exactStateSupports(mesh, (x, y, z) => [c * x, c * y, c * z]),
      cg: { tol: 1e-12 },
    });
    expect(result.residual).toBeLessThan(1e-8);
    for (let e = 0; e < mesh.elements.length; e += 1) {
      expect(result.elementStress[e * 6]!).toBeCloseTo(-p, 8);
      expect(result.elementStress[e * 6 + 1]!).toBeCloseTo(-p, 8);
      expect(result.elementStress[e * 6 + 2]!).toBeCloseTo(-p, 8);
      expect(Math.abs(result.elementStress[e * 6 + 3]!)).toBeLessThan(1e-6);
      expect(Math.abs(result.elementStress[e * 6 + 4]!)).toBeLessThan(1e-6);
      expect(Math.abs(result.elementStress[e * 6 + 5]!)).toBeLessThan(1e-6);
      // The volumetric strain is 3c and the displacement is the exact one.
      expect(result.elementStrain[e * 6]!).toBeCloseTo(c, 10);
    }
    const corner = hexNodeCount(mesh) - 1;
    expect(result.displacement[3 * corner]!).toBeCloseTo(c * 1, 9);
  });
});

describe('fem 3-D surface loads: internal pressure on a thick cylinder (Lamé)', () => {
  it('recovers the Lamé stress distribution', () => {
    const a = 1, b = 2, h = 1;
    const nR = 8, nTheta = 48, nZ = 2;
    const p = 1;
    const E = 210000, nu = 0.3;
    const mesh = polarHexMesh(a, b, h, nR, nTheta, nZ);
    const n = hexNodeCount(mesh);

    // Axial restraint on the end faces plus one radial anchor: the classic
    // open-ended cylinder boundary conditions.
    const ends: number[] = [];
    for (let i = 0; i < n; i += 1) {
      const z = mesh.nodes[i * 3 + 2]!;
      if (Math.abs(z) < 1e-12 || Math.abs(z - h) < 1e-12) ends.push(i);
    }
    const result = solveElasticity3DWithFaceLoads({
      mesh,
      E,
      nu,
      pressures: { faces: [1], pressure: p },
      constraints: [
        { nodes: ends, uz: 0 },
        { nodes: [0], ux: 0, uy: 0 },
      ],
      cg: { tol: 1e-10, precond: 'jacobi' },
    });
    expect(result.residual).toBeLessThan(1e-6);

    // Lamé constants of a thick cylinder under internal pressure p.
    const A = (p * a * a) / (b * b - a * a);
    const B = (p * a * a * b * b) / (b * b - a * a);

    const layer = (radialIndex: number): { rr: number; tt: number; r: number } => {
      let rr = 0, tt = 0, count = 0, radius = 0;
      for (let e = 0; e < mesh.elements.length; e += 1) {
        const el = mesh.elements[e]!;
        const r0 = Math.hypot(mesh.nodes[el.nodes[0]! * 3]!, mesh.nodes[el.nodes[0]! * 3 + 1]!);
        const r1 = Math.hypot(mesh.nodes[el.nodes[1]! * 3]!, mesh.nodes[el.nodes[1]! * 3 + 1]!);
        const layerIndex = Math.round((Math.min(r0, r1) - a) / ((b - a) / nR));
        if (layerIndex !== radialIndex) continue;
        let cx = 0, cy = 0;
        for (const node of el.nodes) {
          cx += mesh.nodes[node * 3]!;
          cy += mesh.nodes[node * 3 + 1]!;
        }
        cx /= 8; cy /= 8;
        const r = Math.hypot(cx, cy);
        const ex = cx / r, ey = cy / r;
        const tx = -ey, ty = ex;
        const sxx = result.elementStress[e * 6]!;
        const syy = result.elementStress[e * 6 + 1]!;
        const sxy = result.elementStress[e * 6 + 3]!;
        rr += sxx * ex * ex + syy * ey * ey + 2 * sxy * ex * ey;
        tt += sxx * tx * tx + syy * ty * ty + 2 * sxy * tx * ty;
        radius += r;
        count += 1;
      }
      return { rr: rr / count, tt: tt / count, r: radius / count };
    };

    const inner = layer(0);
    const outer = layer(nR - 1);
    const exactInnerRR = A - B / (inner.r * inner.r);
    const exactInnerTT = A + B / (inner.r * inner.r);
    const exactOuterRR = A - B / (outer.r * outer.r);
    const exactOuterTT = A + B / (outer.r * outer.r);
    const relErr = (value: number, exact: number): number => Math.abs(value - exact) / Math.abs(exact);
    // The bore carries the internal pressure and the outer surface is traction
    // free: the radial stress goes from −p to 0.
    expect(relErr(inner.rr, exactInnerRR)).toBeLessThan(0.03);
    expect(relErr(outer.rr, exactOuterRR)).toBeLessThan(0.2);
    expect(relErr(inner.tt, exactInnerTT)).toBeLessThan(0.03);
    expect(relErr(outer.tt, exactOuterTT)).toBeLessThan(0.03);

    // By symmetry the resultant of the bore pressure vanishes.
    const load = new Float64Array(3 * n);
    assembleFacePressureLoad3D(mesh, { faces: [1], pressure: p }, load);
    const [fx, fy, fz] = resultantForce(mesh, load);
    expect(Math.hypot(fx, fy, fz)).toBeLessThan(1e-9);
  });
});

describe('fem 3-D surface loads: follower pressure on a cantilever', () => {
  const L = 10, b = 1, h = 1;
  const E = 210000, nu = 0.3;
  const p = 1;

  it('matches the Euler–Bernoulli bending solution', () => {
    const mesh = rectHexMesh(L, b, h, 40, 4, 4);
    const fixed = selectByX(mesh, 0);
    const result = solveElasticity3DWithFaceLoads({
      mesh,
      E,
      nu,
      pressures: { faces: [6], pressure: p },
      constraints: [{ nodes: fixed, ux: 0, uy: 0, uz: 0 }],
      cg: { tol: 1e-12 },
    });
    // Distributed load q = p·b per unit length; δ = qL⁴/(8EI).
    const inertia = (b * h * h * h) / 12;
    const exact = (p * b * L ** 4) / (8 * E * inertia);
    const tip = tipNode(mesh, L, b / 2, h / 2);
    const deflection = -result.displacement[3 * tip + 2]!;
    const relErr = Math.abs(deflection - exact) / exact;
    // Full-integration Hex8 locks in bending, so the FE value is stiffer than
    // the Euler–Bernoulli one; the difference stays at the level of the
    // discretisation error.
    expect(relErr).toBeLessThan(0.15);
    expect(deflection).toBeGreaterThan(0);
  });

  it('matches the equivalent concentrated tip force', () => {
    const mesh = rectHexMesh(L, b, h, 40, 4, 4);
    const fixed = selectByX(mesh, 0);
    const tip = tipNode(mesh, L, b / 2, h / 2);
    const mid = tipNode(mesh, L / 2, b / 2, h / 2);
    // Pressure on the end face (x = L) compresses the beam axially; the
    // equivalent concentrated force acts at the tip centroid.
    const distributed = solveElasticity3DWithFaceLoads({
      mesh,
      E,
      nu,
      pressures: { faces: [2], pressure: p },
      constraints: [{ nodes: fixed, ux: 0, uy: 0, uz: 0 }],
      cg: { tol: 1e-12 },
    });
    const concentrated = solveElasticity3DWithFaceLoads({
      mesh,
      E,
      nu,
      pointLoads: [{ node: tip, fx: -p * b * h, fy: 0, fz: 0 }],
      constraints: [{ nodes: fixed, ux: 0, uy: 0, uz: 0 }],
      cg: { tol: 1e-12 },
    });
    // Uniaxial shortening of a bar with free lateral faces: δ = pL/E.
    const analytic = (-p * L) / E;
    const analyticMid = (-p * (L / 2)) / E;
    const uDistMid = distributed.displacement[3 * mid]!;
    const uConcMid = concentrated.displacement[3 * mid]!;
    // Away from the load both loadings give the same shortening.
    expect(Math.abs(uDistMid - uConcMid) / Math.abs(analyticMid)).toBeLessThan(0.02);
    expect(Math.abs(uDistMid - analyticMid) / Math.abs(analyticMid)).toBeLessThan(0.02);
    expect(Math.abs(uConcMid - analyticMid) / Math.abs(analyticMid)).toBeLessThan(0.02);
    // The distributed loading reproduces the total shortening at the tip.
    expect(Math.abs(distributed.displacement[3 * tip]! - analytic) / Math.abs(analytic)).toBeLessThan(0.02);
  });
});

describe('fem 3-D surface loads: follower and global tractions', () => {
  it('a uniform outward follower traction on a closed cube is self-equilibrated', () => {
    const mesh = rectHexMesh(1, 1, 1, 2, 2, 2);
    const n = hexNodeCount(mesh);
    const load = new Float64Array(3 * n);
    assembleFaceTraction3D(mesh, { faces: [1, 2, 3, 4, 5, 6], tx: 3 }, load);
    const [fx, fy, fz] = resultantForce(mesh, load);
    expect(Math.hypot(fx, fy, fz)).toBeLessThan(1e-12);
    // The x components of the two opposite faces cancel: 3·1 + 3·1 = 6.
    let totalX = 0;
    for (let i = 0; i < n; i += 1) totalX += Math.abs(load[3 * i]!);
    expect(totalX).toBeCloseTo(6, 10);
  });

  it('a global traction integrates to force times area', () => {
    const mesh = rectHexMesh(1, 1, 1, 2, 2, 2);
    const n = hexNodeCount(mesh);
    const load = new Float64Array(3 * n);
    assembleGlobalTraction3D(mesh, { faces: [6], tz: 2 }, load);
    const [fx, fy, fz] = resultantForce(mesh, load);
    expect(fx).toBeCloseTo(0, 12);
    expect(fy).toBeCloseTo(0, 12);
    expect(fz).toBeCloseTo(2 * 1 * 1, 12);
  });
});

describe('fem 3-D remote forces', () => {
  it('preserves the resultant force and the moment about the reference point', () => {
    const mesh = rectHexMesh(2, 2, 2, 2, 2, 2);
    const n = hexNodeCount(mesh);
    const load = new Float64Array(3 * n);
    // Four nodes forming a square centred on the reference point.
    const nodes = selectByX(mesh, 1).filter((node) => {
      const y = mesh.nodes[node * 3 + 1]!;
      const z = mesh.nodes[node * 3 + 2]!;
      return (Math.abs(y) < 1e-9 || Math.abs(y - 2) < 1e-9)
        && (Math.abs(z) < 1e-9 || Math.abs(z - 2) < 1e-9);
    });
    expect(nodes.length).toBe(4);
    const reference: [number, number, number] = [1, 1, 1];
    const fx = 10, fy = -4, fz = 2.5;
    assembleRemoteForce(mesh, { reference, nodes, fx, fy, fz }, load);

    const [rfx, rfy, rfz] = resultantForce(mesh, load);
    expect(rfx).toBeCloseTo(fx, 12);
    expect(rfy).toBeCloseTo(fy, 12);
    expect(rfz).toBeCloseTo(fz, 12);

    // The moment about the reference point vanishes: M_ref = M_origin − r_ref × F.
    const [mx, my, mz] = resultantMoment(mesh, load);
    const ex = reference[0], ey = reference[1], ez = reference[2];
    const mrx = mx - (ey * fz - ez * fy);
    const mry = my - (ez * fx - ex * fz);
    const mrz = mz - (ex * fy - ey * fx);
    expect(Math.hypot(mrx, mry, mrz)).toBeLessThan(1e-12);

    // The weighted barycentre is the reference point, so the moment about the
    // origin is r_ref × F.
    const [omx, omy, omz] = resultantMoment(mesh, load);
    expect(omx).toBeCloseTo(ey * fz - ez * fy, 12);
    expect(omy).toBeCloseTo(ez * fx - ex * fz, 12);
    expect(omz).toBeCloseTo(ex * fy - ey * fx, 12);
  });

  it('rejects invalid weights', () => {
    const mesh = rectHexMesh(1, 1, 1, 1, 1, 1);
    const load = new Float64Array(3 * hexNodeCount(mesh));
    expect(() => assembleRemoteForce(mesh, {
      reference: [0, 0, 0],
      nodes: [0, 1],
      weights: [1],
      fx: 1, fy: 0, fz: 0,
    }, load)).toThrow();
    expect(() => assembleRemoteForce(mesh, {
      reference: [0, 0, 0],
      nodes: [0, 1],
      weights: [0, 0],
      fx: 1, fy: 0, fz: 0,
    }, load)).toThrow();
  });
});

describe('fem 3-D point masses', () => {
  it('adds the mass to the diagonal and stiffens the structure', () => {
    const mesh = rectHexMesh(1, 1, 1, 2, 2, 2);
    const n = hexNodeCount(mesh);
    const builder = new CsrBuilder(3 * n, 3 * n);
    addHex8Stiffness(mesh, 210000, 0.3, builder);
    const K = builder.toCsr();
    const node = 7;
    const mass = 500;
    const stiffened = addPointMassToMatrix(K, { node, mass });
    // The three displacement DOFs of the node carry the extra mass.
    for (let c = 0; c < 3; c += 1) {
      expect(diagonalAt(stiffened, 3 * node + c)).toBeCloseTo(diagonalAt(K, 3 * node + c) + mass, 6);
    }
    // The rest of the matrix is untouched and stays symmetric.
    for (let row = 0; row < 3 * n; row += 1) {
      if (row >= 3 * node && row < 3 * node + 3) continue;
      expect(diagonalAt(stiffened, row)).toBeCloseTo(diagonalAt(K, row), 6);
    }

    // A lumped mass acts like an extra stiffness: the same load produces a
    // smaller displacement.
    const constraints = [{ nodes: selectByX(mesh, 0), ux: 0, uy: 0, uz: 0 }];
    const load = [{ node: n - 1, fx: 0, fy: 0, fz: -10 }];
    const without = solveElasticity3DWithFaceLoads({ mesh, E: 210000, nu: 0.3, constraints, pointLoads: load });
    const withMass = solveElasticity3DWithFaceLoads({
      mesh,
      E: 210000,
      nu: 0.3,
      constraints,
      pointLoads: load,
      pointMasses: { node: n - 1, mass },
    });
    const u0 = Math.abs(without.displacement[3 * (n - 1) + 2]!);
    const u1 = Math.abs(withMass.displacement[3 * (n - 1) + 2]!);
    expect(u1).toBeLessThan(u0);
    expect(u1).toBeGreaterThan(0);
  });
});

/** Nodes with the given x coordinate. */
function selectByX(mesh: HexMesh, x: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < hexNodeCount(mesh); i += 1) {
    if (Math.abs(mesh.nodes[i * 3]! - x) < 1e-9) out.push(i);
  }
  return out;
}

/** Diagonal entry of a CSR row (0 when the entry is missing). */
function diagonalAt(M: CsrMatrix, row: number): number {
  for (let k = M.rowPtr[row]!; k < M.rowPtr[row + 1]!; k += 1) {
    if (M.colIdx[k] === row) return M.values[k]!;
  }
  return 0;
}

/** Node closest to the given point. */
function tipNode(mesh: HexMesh, x: number, y: number, z: number): number {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < hexNodeCount(mesh); i += 1) {
    const dx = mesh.nodes[i * 3]! - x;
    const dy = mesh.nodes[i * 3 + 1]! - y;
    const dz = mesh.nodes[i * 3 + 2]! - z;
    const d = dx * dx + dy * dy + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}
