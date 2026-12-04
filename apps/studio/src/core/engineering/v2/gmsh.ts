// ==========================================================================
// V2 / R4.1 — Gmsh 3D meshing integration (pure TS, no Gmsh dependency)
// ==========================================================================
//
// This module separates the two halves of a Gmsh workflow:
//
//   1. buildGmshGeo() turns a lightweight EngineeringGeometry into a
//      deterministic `.geo` script (points, curves, physical groups, size
//      field, Tet4/Tet10 element order). No host, process or DOM is needed.
//   2. GmshRunner is an injection point for the actual solver: a desktop
//      Electron IPC bridge, a user-installed CLI, or a browser workflow where
//      the user uploads an already generated `.msh` (see ./gmshRunner.ts).
//
// Gmsh is GPL-licensed, so this repository never bundles its binary. See
// gmshDistributionDecision() for the recorded distribution decision. The
// parser reused here (../formats/gmsh) supports ASCII MSH 2.2 and 4.1 only.
// ==========================================================================

import { parseGmsh } from '../formats/gmsh';
import type {
  EngineeringGeometry,
  EngineeringGroup,
  EngineeringStudy,
} from '../types';

/** Options controlling the generated `.geo` script and mesh validation. */
export interface GmshMeshOptions {
  /** Only 3D volume meshing is supported by this adapter. */
  dimension: 3;
  /** 1 => Tet4, 2 => Tet10. */
  elementOrder: 1 | 2;
  /** Global characteristic length, or a per-point size callback. */
  meshSize?: number | ((x: number, y: number, z: number) => number);
  /** Label of the background size field written into the script. */
  sizeFieldName?: string;
  /**
   * Physical groups to declare in the script. `entities` holds the 1-based
   * elementary tags assigned to geometry.entities in their original order.
   */
  physicalGroups?: Array<{
    dimension: 0 | 1 | 2 | 3;
    tag: number;
    name: string;
    entities: number[];
  }>;
  /** Named entity selections; exported as physical groups and as metadata. */
  namedSelections?: Record<string, number[]>;
}

/** Arguments forwarded to an injected Gmsh runner. */
export interface GmshRunOptions {
  executable?: string;
  cwd?: string;
  timeoutMs?: number;
}

export interface GmshRunResult {
  /** ASCII .msh text produced by Gmsh (or supplied by the user). */
  msh: string;
  /** Combined stdout/stderr from the runner. */
  log: string;
}

export type GmshDetectionStatus = 'available' | 'unavailable' | 'unknown';

export interface GmshDetection {
  available: boolean;
  status: GmshDetectionStatus;
  executable?: string;
  version?: string;
  message: string;
}

export interface GmshDetectOptions {
  executable?: string;
}

/** Implement this in the host that owns the Gmsh binary. */
export interface GmshRunner {
  run(geo: string, options?: GmshRunOptions): Promise<GmshRunResult>;
  /** Optional probe; without it detectGmshInstall() reports 'unknown'. */
  detect?(options?: GmshDetectOptions): Promise<GmshDetection>;
}

export class GmshMeshError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GmshMeshError';
  }
}

const PHYSICAL_KEYWORD = ['Point', 'Line', 'Surface', 'Volume'] as const;

