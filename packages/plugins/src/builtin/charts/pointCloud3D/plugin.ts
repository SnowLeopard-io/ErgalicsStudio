// ==========================================================================
// Example plugin: 3D Point Cloud Viewer (spec §3.2.3 — three container)
//
// Demonstrates the host-managed Three.js scene: loads .xyz / .dat point
// clouds, renders them as THREE.Points in the host scene, supports height
// coloring, adjustable point size, and auto-fits the camera to the data.
// Falls back to a 2D hint when the three container is unavailable.
// ==========================================================================

import * as THREE from 'three';
import type {
  ContainerCapabilities,
  ParamDefinition,
  Plugin,
  PluginApi,
  Scene3DHandle,
} from '@ergalics/plugin-sdk';
import {
  GPU_COLOR_THRESHOLD,
  GPU_POINT_BUDGET,
  heightColorsCPU,
  heightColorsGpu,
  isWebGpuAvailable,
  preparePointCloud,
} from '@ergalics/sci-kernels/gpu/pointcloud-gpu';
import { viz3dZh, viz3dEn } from '../shared/viz3d-i18n';
import {
  actionButton,
  exportRowsCsv,
} from '@ergalics/plugin-sdk/tools';
import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import { bi } from '../../shared/chartStats';
import { clampNumber, dataFingerprint, readSeed, seedParam } from '../../shared/chartResearch';
import {
  cameraFingerprint,
  cameraPosition,
  parseSliceRange,
  positionsFingerprint,
  sliceCloud,
  type SliceAxis,
  type SliceStats,
} from './camera';

export { pointCloud3DManifest } from './manifest';
import { pointCloud3DManifest } from './manifest';

/** Parse ceiling: the million-point WebGPU budget (FR-15). */
const MAX_PARSED_POINTS = GPU_POINT_BUDGET;

interface State {
  count: number;
  size: number;
  colorMode: 'solid' | 'height';
  hasData: boolean;
  /** Total parsed points before the GPU/CPU budget was applied. */
  total: number;
  /** True when the cloud exceeded the active budget and was downsampled. */
  downsampled: boolean;
  /** Declared camera and slice, recorded for reproducibility. */
  cameraAzimuth: number;
  cameraElevation: number;
  fov: number;
  sliceAxis: SliceAxis;
  sliceRange: string;
  seed: number;
}

interface Bounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export class PointCloud3DPlugin implements Plugin {
  readonly manifest = pointCloud3DManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private three: Scene3DHandle | null = null;
  private positions = new Float32Array(0);
  private pointsMesh: THREE.Points | null = null;
  private state: State = {
    count: 0,
    size: 0.02,
    colorMode: 'height',
    hasData: false,
    total: 0,
    downsampled: false,
    cameraAzimuth: 37,
    cameraElevation: 29,
    fov: 50,
    sliceAxis: 'z',
    sliceRange: '',
    seed: 42,
  };
  /** The fitted camera distance and target, reused by the spherical camera. */
  private cameraDistance = 1;
  private cameraTarget: [number, number, number] = [0, 0, 0];
  private slice: SliceStats | null = null;
  private source = '';

  async init(api: PluginApi) {
    this.api = api;
  }

  /** Translate a `viz3d.*` key with the module dictionary as fallback while
   *  the host catalog has not merged it yet (see modules.ts integration). */
  private translate(key: string, params?: Record<string, string | number>): string {
    let text = this.api.t(key);
    if (text === key) {
      text = (this.api.locale === 'zh-CN' ? viz3dZh : viz3dEn)[key] ?? key;
    }
    if (params) {
      for (const [k, v] of Object.entries(params)) text = text.replaceAll(`{${k}}`, String(v));
    }
    return text;
  }

  async destroy() {
    this.clearMesh();
    this.ctx = null;
    this.three = null;
    this.slice = null;
    clearScienceOutputs(this.manifest.id);
  }

