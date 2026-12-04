// ==========================================================================
// FEM core — surface (face) load assembly for 3-D solids.
//
// Three load models are provided, all writing into a flat 3-DOF-per-node
// load vector (dof = 3·node + component):
//
//   assembleFacePressureLoad3D — normal pressure on the selected boundary
//     faces. The load follows the *follower* outward normal of the face: a
//     positive pressure compresses the body (the traction acts along
//     −n_outward, the same sign convention as the 2-D `assemblePressureLoad`)
//     and a negative pressure pulls outward (tension).
//
//   assembleFaceTraction3D — traction resolved in the rotating local surface
//     frame of the face: tx acts along the outward normal (the follower
//     direction), ty and tz act along the two in-plane tangents, which rotate
//     with the surface.
//
//   assembleGlobalTraction3D — traction in the fixed global x/y/z frame. The
//     direction semantics match `physics/plasticity3d.ts`
//     (`FaceTractionSpec`), but the distribution here is the *consistent*
//     shape-function distribution instead of the lumped area/4 rule used
//     there; the plastic module keeps its own lumped assembly.
//
// Orientation of the outward normal
// ---------------------------------
// `mesh/hex.ts` stores the boundary quads in the local face order of the
// Hex8 element, and that order is not consistently wound: the ζ = −1 face is
// wound counter-clockwise seen from +ζ while the ζ = +1 face is wound
// counter-clockwise seen from +ζ as well, so the stored winding yields an
// inward normal on one of the two. The outward direction is therefore taken
// from the element geometry: the owner element and the local face index are
// found with the face-count method and the natural outward normal of that
// local face is mapped to Cartesian space with the cofactor matrix,
//
//   n_cart ∝ det(J)·J⁻ᵀ·n_ref = cof(J)·n_ref,
//
// whose magnitude is the surface area Jacobian of the face.
//
// Boundary faces that do not belong to a Hex8 element (triangular faces of a
// tetrahedral mesh, user-supplied quads) are integrated with the same
// bilinear/triangle machinery; their outward direction is then taken from the
// mesh centroid, which is exact for convex domains.
// ==========================================================================

import { HexMesh, QuadFace, hexNodeCount } from '../mesh/hex';
import {
  HEX8_LOCAL_FACES,
  Hex8FaceOwner,
  buildHex8FaceOwners,
  createHex8JacobianData,
  hex8FaceKey,
  hex8Jacobian,
} from './hex8Kernel';

/** A surface load applied on the boundary faces carrying the listed tags. */
export interface FacePressureSpec {
  /**
   * Boundary face tags (rectHexMesh convention: 1 x=0, 2 x=w, 3 y=0, 4 y=h,
   * 5 z=0, 6 z=d).
   */
  faces: number[];
  /**
   * Pressure magnitude (force per unit area). A positive value compresses the
   * body — the traction acts along −n_outward, matching the 2-D
   * `assemblePressureLoad` convention; a negative value pulls outward.
   */
  pressure: number | ((x: number, y: number, z: number) => number);
}

/**
 * Traction resolved in the rotating local surface frame of each face:
 * `t = tx·n̂ + ty·t̂₁ + tz·t̂₂` with n̂ the outward unit normal and t̂₁, t̂₂ the
 * two in-plane unit tangents. All components follow the surface, so the load
 * rotates with it.
 */
export interface FaceTractionSpec3D {
  /** Boundary face tags (see `FacePressureSpec.faces`). */
  faces: number[];
  /** Component along the outward (follower) normal. */
  tx?: number | ((x: number, y: number, z: number) => number);
  /** Component along the first in-plane tangent. */
  ty?: number | ((x: number, y: number, z: number) => number);
  /** Component along the second in-plane tangent. */
  tz?: number | ((x: number, y: number, z: number) => number);
}

/**
 * Traction in the fixed global x/y/z frame. Same direction semantics as
 * `physics/plasticity3d.ts` (`FaceTractionSpec`), but distributed with the
 * consistent shape functions instead of the lumped area/4 rule.
 */
