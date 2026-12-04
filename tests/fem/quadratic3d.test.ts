// ==========================================================================
// Verification suite of the quadratic 3-D solid elements (R1.1).
//
// Covered
//   1. the element registry and the automatic element-type detection,
//   2. the constant-strain (patch) test of Tet10 and Hex20,
//   3. the accuracy of Tet10 versus Tet4 on a cantilever beam,
//   4. the accuracy of Hex20 versus Hex8 on the same beam,
//   5. the Lamé solution of a thick walled cylinder (Tet10 versus Tet4),
//   6. a hydrostatic stress state (vanishing von Mises stress).
//
// Reference values
//   - Cantilever (Timoshenko): delta = F·L³/(3EI) + F·L/(kappa·G·A), kappa = 5/6.
//   - Lamé: sigma_rr = A − B/r², sigma_tt = A + B/r² with
//     A = p·a²/(b²−a²) and B = p·a²b²/(b²−a²). The cylinder is loaded by an
//     inner pressure p and constrained to plane strain (uz = 0), so the axial
//     stress is sigma_zz = 2·nu·A.
//   - Hydrostatic: a uniform pressure p on the six faces of a cube produces
//     sigma_xx = sigma_yy = sigma_zz = −p and a vanishing von Mises stress.
//
// Stress comparison
//   The Lamé errors are normalised with the peak value of the compared
//   component (|sigma_rr(a)| and |sigma_tt(a)|). A point-wise relative error
//   would be meaningless for sigma_rr, which vanishes on the outer surface.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { rectHexMesh } from '@ergalics/sci-kernels/fem/mesh/hex';
import type { HexMesh } from '@ergalics/sci-kernels/fem/mesh/hex';
import {
  SolidMesh,
  elementCornerCountFor,
  elementNodeCountFor,
  elementOrderFor,
  hexMeshToSolid,
  tetMeshFromHex8,
  toHex20Mesh,
  toTet10FromTet4,
} from '@ergalics/sci-kernels/fem/mesh/elements';
import {
  describeElementType,
  detectElementType,
  getElementType,
  listElementTypes,
} from '@ergalics/sci-kernels/fem/mesh/elementRegistry';
import { elementStrainFromDisplacement } from '@ergalics/sci-kernels/fem/mesh/quadratic3d';
import { assembleQuadratic3DMass, computeElementVolumes } from '@ergalics/sci-kernels/fem/assemble/quadratic3d';
import { solveElasticity3DQuadratic } from '@ergalics/sci-kernels/fem/physics/elasticity3dQuadratic';

// ---- helpers ---------------------------------------------------------------

/** Local node lists of the six faces of a Hex20 element (corners + mid-nodes). */
const HEX20_FACES: number[][] = [
  [0, 1, 2, 3, 8, 9, 10, 11],   // zeta = -1
  [4, 5, 6, 7, 12, 13, 14, 15], // zeta = +1
  [0, 1, 5, 4, 8, 17, 12, 16],  // eta  = -1
  [2, 3, 7, 6, 10, 19, 14, 18], // eta  = +1
  [3, 0, 4, 7, 11, 16, 15, 19], // xi   = -1
  [1, 2, 6, 5, 9, 18, 13, 17],  // xi   = +1
];

/** Local faces of a Tet4 / Tet10 element: three corners and three mid-nodes. */
const TET_FACES: Array<{ corners: [number, number, number]; mids: [number, number, number] }> = [
  { corners: [1, 2, 3], mids: [5, 9, 8] },
  { corners: [0, 2, 3], mids: [6, 9, 7] },
  { corners: [0, 1, 3], mids: [4, 8, 7] },
  { corners: [0, 1, 2], mids: [4, 5, 6] },
];

/** A nodal load. */
interface NodalLoad {
  node: number;
  fx: number;
  fy: number;
  fz: number;
}

/** Accumulates nodal loads in a map keyed by the node index. */
class LoadAccumulator {
  private readonly map = new Map<number, { fx: number; fy: number; fz: number }>();

  add(node: number, fx: number, fy: number, fz: number): void {
    const cur = this.map.get(node) ?? { fx: 0, fy: 0, fz: 0 };
    cur.fx += fx;
    cur.fy += fy;
    cur.fz += fz;
    this.map.set(node, cur);
  }

