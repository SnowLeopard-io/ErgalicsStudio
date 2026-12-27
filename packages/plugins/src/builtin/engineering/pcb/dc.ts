
import { CsrBuilder } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { conjugateGradient } from '@ergalics/sci-kernels/fem/solve/cg';
import { buildAlgebraicMultigrid } from '@ergalics/sci-kernels/fem/solve/amg';
import { pixelCopperMesh } from './dc-pixels';
import type { Board, Layer, Point } from './types';

export interface Terminal {
  layer: string;
  x: number;
  y: number;
}

export interface DcOptions {
  source: Terminal;
  sink: Terminal;
  current: number;
  pitch: number;
  copperMicrons: number;
  barrelMicrons: number;
  thickness: number;
}

interface BarrelResult {
  position: Point;
  amps: number;
  watts: number;
  topNode: number;
  bottomNode: number;
  conductance: number;
}

export interface DcMesh {
  points: number[];
  triangles: number[];
  dx: number;
  dy: number;
  source: number;
  sink: number;
  contacts?: number[][];
  barrels: { a: number; b: number; position: Point; diameter: number; via: boolean }[];
}

export interface DcResult {
  points: Float32Array;
  triangles: Uint32Array;
  voltage: Float32Array;
  density: Float32Array;
  watts: Float32Array;
  vias: BarrelResult[];
  platedHoles: BarrelResult[];
  layers: string[];
  source: number;
  sink: number;
  drop: number;
  power: number;
  pitch: number;
  residual: number;
  equations?: Int32Array;
}

const CONDUCTIVITY = 5.8e7;
const MAX_GRID_POINTS = 3_200_000;
const MAX_TRIANGLES = 340_000;

class SampledCopperGap extends Error {}

export function copperAt(board: Board, layer: Layer, x: number, y: number): boolean {
  const [left, bottom, right, top] = board.bounds;
  const u = Math.floor((x - left) * board.width / (right - left));
  const v = Math.floor((y - bottom) * board.height / (top - bottom));
  return u >= 0 && v >= 0 && u < board.width && v < board.height
    && layer.rgba[(v * board.width + u) * 4 + 3]! >= 240;
}

export function solveDc(board: Board, options: DcOptions): DcResult {
  const { pitch, current, thickness, copperMicrons, barrelMicrons } = options;
  if (![pitch, current, thickness, copperMicrons, barrelMicrons].every((n) => Number.isFinite(n) && n > 0)) {
    throw new Error('DC inputs must be positive and finite.');
  }
  const layers = board.layers.filter((layer) => layer.kind === 'copper');
  if (!layers.length) throw new Error('No copper layer is available.');
  const [left, bottom, right, top] = board.bounds;
  const pixelPitch = Math.max((right - left) / board.width, (top - bottom) / board.height);
  if (pitch <= 1.5 * pixelPitch) return solveMesh(pixelCopperMesh(board, layers, options), layers, options);
  let mesh: DcMesh;
  try {
    mesh = sampledCopperMesh(board, layers, options);
  } catch (error) {
    if (!(error instanceof SampledCopperGap)) throw error;
    // A uniform grid can omit a narrow connection. Confirm against the
    // underlying copper cells before reporting an open circuit.
    mesh = pixelCopperMesh(board, layers, options);
  }
  return solveMesh(mesh, layers, options);
}

