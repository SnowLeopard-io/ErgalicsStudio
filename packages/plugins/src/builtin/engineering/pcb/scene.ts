
import * as T from 'three';
import type { SubstrateGeometry } from './substrate';
import type { Board, Component, Layer, LayerKind, Point } from './types';

const BOARD_COLOR = 0x264b3b;
const COLORS: Record<LayerKind, number> = {
  copper: 0xf6b354, mask: 0x218869, silk: 0xf2f0d9, paste: 0xaec6d6, profile: 0x65c4ff, other: 0x879aa8,
};

export function boardPosition(board: Board, [x, y]: Point, z = 0) {
  return new T.Vector3(x - (board.bounds[0] + board.bounds[2]) / 2, z, (board.bounds[1] + board.bounds[3]) / 2 - y);
}

export function layerHeight(board: Board, layer: Layer, thickness: number): number {
  if (layer.kind === 'profile') return thickness / 2 + 0.14;
  if (layer.side === 'inner') {
    const inner = board.layers.filter((item) => item.kind === 'copper' && item.side === 'inner')
      .sort((a, b) => a.order - b.order);
    return thickness * (0.5 - (inner.indexOf(layer) + 1) / (inner.length + 1));
  }
  const offset = { copper: 0.005, mask: 0.035, silk: 0.065, paste: 0.095, profile: 0, other: 0.12 }[layer.kind];
  return (layer.side === 'top' ? 1 : -1) * (thickness / 2 + offset);
}

export interface BoardScene {
  root: T.Group;
  layers: T.Mesh[];
  substrate: T.Mesh | undefined;
  drills: T.Object3D[];
  components: T.InstancedMesh | undefined;
}

export function createBoardScene(board: Board, body: SubstrateGeometry | undefined): BoardScene {
  const root = new T.Group();
  root.name = 'PCB';
  root.add(new T.HemisphereLight(0xffffff, 0x5e7f9c, 1.4));
  const light = new T.DirectionalLight(0xffecd3, 2);
  light.position.set(2, 8, 4);
  root.add(light);
  let substrate: T.Mesh | undefined;
  if (body) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(body.position, 3));
    geometry.setAttribute('normal', new T.BufferAttribute(body.normal, 3));
    geometry.setIndex(new T.BufferAttribute(body.index, 1));
    substrate = new T.Mesh(geometry, new T.MeshStandardMaterial({ color: BOARD_COLOR, roughness: 0.85 }));
    substrate.name = 'Substrate';
    root.add(substrate);
  }
  const layers = board.layers.map((layer) => {
    const { bounds, width, height } = board;
    const texture = new T.DataTexture(layer.rgba, width, height, T.RGBAFormat);
    texture.colorSpace = T.SRGBColorSpace;
    texture.magFilter = T.LinearFilter;
    texture.minFilter = T.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    const mesh = new T.Mesh(
      new T.PlaneGeometry(bounds[2] - bounds[0], bounds[3] - bounds[1]).rotateX(-Math.PI / 2),
      new T.MeshBasicMaterial({ color: COLORS[layer.kind], map: texture, alphaTest: 0.35,
        side: T.DoubleSide, toneMapped: false }),
    );
    mesh.name = layer.name;
    root.add(mesh);
    return mesh;
  });
  const drills: T.Object3D[] = [];
  const dummy = new T.Object3D();
  for (const plating of ['plated', 'unplated', 'unknown'] as const) {
    const holes = board.drills.filter((d) => d.plating === plating && d.start === d.end);
    if (!holes.length) continue;
    const group = new T.InstancedMesh(new T.CylinderGeometry(0.5, 0.5, 1, 16, 1, true),
      new T.MeshBasicMaterial({ color: plating === 'plated' ? 0xb8783c : 0x354b53, side: T.DoubleSide }), holes.length);
    group.name = plating + ' drill walls';
    for (const [i, hole] of holes.entries()) {
      dummy.position.copy(boardPosition(board, hole.start));
      dummy.scale.set(hole.diameter, 1, hole.diameter);
      dummy.updateMatrix();
      group.setMatrixAt(i, dummy.matrix);
    }
    root.add(group);
    drills.push(group);
  }
  const view: BoardScene = { root, substrate, layers, drills, components: undefined };
  replaceComponents(view, board.components);
  return view;
}

export function replaceComponents(scene: BoardScene, components: Component[]) {
  if (scene.components) {
    scene.components.removeFromParent();
    scene.components.geometry.dispose();
    (scene.components.material as T.Material).dispose();
    scene.components.dispose();
    scene.components = undefined;
  }
  if (!components.length) return;
  const mesh = new T.InstancedMesh(new T.BoxGeometry(),
    new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72 }), components.length);
  mesh.name = 'BOM component envelopes';
  scene.root.add(mesh);
  scene.components = mesh;
}

/** Let the visible surface artwork and the substrate occlude deeper layers early. */
export function orderBoardLayers(view: BoardScene, cameraY: number) {
  const nearSide = cameraY < 0 ? -1 : 1;
  for (const layer of view.layers) layer.renderOrder = -nearSide * layer.position.y;
}

export function configureBoardScene(
  board: Board, scene: BoardScene, thickness: number, envelopeHeight: number, highlighted: ReadonlySet<string>,
  modeled: ReadonlyMap<string, unknown>,
) {
  scene.substrate?.scale.set(1, thickness, 1);
  for (const drill of scene.drills) drill.scale.y = thickness;
  for (const [i, layer] of board.layers.entries()) scene.layers[i]!.position.y = layerHeight(board, layer, thickness);
  if (!scene.components) return;
  const dummy = new T.Object3D();
  for (const [i, c] of board.components.entries()) {
    const sign = c.side === 'top' ? 1 : -1;
    dummy.position.copy(boardPosition(board, [c.x, c.y], sign * (thickness / 2 + envelopeHeight / 2)));
    const key = c.side + ':' + c.ref;
    if (modeled.has(key)) dummy.scale.setScalar(0);
    else dummy.scale.set(c.width, envelopeHeight, c.depth);
    dummy.rotation.y = c.angle;
    dummy.updateMatrix();
    scene.components.setMatrixAt(i, dummy.matrix);
    scene.components.setColorAt(i, new T.Color(highlighted.has(key) ? 0xfb654b : 0x7398bd));
  }
  scene.components.instanceMatrix.needsUpdate = true;
  if (scene.components.instanceColor) scene.components.instanceColor.needsUpdate = true;
  scene.components.computeBoundingSphere();
}