export interface GlobalTractionSpec3D {
  /** Boundary face tags (see `FacePressureSpec.faces`). */
  faces: number[];
  /** Global x component of the traction (force per unit area). */
  tx?: number | ((x: number, y: number, z: number) => number);
  /** Global y component of the traction (force per unit area). */
  ty?: number | ((x: number, y: number, z: number) => number);
  /** Global z component of the traction (force per unit area). */
  tz?: number | ((x: number, y: number, z: number) => number);
}

/** 2×2 Gauss rule on the reference square [−1, 1]² (all weights equal 1). */
const FACE_GAUSS: ReadonlyArray<readonly [number, number]> = [
  [-1 / Math.sqrt(3), -1 / Math.sqrt(3)],
  [1 / Math.sqrt(3), -1 / Math.sqrt(3)],
  [1 / Math.sqrt(3), 1 / Math.sqrt(3)],
  [-1 / Math.sqrt(3), 1 / Math.sqrt(3)],
];

/** One surface integration point of a boundary face. */
interface FaceGaussPoint {
  /** Global node indices of the face (3 or 4 entries). */
  nodes: number[];
  /** Shape function values of the face nodes at the integration point. */
  shapes: number[];
  /** Cartesian coordinates of the integration point. */
  x: number;
  y: number;
  z: number;
  /** Outward unit normal. */
  nx: number;
  ny: number;
  nz: number;
  /** First in-plane unit tangent. */
  t1x: number;
  t1y: number;
  t1z: number;
  /** Second in-plane unit tangent (n̂ × t̂₁). */
  t2x: number;
  t2y: number;
  t2z: number;
  /** Surface area factor: dA = area·(parameter measure). */
  area: number;
}

/** Bilinear (Q4) shape functions on the reference square. */
function quadShapes(u: number, v: number, out: Float64Array): void {
  out[0] = ((1 - u) * (1 - v)) / 4;
  out[1] = ((1 + u) * (1 - v)) / 4;
  out[2] = ((1 + u) * (1 + v)) / 4;
  out[3] = ((1 - u) * (1 + v)) / 4;
}

/** ∂N/∂u of the bilinear (Q4) shape functions. */
function quadGradU(v: number, out: Float64Array): void {
  out[0] = -(1 - v) / 4;
  out[1] = (1 - v) / 4;
  out[2] = (1 + v) / 4;
  out[3] = -(1 + v) / 4;
}

/** ∂N/∂v of the bilinear (Q4) shape functions. */
function quadGradV(u: number, out: Float64Array): void {
  out[0] = -(1 - u) / 4;
  out[1] = -(1 + u) / 4;
  out[2] = (1 + u) / 4;
  out[3] = (1 - u) / 4;
}

/** Centroid of all mesh nodes (used to orient faces without an owner). */
function meshCentroid(mesh: HexMesh): [number, number, number] {
  const n = hexNodeCount(mesh);
  if (n === 0) return [0, 0, 0];
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < n; i += 1) {
    x += mesh.nodes[i * 3]!;
    y += mesh.nodes[i * 3 + 1]!;
    z += mesh.nodes[i * 3 + 2]!;
  }
  return [x / n, y / n, z / n];
}

/**
 * Build an orthonormal in-plane frame (t̂₁, t̂₂) for a given unit normal.
 * `raw` is the candidate tangent direction; it is projected onto the plane
 * orthogonal to the normal and normalised.
 */