/** Format numbers without locale grouping or exponent noise, deterministically. */
function fmt(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Number(value.toFixed(9));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function escapeName(name: string): string {
  return name.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function pointKey(point: readonly [number, number, number]): string {
  return `${fmt(point[0])},${fmt(point[1])},${fmt(point[2])}`;
}

/** Infer the physical-group dimension of a named selection from its entities. */
function selectionDimension(geometry: EngineeringGeometry, entities: readonly number[]): 0 | 1 {
  const allPoints = entities.every((tag) => geometry.entities[tag - 1]?.kind === 'point');
  return entities.length > 0 && allPoints ? 0 : 1;
}

/**
 * Generate a deterministic Gmsh `.geo` script from a lightweight geometry.
 * Same input (including option order) always produces byte-identical output.
 */
export function buildGmshGeo(
  geometry: EngineeringGeometry,
  options: GmshMeshOptions,
): string {
  if (options.dimension !== 3) {
    throw new GmshMeshError(`only 3D meshing is supported, got dimension ${String(options.dimension)}`);
  }
  if (options.elementOrder !== 1 && options.elementOrder !== 2) {
    throw new GmshMeshError(`invalid element order ${String(options.elementOrder)}`);
  }

  const header: string[] = [
    '// Ergalics Studio v2 — generated Gmsh script (deterministic)',
    `// geometry: ${geometry.sourceFormat} / ${geometry.schema}`,
    'Mesh.MshFileVersion = 4.1;',
    `Mesh.ElementOrder = ${options.elementOrder};`,
    'Mesh.Algorithm3D = 1;',
    'Mesh.Optimize = 1;',
  ];
  if (typeof options.meshSize === 'function') {
    header.push('Mesh.CharacteristicLengthFromPoints = 1;');
  }
  header.push(`// size field: ${options.sizeFieldName ?? 'default'}`);

  const pointDefs: string[] = [];
  const pointTags = new Map<string, number>();
  const ensurePoint = (point: readonly [number, number, number]): number => {
    const key = pointKey(point);
    const existing = pointTags.get(key);
    if (existing !== undefined) return existing;
    const tag = pointTags.size + 1;
    pointTags.set(key, tag);
    const sampled = typeof options.meshSize === 'function'
      ? options.meshSize(point[0], point[1], point[2])
      : undefined;
    const sizeSuffix = sampled !== undefined && Number.isFinite(sampled) && sampled > 0
      ? `, ${fmt(sampled)}`
      : '';
    pointDefs.push(`Point(${tag}) = {${fmt(point[0])}, ${fmt(point[1])}, ${fmt(point[2])}${sizeSuffix}};`);
    return tag;
  };

  const curveDefs: string[] = [];
  geometry.entities.forEach((entity, index) => {
    const tag = index + 1;
    const pts = entity.points;
    if (entity.kind === 'point') {
      if (pts.length > 0) ensurePoint(pts[0]!);
      return;
    }
    if (pts.length < 2) {
      curveDefs.push(`// skipped ${entity.kind} entity "${entity.id}": fewer than 2 points`);
      return;
    }
    const tags = pts.map((point) => ensurePoint(point));
    if ((entity.kind === 'circle' || entity.kind === 'arc') && tags.length === 3) {
      const ctor = entity.kind === 'circle' ? 'Circle' : 'Arc';
      curveDefs.push(`${ctor}(${tag}) = {${tags.join(', ')}};`);
      return;
    }
    if (tags.length === 2) {
      curveDefs.push(`Line(${tag}) = {${tags.join(', ')}};`);
      return;
    }
    curveDefs.push(`BSpline(${tag}) = {${tags.join(', ')}};`);
  });

  const physicalDefs: string[] = [];
  const appendPhysical = (dimension: 0 | 1 | 2 | 3, tag: number, name: string, entities: readonly number[]): void => {
    const keyword = PHYSICAL_KEYWORD[dimension];
    const valid = entities.filter((entity) => Number.isInteger(entity) && entity >= 1);
    physicalDefs.push(`Physical ${keyword}(${tag}) = {${valid.join(', ')}};`);
    physicalDefs.push(`Physical ${keyword}(${tag}) = "${escapeName(name)}";`);
  };

  for (const group of options.physicalGroups ?? []) {
    appendPhysical(group.dimension, group.tag, group.name, group.entities);
  }

  // Named selections become physical groups so they survive a .msh round trip
  // into study.mesh.groups. Tags start after all explicit physical tags.
  const explicitTags = (options.physicalGroups ?? []).map((group) => group.tag);
  const selectionBase = Math.max(1000, ...explicitTags.map((tag) => tag + 1));
  Object.entries(options.namedSelections ?? {}).forEach(([name, entities], index) => {
    appendPhysical(selectionDimension(geometry, entities), selectionBase + index, name, entities);
  });

  const sizeDefs: string[] = [];
  if (typeof options.meshSize === 'number' && Number.isFinite(options.meshSize) && options.meshSize > 0) {
    const size = fmt(options.meshSize);
    sizeDefs.push(`MeshSize = ${size};`);
    if (options.sizeFieldName) {
      sizeDefs.push('Field[1] = Constant;');
      sizeDefs.push(`Field[1].V = ${size};`);
      sizeDefs.push('Background Field = 1;');
    }
  }

  const bounds = geometry.bounds.map(fmt).join(', ');
  return [
    ...header,
    `// bounds: ${bounds}`,
    ...pointDefs,
    ...curveDefs,
    ...physicalDefs,
    ...sizeDefs,
    'Mesh 3;',
    'Save "mesh.msh";',
    '',
  ].join('\n');
}

const VOLUME_TYPES = new Set(['tet4', 'tet10', 'hex8', 'hex20', 'wedge6', 'pyramid5', 'polyhedron']);

/**
 * Generate a script, run it through the injected runner, parse the returned
 * ASCII mesh and keep the declared groups/selections in the study metadata.
 */
export async function runGmshMesh(
  geometry: EngineeringGeometry,
  options: GmshMeshOptions,
  runner: GmshRunner,
  runOptions: GmshRunOptions = {},
): Promise<EngineeringStudy> {
  const geo = buildGmshGeo(geometry, options);
  const result = await runner.run(geo, runOptions);
  if (!result || typeof result.msh !== 'string' || result.msh.length === 0) {
    throw new GmshMeshError('Gmsh runner returned no .msh text');
  }

  const name = geometry.metadata['name'] ?? 'gmsh-mesh';
  const study = parseGmsh(result.msh, name);
  study.geometry = geometry;

  const expectedType = options.elementOrder === 2 ? 'tet10' : 'tet4';
  let volumeCount = 0;
  study.mesh.elements.forEach((element, index) => {
    if (!VOLUME_TYPES.has(element.type)) return; // boundary faces/edges are fine
    volumeCount += 1;
    if (element.type !== expectedType) {
      throw new GmshMeshError(
        `unexpected volume element #${index}: ${element.type}; expected ${expectedType} for elementOrder ${options.elementOrder}`,
      );
    }
  });
  if (volumeCount === 0) {
    throw new GmshMeshError('Gmsh runner returned no 3D volume elements (Tet4/Tet10)');
  }

  const declared: EngineeringGroup[] = [];
  for (const group of options.physicalGroups ?? []) {
    declared.push({ dimension: group.dimension, tag: group.tag, name: group.name, members: [] });
  }
  Object.entries(options.namedSelections ?? {}).forEach(([selectionName, entities], index) => {
    const explicitTags = (options.physicalGroups ?? []).map((group) => group.tag);
    const base = Math.max(1000, ...explicitTags.map((tag) => tag + 1));
    declared.push({
      dimension: selectionDimension(geometry, entities),
      tag: base + index,
      name: selectionName,
      members: [],
    });
  });
  for (const group of declared) {
    const exists = study.mesh.groups.some((g) => g.dimension === group.dimension && g.tag === group.tag);
    if (!exists) study.mesh.groups.push(group);
  }

  const logTail = typeof result.log === 'string' && result.log.length > 0
    ? result.log.split(/\r?\n/).filter((line) => line.trim().length > 0).slice(-5).join(' | ')
    : '';
  study.metadata = {
    ...study.metadata,
    generator: 'ergalics-v2-gmsh',
    meshDimension: '3',
    elementOrder: String(options.elementOrder),
    elementTopology: expectedType,
    volumeElementCount: String(volumeCount),
    ...(options.sizeFieldName ? { sizeFieldName: options.sizeFieldName } : {}),
    ...(typeof options.meshSize === 'number' ? { meshSize: fmt(options.meshSize) } : {}),
    ...(options.physicalGroups ? { physicalGroups: JSON.stringify(options.physicalGroups) } : {}),
    ...(options.namedSelections ? { namedSelections: JSON.stringify(options.namedSelections) } : {}),
    ...(logTail ? { gmshLogTail: logTail } : {}),
  };
  return study;
}

export interface GmshDetectionOptions {
  runner?: GmshRunner;
  executable?: string;
}

function normalizeDetection(raw: GmshDetection, executable: string): GmshDetection {
  const status: GmshDetectionStatus = raw.status === 'available' || raw.status === 'unavailable' || raw.status === 'unknown'
    ? raw.status
    : raw.available ? 'available' : 'unavailable';
  return {
    status,
    available: status === 'available',
    ...(raw.executable ?? executable ? { executable: raw.executable ?? executable } : {}),
    ...(raw.version ? { version: raw.version } : {}),
    message: typeof raw.message === 'string' && raw.message.length > 0
      ? raw.message
      : `Gmsh probe status: ${status}`,
  };
}

/**
 * Probe Gmsh availability. A runner may implement detect(); otherwise the
 * result is explicitly 'unknown' — this function never executes arbitrary
 * geometry just to guess whether a binary exists.
 */
export async function detectGmshInstall(options: GmshDetectionOptions = {}): Promise<GmshDetection> {
  const executable = options.executable ?? 'gmsh';
  const runner = options.runner;
  if (!runner) {
    return {
      available: false,
      status: 'unknown',
      executable,
      message: `no runner injected; ${gmshDistributionDecision().reason}`,
    };
  }
  if (typeof runner.detect !== 'function') {
    return {
      available: false,
      status: 'unknown',
      executable,
      message: 'runner does not implement detect(); provide a probe hook to check the Gmsh installation',
    };
  }
  try {
    return normalizeDetection(await runner.detect({ executable }), executable);
  } catch (error) {
    return {
      available: false,
      status: 'unavailable',
      executable,
      message: `Gmsh probe failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export type GmshDistributionChoice =
  | 'user-installed-external-runner'
  | 'in-app-download'
  | 'alternative-library';

export interface GmshDistributionDecision {
  choice: GmshDistributionChoice;
  /** No GPL binary is shipped inside this repository or its packages. */
  distributeBinary: boolean;
  /** Where meshing actually runs in each supported host. */
  execution: 'external-process' | 'desktop-ipc' | 'browser-upload';
  reason: string;
  notes: string[];
}

/**
 * Recorded dependency decision for R4.1.
 *
 * Gmsh is GPL-licensed. Bundling its binary with an application or shipping a
 * downloader that silently installs it would propagate distribution
 * obligations this project has not accepted yet. The current implementation
 * therefore uses a user-installed binary reached through an injected runner:
 * desktop builds call a whitelisted Electron IPC bridge, browser builds let
 * the user upload a `.msh` generated outside the app. A permissive meshing
 * library remains a documented alternative but is out of scope here.
 */
export function gmshDistributionDecision(): GmshDistributionDecision {
  return {
    choice: 'user-installed-external-runner',
    distributeBinary: false,
    execution: 'external-process',
    reason: 'Gmsh is GPL-licensed; this project does not redistribute its binary and expects a user-installed executable via an injected runner.',
    notes: [
      'Desktop hosts should expose a whitelisted gmsh:run / gmsh:detect IPC channel (see v2/gmshRunner.ts).',
      'Browser hosts can only consume a user-supplied .msh; no Gmsh code runs in the page.',
      'In-app download or a permissive replacement were considered but not selected for this release.',
    ],
  };
}