function sampledCopperMesh(board: Board, layers: Layer[], { pitch, source, sink }: DcOptions): DcMesh {
  const [left, bottom, right, top] = board.bounds;
  const pixelPitch = Math.max((right - left) / board.width, (top - bottom) / board.height);
  const nx = 1 + Math.floor((right - left) / pitch);
  const ny = 1 + Math.floor((top - bottom) / pitch);
  const stride = nx * ny;
  const count = stride * layers.length;
  if (nx < 2 || ny < 2) throw new Error('Mesh pitch is too large for the board.');
  if (count > MAX_GRID_POINTS) {
    throw new Error('DC grid exceeds 3,200,000 sample points. Increase the mesh pitch.');
  }
  const occupied = new Uint8Array(count);
  const active = new Uint8Array(count);
  const parent = Int32Array.from({ length: count }, (_, i) => i);
  function find(node: number): number {
    while (node !== parent[node]) {
      parent[node] = parent[parent[node]!]!;
      node = parent[node]!;
    }
    return node;
  }
  function join(a: number, b: number) {
    const ar = find(a);
    const br = find(b);
    if (ar !== br) parent[br] = ar;
  }
  function position(i: number): [number, number, number] {
    const local = i % stride;
    return [left + (local % nx) * pitch, bottom + Math.floor(local / nx) * pitch, Math.floor(i / stride)];
  }
  function edgeOnCopper(layer: Layer, a: number, b: number): boolean {
    const [x1, y1] = position(a);
    const [x2, y2] = position(b);
    const samples = Math.max(2, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / pixelPitch));
    for (let i = 1; i < samples; i++) {
      const t = i / samples;
      if (!copperAt(board, layer, x1 + t * (x2 - x1), y1 + t * (y2 - y1))) return false;
    }
    return true;
  }
  // Keep connectivity for all copper, but assemble only the energized network.
  // Each cell stores at most two triangle flags, even at Gerber pixel pitch.
  const cellTriangles = new Uint8Array(count);
  function addTriangle(layer: Layer, a: number, b: number, c: number, cell: number, bit: number) {
    if (!occupied[a] || !occupied[b] || !occupied[c]) return;
    const [x1, y1] = position(a);
    const [x2, y2] = position(b);
    const [x3, y3] = position(c);
    if (!copperAt(board, layer, (x1 + x2 + x3) / 3, (y1 + y2 + y3) / 3)
      || !edgeOnCopper(layer, a, b) || !edgeOnCopper(layer, a, c) || !edgeOnCopper(layer, b, c)) return;
    cellTriangles[cell] = cellTriangles[cell]! | bit;
    active[a] = active[b] = active[c] = 1;
    join(a, b);
    join(a, c);
  }
  for (const [k, layer] of layers.entries()) {
    const offset = k * stride;
    for (let i = 0; i < stride; i++) {
      const [x, y] = position(offset + i);
      occupied[offset + i] = Number(copperAt(board, layer, x, y));
    }
    for (let y = 0; y < ny - 1; y++) {
      for (let x = 0; x < nx - 1; x++) {
        const a = offset + y * nx + x;
        const d = a + nx + 1;
        // Each P1 element's right angle is at its first vertex.
        addTriangle(layer, a, a + 1, a + nx, a, 1);
        addTriangle(layer, d, d - 1, d - nx, a, 2);
      }
    }
  }
  function nearest(k: number, px: number, py: number, minimum: number, maximum: number, canAttach?: (x: number, y: number) => boolean): number {
    const x0 = Math.max(0, Math.ceil((px - maximum - left) / pitch));
    const x1 = Math.min(nx - 1, Math.floor((px + maximum - left) / pitch));
    const y0 = Math.max(0, Math.ceil((py - maximum - bottom) / pitch));
    const y1 = Math.min(ny - 1, Math.floor((py + maximum - bottom) / pitch));
    let best = -1;
    let distance = maximum;
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const node = k * stride + gy * nx + gx;
        if (!active[node]) continue;
        const x = left + gx * pitch;
        const y = bottom + gy * pitch;
        const gap = Math.hypot(x - px, y - py);
        if (gap < minimum || gap > distance || (canAttach && !canAttach(x, y))) continue;
        distance = gap;
        best = node;
      }
    }
    return best;
  }
  function terminalNode(terminal: Terminal): number {
    const k = layers.findIndex((layer) => layer.name === terminal.layer);
    const { x, y } = terminal;
    if (k < 0 || !copperAt(board, layers[k]!, x, y)) throw new Error('Choose terminal points on copper.');
    const node = nearest(k, x, y, 0, 1.5 * pitch, (nx, ny) => {
      // A nearby node may belong to unrelated copper across an isolation gap.
      const dx = nx - x;
      const dy = ny - y;
      const samples = Math.ceil(2 * Math.max(Math.abs(dx) * board.width / (right - left),
        Math.abs(dy) * board.height / (top - bottom)));
      for (let i = 1; i < samples; i++) {
        if (!copperAt(board, layers[k]!, x + dx * i / samples, y + dy * i / samples)) return false;
      }
      return true;
    });
    if (node < 0) throw new SampledCopperGap('Terminal could not be resolved on the sampled mesh.');
    return node;
  }
  const sourceId = terminalNode(source);
  const sinkId = terminalNode(sink);
  if (sourceId === sinkId) throw new Error('Terminals map to the same mesh node.');
  const barrels: DcMesh['barrels'] = [];
  // Round plated via and component holes may connect the outer copper.
  // Gerber/Excellon alone do not identify individual inner-layer connections.
  const topLayer = layers.findIndex((layer) => layer.side === 'top');
  const bottomLayer = layers.findIndex((layer) => layer.side === 'bottom');
  if (topLayer >= 0 && bottomLayer >= 0) {
    for (const drill of board.drills) {
      if (drill.plating !== 'plated' || drill.start[0] !== drill.end[0] || drill.start[1] !== drill.end[1]) continue;
      const [x, y] = drill.start;
      const radius = drill.diameter / 2;
      const capture = radius + Math.min(pitch, 0.16);
      function attach(k: number): number {
        return nearest(k, x, y, radius, capture, (px, py) => {
          const length = Math.hypot(px - x, py - y);
          const edge = radius + pixelPitch / 2;
          for (let d = edge; d < length; d += pixelPitch / 2) {
            if (!copperAt(board, layers[k]!, x + (px - x) * d / length, y + (py - y) * d / length)) return false;
          }
          return true;
        });
      }
      const a = attach(topLayer);
      const b = attach(bottomLayer);
      if (a < 0 || b < 0) continue;
      barrels.push({ a, b, diameter: drill.diameter, position: drill.start, via: drill.via });
      join(a, b);
    }
  }
  const network = find(sourceId);
  if (network !== find(sinkId)) throw new SampledCopperGap('Terminals are disconnected in the sampled mesh.');
  const ids = new Int32Array(count).fill(-1);
  const xyz: number[] = [];
  for (let i = 0; i < count; i++) {
    if (!active[i] || find(i) !== network) continue;
    ids[i] = xyz.length / 3;
    xyz.push(...position(i));
  }
  const triangles: number[] = [];
  function addElement(i: number, j: number, k: number) {
    const a = ids[i]!;
    if (a < 0) return;
    if (triangles.length >= MAX_TRIANGLES * 3) throw new Error('Active DC mesh exceeds 340,000 triangles.');
    triangles.push(a, ids[j]!, ids[k]!);
  }
  for (let i = 0; i < count; i++) {
    const bits = cellTriangles[i]!;
    if (bits & 1) addElement(i, i + 1, i + nx);
    if (bits & 2) addElement(i + nx + 1, i + nx, i + 1);
  }
  return {
    points: xyz, triangles, dx: pitch, dy: pitch, source: ids[sourceId]!, sink: ids[sinkId]!,
    barrels: barrels.filter(({ a }) => ids[a]! >= 0).map((barrel) => ({
      ...barrel, a: ids[barrel.a]!, b: ids[barrel.b]!,
    })),
  };
}

