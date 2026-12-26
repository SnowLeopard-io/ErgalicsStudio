
import * as T from 'three';
import { layerHeight } from './scene';
import type { Board } from './types';
import type { DcResult } from './dc';

export type FieldMode = 'voltage' | 'density' | 'watts';

const LOW = new T.Color(0x315fea);
const MID = new T.Color(0x52d5af);
const HIGH = new T.Color(0xf45a38);

export function createField(board: Board, result: DcResult, thickness: number, mode: FieldMode) {
  const field = new T.Group();
  field.name = 'PCB DC ' + mode;
  const data = result[mode];
  let high = 0;
  for (const value of data) high = Math.max(high, value);
  const centers = [(board.bounds[0] + board.bounds[2]) / 2, (board.bounds[1] + board.bounds[3]) / 2];
  const counts = new Uint32Array(result.layers.length);
  const layerIndex = (triangleOffset: number) => result.points[result.triangles[triangleOffset]! * 3 + 2]!;
  for (let i = 0; i < result.triangles.length; i += 3) {
    const index = layerIndex(i);
    counts[index] = counts[index]! + 1;
  }
  // Voltage is nodal, so shared vertices have identical positions and colors.
  // Cell density and loss colors must keep their per-element vertices.
  const indexed = mode === 'voltage';
  const nodeCounts = new Uint32Array(result.layers.length);
  const nodeIds = indexed ? new Int32Array(result.voltage.length).fill(-1) : undefined;
  if (indexed) {
    for (let i = 2; i < result.points.length; i += 3) {
      const layer = result.points[i]!;
      nodeCounts[layer] = nodeCounts[layer]! + 1;
    }
  }
  const byLayer = result.layers.map((name, i) => {
    const layer = board.layers.find((candidate) => candidate.name === name)!;
    const vertexCount = indexed ? nodeCounts[i]! : counts[i]! * 3;
    const Index = vertexCount <= 65_536 ? Uint16Array : Uint32Array;
    return {
      position: new Float32Array(vertexCount * 3),
      color: new Float32Array(vertexCount * 3),
      index: indexed ? new Index(counts[i]! * 3) : undefined,
      nextVertex: 0,
      elements: new Uint32Array(counts[i]!),
      elevation: layerHeight(board, layer, thickness) + (layer.side === 'bottom' ? -0.125 : 0.125),
      next: 0,
    };
  });
  const color = new T.Color();
  for (let i = 0; i < result.triangles.length; i += 3) {
    const part = byLayer[layerIndex(i)]!;
    const element = part.next++;
    part.elements[element] = i / 3;
    for (let j = 0; j < 3; j++) {
      const node = result.triangles[i + j]!;
      let vertex = element * 3 + j;
      if (part.index && nodeIds) {
        const previous = nodeIds[node]!;
        if (previous >= 0) {
          part.index[vertex] = previous;
          continue;
        }
        vertex = nodeIds[node] = part.index[vertex] = part.nextVertex++;
      }
      const value = indexed ? data[node]! : data[i / 3]!;
      const ratio = Math.max(0, value / (high || 1));
      if (ratio < 0.5) color.copy(LOW).lerp(MID, 2 * ratio);
      else color.copy(MID).lerp(HIGH, 2 * ratio - 1);
      const offset = 3 * vertex;
      part.position[offset] = result.points[3 * node]! - centers[0]!;
      part.position[offset + 1] = part.elevation;
      part.position[offset + 2] = centers[1]! - result.points[3 * node + 1]!;
      part.color[offset] = color.r;
      part.color[offset + 1] = color.g;
      part.color[offset + 2] = color.b;
    }
  }
  for (const [i, part] of byLayer.entries()) {
    if (!part.elements.length) continue;
    const geom = new T.BufferGeometry();
    geom.setAttribute('position', new T.BufferAttribute(part.position, 3));
    geom.setAttribute('color', new T.BufferAttribute(part.color, 3));
    if (part.index) geom.setIndex(new T.BufferAttribute(part.index, 1));
    const mesh = new T.Mesh(geom, new T.MeshBasicMaterial({ side: T.DoubleSide, vertexColors: true, toneMapped: false }));
    mesh.name = result.layers[i]!;
    mesh.userData.elements = part.elements;
    field.add(mesh);
  }
  return field;
}
