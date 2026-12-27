
import * as T from 'three';
import { disposeObjectTree } from '@ergalics/sci-kernels/gpu/three-utils';
import type { Board, Component } from './types';
import { boardPosition } from './scene';

export const COMPONENT_FORMATS = '.obj,.wrl,.gltf,.glb,.stl';
export const MAX_MODEL_BYTES = 8 * 1024 * 1024;

export interface ComponentModel {
  component: Component;
  root: T.Group;
}

export function componentKey(component: Component): string {
  return component.side + ':' + component.ref;
}

function gltfJson(buffer: ArrayBuffer): string {
  const view = new DataView(buffer);
  if (view.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67
    || view.getUint32(16, true) !== 0x4e4f534a || view.getUint32(12, true) > view.byteLength - 20) {
    throw new Error('Invalid GLB metadata.');
  }
  return new TextDecoder().decode(new Uint8Array(buffer, 20, view.getUint32(12, true)));
}

function checkGltfResources(source: string) {
  const asset = JSON.parse(source) as { buffers?: { uri?: string }[]; images?: { uri?: string }[] };
  for (const item of [...(asset.buffers ?? []), ...(asset.images ?? [])]) {
    if (item.uri !== undefined && !/^data:/i.test(item.uri)) {
      throw new Error('Use self-contained GLB or glTF with embedded buffers and images.');
    }
  }
}

export async function loadComponentModel(
  name: string, bytes: ArrayBuffer, component: Component, mmPerUnit: number,
): Promise<ComponentModel> {
  if (bytes.byteLength > MAX_MODEL_BYTES) throw new Error('Component model exceeds 8 MiB.');
  const ext = name.slice(name.lastIndexOf('.')).toLowerCase();
  const source = ext === '.obj' || ext === '.wrl' || ext === '.gltf' ? new TextDecoder().decode(bytes) : '';
  let model: T.Object3D;
  let zUp = false;
  if (ext === '.obj') {
    const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
    model = new OBJLoader().parse(source);
    zUp = true;
  } else if (ext === '.stl') {
    const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
    model = new T.Mesh(new STLLoader().parse(bytes), new T.MeshStandardMaterial({ color: 0x8098b6 }));
    zUp = true;
  } else if (ext === '.wrl') {
    if (/\b(?:ImageTexture|MovieTexture|Inline)\s*[{]/.test(source)) {
      throw new Error('VRML component models require embedded geometry and no URL textures.');
    }
    const { VRMLLoader } = await import('three/addons/loaders/VRMLLoader.js');
    model = new VRMLLoader().parse(source, '');
  } else if (ext === '.gltf' || ext === '.glb') {
    checkGltfResources(ext === '.gltf' ? source : gltfJson(bytes));
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const manager = new T.LoadingManager().setURLModifier((url) => {
      if (!/^(?:data|blob):/i.test(url)) throw new Error('External component model resources are unsupported.');
      return url;
    });
    model = (await new GLTFLoader(manager).parseAsync(ext === '.gltf' ? source : bytes, '')).scene;
  } else {
    throw new Error('Unsupported component model format.');
  }
  const mount = new T.Group();
  mount.add(model);
  if (zUp) mount.rotation.x = -Math.PI / 2;
  mount.scale.setScalar(mmPerUnit);
  const box = new T.Box3().setFromObject(mount);
  const size = box.getSize(new T.Vector3());
  let vertices = 0;
  mount.traverse((node) => {
    if (node instanceof T.Mesh) vertices += node.geometry.getAttribute('position')?.count ?? 0;
  });
  if (!vertices || vertices > 300_000 || box.isEmpty() || ![size.x, size.y, size.z].every(Number.isFinite)
    || Math.max(size.x, size.y, size.z) > 500) {
    disposeObjectTree(mount);
    throw new Error('Component model geometry is empty or exceeds the size limit. Verify its units.');
  }
  const root = new T.Group();
  const center = box.getCenter(new T.Vector3());
  mount.position.set(-center.x, -box.min.y, -center.z);
  if (component.side === 'bottom') {
    const flip = new T.Group();
    flip.rotation.x = Math.PI;
    flip.add(mount);
    root.add(flip);
  } else root.add(mount);
  root.name = componentKey(component);
  return { component, root };
}

export function placeComponentModel(board: Board, model: ComponentModel, thickness: number) {
  const { component, root } = model;
  root.position.copy(boardPosition(board, [component.x, component.y], (component.side === 'top' ? 1 : -1) * thickness / 2));
  root.rotation.y = component.angle;
}
