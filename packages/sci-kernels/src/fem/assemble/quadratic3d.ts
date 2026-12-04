// ==========================================================================
// FEM core — assembly of the 3-D solid element matrices.
//
// Supports the linear tetrahedron (Tet4), the quadratic tetrahedron (Tet10)
// and the quadratic hexahedron (Hex20). The linear hexahedron (Hex8) is
// served by the legacy assembler in `physics/elasticity3d.ts`, which this
// module dispatches to after converting the generic mesh back to the
// `HexMesh` record.
//
// Degrees of freedom: three per node, `dof = 3·node + component`. Every
// node of the mesh owns DOFs — for the quadratic elements that includes the
// edge mid-points, which are shared between the neighbouring elements
// through the global node numbering.
//
// Stiffness:  ke = Σ_gp w·detJ·Bᵀ·D·B  (6-component engineering-shear
// Voigt strain-displacement matrix B).
// Mass:      me = ρ·Σ_gp w·detJ·N_a·N_b (consistent mass matrix).
// ==========================================================================

import { CsrBuilder, CsrMatrix } from './stiffness';
import { addHex8Stiffness, isotropicD3D } from '../physics/elasticity3d';
import {
  SolidElementKind,
  SolidMesh,
  solidMeshToHex8,
} from '../mesh/elements';
import {
  HEX_QUADRATURE_2,
  HEX_QUADRATURE_3,
  TET_QUADRATURE_DEGREE2,
  TET_QUADRATURE_DEGREE4,
  hex8Shape,
  hex20Shape,
  tet10ShapeNatural,
  tet4Shape,
} from '../mesh/quadratic3d';

/** Per-element material data (constant over an element). */
export type ElementMaterial = number | ((tag: number) => number);

function materialAt(material: ElementMaterial, tag: number): number {
  return typeof material === 'function' ? material(tag) : material;
}

/**
 * Fill the 6×ndof strain–displacement matrix from the Cartesian gradients
 * of the shape functions (engineering-shear Voigt convention).
 */
function fillB3D(
  B: Float64Array,
  ndof: number,
  gradX: Float64Array,
  gradY: Float64Array,
  gradZ: Float64Array,
  nodeCount: number,
): void {
  B.fill(0);
  for (let a = 0; a < nodeCount; a += 1) {
    const col = 3 * a;
    const dx = gradX[a]!;
    const dy = gradY[a]!;
    const dz = gradZ[a]!;
    B[0 * ndof + col] = dx;
    B[1 * ndof + col + 1] = dy;
    B[2 * ndof + col + 2] = dz;
    B[3 * ndof + col] = dy;
    B[3 * ndof + col + 1] = dx;
    B[4 * ndof + col + 1] = dz;
    B[4 * ndof + col + 2] = dy;
    B[5 * ndof + col] = dz;
    B[5 * ndof + col + 2] = dx;
  }
}

/** Accumulate w·detJ·Bᵀ·D·B into the element stiffness matrix. */
function accumulateStiffness(
  ke: Float64Array,
  B: Float64Array,
  D: Float64Array,
  ndof: number,
  scale: number,
): void {
  const DB = new Float64Array(6 * ndof);
  for (let r = 0; r < 6; r += 1) {
    for (let c = 0; c < ndof; c += 1) {
      let s = 0;
      for (let k = 0; k < 6; k += 1) s += D[r * 6 + k]! * B[k * ndof + c]!;
      DB[r * ndof + c] = s;
    }
  }
  for (let a = 0; a < ndof; a += 1) {
    for (let b = 0; b < ndof; b += 1) {
      let s = 0;
      for (let k = 0; k < 6; k += 1) s += B[k * ndof + a]! * DB[k * ndof + b]!;
      ke[a * ndof + b] = ke[a * ndof + b]! + scale * s;
    }
  }
}

/** Scatter an element matrix into the global CSR builder. */
function scatterElement(
  builder: CsrBuilder,
  elNodes: number[],
  ke: Float64Array,
): void {
  const nodeCount = elNodes.length;
  const ndof = 3 * nodeCount;
  for (let a = 0; a < nodeCount; a += 1) {
    for (let b = 0; b < nodeCount; b += 1) {
      const rowNode = elNodes[a]!;
      const colNode = elNodes[b]!;
      for (let ca = 0; ca < 3; ca += 1) {
        for (let cb = 0; cb < 3; cb += 1) {
          const value = ke[(3 * a + ca) * ndof + (3 * b + cb)]!;
          builder.add(3 * rowNode + ca, 3 * colNode + cb, value);
        }
      }
    }
  }
}

