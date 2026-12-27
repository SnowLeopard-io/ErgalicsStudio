
import * as T from 'three';
import { FILTER_MARGIN, type LayerCoverage } from './layer-coverage';
import type { SubstrateGeometry } from './substrate';
import type { Board, BomMesh, Component, Layer, LayerKind, Point } from './types';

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
  models: { mesh: T.InstancedMesh; parts: Component[]; size: T.Vector3; side: Component['side'] | 'both' }[];
}

export function createBoardScene(
  board: Board, body: SubstrateGeometry | undefined, coverage: (LayerCoverage | undefined)[] = [],
): BoardScene {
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
  const layers = board.layers.map((layer, i) => {
    const { bounds, width, height } = board;
    const w = bounds[2] - bounds[0];
    const h = bounds[3] - bounds[1];
    const grid = coverage[i];
    const texture = new T.DataTexture(layer.rgba, width, height, T.RGBAFormat);
    texture.colorSpace = T.SRGBColorSpace;
    texture.magFilter = T.LinearFilter;
    texture.minFilter = T.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    const mesh = new T.Mesh(
      new T.PlaneGeometry(w, h, grid?.columns, grid?.rows).rotateX(-Math.PI / 2),
      new T.MeshBasicMaterial({ color: COLORS[layer.kind], map: texture, alphaTest: 0.35,
        side: T.DoubleSide, toneMapped: false }),
    );
    if (grid) {
      const texelsPerMm = Math.max(width / w, height / h);
      mesh.geometry.setIndex(new T.BufferAttribute(grid.index, 1));
      // One draw per layer. Use the full grid when minification or a grazing
      // view can sample mip levels beyond the transparent margin. On the
      // centre ray, both range and foreshortening contribute a 1/cos factor.
      mesh.onBeforeRender = (renderer, _scene, camera) => {
        const cos = Math.abs(camera.matrixWorld.elements[9]!);
        const dy = Math.abs(camera.matrixWorld.elements[13]! - mesh.position.y);
        const projected = renderer.domElement.height * camera.projectionMatrix.elements[5]! * cos * cos;
        const close = 2 * dy * texelsPerMm < FILTER_MARGIN * projected;
        mesh.geometry.setDrawRange(0, close ? grid.covered : grid.index.length);
      };
    }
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
  const view: BoardScene = { root, substrate, layers, drills, components: undefined, models: [] };
  replaceComponents(view, board.components);
  return view;
}

export function replaceComponents(scene: BoardScene, components: Component[]) {
  const previous = scene.models.map(({ mesh }) => mesh);
  if (scene.components) previous.push(scene.components);
  const materials = new Set<T.Material>();
  for (const mesh of previous) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    materials.add(mesh.material as T.Material);
    mesh.dispose();
  }
  for (const material of materials) material.dispose();
  scene.components = undefined;
  scene.models = [];
  if (!components.length) return;
  const groups = new Map<BomMesh, Component[]>();
  for (const part of components) {
    if (!part.model) continue;
    const source = part.model.mesh;
    const group = groups.get(source) ?? [];
    group.push(part);
    groups.set(source, group);
  }
  // Embedded OBJs supply diffuse colours only. Share one direct-light shader
  // instead of sampling the room environment at every covered pixel.
  const modelMaterial = new T.MeshPhongMaterial({
    vertexColors: true, flatShading: true, side: T.DoubleSide, shininess: 16, specular: 0x444444,
  });
  for (const [source, parts] of groups) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(source.position, 3));
    geometry.setAttribute('color', new T.BufferAttribute(source.color, 3));
    geometry.setIndex(new T.BufferAttribute(source.index, 1));
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox!;
    const center = bounds.getCenter(new T.Vector3());
    const size = bounds.getSize(new T.Vector3());
    // Model XY is box-centred, Z is measured from the lowest pin, in mm.
    geometry.translate(-center.x, -center.y, -bounds.min.z);
    geometry.computeVertexNormals();
    const mesh = new T.InstancedMesh(geometry, modelMaterial, parts.length);
    mesh.name = 'BOM OBJ ' + source.uuid;
    const firstSide = parts[0]!.side;
    const side = parts.every((part) => part.side === firstSide) ? firstSide : 'both';
    scene.models.push({ mesh, parts, size, side });
    scene.root.add(mesh);
  }
  const mesh = new T.InstancedMesh(new T.BoxGeometry(),
    new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72 }), components.length);
  mesh.name = 'BOM component envelopes';
  scene.root.add(mesh);
  scene.components = mesh;
}