  async activate(context: { container: ContainerCapabilities }) {
    this.ctx = context.container;
  }

  async deactivate() {
    this.clearMesh();
  }

  render(container: ContainerCapabilities) {
    this.ctx = container;
    // The host mounts `three` only for plugins declaring renderToScene.
    if (container.three) this.three = container.three;
    this.draw();
  }

  /** Explicit entry point used by plugins that prefer the scene API. */
  renderToScene(scene: Scene3DHandle) {
    this.three = scene;
    this.draw();
  }

  updateParams(params: Record<string, unknown>) {
    // Buttons accept both the host's `{ key: { action } }` emission and a
    // plain `{ key: true }` call. They never touch the render state.
    const fired = (key: string): boolean => {
      const v = params[key];
      return v === true || (typeof v === 'object' && v !== null && (v as { action?: string }).action === key);
    };

    if (fired('exportCsv')) {
      this.exportCsv();
      return;
    }
    if (typeof params.size === 'number' && params.size !== this.state.size) {
      this.state.size = params.size;
      this.rebuildMesh();
    }
    if (params.colorMode === 'solid' || params.colorMode === 'height') {
      if (params.colorMode !== this.state.colorMode) {
        this.state.colorMode = params.colorMode;
        this.rebuildMesh();
      }
    }
    if (params.cameraAzimuth !== undefined) {
      this.state.cameraAzimuth = clampNumber(params.cameraAzimuth, -180, 180, this.state.cameraAzimuth);
    }
    if (params.cameraElevation !== undefined) {
      this.state.cameraElevation = clampNumber(params.cameraElevation, -89, 89, this.state.cameraElevation);
    }
    if (params.fov !== undefined) this.state.fov = clampNumber(params.fov, 20, 100, this.state.fov);
    if (params.sliceAxis === 'x' || params.sliceAxis === 'y' || params.sliceAxis === 'z') {
      this.state.sliceAxis = params.sliceAxis;
    }
    if (typeof params.sliceRange === 'string') this.state.sliceRange = params.sliceRange;
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
    this.applyCamera();
    this.refreshSlice();
    this.publish();
    this.draw();
  }

  getParams(): ParamDefinition[] {
    return [
      { key: 'size', label: 'Point Size', type: 'range', min: 0.005, max: 0.1, step: 0.005, value: this.state.size },
      {
        key: 'colorMode',
        label: 'Color',
        type: 'select',
        options: [
          { value: 'height', label: 'By height', labelI18n: { 'zh-CN': '按高度', 'en-US': 'By height' } },
          { value: 'solid', label: 'Solid', labelI18n: { 'zh-CN': '单色', 'en-US': 'Solid' } },
        ],
        value: this.state.colorMode,
      },
      {
        key: 'cameraAzimuth',
        label: 'Camera azimuth',
        labelI18n: { 'zh-CN': '相机方位角', 'en-US': 'Camera azimuth' },
        type: 'range',
        min: -180,
        max: 180,
        step: 1,
        value: this.state.cameraAzimuth,
      },
      {
        key: 'cameraElevation',
        label: 'Camera elevation',
        labelI18n: { 'zh-CN': '相机仰角', 'en-US': 'Camera elevation' },
        type: 'range',
        min: -89,
        max: 89,
        step: 1,
        value: this.state.cameraElevation,
      },
      {
        key: 'fov',
        label: 'Field of view',
        labelI18n: { 'zh-CN': '视场角', 'en-US': 'Field of view' },
        type: 'range',
        min: 20,
        max: 100,
        step: 1,
        value: this.state.fov,
      },
      {
        key: 'sliceAxis',
        label: 'Slice axis',
        labelI18n: { 'zh-CN': '切片轴向', 'en-US': 'Slice axis' },
        type: 'select',
        value: this.state.sliceAxis,
        options: [
          { value: 'x', label: 'X' },
          { value: 'y', label: 'Y' },
          { value: 'z', label: 'Z' },
        ],
      },
      {
        key: 'sliceRange',
        label: 'Slice range',
        labelI18n: { 'zh-CN': '切片范围', 'en-US': 'Slice range' },
        type: 'text',
        value: this.state.sliceRange,
        hint: bi(this.api, 'Empty keeps the full axis; "min,max" restricts the slab.', '留空为整个轴向；"min,max" 限定切片范围。'),
      },
      seedParam(this.state.seed, this.api.locale === 'zh-CN'),
      actionButton('exportCsv', 'Export Points CSV', '导出点云 CSV'),
    ];
  }

