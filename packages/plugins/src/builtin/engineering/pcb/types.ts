
export type Point = [number, number];
export type Bounds = [number, number, number, number];
export type LayerKind = 'copper' | 'mask' | 'silk' | 'paste' | 'profile' | 'other';
export type Side = 'top' | 'bottom' | 'inner';

export interface InputFile {
  name: string;
  bytes: ArrayBuffer;
}

export interface Drill {
  start: Point;
  end: Point;
  diameter: number;
  plating: 'plated' | 'unplated' | 'unknown';
  via: boolean;
}

export interface Layer {
  name: string;
  kind: LayerKind;
  side: Side;
  order: number;
  rgba: Uint8Array;
}

export interface Board {
  bounds: Bounds;
  width: number;
  height: number;
  contours: Point[][];
  layers: Layer[];
  drills: Drill[];
  components: Component[];
  warnings: string[];
}

export interface Component {
  ref: string;
  side: 'top' | 'bottom';
  x: number;
  y: number;
  width: number;
  depth: number;
  angle: number;
  model?: {
    mesh: BomMesh;
    x: number;
    y: number;
    z: number;
    rotation: [number, number, number];
    size: [number, number, number];
  };
}

export interface BomMesh {
  uuid: string;
  position: Float32Array;
  color: Float32Array;
  index: Uint32Array;
}