function inPlaneFrame(
  rawX: number, rawY: number, rawZ: number,
  nx: number, ny: number, nz: number,
): [number, number, number, number, number, number] {
  const dot = rawX * nx + rawY * ny + rawZ * nz;
  let e1x = rawX - dot * nx;
  let e1y = rawY - dot * ny;
  let e1z = rawZ - dot * nz;
  let len = Math.hypot(e1x, e1y, e1z);
  if (!(len > 1e-14)) {
    // Degenerate candidate (tangent parallel to the normal): pick an axis.
    if (Math.abs(nx) < 0.9) {
      e1x = 1 - nx * nx; e1y = -nx * ny; e1z = -nx * nz;
    } else {
      e1x = -ny * nx; e1y = 1 - ny * ny; e1z = -ny * nz;
    }
    len = Math.hypot(e1x, e1y, e1z);
    if (!(len > 1e-14)) {
      e1x = 0; e1y = 0; e1z = 1; len = 1;
    }
  }
  e1x /= len; e1y /= len; e1z /= len;
  const e2x = ny * e1z - nz * e1y;
  const e2y = nz * e1x - nx * e1z;
  const e2z = nx * e1y - ny * e1x;
  return [e1x, e1y, e1z, e2x, e2y, e2z];
}

/** Surface integration points of a Hex8-owned boundary face. */
function hex8FaceGaussPoints(
  mesh: HexMesh,
  owner: Hex8FaceOwner,
  callback: (gp: FaceGaussPoint) => void,
): void {
  const el = mesh.elements[owner.element];
  if (!el) return;
  const lf = HEX8_LOCAL_FACES[owner.localFace];
  if (!lf) return;
  const faceNodes = lf.nodes.map((i) => el.nodes[i]!);
  const jac = createHex8JacobianData();
  const shapes = new Float64Array(4);
  const gp: FaceGaussPoint = {
    nodes: faceNodes,
    shapes: [],
    x: 0, y: 0, z: 0,
    nx: 0, ny: 0, nz: 0,
    t1x: 0, t1y: 0, t1z: 0,
    t2x: 0, t2y: 0, t2z: 0,
    area: 0,
  };

  for (const [u, v] of FACE_GAUSS) {
    const nat = [0, 0, 0];
    nat[lf.fixedAxis] = lf.fixedValue;
    nat[lf.uAxis] = lf.uSign * u;
    nat[lf.vAxis] = lf.vSign * v;
    hex8Jacobian(mesh, el, nat[0]!, nat[1]!, nat[2]!, jac);
    const cof = jac.cof;
    const nRef = lf.naturalNormal;
    // cof·n_ref is the outward normal vector; its magnitude is the surface
    // area Jacobian of the face parametrisation.
    const vx = cof[0]! * nRef[0] + cof[1]! * nRef[1] + cof[2]! * nRef[2];
    const vy = cof[3]! * nRef[0] + cof[4]! * nRef[1] + cof[5]! * nRef[2];
    const vz = cof[6]! * nRef[0] + cof[7]! * nRef[1] + cof[8]! * nRef[2];
    const area = Math.hypot(vx, vy, vz);
    if (!(area > 0)) continue;
    gp.nx = vx / area;
    gp.ny = vy / area;
    gp.nz = vz / area;
    // Tangent along the u natural direction (∂x/∂u = uSign·∂x/∂ξ_uAxis).
    const axis = lf.uAxis;
    const [t1x, t1y, t1z, t2x, t2y, t2z] = inPlaneFrame(
      lf.uSign * jac.J[axis * 3]!,
      lf.uSign * jac.J[axis * 3 + 1]!,
      lf.uSign * jac.J[axis * 3 + 2]!,
      gp.nx, gp.ny, gp.nz,
    );
    gp.t1x = t1x; gp.t1y = t1y; gp.t1z = t1z;
    gp.t2x = t2x; gp.t2y = t2y; gp.t2z = t2z;
    quadShapes(u, v, shapes);
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < 4; i += 1) {
      const nd = faceNodes[i]!;
      x += shapes[i]! * mesh.nodes[nd * 3]!;
      y += shapes[i]! * mesh.nodes[nd * 3 + 1]!;
      z += shapes[i]! * mesh.nodes[nd * 3 + 2]!;
    }
    gp.x = x; gp.y = y; gp.z = z;
    gp.area = area;
    gp.shapes = Array.from(shapes);
    callback(gp);
  }
}