/** Let near components and artwork reject covered fragments before shading deeper layers. */
export function orderBoardLayers(view: BoardScene, cameraY: number) {
  const nearSide = cameraY < 0 ? -1 : 1;
  let first = 0;
  for (const layer of view.layers) {
    layer.renderOrder = -nearSide * layer.position.y;
    first = Math.min(first, layer.renderOrder);
  }
  const face = cameraY < 0 ? 'bottom' : 'top';
  for (const { mesh, side } of view.models) {
    mesh.renderOrder = side === face || side === 'both' ? first - 1 : 0;
  }
}

export function configureBoardScene(
  board: Board, scene: BoardScene, thickness: number, envelopeHeight: number, highlighted: ReadonlySet<string>,
  modeled: ReadonlyMap<string, unknown>, showModels = true, showMissing = false,
) {
  scene.substrate?.scale.set(1, thickness, 1);
  for (const drill of scene.drills) drill.scale.y = thickness;
  for (const [i, layer] of board.layers.entries()) scene.layers[i]!.position.y = layerHeight(board, layer, thickness);
  if (!scene.components) return;
  const dummy = new T.Object3D();
  const rotation = new T.Matrix4();
  const matrix = new T.Matrix4();
  const zUp = new T.Matrix4().makeRotationX(-Math.PI / 2);
  const flip = new T.Matrix4().makeRotationX(Math.PI);
  for (const { mesh, parts, size } of scene.models) {
    mesh.visible = showModels;
    if (!showModels) continue;
    for (const [i, part] of parts.entries()) {
      const model = part.model!;
      const sign = part.side === 'top' ? 1 : -1;
      const key = part.side + ':' + part.ref;
      matrix.makeRotationY(part.angle);
      if (sign < 0) matrix.multiply(flip);
      matrix.multiply(zUp);
      matrix.multiply(rotation.makeRotationFromEuler(new T.Euler(...model.rotation, 'ZYX')));
      const scale = (axis: number, length: number) => length > 0 ? (model.size[axis] || length) / length : 1;
      matrix.scale(new T.Vector3(scale(0, size.x), scale(1, size.y), scale(2, size.z)));
      matrix.setPosition(boardPosition(board, [model.x, model.y], sign * (thickness / 2 + model.z)));
      if (modeled.has(key)) matrix.makeScale(0, 0, 0);
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, new T.Color(highlighted.has(key) ? 0xff6040 : 0xffffff));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }
  let count = 0;
  for (const c of board.components) {
    const sign = c.side === 'top' ? 1 : -1;
    dummy.position.copy(boardPosition(board, [c.x, c.y], sign * (thickness / 2 + envelopeHeight / 2)));
    const key = c.side + ':' + c.ref;
    if (modeled.has(key) || (scene.models.length && showModels && (c.model || !showMissing))) continue;
    dummy.scale.set(c.width, envelopeHeight, c.depth);
    dummy.rotation.y = c.angle;
    dummy.updateMatrix();
    scene.components.setMatrixAt(count, dummy.matrix);
    scene.components.setColorAt(count, new T.Color(highlighted.has(key) ? 0xfb654b : 0x7398bd));
    count++;
  }
  scene.components.count = count;
  scene.components.instanceMatrix.needsUpdate = true;
  if (scene.components.instanceColor) scene.components.instanceColor.needsUpdate = true;
  scene.components.computeBoundingSphere();
}