/** Gather the coordinates of one element into a flat array. */
function gatherCoordinates(mesh: SolidMesh, elNodes: number[]): Float64Array {
  const coords = new Float64Array(elNodes.length * 3);
  for (let a = 0; a < elNodes.length; a += 1) {
    const n = elNodes[a]!;
    coords[a * 3] = mesh.nodes[n * 3]!;
    coords[a * 3 + 1] = mesh.nodes[n * 3 + 1]!;
    coords[a * 3 + 2] = mesh.nodes[n * 3 + 2]!;
  }
  return coords;
}

/** Cartesian gradients of an element at one natural point. */
interface ElementPoint {
  det: number;
  gradX: Float64Array;
  gradY: Float64Array;
  gradZ: Float64Array;
  /** Shape-function values at the same point (used by the mass matrix). */
  n: number[];
}

/** Jacobian and gradients of a tetrahedron at (ξ,η,ζ). */
function tetPoint(
  coords: Float64Array,
  xi: number,
  eta: number,
  zeta: number,
  quadratic: boolean,
): ElementPoint {
  const shape = quadratic
    ? tet10ShapeNatural(xi, eta, zeta)
    : tet4Shape([1 - xi - eta - zeta, xi, eta, zeta]);
  const nodeCount = quadratic ? 10 : 4;
  const J = new Float64Array(9);
  for (let a = 0; a < nodeCount; a += 1) {
    const px = coords[a * 3]!;
    const py = coords[a * 3 + 1]!;
    const pz = coords[a * 3 + 2]!;
    const gx = shape.dxi[a]!;
    const gy = shape.deta[a]!;
    const gz = shape.dzeta[a]!;
    J[0] = J[0]! + gx * px; J[1] = J[1]! + gx * py; J[2] = J[2]! + gx * pz;
    J[3] = J[3]! + gy * px; J[4] = J[4]! + gy * py; J[5] = J[5]! + gy * pz;
    J[6] = J[6]! + gz * px; J[7] = J[7]! + gz * py; J[8] = J[8]! + gz * pz;
  }
  const det =
    J[0]! * (J[4]! * J[8]! - J[5]! * J[7]!) -
    J[1]! * (J[3]! * J[8]! - J[5]! * J[6]!) +
    J[2]! * (J[3]! * J[7]! - J[4]! * J[6]!);
  if (!Number.isFinite(det) || det <= 0) {
    throw new Error('fem: degenerate tetrahedron Jacobian (negative or zero volume)');
  }
  // ∂N/∂x uses the first row of J⁻¹, ∂N/∂y the second, ∂N/∂z the third.
  const gradX = new Float64Array(nodeCount);
  const gradY = new Float64Array(nodeCount);
  const gradZ = new Float64Array(nodeCount);
  const i00 = (J[4]! * J[8]! - J[5]! * J[7]!) / det;
  const i01 = (J[2]! * J[7]! - J[1]! * J[8]!) / det;
  const i02 = (J[1]! * J[5]! - J[2]! * J[4]!) / det;
  const i10 = (J[5]! * J[6]! - J[3]! * J[8]!) / det;
  const i11 = (J[0]! * J[8]! - J[2]! * J[6]!) / det;
  const i12 = (J[2]! * J[3]! - J[0]! * J[5]!) / det;
  const i20 = (J[3]! * J[7]! - J[4]! * J[6]!) / det;
  const i21 = (J[1]! * J[6]! - J[0]! * J[7]!) / det;
  const i22 = (J[0]! * J[4]! - J[1]! * J[3]!) / det;
  for (let a = 0; a < nodeCount; a += 1) {
    const gx = shape.dxi[a]!;
    const gy = shape.deta[a]!;
    const gz = shape.dzeta[a]!;
    gradX[a] = i00 * gx + i01 * gy + i02 * gz;
    gradY[a] = i10 * gx + i11 * gy + i12 * gz;
    gradZ[a] = i20 * gx + i21 * gy + i22 * gz;
  }
  return { det, gradX, gradY, gradZ, n: shape.n };
}