function electrodeEquations(count: number, electrodes: number[][]): Int32Array {
  const parent = Int32Array.from({ length: count }, (_, i) => i);
  function find(node: number): number {
    while (node !== parent[node]) {
      parent[node] = parent[parent[node]!]!;
      node = parent[node]!;
    }
    return node;
  }
  for (const nodes of electrodes) {
    const first = nodes[0]!;
    for (const node of nodes.slice(1)) parent[find(node)] = find(first);
  }
  const ids = new Int32Array(count).fill(-1);
  let next = 0;
  return Int32Array.from(parent, (_, node) => {
    const root = find(node);
    if (ids[root]! < 0) ids[root] = next++;
    return ids[root]!;
  });
}

function solveMesh(mesh: DcMesh, layers: Layer[], options: DcOptions): DcResult {
  const { points, triangles, source, sink, dx, dy, contacts, barrels } = mesh;
  const { thickness, current, copperMicrons, barrelMicrons } = options;
  const sheet = CONDUCTIVITY * copperMicrons * 1e-6;
  const gx = sheet * dy / (2 * dx);
  const gy = sheet * dx / (2 * dy);
  const count = points.length / 3;
  const equations = contacts ? electrodeEquations(count, contacts) : undefined;
  const equationCount = equations ? equations.reduce((n, id) => Math.max(n, id + 1), 0) : count;
  const eq = (id: number) => equations?.[id] ?? id;
  const sinkIndex = eq(sink);
  const sourceIndex = eq(source);
  if (sinkIndex === sourceIndex) throw new Error('Terminals map to the same mesh contact.');
  const builder = new CsrBuilder(equationCount);
  builder.add(sinkIndex, sinkIndex, 1);
  function addEdge(a: number, b: number, g: number) {
    a = eq(a);
    b = eq(b);
    if (a === b) return;
    if (a !== sinkIndex) builder.add(a, a, g);
    if (b !== sinkIndex) builder.add(b, b, g);
    if (a === sinkIndex || b === sinkIndex) return;
    builder.add(a, b, -g);
    builder.add(b, a, -g);
  }
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i]!;
    addEdge(a, triangles[i + 1]!, gx);
    addEdge(a, triangles[i + 2]!, gy);
  }
  const wall = barrelMicrons * 1e-3;
  const barrelElements = barrels.map((barrel) => ({
    ...barrel, conductance: CONDUCTIVITY * Math.PI * (barrel.diameter + wall) * wall * 1e-3 / thickness,
  }));
  for (const { a, b, conductance } of barrelElements) addEdge(a, b, conductance);
  const rhs = new Float64Array(builder.rows);
  rhs[sourceIndex] = current;
  const matrix = builder.toCsr();
  const maxIter = contacts ? 16_000 : 4_000;
  // Resolving a fine, long trace with diagonal scaling alone takes many
  // iterations. Reuse the host FEM kernel's sparse multigrid preconditioner.
  const multigrid = contacts && equationCount >= 40_000 ? buildAlgebraicMultigrid(matrix) : undefined;
  const accelerated = multigrid ? conjugateGradient(matrix, rhs, {
    precondApply: (r) => multigrid.apply(r), tol: 1e-8, maxIter: 600,
  }) : undefined;
  const result = accelerated?.converged ? accelerated : conjugateGradient(matrix, rhs, {
    precond: 'jacobi', tol: 1e-8, maxIter, initialGuess: accelerated?.solution,
  });
  if (!result.converged) throw new Error(`DC solve did not converge within ${maxIter} iterations.`);
  const volts = result.solution;
  const getVoltage = (i: number) => volts[eq(i)]!;
  const densities = new Float32Array(triangles.length / 3);
  const watts = new Float32Array(densities.length);
  let power = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const v = getVoltage(triangles[i]!);
    const deltaX = v - getVoltage(triangles[i + 1]!);
    const deltaY = v - getVoltage(triangles[i + 2]!);
    densities[i / 3] = CONDUCTIVITY * 1000 * Math.hypot(deltaX / dx, deltaY / dy);
    const loss = gx * deltaX * deltaX + gy * deltaY * deltaY;
    watts[i / 3] = loss;
    power += loss;
  }
  const vias: BarrelResult[] = [];
  const platedHoles: BarrelResult[] = [];
  for (const { a, b, conductance, position, via } of barrelElements) {
    const delta = getVoltage(a) - getVoltage(b);
    const watts = delta * delta * conductance;
    power += watts;
    (via ? vias : platedHoles).push({ position, amps: delta * conductance, watts, topNode: a, bottomNode: b, conductance });
  }
  return {
    points: new Float32Array(points), triangles: new Uint32Array(triangles),
    voltage: Float32Array.from({ length: count }, (_, i) => getVoltage(i)),
    density: densities, watts, vias, platedHoles, layers: layers.map(({ name }) => name),
    source, sink, drop: volts[sourceIndex]!, power, pitch: Math.max(dx, dy), residual: result.residual, equations,
  };
}
