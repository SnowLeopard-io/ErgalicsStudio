// ==========================================================================
// Industrial CAD viewport — an independent Three.js canvas (not the plugin
// host scene) so it can live inside a ToolShell page. Owns renderer, camera,
// orbit controls and disposal; geometry construction lives in core/cad3d.
// ==========================================================================

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  engineeringBounds,
  geometryToScene,
  isosurfaceToScene,
  meshToScene,
  slicePlaneToScene,
  volumePointsToScene,
  streamlinesToScene,
  type SliceAxis,
} from '@/core/engineering/cad3d';
import type { Streamline } from '@/core/engineering/streamlines';
import type { VoxelField } from '@ergalics/sci-kernels/gpu/mesh3d';
import { disposeObjectTree, fitCameraToObject } from '@ergalics/sci-kernels/gpu/three-utils';
import type {
  EngineeringField,
  EngineeringGeometry,
  EngineeringMesh,
} from '@/core/engineering/types';

export type CadViewPreset = 'fit' | 'front' | 'top' | 'side';

/** Renderer-neutral camera snapshot bound to an animation frame. */
export interface CadCameraState {
  position: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  fov: number;
}

export interface CadViewportProps {
  geometry?: EngineeringGeometry | null;
  mesh?: EngineeringMesh | null;
  field?: EngineeringField | null;
  height?: number;
  wireframe?: boolean;
  showGrid?: boolean;
  layers?: readonly string[];
  preset?: CadViewPreset;
  /** Optional 3-D isosurface overlay (sampled volume + contour level). */
  isoVolume?: VoxelField | null;
  isoLevel?: number;
  /** Independent visibility switches for the three coexisting 3-D layers. */
  showMesh?: boolean;
  showIso?: boolean;
  showSlice?: boolean;
  showVolume?: boolean;
  sliceAxis?: SliceAxis;
  /** Slice plane position as a 0–1 fraction of the model bounds. */
  slicePosition?: number;
  /** Static 3-D streamlines uploaded as one GPU line geometry. */
  streamlines?: readonly Streamline[];
  /** Called with a PNG data URL when the user asks for a snapshot. */
  onSnapshotReady?: (url: string) => void;
  snapshotRequest?: number;
  /** Restore a frame-bound camera when `cameraRequest` changes. */
  cameraState?: CadCameraState | null;
  cameraRequest?: number;
  /** Emitted when orbit controls settle; used to bind a camera to a frame. */
  onCameraChange?: (state: CadCameraState) => void;
}

interface SceneHandle {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  content: THREE.Group;
  grid: THREE.GridHelper;
}

const PRESET_DIRECTIONS: Record<CadViewPreset, THREE.Vector3> = {
  fit: new THREE.Vector3(1, 0.75, 1.15),
  front: new THREE.Vector3(0, 0, 1),
  top: new THREE.Vector3(0, 1, 0.0001),
  side: new THREE.Vector3(1, 0, 0.0001),
};