/** Jacobian and gradients of a hexahedron at (ξ,η,ζ). */
function hexPoint(
  coords: Float64Array,
  xi: number,
  eta: number,
  zeta: number,
  quadratic: boolean,
): ElementPoint {
  const shape = quadratic ? hex20Shape(xi, eta, zeta) : hex8Shape(xi, eta, zeta);
  const nodeCount = quadratic ? 20 : 8;
  const J = new Float64Array(9);
  for (let a = 0; a < nodeCount; a += 1) {
    const px = coords[a * 3]!;
    const py = coords[a * 3 + 1]!;
    const pz = coords[a * 3 + 2]!;
    const gx = shape.dxi[a]!;
    const gy = shape.deta[a]!;
    const gz = shape.dzeta[a]!;
    J[0] = J[0]! + gx * px; J[1] = J[1]! + gx * py; J[2] = J[2]! + gx * pz;
    J[3] = J[3]! + gy * px; J[4] = J[4]! + gy * py; J[5] = J[5]! + gy * pz;
    J[6] = J[6]! + gz * px; J[7] = J[7]! + gz * py; J[8] = J[8]! + gz * pz;
  }
  const det =
    J[0]! * (J[4]! * J[8]! - J[5]! * J[7]!) -
    J[1]! * (J[3]! * J[8]! - J[5]! * J[6]!) +
    J[2]! * (J[3]! * J[7]! - J[4]! * J[6]!);
  if (!Number.isFinite(det) || det <= 0) {
    throw new Error('fem: degenerate hexahedron Jacobian (negative or zero volume)');
  }
  // ∂N/∂x uses the first row of J⁻¹, ∂N/∂y the second, ∂N/∂z the third.
  const gradX = new Float64Array(nodeCount);
  const gradY = new Float64Array(nodeCount);
  const gradZ = new Float64Array(nodeCount);
  const i00 = (J[4]! * J[8]! - J[5]! * J[7]!) / det;
  const i01 = (J[2]! * J[7]! - J[1]! * J[8]!) / det;
  const i02 = (J[1]! * J[5]! - J[2]! * J[4]!) / det;
  const i10 = (J[5]! * J[6]! - J[3]! * J[8]!) / det;
  const i11 = (J[0]! * J[8]! - J[2]! * J[6]!) / det;
  const i12 = (J[2]! * J[3]! - J[0]! * J[5]!) / det;
  const i20 = (J[3]! * J[7]! - J[4]! * J[6]!) / det;
  const i21 = (J[1]! * J[6]! - J[0]! * J[7]!) / det;
  const i22 = (J[0]! * J[4]! - J[1]! * J[3]!) / det;
  for (let a = 0; a < nodeCount; a += 1) {
    const gx = shape.dxi[a]!;
    const gy = shape.deta[a]!;
    const gz = shape.dzeta[a]!;
    gradX[a] = i00 * gx + i01 * gy + i02 * gz;
    gradY[a] = i10 * gx + i11 * gy + i12 * gz;
    gradZ[a] = i20 * gx + i21 * gy + i22 * gz;
  }
  return { det, gradX, gradY, gradZ, n: shape.n };
}

/**
 * Add the stiffness contribution of every linear tetrahedron of `mesh` to
 * `builder` (3 DOF per node).
 */
export function addTet4Stiffness(
  mesh: SolidMesh,
  E: ElementMaterial,
  nu: ElementMaterial,
  builder: CsrBuilder,
): void {
  if (mesh.kind !== 'tet4') throw new Error('fem: addTet4Stiffness expects a tet4 mesh');
  const ndof = 12;
  const B = new Float64Array(6 * ndof);
  const ke = new Float64Array(ndof * ndof);
  for (const el of mesh.elements) {
    const elNodes = el.nodes;
    const D = isotropicD3D(materialAt(E, el.tag), materialAt(nu, el.tag));
    const coords = gatherCoordinates(mesh, elNodes);
    ke.fill(0);
    for (const qp of TET_QUADRATURE_DEGREE2) {
      const jac = tetPoint(coords, qp.L[1]!, qp.L[2]!, qp.L[3]!, false);
      fillB3D(B, ndof, jac.gradX, jac.gradY, jac.gradZ, 4);
      accumulateStiffness(ke, B, D, ndof, qp.weight * jac.det);
    }
    scatterElement(builder, elNodes, ke);
  }
}

/**
 * Add the stiffness contribution of every quadratic tetrahedron of `mesh` to
 * `builder` (3 DOF per node — the edge mid-points own DOFs as well).
 */
