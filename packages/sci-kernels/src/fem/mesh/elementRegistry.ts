// ==========================================================================
// FEM core — registry of 3-D solid element types.
//
// The registry is the single place that knows, for a given element kind:
//   - how many nodes the element carries (and how many of them are corners),
//   - the polynomial order of its shape functions,
//   - how many Gauss points its stiffness integration uses,
//   - whether the element may be used for linear elasticity / elastoplasticity.
//
// `detectElementType` performs the automatic identification required by
// R1.1 ("与 Tet4/Hex8 共存：单元类型自动识别") by looking at the local
// node count of the elements of a mesh.
// ==========================================================================

import {
  SolidElementKind,
  elementCornerCountFor,
  elementNodeCountFor,
  elementOrderFor,
} from './elements';

/** Static description of one element type. */
export interface ElementTypeDescriptor {
  /** Discriminant of the element family. */
  kind: SolidElementKind;
  /** Human readable name, e.g. "Quadratic tetrahedron". */
  name: string;
  /** Number of corner (vertex) nodes. */
  cornerCount: number;
  /** Total number of local nodes (corners + mid-side nodes). */
  totalNodeCount: number;
  /** Polynomial order of the shape functions (1 = linear, 2 = quadratic). */
  order: 1 | 2;
  /** Spatial dimension of the element. */
  dimension: 3;
  /** Short description of the shape-function family. */
  shapeFunctions: string;
  /** Number of Gauss points used by the stiffness/mass integration. */
  gaussPointCount: number;
  /** Whether the element may be used for (linear) elasticity. */
  supportsElasticity: boolean;
  /** Whether the element may be used for J2 elastoplasticity. */
  supportsPlasticity: boolean;
}

const registry = new Map<SolidElementKind, ElementTypeDescriptor>();

/** Register (or replace) the descriptor of an element type. */
export function registerElementType(kind: SolidElementKind, descriptor: ElementTypeDescriptor): void {
  if (descriptor.kind !== kind) {
    throw new Error(`fem: element descriptor kind "${descriptor.kind}" does not match "${kind}"`);
  }
  registry.set(kind, descriptor);
}

/** Descriptor of an element type; throws when the kind is unknown. */
export function getElementType(kind: SolidElementKind): ElementTypeDescriptor {
  const found = registry.get(kind);
  if (!found) throw new Error(`fem: element type "${kind}" is not registered`);
  return found;
}

/** All registered element types, in registration order. */
export function listElementTypes(): ElementTypeDescriptor[] {
  return [...registry.values()];
}

/**
 * Identify the element type of a mesh from the local node count of its
 * elements. Throws when the elements are inconsistent or use an unknown
 * node count.
 */
export function detectElementType(elements: ArrayLike<{ nodes: number[] }>): SolidElementKind {
  if (elements.length === 0) throw new Error('fem: cannot detect the element type of an empty mesh');
  const count = elements[0]!.nodes.length;
  for (let i = 1; i < elements.length; i += 1) {
    if (elements[i]!.nodes.length !== count) {
      throw new Error('fem: cannot detect the element type of a mesh with mixed element sizes');
    }
  }
  switch (count) {
    case 4: return 'tet4';
    case 8: return 'hex8';
    case 10: return 'tet10';
    case 20: return 'hex20';
    default:
      throw new Error(`fem: unsupported element size ${count} nodes`);
  }
}

/** Identify the element type of a mesh given as a plain element list. */
export function detectElementTypeOf(elements: ArrayLike<{ nodes: number[] }>): ElementTypeDescriptor {
  return getElementType(detectElementType(elements));
}

/** One-line, UI friendly description of an element type. */
export function describeElementType(kind: SolidElementKind): string {
  const d = getElementType(kind);
  return `${d.name} (${d.kind}, ${d.totalNodeCount} nodes, order ${d.order}, ${d.gaussPointCount} Gauss points)`;
}

// ---- built-in element types ------------------------------------------------

registerElementType('tet4', {
  kind: 'tet4',
  name: 'Linear tetrahedron',
  cornerCount: elementCornerCountFor('tet4'),
  totalNodeCount: elementNodeCountFor('tet4'),
  order: elementOrderFor('tet4'),
  dimension: 3,
  shapeFunctions: 'linear barycentric (4 corners)',
  gaussPointCount: 4,
  supportsElasticity: true,
  supportsPlasticity: true,
});

registerElementType('tet10', {
  kind: 'tet10',
  name: 'Quadratic tetrahedron',
  cornerCount: elementCornerCountFor('tet10'),
  totalNodeCount: elementNodeCountFor('tet10'),
  order: elementOrderFor('tet10'),
  dimension: 3,
  shapeFunctions: 'quadratic barycentric (4 corners + 6 edge mid-points)',
  gaussPointCount: 5,
  supportsElasticity: true,
  supportsPlasticity: true,
});

registerElementType('hex8', {
  kind: 'hex8',
  name: 'Trilinear hexahedron',
  cornerCount: elementCornerCountFor('hex8'),
  totalNodeCount: elementNodeCountFor('hex8'),
  order: elementOrderFor('hex8'),
  dimension: 3,
  shapeFunctions: 'trilinear (8 corners)',
  gaussPointCount: 8,
  supportsElasticity: true,
  supportsPlasticity: true,
});

registerElementType('hex20', {
  kind: 'hex20',
  name: 'Quadratic hexahedron',
  cornerCount: elementCornerCountFor('hex20'),
  totalNodeCount: elementNodeCountFor('hex20'),
  order: elementOrderFor('hex20'),
  dimension: 3,
  shapeFunctions: 'serendipity (8 corners + 12 edge mid-points)',
  gaussPointCount: 27,
  supportsElasticity: true,
  supportsPlasticity: true,
});