  toArray(): NodalLoad[] {
    return [...this.map.entries()].map(([node, f]) => ({ node, fx: f.fx, fy: f.fy, fz: f.fz }));
  }
}

/** Von Mises stress of a 6-component Voigt stress (engineering shear strain). */
function vonMises(stress: ArrayLike<number>, offset: number): number {
  const sxx = stress[offset]!;
  const syy = stress[offset + 1]!;
  const szz = stress[offset + 2]!;
  const sxy = stress[offset + 3]!;
  const syz = stress[offset + 4]!;
  const szx = stress[offset + 5]!;
  return Math.sqrt(
    0.5 * ((sxx - syy) ** 2 + (syy - szz) ** 2 + (szz - sxx) ** 2) +
      3 * (sxy * sxy + syz * syz + szx * szx),
  );
}

/**
 * Classify a planar face of a mesh: returns the coordinate axis and the side
 * (-1 = minimum plane, +1 = maximum plane) when all nodes of the face lie on
 * one of the outer planes of the mesh, otherwise null.
 */
function classifyBoundaryFace(
  mesh: SolidMesh,
  faceNodes: number[],
): { axis: 0 | 1 | 2; side: -1 | 1 } | null {
  const nodeCount = mesh.nodes.length / 3;
  for (const axis of [0, 1, 2] as const) {
    let min = Infinity;
    let max = -Infinity;
    for (let n = 0; n < nodeCount; n += 1) {
      const value = mesh.nodes[n * 3 + axis]!;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
    const values = faceNodes.map((node) => mesh.nodes[node * 3 + axis]!);
    if (values.every((v) => Math.abs(v - min) < 1e-9)) return { axis, side: -1 };
    if (values.every((v) => Math.abs(v - max) < 1e-9)) return { axis, side: 1 };
  }
  return null;
}

/** Area of a planar quadrilateral given its four corner nodes. */
function quadArea(mesh: SolidMesh, corners: number[]): number {
  const p = corners.map((n) => [mesh.nodes[n * 3]!, mesh.nodes[n * 3 + 1]!, mesh.nodes[n * 3 + 2]!] as number[]);
  const d1 = [p[2]![0]! - p[0]![0]!, p[2]![1]! - p[0]![1]!, p[2]![2]! - p[0]![2]!];
  const d2 = [p[3]![0]! - p[1]![0]!, p[3]![1]! - p[1]![1]!, p[3]![2]! - p[1]![2]!];
  const cross = [
    d1[1]! * d2[2]! - d1[2]! * d2[1]!,
    d1[2]! * d2[0]! - d1[0]! * d2[2]!,
    d1[0]! * d2[1]! - d1[1]! * d2[0]!,
  ];
  return 0.5 * Math.hypot(cross[0]!, cross[1]!, cross[2]!);
}

/** Area of a planar triangle given its three corner nodes. */
function triangleArea(mesh: SolidMesh, corners: number[]): number {
  const p = corners.map((n) => [mesh.nodes[n * 3]!, mesh.nodes[n * 3 + 1]!, mesh.nodes[n * 3 + 2]!] as number[]);
  const e1 = [p[1]![0]! - p[0]![0]!, p[1]![1]! - p[0]![1]!, p[1]![2]! - p[0]![2]!];
  const e2 = [p[2]![0]! - p[0]![0]!, p[2]![1]! - p[0]![1]!, p[2]![2]! - p[0]![2]!];
  const cross = [
    e1[1]! * e2[2]! - e1[2]! * e2[1]!,
    e1[2]! * e2[0]! - e1[0]! * e2[2]!,
    e1[0]! * e2[1]! - e1[1]! * e2[0]!,
  ];
  return 0.5 * Math.hypot(cross[0]!, cross[1]!, cross[2]!);
}

/**
 * Consistent nodal load of a constant pressure `p` on the boundary faces of a
 * solid mesh.
 *
 * The pressure pushes into the body, so the traction is t = −p·n with n the
 * outward normal of the solid.
 *
 * The rule follows the order of the element:
 *   - a bilinear face distributes p·A/4 to its four corner nodes,
 *   - a quadratic (serendipity) face distributes −p·A/12 to its corner nodes
 *     and +p·A/3 to its edge mid-nodes (the corner shape functions integrate
 *     to a negative value over the face),
 *   - a linear triangle distributes p·A/3 to its three corner nodes,
 *   - a quadratic triangle puts the whole load on its three edge mid-nodes
 *     (the corner shape functions integrate to zero).
 */
function boundaryPressureLoad(mesh: SolidMesh, pressure: number): NodalLoad[] {
  const acc = new LoadAccumulator();
  const quadratic = mesh.kind === 'hex20' || mesh.kind === 'tet10';
  const isTet = mesh.kind === 'tet4' || mesh.kind === 'tet10';
  for (const el of mesh.elements) {
    if (isTet) {
      for (const face of TET_FACES) {
        const corners = face.corners.map((i) => el.nodes[i]!);
        const cls = classifyBoundaryFace(mesh, corners);
        if (!cls) continue;
        const area = triangleArea(mesh, corners);
        const normal = [0, 0, 0];
        normal[cls.axis] = -cls.side; // traction = -p·n
        const mids = face.mids.map((i) => el.nodes[i]!);
        if (quadratic) {
          for (const mid of mids) acc.add(mid, (area / 3) * pressure * normal[0]!, (area / 3) * pressure * normal[1]!, (area / 3) * pressure * normal[2]!);
        } else {
          for (const corner of corners) acc.add(corner, (area / 3) * pressure * normal[0]!, (area / 3) * pressure * normal[1]!, (area / 3) * pressure * normal[2]!);
        }
      }
      continue;
    }
    const localFaces = mesh.kind === 'hex20' ? HEX20_FACES : [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [3, 0, 4, 7], [1, 2, 6, 5]];
    for (const local of localFaces) {
      const corners = local.slice(0, 4).map((i) => el.nodes[i]!);
      const cls = classifyBoundaryFace(mesh, corners);
      if (!cls) continue;
      const area = quadArea(mesh, corners);
      const normal = [0, 0, 0];
      normal[cls.axis] = -cls.side; // traction = -p·n
      const nodes = local.map((i) => el.nodes[i]!);
      if (quadratic) {
        for (let i = 0; i < 4; i += 1) {
          acc.add(nodes[i]!, (-area / 12) * pressure * normal[0]!, (-area / 12) * pressure * normal[1]!, (-area / 12) * pressure * normal[2]!);
        }
        for (let i = 4; i < 8; i += 1) {
          acc.add(nodes[i]!, (area / 3) * pressure * normal[0]!, (area / 3) * pressure * normal[1]!, (area / 3) * pressure * normal[2]!);
        }
      } else {
        for (const node of nodes) {
          acc.add(node, (area / 4) * pressure * normal[0]!, (area / 4) * pressure * normal[1]!, (area / 4) * pressure * normal[2]!);
        }
      }
    }
  }
  return acc.toArray();
}

/** Polar mesh of a thick walled cylinder (hexahedra). */
function polarHexMesh(options: {
  a: number;
  b: number;
  h: number;
  nR: number;
  nTheta: number;
  nZ: number;
}): HexMesh {
  const { a, b, h, nR, nTheta, nZ } = options;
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
  return {
    nodes: Float64Array.from(coords),
    nodeTags: new Int32Array(coords.length / 3),
    elements,
    boundaryFaces: [],
  };
}

/**
 * Consistent nodal load of the inner pressure of the Lamé cylinder on a
 * tetrahedral mesh. The pressure acts radially outwards (the traction on the
 * inner surface of the tube points away from the axis). The load follows the
 * order of the element: the linear triangle puts p·A/3 on its corners, the
 * quadratic triangle puts p·A/3 on each of its edge mid-nodes.
 */
function innerPressureLoad(mesh: SolidMesh, a: number, pressure: number): NodalLoad[] {
  const acc = new LoadAccumulator();
  const quadratic = mesh.kind === 'tet10';
  for (const el of mesh.elements) {
    for (const face of TET_FACES) {
      const corners = face.corners.map((i) => el.nodes[i]!);
      const radii = corners.map((n) => Math.hypot(mesh.nodes[n * 3]!, mesh.nodes[n * 3 + 1]!));
      if (!radii.every((r) => Math.abs(r - a) < 1e-6)) continue;
      const area = triangleArea(mesh, corners);
      // The traction points away from the axis (the outward normal of the
      // solid at the inner surface points towards the axis).
      let cx = 0;
      let cy = 0;
      for (const n of corners) {
        cx += mesh.nodes[n * 3]!;
        cy += mesh.nodes[n * 3 + 1]!;
      }
      cx /= corners.length;
      cy /= corners.length;
      const r = Math.hypot(cx, cy);
      const ex = cx / r;
      const ey = cy / r;
      const share = (pressure * area) / 3;
      if (quadratic) {
        for (const mid of face.mids.map((i) => el.nodes[i]!)) {
          acc.add(mid, share * ex, share * ey, 0);
        }
      } else {
        for (const corner of corners) acc.add(corner, share * ex, share * ey, 0);
      }
    }
  }
  return acc.toArray();
}

// ---- the test suite --------------------------------------------------------

describe('R1.1 — quadratic 3-D solid elements', () => {
  it('detects the element family of a mesh automatically', () => {
    const hex = rectHexMesh(1, 1, 1, 1, 1, 1);
    expect(detectElementType(hex.elements)).toBe('hex8');
    expect(detectElementType(tetMeshFromHex8(hex).elements)).toBe('tet4');
    expect(detectElementType(toTet10FromTet4(tetMeshFromHex8(hex)).elements)).toBe('tet10');
    expect(detectElementType(toHex20Mesh(hex).elements)).toBe('hex20');

    const tet10 = getElementType('tet10');
    expect(tet10.kind).toBe('tet10');
    expect(tet10.cornerCount).toBe(4);
    expect(tet10.totalNodeCount).toBe(10);
    expect(tet10.order).toBe(2);
    expect(tet10.dimension).toBe(3);
    expect(tet10.supportsElasticity).toBe(true);
    expect(tet10.supportsPlasticity).toBe(true);
    expect(tet10.gaussPointCount).toBe(5);

    const hex20 = getElementType('hex20');
    expect(hex20.cornerCount).toBe(8);
    expect(hex20.totalNodeCount).toBe(20);
    expect(hex20.gaussPointCount).toBe(27);

    expect(elementNodeCountFor('tet10')).toBe(10);
    expect(elementCornerCountFor('tet10')).toBe(4);
    expect(elementOrderFor('tet10')).toBe(2);
    expect(describeElementType('hex20')).toContain('Quadratic hexahedron');
    expect(listElementTypes().map((d) => d.kind).sort()).toEqual(['hex20', 'hex8', 'tet10', 'tet4']);
  });

  it('reproduces a constant strain field exactly (patch test)', () => {
    // Linear displacement field u = A·x with A = diag(0.01, -0.02, 0.03).
    const gradient = [0.01, 0, 0, 0, -0.02, 0, 0, 0, 0.03];
    const expected = [0.01, -0.02, 0.03, 0, 0, 0];

    // --- distorted Tet10 ---------------------------------------------------
    const tetCorners = [
      [0, 0, 0],
      [1.2, 0.1, 0],
      [0.1, 1.1, 0.2],
      [0, 0.2, 1.3],
    ];
    const tet4 = {
      kind: 'tet4' as const,
      nodes: Float64Array.from(tetCorners.flat()),
      nodeTags: new Int32Array(4),
      elements: [{ nodes: [0, 1, 2, 3], tag: 0 }],
    };
    const tet10 = toTet10FromTet4(tet4);
    const tetCoords = new Float64Array(10 * 3);
    const tetU = new Float64Array(10 * 3);
    for (let a = 0; a < 10; a += 1) {
      const node = tet10.elements[0]!.nodes[a]!;
      const x = tet10.nodes[node * 3]!;
      const y = tet10.nodes[node * 3 + 1]!;
      const z = tet10.nodes[node * 3 + 2]!;
      tetCoords[a * 3] = x;
      tetCoords[a * 3 + 1] = y;
      tetCoords[a * 3 + 2] = z;
      tetU[a * 3] = gradient[0]! * x + gradient[1]! * y + gradient[2]! * z;
      tetU[a * 3 + 1] = gradient[3]! * x + gradient[4]! * y + gradient[5]! * z;
      tetU[a * 3 + 2] = gradient[6]! * x + gradient[7]! * y + gradient[8]! * z;
    }
    for (const natural of [[0.25, 0.25, 0.25], [0.1, 0.2, 0.3], [0.0, 0.0, 0.0]]) {
      const strain = elementStrainFromDisplacement('tet10', tetCoords, natural, tetU);
      for (let r = 0; r < 6; r += 1) {
        expect(strain[r]!).toBeCloseTo(expected[r]!, 12);
      }
    }

    // --- distorted Hex20 ---------------------------------------------------
    const hexCorners: number[][] = [
      [-1, -1, -1], [1.1, -0.9, -1.05], [1.05, 1.15, -0.95], [-0.95, 1.05, -1.1],
      [-1.05, -0.95, 1.1], [1.15, -1.1, 1.05], [1.1, 1.05, 1.15], [-1.1, 1.1, 0.95],
    ];
    const hex8 = {
      kind: 'hex8' as const,
      nodes: Float64Array.from(hexCorners.flat()),
      nodeTags: new Int32Array(8),
      elements: [{
        nodes: [0, 1, 2, 3, 4, 5, 6, 7] as [number, number, number, number, number, number, number, number],
        tag: 0,
      }],
      boundaryFaces: [],
    };
    const hex20 = toHex20Mesh(hex8);
    const hexCoords = new Float64Array(20 * 3);
    const hexU = new Float64Array(20 * 3);
    for (let a = 0; a < 20; a += 1) {
      const node = hex20.elements[0]!.nodes[a]!;
      const x = hex20.nodes[node * 3]!;
      const y = hex20.nodes[node * 3 + 1]!;
      const z = hex20.nodes[node * 3 + 2]!;
      hexCoords[a * 3] = x;
      hexCoords[a * 3 + 1] = y;
      hexCoords[a * 3 + 2] = z;
      hexU[a * 3] = gradient[0]! * x + gradient[1]! * y + gradient[2]! * z;
      hexU[a * 3 + 1] = gradient[3]! * x + gradient[4]! * y + gradient[5]! * z;
      hexU[a * 3 + 2] = gradient[6]! * x + gradient[7]! * y + gradient[8]! * z;
    }
    for (const natural of [[0, 0, 0], [0.3, -0.4, 0.5], [-0.6, 0.2, 0.7]]) {
      const strain = elementStrainFromDisplacement('hex20', hexCoords, natural, hexU);
      for (let r = 0; r < 6; r += 1) {
        expect(strain[r]!).toBeCloseTo(expected[r]!, 12);
      }
    }
  });

  it('assembles a consistent mass matrix with the correct total mass', () => {
    const hex = rectHexMesh(2, 1, 1, 2, 2, 2);
    const density = 7.5;
    const mesh = hexMeshToSolid(hex);
    const volumes = computeElementVolumes(mesh);
    let volume = 0;
    for (const v of volumes) volume += v;
    expect(volume).toBeCloseTo(2, 12);

    const mass = assembleQuadratic3DMass(mesh, density);
    // The sum of every row equals the total mass (a unit translation field
    // probes the total mass of the consistent matrix).
    let total = 0;
    for (let i = 0; i < mass.rows; i += 1) {
      let row = 0;
      for (let k = mass.rowPtr[i]!; k < mass.rowPtr[i + 1]!; k += 1) row += mass.values[k]!;
      total += row;
    }
    // Three translational degrees of freedom per node.
    expect(total / 3).toBeCloseTo(density * volume, 9);
  });

  it('is more than five times more accurate than the linear tetrahedron on a cantilever', () => {
    const L = 10;
    const H = 1;
    const E = 1;
    const nu = 0.3;
    const F = 1e-5;
    const G = E / (2 * (1 + nu));
    const I = (H * H * H) / 12;
    const A = H * H;
    const kappa = 5 / 6;
    const reference = (F * L ** 3) / (3 * E * I) + (F * L) / (kappa * G * A);

    const hex = rectHexMesh(L, H, H, 16, 6, 6);
    const tet4 = tetMeshFromHex8(hex);
    const tet10 = toTet10FromTet4(tet4);

    const clamp: number[] = [];
    let tipCentre = -1;
    for (let i = 0; i < hex.nodes.length / 3; i += 1) {
      const x = hex.nodes[i * 3]!;
      if (Math.abs(x) < 1e-12) clamp.push(i);
      if (Math.abs(x - L) < 1e-12 && Math.abs(hex.nodes[i * 3 + 1]! - H / 2) < 1e-12 && Math.abs(hex.nodes[i * 3 + 2]! - H / 2) < 1e-12) {
        tipCentre = i;
      }
    }
    expect(tipCentre).toBeGreaterThan(0);

    const tipDeflection = (mesh: SolidMesh): number => {
      const res = solveElasticity3DQuadratic({
        mesh,
        E,
        nu,
        constraints: [{ nodes: clamp, ux: 0, uy: 0, uz: 0 }],
        pointLoads: [{ node: tipCentre, fx: 0, fy: 0, fz: -F }],
        cg: { tol: 1e-12, precond: 'jacobi' },
      });
      return res.displacement[3 * tipCentre + 2]!;
    };

    const error4 = Math.abs(tipDeflection(tet4) + reference) / reference;
    const error10 = Math.abs(tipDeflection(tet10) + reference) / reference;
    // The linear tetrahedron locks in shear, the quadratic one does not.
    expect(error4).toBeGreaterThan(0.05);
    expect(error10).toBeLessThan(error4 / 5);
    expect(error10).toBeLessThan(0.05);
  }, 300000);

  it('is more than five times more accurate than the linear hexahedron on a cantilever', () => {
    const L = 10;
    const H = 1;
    const E = 1;
    const nu = 0.3;
    const F = 1e-5;
    const G = E / (2 * (1 + nu));
    const I = (H * H * H) / 12;
    const A = H * H;
    const kappa = 5 / 6;
    const reference = (F * L ** 3) / (3 * E * I) + (F * L) / (kappa * G * A);

    const hex = rectHexMesh(L, H, H, 16, 6, 6);
    const hex8 = hexMeshToSolid(hex);
    const hex20 = toHex20Mesh(hex);

    const clamp: number[] = [];
    let tipCentre = -1;
    for (let i = 0; i < hex.nodes.length / 3; i += 1) {
      const x = hex.nodes[i * 3]!;
      if (Math.abs(x) < 1e-12) clamp.push(i);
      if (Math.abs(x - L) < 1e-12 && Math.abs(hex.nodes[i * 3 + 1]! - H / 2) < 1e-12 && Math.abs(hex.nodes[i * 3 + 2]! - H / 2) < 1e-12) {
        tipCentre = i;
      }
    }
    expect(tipCentre).toBeGreaterThan(0);

    const tipDeflection = (mesh: SolidMesh): number => {
      const res = solveElasticity3DQuadratic({
        mesh,
        E,
        nu,
        constraints: [{ nodes: clamp, ux: 0, uy: 0, uz: 0 }],
        pointLoads: [{ node: tipCentre, fx: 0, fy: 0, fz: -F }],
        cg: { tol: 1e-12, precond: 'jacobi' },
      });
      return res.displacement[3 * tipCentre + 2]!;
    };

    const error8 = Math.abs(tipDeflection(hex8) + reference) / reference;
    const error20 = Math.abs(tipDeflection(hex20) + reference) / reference;
    expect(error8).toBeGreaterThan(0.05);
    expect(error20).toBeLessThan(error8 / 5);
    expect(error20).toBeLessThan(0.05);
  }, 300000);

  it('reproduces the Lame stress field of a thick walled cylinder within 2%', () => {
    const a = 1;
    const b = 2;
    const h = 1;
    const p = 1;
    const E = 1;
    const nu = 0.3;
    const nR = 6;
    const nTheta = 64;

    const hex = polarHexMesh({ a, b, h, nR, nTheta, nZ: 1 });
    const tet4 = tetMeshFromHex8(hex);
    const tet10 = toTet10FromTet4(tet4);

    // Plane strain (the single layer in z puts every node on an end plane) plus
    // the two reflection symmetries of the axisymmetric problem; the symmetry
    // conditions remove the rigid body modes without perturbing the stress.
    const all: number[] = [];
    const onXAxis: number[] = [];
    const onYAxis: number[] = [];
    for (let i = 0; i < hex.nodes.length / 3; i += 1) {
      all.push(i);
      if (Math.abs(hex.nodes[i * 3 + 1]!) < 1e-9) onXAxis.push(i);
      if (Math.abs(hex.nodes[i * 3]!) < 1e-9) onYAxis.push(i);
    }
    const constraints = [
      { nodes: all, uz: 0 },
      { nodes: onXAxis, uy: 0 },
      { nodes: onYAxis, ux: 0 },
    ];

    const A = (p * a * a) / (b * b - a * a);
    const B = (p * a * a * b * b) / (b * b - a * a);
    const peakRR = Math.abs(A - B / (a * a));
    const peakTT = Math.abs(A + B / (a * a));

    const errors = (mesh: SolidMesh): { rr: number; tt: number } => {
      const res = solveElasticity3DQuadratic({
        mesh,
        E,
        nu,
        constraints,
        pointLoads: innerPressureLoad(mesh, a, p),
        cg: { tol: 1e-12, precond: 'jacobi' },
      });
      let rr = 0;
      let tt = 0;
      for (let e = 0; e < mesh.elements.length; e += 1) {
        const el = mesh.elements[e]!;
        let cx = 0;
        let cy = 0;
        for (const node of el.nodes) {
          cx += mesh.nodes[node * 3]!;
          cy += mesh.nodes[node * 3 + 1]!;
        }
        cx /= el.nodes.length;
        cy /= el.nodes.length;
        const r = Math.hypot(cx, cy);
        const ex = cx / r;
        const ey = cy / r;
        const sxx = res.elementStress[e * 6]!;
        const syy = res.elementStress[e * 6 + 1]!;
        const sxy = res.elementStress[e * 6 + 3]!;
        const srr = sxx * ex * ex + syy * ey * ey + 2 * sxy * ex * ey;
        const stt = sxx * ey * ey + syy * ex * ex - 2 * sxy * ex * ey;
        rr = Math.max(rr, Math.abs(srr - (A - B / (r * r))) / peakRR);
        tt = Math.max(tt, Math.abs(stt - (A + B / (r * r))) / peakTT);
      }
      return { rr, tt };
    };

    const e4 = errors(tet4);
    const e10 = errors(tet10);
    expect(e10.rr).toBeLessThan(0.02);
    expect(e10.tt).toBeLessThan(0.02);
    // The linear tetrahedron is far off (shear locking and a polygonal inner
    // boundary), the quadratic one is within the 2% tolerance.
    expect(e4.rr).toBeGreaterThan(5 * e10.rr);
    expect(e4.tt).toBeGreaterThan(5 * e10.tt);
  }, 300000);

  it('produces a vanishing von Mises stress for a hydrostatic state', () => {
    const side = 2;
    const p = 1;
    const E = 1;
    const nu = 0.3;
    const hex = rectHexMesh(side, side, side, 2, 2, 2);

    const meshes: Array<[string, SolidMesh]> = [
      ['hex8', hexMeshToSolid(hex)],
      ['hex20', toHex20Mesh(hex)],
      ['tet4', tetMeshFromHex8(hex)],
      ['tet10', toTet10FromTet4(tetMeshFromHex8(hex))],
    ];

    for (const [label, mesh] of meshes) {
      const nodeCount = mesh.nodes.length / 3;
      const atMinX: number[] = [];
      const atMinY: number[] = [];
      const atMinZ: number[] = [];
      for (let i = 0; i < nodeCount; i += 1) {
        if (Math.abs(mesh.nodes[i * 3]!) < 1e-9) atMinX.push(i);
        if (Math.abs(mesh.nodes[i * 3 + 1]!) < 1e-9) atMinY.push(i);
        if (Math.abs(mesh.nodes[i * 3 + 2]!) < 1e-9) atMinZ.push(i);
      }
      const res = solveElasticity3DQuadratic({
        mesh,
        E,
        nu,
        // The uniform expansion of the exact solution is compatible with these
        // three symmetry planes, so the constraints do not disturb the stress.
        constraints: [
          { nodes: atMinX, ux: 0 },
          { nodes: atMinY, uy: 0 },
          { nodes: atMinZ, uz: 0 },
        ],
        pointLoads: boundaryPressureLoad(mesh, p),
        cg: { tol: 1e-13, precond: 'jacobi' },
      });
      for (let e = 0; e < mesh.elements.length; e += 1) {
        expect(res.elementStress[e * 6]!).toBeCloseTo(-p, 10);
        expect(res.elementStress[e * 6 + 1]!).toBeCloseTo(-p, 10);
        expect(res.elementStress[e * 6 + 2]!).toBeCloseTo(-p, 10);
        expect(res.elementStress[e * 6 + 3]!).toBeCloseTo(0, 10);
        expect(res.elementStress[e * 6 + 4]!).toBeCloseTo(0, 10);
        expect(res.elementStress[e * 6 + 5]!).toBeCloseTo(0, 10);
        expect(vonMises(res.elementStress, e * 6)).toBeLessThan(1e-9);
      }
      expect(label.length).toBeGreaterThan(0);
    }
  }, 300000);
});