export function addTet10Stiffness(
  mesh: SolidMesh,
  E: ElementMaterial,
  nu: ElementMaterial,
  builder: CsrBuilder,
): void {
  if (mesh.kind !== 'tet10') throw new Error('fem: addTet10Stiffness expects a tet10 mesh');
  const ndof = 30;
  const B = new Float64Array(6 * ndof);
  const ke = new Float64Array(ndof * ndof);
  for (const el of mesh.elements) {
    const elNodes = el.nodes;
    const D = isotropicD3D(materialAt(E, el.tag), materialAt(nu, el.tag));
    const coords = gatherCoordinates(mesh, elNodes);
    ke.fill(0);
    for (const qp of TET_QUADRATURE_DEGREE4) {
      const jac = tetPoint(coords, qp.L[1]!, qp.L[2]!, qp.L[3]!, true);
      fillB3D(B, ndof, jac.gradX, jac.gradY, jac.gradZ, 10);
      accumulateStiffness(ke, B, D, ndof, qp.weight * jac.det);
    }
    scatterElement(builder, elNodes, ke);
  }
}

/**
 * Add the stiffness contribution of every quadratic hexahedron of `mesh` to
 * `builder` (3 DOF per node — the edge mid-points own DOFs as well).
 */
export function addHex20Stiffness(
  mesh: SolidMesh,
  E: ElementMaterial,
  nu: ElementMaterial,
  builder: CsrBuilder,
): void {
  if (mesh.kind !== 'hex20') throw new Error('fem: addHex20Stiffness expects a hex20 mesh');
  const ndof = 60;
  const B = new Float64Array(6 * ndof);
  const ke = new Float64Array(ndof * ndof);
  for (const el of mesh.elements) {
    const elNodes = el.nodes;
    const D = isotropicD3D(materialAt(E, el.tag), materialAt(nu, el.tag));
    const coords = gatherCoordinates(mesh, elNodes);
    ke.fill(0);
    for (const qp of HEX_QUADRATURE_3) {
      const jac = hexPoint(coords, qp.xi, qp.eta, qp.zeta, true);
      fillB3D(B, ndof, jac.gradX, jac.gradY, jac.gradZ, 20);
      accumulateStiffness(ke, B, D, ndof, qp.weight * jac.det);
    }
    scatterElement(builder, elNodes, ke);
  }
}

/** Assemble the stiffness matrix of any supported solid mesh. */
export function assembleQuadratic3DStiffness(
  mesh: SolidMesh,
  E: ElementMaterial,
  nu: ElementMaterial,
): CsrMatrix {
  const nodeCount = mesh.nodes.length / 3;
  const ndof = 3 * nodeCount;
  const builder = new CsrBuilder(ndof, ndof);
  switch (mesh.kind) {
    case 'tet4':
      addTet4Stiffness(mesh, E, nu, builder);
      break;
    case 'tet10':
      addTet10Stiffness(mesh, E, nu, builder);
      break;
    case 'hex8':
      // The legacy Hex8 assembler is reused; it works on the `HexMesh` record.
      addHex8Stiffness(solidMeshToHex8(mesh), E, nu, builder);
      break;
    case 'hex20':
      addHex20Stiffness(mesh, E, nu, builder);
      break;
    default:
      throw new Error(`fem: unsupported solid mesh kind "${(mesh as SolidMesh).kind}"`);
  }
  return builder.toCsr();
}

/**
 * Consistent mass matrix of a solid mesh (3 DOF per node).
 */