  /** Export the loaded points (x, y, z) as CSV. */
  private exportCsv() {
    const n = this.state.count;
    const rows: number[][] = [];
    for (let i = 0; i < n; i += 1) {
      rows.push([
        this.positions[i * 3]!,
        this.positions[i * 3 + 1]!,
        this.positions[i * 3 + 2]!,
      ]);
    }
    exportRowsCsv(this.api, 'pointcloud3d', ['x', 'y', 'z'], rows);
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    this.source = text;
    const parsed = this.parse(text);
    // FR-15 budget policy: keep the full cloud (≤ 1M points) when WebGPU is
    // available; otherwise downsample to the CPU budget and tell the user.
    const prepared = preparePointCloud(parsed, { gpuAvailable: isWebGpuAvailable() });
    this.positions = prepared.positions;
    this.state.total = prepared.total;
    this.state.count = prepared.shown;
    this.state.downsampled = prepared.downsampled;
    this.state.hasData = prepared.shown > 0;
    this.api.reportDataScale(prepared.shown);
    if (prepared.total === 0) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? `未能从 ${file.name} 解析出任何坐标点（支持 "x y z" 或标准 XYZ "元素 x y z" 格式）`
          : `Parsed 0 points from ${file.name} (expected "x y z" rows or standard XYZ "element x y z" rows)`,
      );
    } else if (prepared.downsampled) {
      this.api.notify(
        'info',
        this.translate('viz3d.pointcloud.downsampled', { shown: prepared.shown, total: prepared.total }),
      );
    } else if (isWebGpuAvailable() && prepared.total >= GPU_COLOR_THRESHOLD) {
      this.api.notify('info', this.translate('viz3d.pointcloud.gpu_ready', { total: prepared.total }));
    }
    this.rebuildMesh();
    this.fitCamera();
    this.refreshSlice();
    this.publish();
    this.draw();
  }

  /**
   * Parse coordinate rows in two dialects: "x y z [more…]" (whitespace or
   * comma separated) or standard XYZ molecular rows "Element x y z", where
   * the first token is an element symbol. The XYZ header (a lone atom
   * count) and comment line carry no three finite coordinates and are
   * skipped automatically.
   */
  private parse(text: string): Float32Array {
    const out: number[] = [];
    let limit = MAX_PARSED_POINTS;
    for (const line of text.split(/\r?\n/)) {
      if (out.length / 3 >= MAX_PARSED_POINTS) break;
      const parts = line.trim().split(/[\s,]+/).filter(Boolean);
      if (parts.length < 3) continue;
      let x = Number.NaN;
      let y = Number.NaN;
      let z = Number.NaN;
      const first = parseFloat(parts[0] ?? '');
      if (Number.isFinite(first)) {
        x = first;
        y = parseFloat(parts[1] ?? '');
        z = parseFloat(parts[2] ?? '');
      } else if (parts.length >= 4) {
        // "Element x y z" — skip the symbol column.
        x = parseFloat(parts[1] ?? '');
        y = parseFloat(parts[2] ?? '');
        z = parseFloat(parts[3] ?? '');
      }
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        out.push(x, y, z);
        limit -= 1;
        if (limit <= 0) break;
      }
    }
    return new Float32Array(out);
  }

  private bounds(): Bounds | null {
    const n = this.state.count;
    if (n === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < n; i += 1) {
      const x = this.positions[i * 3] ?? 0;
      const y = this.positions[i * 3 + 1] ?? 0;
      const z = this.positions[i * 3 + 2] ?? 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    return { minX, minY, minZ, maxX, maxY, maxZ };
  }

  private clearMesh() {
    if (!this.pointsMesh) return;
    this.three?.scene.remove(this.pointsMesh);
    this.pointsMesh.geometry.dispose();
    (this.pointsMesh.material as THREE.Material).dispose();
    this.pointsMesh = null;
  }

  private rebuildMesh() {
    if (!this.three) return;
    this.clearMesh();
    if (this.state.count === 0) return;

    const bounds = this.bounds();
    if (!bounds) return;

    // One interleaved position buffer, one draw call — the million-point path
    // never splits the submission (FR-15 frame-rate target).
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));

    const useHeightColors = this.state.colorMode === 'height';
    if (useHeightColors) {
      // CPU ramp first so the frame is correct everywhere; the GPU kernel
      // recolors the whole buffer in one dispatch when it is worthwhile.
      geometry.setAttribute(
        'color',
        new THREE.BufferAttribute(heightColorsCPU(this.positions, bounds.minZ, bounds.maxZ), 3),
      );
    }

    const material = new THREE.PointsMaterial({
      size: this.state.size,
      sizeAttenuation: true,
      vertexColors: useHeightColors,
      color: useHeightColors ? undefined : new THREE.Color('#2dd4bf'),
    });

    this.pointsMesh = new THREE.Points(geometry, material);
    this.three.scene.add(this.pointsMesh);
    this.three.render();
    if (useHeightColors) void this.recolorOnGpu(bounds);
  }

  /**
   * FR-15 GPU path: color the full cloud with a single WGSL dispatch when
   * WebGPU is available and the cloud is large enough to pay for the round
   * trip. Best-effort — the CPU ramp above already produced correct colors.
   */
  private async recolorOnGpu(bounds: Bounds) {
    const gpu = this.api.gpu;
    if (!gpu?.available) return;
    if (this.state.count < GPU_COLOR_THRESHOLD) return;
    const mesh = this.pointsMesh;
    if (!mesh) return;
    const positions = this.positions;
    const colors = await heightColorsGpu(gpu, positions, bounds.minZ, bounds.maxZ);
    if (!colors || this.pointsMesh !== mesh) return;
    const attr = mesh.geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (!attr || attr.array.length !== colors.length) return;
    (attr.array as Float32Array).set(colors);
    attr.needsUpdate = true;
    this.three?.render();
  }

  /** Move the host camera so the loaded cloud fills the view. */
  private fitCamera() {
    if (!this.three) return;
    const bounds = this.bounds();
    if (!bounds) {
      this.three.render();
      return;
    }
    const { camera, controls } = this.three;
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    const cz = (bounds.minZ + bounds.maxZ) / 2;
    const radius = Math.max(
      Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY, bounds.maxZ - bounds.minZ) / 2,
      1e-3,
    );
    controls.target.set(cx, cy, cz);
    const dist = radius * 2.6 + 1;
    this.cameraDistance = dist;
    this.cameraTarget = [cx, cy, cz];
    camera.near = Math.max(radius / 100, 1e-4);
    camera.far = Math.max(radius * 200, 100);
    camera.updateProjectionMatrix();
    this.applyCamera();
  }

  /** Place the camera on the declared sphere around the fitted target. */
  private applyCamera() {
    const three = this.three;
    if (!three) return;
    const [x, y, z] = cameraPosition(
      this.state.cameraAzimuth,
      this.state.cameraElevation,
      this.cameraDistance,
      this.cameraTarget,
    );
    three.camera.position.set(x, y, z);
    three.camera.fov = this.state.fov;
    three.camera.updateProjectionMatrix();
    three.controls.target.set(this.cameraTarget[0], this.cameraTarget[1], this.cameraTarget[2]);
    three.controls.update();
    three.render();
  }

  /** Slab statistics for the declared axis and range. */
  private refreshSlice(): void {
    if (!this.state.hasData || this.state.count === 0) {
      this.slice = null;
      return;
    }
    const bounds = this.bounds();
    const axisIndex = this.state.sliceAxis === 'x' ? 0 : this.state.sliceAxis === 'y' ? 1 : 2;
    const range = parseSliceRange(this.state.sliceRange);
    const mins = bounds ? [bounds.minX, bounds.minY, bounds.minZ] : [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
    const maxs = bounds ? [bounds.maxX, bounds.maxY, bounds.maxZ] : [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
    const from = range ? range[0] : mins[axisIndex]!;
    const to = range ? range[1] : maxs[axisIndex]!;
    this.slice = sliceCloud(this.positions, this.state.sliceAxis, from, to);
  }

  /** Publish the camera, the slice statistics and the fingerprints. */
  private publish(): void {
    if (!this.state.hasData || this.state.count === 0) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    push('pointCount', 'points', `${s.count}/${s.total}`, s.downsampled ? 'warn' : 'info', bi(api, 'Drawn / parsed points.', '绘制 / 解析点数。'));
    push('cameraAzimuth', 'azimuth', `${fmtMetric(s.cameraAzimuth)}°`, 'info');
    push('cameraElevation', 'elevation', `${fmtMetric(s.cameraElevation)}°`, 'info');
    push('fov', 'fov', `${fmtMetric(s.fov)}°`, 'info');
    push('cameraFingerprint', 'camera fingerprint', cameraFingerprint(s.cameraAzimuth, s.cameraElevation, s.fov), 'info', bi(api, 'Hash of the camera parameters; the same values reproduce the view.', '相机参数的哈希；相同参数可复现同一视角。'));
    if (this.slice) {
      const slice = this.slice;
      push('sliceAxis', 'slice axis', slice.axis, 'info');
      push('sliceRange', 'slice range', `${fmtMetric(slice.from)} … ${fmtMetric(slice.to)}`, 'info');
      push('sliceCount', 'slice points', String(slice.count), slice.count === 0 ? 'warn' : 'info', bi(api, 'Points inside the slab.', '落在切片内的点数。'));
      if (slice.count > 0) {
        push('sliceMin', 'slice min', fmtMetric(slice.min), 'info');
        push('sliceMax', 'slice max', fmtMetric(slice.max), 'info');
        push('sliceMean', 'slice mean', fmtMetric(slice.mean), 'info');
      }
    }
    push('seed', 'seed', String(s.seed), 'info');
    push('positionsHash', 'coordinates fingerprint', positionsFingerprint(this.positions), 'info', bi(api, 'Hash of the loaded coordinates; a screenshot and these points share the source.', '已载入坐标的哈希；截图与这些点同源。'));
    if (this.source) {
      push('dataHash', 'data fingerprint', dataFingerprint(this.source), 'info', bi(api, 'FNV-1a ×2 of the source text.', '源文本的双重 FNV-1a 指纹。'));
    }
    setScienceOutputs(this.manifest.id, metrics);
  }

  private draw() {
    if (this.three) {
      if (this.state.count > 0 && !this.pointsMesh) this.rebuildMesh();
      this.three.render();
      return;
    }
    // Fallback: no three container — draw an informative 2D hint.
    const canvas = this.ctx?.canvas2d;
    if (!canvas) return;
    canvas.width = canvas.clientWidth || 400;
    canvas.height = canvas.clientHeight || 300;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.fillStyle = getComputedStyle(canvas).backgroundColor || '#0a0e13';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '3D 容器不可用，请使用支持 WebGL 的浏览器'
        : '3D container unavailable — use a WebGL-capable browser';
    g.fillText(msg, canvas.width / 2, canvas.height / 2);
  }
}

export default function createPointCloud3DPlugin(): Plugin {
  return new PointCloud3DPlugin();
}