export function CadViewport({
  geometry,
  mesh,
  field,
  height = 440,
  wireframe = false,
  showGrid = true,
  layers,
  preset = 'fit',
  isoVolume = null,
  isoLevel = 0.5,
  showMesh = true,
  showIso = true,
  showSlice = false,
  showVolume = false,
  sliceAxis = 'x',
  slicePosition = 0.5,
  streamlines,
  snapshotRequest = 0,
  onSnapshotReady,
  cameraState,
  cameraRequest = 0,
  onCameraChange,
}: CadViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<SceneHandle | null>(null);
  // Keep the snapshot callback in a ref: the parent passes a fresh closure on
  // every render, and listing it in the snapshot effect's deps would re-run
  // (and re-download) the PNG after each unrelated parent re-render.
  const onSnapshotReadyRef = useRef(onSnapshotReady);
  onSnapshotReadyRef.current = onSnapshotReady;
  const onCameraChangeRef = useRef(onCameraChange);
  onCameraChangeRef.current = onCameraChange;
  const cameraStateRef = useRef(cameraState);
  cameraStateRef.current = cameraState;
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create the renderer/camera ONCE; rebuild only the content group on data change.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(host.clientWidth || 800, height, false);
    renderer.setClearColor(0x0b1117, 1);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1117);
    scene.add(new THREE.AmbientLight(0xffffff, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, 2, 1);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x93c5fd, 0.5);
    fill.position.set(-1, -1, -0.5);
    scene.add(fill);

    const camera = new THREE.PerspectiveCamera(55, (host.clientWidth || 800) / height, 0.01, 100000);
    camera.position.set(2, 1.5, 2);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    const emitCamera = () => {
      const emit = onCameraChangeRef.current;
      if (!emit) return;
      emit({
        position: [camera.position.x, camera.position.y, camera.position.z],
        target: [controls.target.x, controls.target.y, controls.target.z],
        up: [camera.up.x, camera.up.y, camera.up.z],
        fov: camera.fov,
      });
    };
    controls.addEventListener('change', emitCamera);

    const content = new THREE.Group();
    scene.add(content);
    const grid = new THREE.GridHelper(10, 10, 0x475569, 0x1e293b);
    grid.rotation.x = Math.PI / 2; // XY plane is the default engineering sketch plane.
    // The grid is a reference surface, not geometry: keep it from writing depth
    // so it can never fight with the coplanar sketch entities. The content
    // effect also pushes it just behind the model's sketch plane.
    grid.material.depthWrite = false;
    grid.renderOrder = -1;
    scene.add(grid);
    handleRef.current = { renderer, scene, camera, controls, content, grid };

    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      controls.update();
      renderer.render(scene, camera);
    };
    tick();

    const resize = () => {
      const width = host.clientWidth || 800;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      // setSize clears the drawing buffer; redraw before the browser presents
      // it, otherwise resizing shows a blank frame.
      renderer.render(scene, camera);
    };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(host);
    setReady(true);

    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      controls.removeEventListener('change', emitCamera);
      controls.dispose();
      disposeObjectTree(content);
      disposeObjectTree(grid);
      renderer.dispose();
      renderer.domElement.remove();
      handleRef.current = null;
    };
  }, [height]);

  // Rebuild the content group whenever data or display options change.
  useEffect(() => {
    const handle = handleRef.current;
    if (!handle) return;
    disposeObjectTree(handle.content);
    handle.content.clear();
    if (geometry) {
      handle.content.add(geometryToScene(geometry, { layers }));
    }
    if (showMesh && mesh) {
      handle.content.add(meshToScene(mesh, field ?? null, { wireframe }));
    }
    if (showIso && isoVolume) {
      const iso = isosurfaceToScene(
        isoVolume, isoLevel, 0x38bdf8,
        mesh ? mesh.bounds : undefined,
      );
      if (iso) handle.content.add(iso);
    }
    if (showSlice && mesh && field && field.components === 1) {
      const plane = slicePlaneToScene(mesh, field, sliceAxis, slicePosition, 48);
      if (plane) handle.content.add(plane);
    }
    if (showVolume && isoVolume && mesh) {
      const cloud = volumePointsToScene(isoVolume, mesh.bounds as [number, number, number, number, number, number]);
      if (cloud) handle.content.add(cloud);
    }
    if (streamlines && streamlines.length > 0) {
      const lines = streamlinesToScene(streamlines);
      if (lines) handle.content.add(lines);
    }
    const box = engineeringBounds(geometry, mesh);
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.max(size.x, size.y, size.z, 1) * 0.5;
    // Scale the grid to the model so it never dwarfs or disappears under it.
    handle.grid.scale.setScalar(Math.max(radius / 5, 0.01));
    // Place the grid just behind the sketch plane. Coplanar geometry and grid
    // lines z-fight while orbiting, which reads as a constant flicker.
    handle.grid.position.z = box.min.z - Math.max(radius * 0.002, 0.001);
    fitCameraToObject(handle.content, handle.camera, handle.controls, {
      direction: PRESET_DIRECTIONS[preset],
      margin: 1.4,
    });
    // A fixed 0.01..100000 range wastes depth precision on model-sized scenes
    // and amplifies z-fighting. Tie the clip planes to the framed extent.
    const extent = Math.max(size.x, size.y, size.z, 1e-3);
    handle.camera.near = Math.max(extent * 1e-3, 1e-5);
    handle.camera.far = Math.max(extent * 200, 10);
    handle.camera.updateProjectionMatrix();
    handle.controls.update();
    handle.grid.visible = showGrid;
  }, [
    geometry, mesh, field, wireframe, layers, preset, showGrid, ready,
    isoVolume, isoLevel, showMesh, showIso, showSlice, showVolume, sliceAxis, slicePosition, streamlines,
  ]);

  // Restore the camera bound to a frame only when the parent explicitly asks,
  // so normal orbiting does not feed back into this effect.
  useEffect(() => {
    if (cameraRequest === 0) return;
    const state = cameraStateRef.current;
    if (!state) return;
    const handle = handleRef.current;
    if (!handle) return;
    handle.camera.position.set(...state.position);
    handle.camera.up.set(...state.up);
    handle.camera.fov = state.fov;
    handle.camera.updateProjectionMatrix();
    handle.controls.target.set(...state.target);
    handle.controls.update();
    handle.renderer.render(handle.scene, handle.camera);
  }, [cameraRequest]);

  // Snapshot is request-driven to avoid re-rendering on every frame.
  useEffect(() => {
    if (snapshotRequest === 0) return;
    const handle = handleRef.current;
    const ready = onSnapshotReadyRef.current;
    if (!handle || !ready) return;
    handle.renderer.render(handle.scene, handle.camera);
    ready(handle.renderer.domElement.toDataURL('image/png'));
  }, [snapshotRequest]);

  return (
    <div className="ind-cad-viewport" style={{ height }} ref={hostRef}>
      {error && <div className="ind-cad-error">{error}</div>}
      {!error && !geometry && !mesh && <div className="ind-cad-empty">—</div>}
    </div>
  );
}