export function assembleQuadratic3DMass(mesh: SolidMesh, density: number): CsrMatrix {
  const nodeCount = mesh.nodes.length / 3;
  const ndof = 3 * nodeCount;
  const builder = new CsrBuilder(ndof, ndof);
  for (const el of mesh.elements) {
    const elNodes = el.nodes;
    const localCount = elNodes.length;
    const localDof = 3 * localCount;
    const me = new Float64Array(localDof * localDof);
    const coords = gatherCoordinates(mesh, elNodes);
    const isTet = mesh.kind === 'tet4' || mesh.kind === 'tet10';
    const quadratic = mesh.kind === 'tet10' || mesh.kind === 'hex20';
    const points = isTet
      ? (quadratic ? TET_QUADRATURE_DEGREE4 : TET_QUADRATURE_DEGREE2)
      : (quadratic ? HEX_QUADRATURE_3 : HEX_QUADRATURE_2);
    for (const qp of points) {
      let point: ElementPoint;
      if (isTet) {
        const tqp = qp as { L: number[]; weight: number };
        point = tetPoint(coords, tqp.L[1]!, tqp.L[2]!, tqp.L[3]!, quadratic);
      } else {
        const hqp = qp as { xi: number; eta: number; zeta: number; weight: number };
        point = hexPoint(coords, hqp.xi, hqp.eta, hqp.zeta, quadratic);
      }
      const scale = density * qp.weight * point.det;
      for (let a = 0; a < localCount; a += 1) {
        for (let b = 0; b < localCount; b += 1) {
          const value = scale * point.n[a]! * point.n[b]!;
          for (let c = 0; c < 3; c += 1) {
            const row = 3 * a + c;
            const col = 3 * b + c;
            me[row * localDof + col] = me[row * localDof + col]! + value;
          }
        }
      }
    }
    scatterElement(builder, elNodes, me);
  }
  return builder.toCsr();
}

/**
 * Consistent nodal force vector of a constant body force (force per unit
 * reference volume). The load of an element is distributed with the shape
 * functions, i.e. f_a = ∫ N_a dV, which is exact for the quadratic
 * elements.
 */
export function assembleSolidBodyForce(
  mesh: SolidMesh,
  fx: number,
  fy: number,
  fz: number,
): Float64Array {
  const nodeCount = mesh.nodes.length / 3;
  const load = new Float64Array(3 * nodeCount);
  for (const el of mesh.elements) {
    const elNodes = el.nodes;
    const localCount = elNodes.length;
    const coords = gatherCoordinates(mesh, elNodes);
    const isTet = mesh.kind === 'tet4' || mesh.kind === 'tet10';
    const quadratic = mesh.kind === 'tet10' || mesh.kind === 'hex20';
    const points = isTet
      ? (quadratic ? TET_QUADRATURE_DEGREE4 : TET_QUADRATURE_DEGREE2)
      : (quadratic ? HEX_QUADRATURE_3 : HEX_QUADRATURE_2);
    for (const qp of points) {
      let point: ElementPoint;
      if (isTet) {
        const tqp = qp as { L: number[]; weight: number };
        point = tetPoint(coords, tqp.L[1]!, tqp.L[2]!, tqp.L[3]!, quadratic);
      } else {
        const hqp = qp as { xi: number; eta: number; zeta: number; weight: number };
        point = hexPoint(coords, hqp.xi, hqp.eta, hqp.zeta, quadratic);
      }
      const scale = qp.weight * point.det;
      for (let a = 0; a < localCount; a += 1) {
        const node = elNodes[a]!;
        const w = scale * point.n[a]!;
        load[3 * node] = load[3 * node]! + w * fx;
        load[3 * node + 1] = load[3 * node + 1]! + w * fy;
        load[3 * node + 2] = load[3 * node + 2]! + w * fz;
      }
    }
  }
  return load;
}

/**
 * Volume of every element of a solid mesh, obtained from the quadrature.
 */
export function computeElementVolumes(mesh: SolidMesh): Float64Array {
  const volumes = new Float64Array(mesh.elements.length);
  for (let e = 0; e < mesh.elements.length; e += 1) {
    const el = mesh.elements[e]!;
    const coords = gatherCoordinates(mesh, el.nodes);
    const isTet = mesh.kind === 'tet4' || mesh.kind === 'tet10';
    const quadratic = mesh.kind === 'tet10' || mesh.kind === 'hex20';
    let volume = 0;
    if (isTet) {
      const points = quadratic ? TET_QUADRATURE_DEGREE4 : TET_QUADRATURE_DEGREE2;
      for (const qp of points) {
        volume += qp.weight * tetPoint(coords, qp.L[1]!, qp.L[2]!, qp.L[3]!, quadratic).det;
      }
    } else {
      const points = quadratic ? HEX_QUADRATURE_3 : HEX_QUADRATURE_2;
      for (const qp of points) {
        volume += qp.weight * hexPoint(coords, qp.xi, qp.eta, qp.zeta, quadratic).det;
      }
    }
    volumes[e] = volume;
  }
  return volumes;
}

/** Element kinds that the assembler understands. */
export const SUPPORTED_SOLID_KINDS: readonly SolidElementKind[] = ['tet4', 'tet10', 'hex8', 'hex20'];