/** Surface integration points of a face without a Hex8 owner. */
function genericFaceGaussPoints(
  mesh: HexMesh,
  face: QuadFace,
  centroid: [number, number, number],
  callback: (gp: FaceGaussPoint) => void,
): void {
  const nodes = Array.from(face.nodes);
  if (nodes.length !== 3 && nodes.length !== 4) {
    throw new Error(
      `fem: surface loads support 3- or 4-node boundary faces (got ${nodes.length} nodes)`,
    );
  }
  const px = (i: number): number => mesh.nodes[nodes[i]! * 3]!;
  const py = (i: number): number => mesh.nodes[nodes[i]! * 3 + 1]!;
  const pz = (i: number): number => mesh.nodes[nodes[i]! * 3 + 2]!;

  // Face centroid (used to orient the outward normal for convex domains).
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < nodes.length; i += 1) {
    cx += px(i); cy += py(i); cz += pz(i);
  }
  cx /= nodes.length; cy /= nodes.length; cz /= nodes.length;

  const gp: FaceGaussPoint = {
    nodes,
    shapes: [],
    x: 0, y: 0, z: 0,
    nx: 0, ny: 0, nz: 0,
    t1x: 0, t1y: 0, t1z: 0,
    t2x: 0, t2y: 0, t2z: 0,
    area: 0,
  };

  if (nodes.length === 3) {
    // Triangle: constant normal, 3-point (mid-edge) rule, exact for a
    // quadratic pressure distribution.
    const e1x = px(1) - px(0), e1y = py(1) - py(0), e1z = pz(1) - pz(0);
    const e2x = px(2) - px(0), e2y = py(2) - py(0), e2z = pz(2) - pz(0);
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const twiceArea = Math.hypot(nx, ny, nz);
    if (!(twiceArea > 0)) return;
    nx /= twiceArea; ny /= twiceArea; nz /= twiceArea;
    // Orient outward: away from the mesh centroid.
    if ((cx - centroid[0]) * nx + (cy - centroid[1]) * ny + (cz - centroid[2]) * nz < 0) {
      nx = -nx; ny = -ny; nz = -nz;
    }
    gp.nx = nx; gp.ny = ny; gp.nz = nz;
    const [t1x, t1y, t1z, t2x, t2y, t2z] = inPlaneFrame(e1x, e1y, e1z, nx, ny, nz);
    gp.t1x = t1x; gp.t1y = t1y; gp.t1z = t1z;
    gp.t2x = t2x; gp.t2y = t2y; gp.t2z = t2z;
    const area = twiceArea / 2;
    const midpoints: Array<[number, number, number[]]> = [
      [0, 1, [0.5, 0.5, 0]],
      [1, 2, [0, 0.5, 0.5]],
      [2, 0, [0.5, 0, 0.5]],
    ];
    for (const [ia, ib, shapes] of midpoints) {
      gp.x = (px(ia) + px(ib)) / 2;
      gp.y = (py(ia) + py(ib)) / 2;
      gp.z = (pz(ia) + pz(ib)) / 2;
      gp.area = area / 3;
      gp.shapes = shapes;
      callback(gp);
    }
    return;
  }

  // Quadrilateral: bilinear map with a 2×2 Gauss rule.
  const shapes = new Float64Array(4);
  const gradU = new Float64Array(4);
  const gradV = new Float64Array(4);
  for (const [u, v] of FACE_GAUSS) {
    quadShapes(u, v, shapes);
    quadGradU(v, gradU);
    quadGradV(u, gradV);
    let x = 0, y = 0, z = 0;
    let dux = 0, duy = 0, duz = 0;
    let dvx = 0, dvy = 0, dvz = 0;
    for (let i = 0; i < 4; i += 1) {
      x += shapes[i]! * px(i);
      y += shapes[i]! * py(i);
      z += shapes[i]! * pz(i);
      dux += gradU[i]! * px(i);
      duy += gradU[i]! * py(i);
      duz += gradU[i]! * pz(i);
      dvx += gradV[i]! * px(i);
      dvy += gradV[i]! * py(i);
      dvz += gradV[i]! * pz(i);
    }
    let nx = duy * dvz - duz * dvy;
    let ny = duz * dvx - dux * dvz;
    let nz = dux * dvy - duy * dvx;
    const area = Math.hypot(nx, ny, nz);
    if (!(area > 0)) continue;
    nx /= area; ny /= area; nz /= area;
    // Orient outward: away from the mesh centroid.
    if ((cx - centroid[0]) * nx + (cy - centroid[1]) * ny + (cz - centroid[2]) * nz < 0) {
      nx = -nx; ny = -ny; nz = -nz;
    }
    gp.nx = nx; gp.ny = ny; gp.nz = nz;
    const [t1x, t1y, t1z, t2x, t2y, t2z] = inPlaneFrame(dux, duy, duz, nx, ny, nz);
    gp.t1x = t1x; gp.t1y = t1y; gp.t1z = t1z;
    gp.t2x = t2x; gp.t2y = t2y; gp.t2z = t2z;
    gp.x = x; gp.y = y; gp.z = z;
    gp.area = area;
    gp.shapes = Array.from(shapes);
    callback(gp);
  }
}

/** Walk the surface integration points of one boundary face. */
function forEachFaceGaussPoint(
  mesh: HexMesh,
  face: QuadFace,
  owners: Map<string, Hex8FaceOwner>,
  centroid: [number, number, number],
  callback: (gp: FaceGaussPoint) => void,
): void {
  const owner = owners.get(hex8FaceKey(face.nodes));
  if (owner && owner.count === 1) {
    hex8FaceGaussPoints(mesh, owner, callback);
    return;
  }
  genericFaceGaussPoints(mesh, face, centroid, callback);
}

/** Resolve an optional scalar-or-callback load component. */
function componentAt(
  value: number | ((x: number, y: number, z: number) => number) | undefined,
  x: number,
  y: number,
  z: number,
): number {
  if (value === undefined) return 0;
  const result = typeof value === 'number' ? value : value(x, y, z);
  if (!Number.isFinite(result)) throw new Error('fem: face load component must be finite');
  return result;
}

/** Check that the load vector is large enough for the mesh. */
function checkLoadVector(mesh: HexMesh, out: Float64Array): void {
  const needed = 3 * hexNodeCount(mesh);
  if (out.length < needed) {
    throw new Error(`fem: load vector too short (${out.length} < ${needed} entries)`);
  }
}

/**
 * Assemble the load vector of a normal pressure applied on the selected
 * boundary faces. The traction follows the follower outward normal of each
 * face; a positive pressure compresses the body (acts along −n_outward) and a
 * negative pressure pulls outward. The result is accumulated into `out`.
 */
export function assembleFacePressureLoad3D(
  mesh: HexMesh,
  spec: FacePressureSpec | FacePressureSpec[],
  out: Float64Array,
): void {
  checkLoadVector(mesh, out);
  const specs = Array.isArray(spec) ? spec : [spec];
  const owners = buildHex8FaceOwners(mesh);
  const centroid = meshCentroid(mesh);
  for (const s of specs) {
    const wanted = new Set(s.faces);
    const pressureSpec = s.pressure;
    const pressureAt = typeof pressureSpec === 'number'
      ? (): number => pressureSpec
      : (x: number, y: number, z: number): number => pressureSpec(x, y, z);
    for (const face of mesh.boundaryFaces) {
      if (!wanted.has(face.tag)) continue;
      forEachFaceGaussPoint(mesh, face, owners, centroid, (gp) => {
        const p = pressureAt(gp.x, gp.y, gp.z);
        if (!Number.isFinite(p)) throw new Error('fem: face pressure must be finite');
        // Positive pressure is compressive: the traction acts along −n_outward.
        const scale = -p * gp.area;
        for (let i = 0; i < gp.nodes.length; i += 1) {
          const w = gp.shapes[i]! * scale;
          const nd = gp.nodes[i]!;
          out[3 * nd] = out[3 * nd]! + w * gp.nx;
          out[3 * nd + 1] = out[3 * nd + 1]! + w * gp.ny;
          out[3 * nd + 2] = out[3 * nd + 2]! + w * gp.nz;
        }
      });
    }
  }
}

/**
 * Assemble the load vector of a traction resolved in the rotating local
 * surface frame of the selected boundary faces:
 * `t = tx·n̂ + ty·t̂₁ + tz·t̂₂`. The result is accumulated into `out`.
 */
export function assembleFaceTraction3D(
  mesh: HexMesh,
  spec: FaceTractionSpec3D | FaceTractionSpec3D[],
  out: Float64Array,
): void {
  checkLoadVector(mesh, out);
  const specs = Array.isArray(spec) ? spec : [spec];
  const owners = buildHex8FaceOwners(mesh);
  const centroid = meshCentroid(mesh);
  for (const s of specs) {
    const wanted = new Set(s.faces);
    for (const face of mesh.boundaryFaces) {
      if (!wanted.has(face.tag)) continue;
      forEachFaceGaussPoint(mesh, face, owners, centroid, (gp) => {
        const tx = componentAt(s.tx, gp.x, gp.y, gp.z);
        const ty = componentAt(s.ty, gp.x, gp.y, gp.z);
        const tz = componentAt(s.tz, gp.x, gp.y, gp.z);
        const vx = tx * gp.nx + ty * gp.t1x + tz * gp.t2x;
        const vy = tx * gp.ny + ty * gp.t1y + tz * gp.t2y;
        const vz = tx * gp.nz + ty * gp.t1z + tz * gp.t2z;
        for (let i = 0; i < gp.nodes.length; i += 1) {
          const w = gp.shapes[i]! * gp.area;
          const nd = gp.nodes[i]!;
          out[3 * nd] = out[3 * nd]! + w * vx;
          out[3 * nd + 1] = out[3 * nd + 1]! + w * vy;
          out[3 * nd + 2] = out[3 * nd + 2]! + w * vz;
        }
      });
    }
  }
}

/**
 * Assemble the load vector of a traction in the fixed global x/y/z frame
 * applied on the selected boundary faces. The direction semantics match
 * `physics/plasticity3d.ts` (`FaceTractionSpec`), but the nodal distribution
 * is the consistent shape-function distribution instead of the lumped
 * area/4 rule used there. The result is accumulated into `out`.
 */
export function assembleGlobalTraction3D(
  mesh: HexMesh,
  spec: GlobalTractionSpec3D | GlobalTractionSpec3D[],
  out: Float64Array,
): void {
  checkLoadVector(mesh, out);
  const specs = Array.isArray(spec) ? spec : [spec];
  const owners = buildHex8FaceOwners(mesh);
  const centroid = meshCentroid(mesh);
  for (const s of specs) {
    const wanted = new Set(s.faces);
    for (const face of mesh.boundaryFaces) {
      if (!wanted.has(face.tag)) continue;
      forEachFaceGaussPoint(mesh, face, owners, centroid, (gp) => {
        const vx = componentAt(s.tx, gp.x, gp.y, gp.z);
        const vy = componentAt(s.ty, gp.x, gp.y, gp.z);
        const vz = componentAt(s.tz, gp.x, gp.y, gp.z);
        for (let i = 0; i < gp.nodes.length; i += 1) {
          const w = gp.shapes[i]! * gp.area;
          const nd = gp.nodes[i]!;
          out[3 * nd] = out[3 * nd]! + w * vx;
          out[3 * nd + 1] = out[3 * nd + 1]! + w * vy;
          out[3 * nd + 2] = out[3 * nd + 2]! + w * vz;
        }
      });
    }
  }
}
