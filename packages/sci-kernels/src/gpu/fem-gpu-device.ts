// ==========================================================================
// WebGPU device layer for the FEM GPU solver: buffer management, the
// element-assembly dispatch (assembly kernel → atomic scatter into the CSR
// pattern) and the full on-device conjugate-gradient loop.
//
// The CSR pattern is built once on the CPU (static across solves); only the
// value array is assembled on-device via atomic adds, keyed by a slot map
// that assigns each COO triplet its CSR position. The CG recurrence keeps
// every vector in device memory — per iteration only two small dot-product
// results (rᵀz and pᵀq) are read back through staging buffers, and the two
// scalars (α, β) are written back as uniforms.
//
// All WebGPU types are declared locally (minimal structural subset) so the
// compute layer has no dependency on browser globals at import time.
// ==========================================================================

import { CsrMatrix } from '../fem/assemble/stiffness';
import { CgOptions, CgResult } from '../fem/solve/cg';
import { dotReduceWGSL, femP1AssemblyWGSL, spmvWGSL, vectorKernelsWGSL } from './fem-gpu';

// ---- minimal WebGPU structural types --------------------------------------

interface GpuBuffer {
  destroy(): void;
  mapAsync(mode: number): Promise<void>;
  getMappedRange(): ArrayBuffer;
  unmap(): void;
}
type GpuBindGroupEntry =
  | { binding: number; resource: GpuBuffer }
  | { binding: number; resource: { offset: number; size?: number; buffer: GpuBuffer } };
interface GpuBindGroup {
  readonly __opaque: true;
}
interface GpuBindGroupLayout {
  readonly __opaque: true;
}
interface GpuCommandBuffer {
  readonly __opaque: true;
}
interface GpuComputePassEncoder {
  setPipeline(pipeline: GpuComputePipeline): void;
  setBindGroup(index: number, bindGroup: GpuBindGroup): void;
  dispatchWorkgroups(x: number, y?: number, z?: number): void;
  end(): void;
}
interface GpuCommandEncoder {
  beginComputePass(): GpuComputePassEncoder;
  copyBufferToBuffer(source: GpuBuffer, sourceOffset: number, destination: GpuBuffer, destinationOffset: number, size: number): void;
  copyBufferToTexture?(...args: unknown[]): void;
  finish(): GpuCommandBuffer;
}
interface GpuComputePipeline {
  getBindGroupLayout(index: number): GpuBindGroupLayout;
}
interface GpuDevice {
  createBuffer(descriptor: { size: number; usage: number; mappedAtCreation?: boolean }): GpuBuffer;
  createShaderModule(descriptor: { code: string }): { getCompilationInfo?(): Promise<{ messages: Array<{ message: string; type: string }> }> };
  createComputePipeline(descriptor: { compute: { module: { getCompilationInfo?(): Promise<{ messages: Array<{ message: string; type: string }> }> }; entryPoint: string } }): GpuComputePipeline;
  createBindGroup(descriptor: { layout: GpuBindGroupLayout; entries: GpuBindGroupEntry[] }): GpuBindGroup;
  createCommandEncoder(): GpuCommandEncoder;
  queue: {
    submit(commandBuffer: GpuCommandBuffer): void;
    writeBuffer(buffer: GpuBuffer, bufferOffset: number, data: BufferSource, offset?: number, size?: number): void;
  };
  destroy(): void;
}

const BUFFER_USAGE_STORAGE = 0x80;
const BUFFER_USAGE_UNIFORM = 0x40;
const BUFFER_USAGE_COPY_DST = 0x8;
const BUFFER_USAGE_COPY_SRC = 0x4;
const BUFFER_USAGE_MAP_READ = 0x1;
const MAP_READ_MODE = 0x1;

const WORKGROUP = 64;
const DOT_WORKGROUP = 256;

interface DeviceLike {
  requestDevice(): Promise<GpuDevice>;
}

/** Acquire a GPUDevice from the runtime, or null when unavailable. */
export async function requestFemGpuDevice(): Promise<GpuDevice | null> {
  const gpu = (globalThis as { navigator?: { gpu?: { requestAdapter(): Promise<DeviceLike | null> } } }).navigator?.gpu;
  if (!gpu) return null;
  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) return null;
    return await adapter.requestDevice();
  } catch {
    return null;
  }
}

// ---- pipeline contracts ----------------------------------------------------
//
// Bind group layouts are taken from the pipelines themselves
// (getBindGroupLayout) so the WGSL declarations are the single source of
// truth; the JS side only keeps the buffers in the documented order.

interface Kernel {
  pipeline: GpuComputePipeline;
}

export interface FemGpuResources {
  device: GpuDevice;
  // CSR pattern (uploaded once).
  values: GpuBuffer;
  colIdx: GpuBuffer;
  rowPtr: GpuBuffer;
  // Assembly dispatch.
  nodes: GpuBuffer;
  elements: GpuBuffer;
  coo: GpuBuffer; // [row, col, value] × 9 per element
  slotMap: GpuBuffer; // CSR slot per COO triplet
  nCoo: number;
  assembleKernel: Kernel;
  scatterKernel: Kernel;
  zeroKernel: Kernel;
  // CG vectors.
  x: GpuBuffer;
  r: GpuBuffer;
  p: GpuBuffer;
  q: GpuBuffer;
  bVec: GpuBuffer;
  scalar: GpuBuffer; // uniform [α, β, unused, unused]
  spmvKernel: Kernel;
  dotKernel: Kernel;
  vecKernelAxpy: Kernel;
  vecKernelXpay: Kernel;
  vecKernelCopy: Kernel;
  partials: GpuBuffer;
  dotOut: GpuBuffer; // staging MAP_READ result of the final reduce
  finalReduceKernel: Kernel;
  n: number;
  nElements: number;
  dotWorkgroups: number;
}

const SCATTER_WGSL = `@group(0) @binding(0) var<storage, read> coo: array<f32>;
@group(0) @binding(1) var<storage, read> slotMap: array<u32>;
@group(0) @binding(2) var<storage, read_write> values: array<atomic<f32>>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let k = gid.x;
  if (k >= arrayLength(&slotMap)) { return; }
  let slot = slotMap[k];
  if (slot == 0xffffffffu) { return; } // cancelled entry: no CSR slot
  atomicAdd(&values[slot], coo[3u * k + 2u]);
}`;

const ZERO_WGSL = `@group(0) @binding(0) var<storage, read_write> values: array<atomic<f32>>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= arrayLength(&values)) { return; }
  atomicStore(&values[gid.x], 0.0);
}`;

const FINAL_REDUCE_WGSL = `@group(0) @binding(0) var<storage, read> partials: array<f32>;
@group(0) @binding(1) var<storage, read_write> out: array<f32>;

@compute @workgroup_size(1)
fn main() {
  var sum: f32 = 0.0;
  for (var i: u32 = 0u; i < arrayLength(&partials); i++) {
    sum += partials[i];
  }
  out[0] = sum;
  out[1] = f32(arrayLength(&partials));
}`;

function createKernel(device: GpuDevice, code: string, entryPoint: string): Kernel {
  const module = device.createShaderModule({ code });
  return { pipeline: device.createComputePipeline({ compute: { module, entryPoint } }) };
}

function ceilDiv(a: number, b: number): number {
  return Math.max(1, Math.ceil(a / b));
}

function storageBuffer(device: GpuDevice, sizeBytes: number, extraUsage = 0): GpuBuffer {
  return device.createBuffer({
    size: Math.max(16, sizeBytes),
    usage: BUFFER_USAGE_STORAGE | BUFFER_USAGE_COPY_DST | BUFFER_USAGE_COPY_SRC | extraUsage,
  });
}

function uploadF32(device: GpuDevice, data: Float32Array): GpuBuffer {
  const buffer = storageBuffer(device, data.byteLength);
  device.queue.writeBuffer(buffer, 0, data);
  return buffer;
}

function uploadU32(device: GpuDevice, data: Uint32Array): GpuBuffer {
  const buffer = storageBuffer(device, data.byteLength);
  device.queue.writeBuffer(buffer, 0, data);
  return buffer;
}

/**
 * Build the GPU solver resources from a CPU-side CSR matrix plus the element
 * connectivity used to regenerate values on-device.
 *
 * `slotOfCoo` maps COO triplet k → CSR slot (values index); triplets whose
 * (row, col) pair was cancelled to zero during pattern building map to a
 * sentinel slot which the scatter kernel skips via a value of u32 max.
 */
export async function createFemGpuResources(
  A: CsrMatrix,
  nodes: Float32Array,
  elements: Uint32Array,
  slotOfCoo: Uint32Array,
): Promise<FemGpuResources> {
  const device = (await requestFemGpuDevice()) as GpuDevice | null;
  if (!device) throw new Error('fem: no WebGPU device available');
  const n = A.rows;
  const nElements = elements.length / 3;
  const nCoo = slotOfCoo.length;

  const values = device.createBuffer({ size: Math.max(16, A.values.byteLength), usage: BUFFER_USAGE_STORAGE | BUFFER_USAGE_COPY_DST | BUFFER_USAGE_COPY_SRC });
  device.queue.writeBuffer(values, 0, new Float32Array(A.values));
  const colIdx = uploadU32(device, new Uint32Array(A.colIdx));
  const rowPtr = uploadU32(device, new Uint32Array(Array.from(A.rowPtr, (v) => v)));
  const nodesBuf = uploadF32(device, nodes);
  const elementsBuf = uploadU32(device, elements);
  const coo = storageBuffer(device, nCoo * 3 * 4);
  const slotMap = uploadU32(device, slotOfCoo);

  const x = storageBuffer(device, n * 4);
  const r = storageBuffer(device, n * 4);
  const p = storageBuffer(device, n * 4);
  const q = storageBuffer(device, n * 4);
  const bVec = storageBuffer(device, n * 4);
  const scalar = device.createBuffer({ size: 16, usage: BUFFER_USAGE_UNIFORM | BUFFER_USAGE_COPY_DST });

  const dotWorkgroups = ceilDiv(n, DOT_WORKGROUP);
  const partials = storageBuffer(device, dotWorkgroups * 4);
  const dotOut = device.createBuffer({ size: 16, usage: BUFFER_USAGE_COPY_DST | BUFFER_USAGE_MAP_READ });

  const assembleKernel = createKernel(device, femP1AssemblyWGSL(), 'main');
  const scatterKernel = createKernel(device, SCATTER_WGSL, 'main');
  const zeroKernel = createKernel(device, ZERO_WGSL, 'main');
  const spmvKernel = createKernel(device, spmvWGSL(), 'main');
  const dotKernel = createKernel(device, dotReduceWGSL(DOT_WORKGROUP), 'main');
  const vecKernels = createKernel(device, vectorKernelsWGSL(), 'axpy');
  const vecKernelXpay = createKernel(device, vectorKernelsWGSL(), 'xpay');
  const vecKernelCopy = createKernel(device, vectorKernelsWGSL(), 'copy');
  const finalReduceKernel = createKernel(device, FINAL_REDUCE_WGSL, 'main');

  return {
    device,
    values,
    colIdx,
    rowPtr,
    nodes: nodesBuf,
    elements: elementsBuf,
    coo,
    slotMap,
    nCoo,
    assembleKernel,
    scatterKernel,
    zeroKernel,
    x,
    r,
    p,
    q,
    bVec,
    scalar,
    spmvKernel,
    dotKernel,
    vecKernelAxpy: vecKernels,
    vecKernelXpay,
    vecKernelCopy,
    partials,
    dotOut,
    finalReduceKernel,
    n,
    nElements,
    dotWorkgroups,
  };
}

/** Bind-group construction helper: buffers in declaration order. */
function bindGroup(res: FemGpuResources, kernel: Kernel, buffers: GpuBuffer[]): GpuBindGroup {
  return res.device.createBindGroup({
    layout: kernel.pipeline.getBindGroupLayout(0),
    entries: buffers.map((buffer, binding) => ({ binding, resource: buffer })),
  });
}

/** Run one element-assembly pass: clear values, assemble COO, scatter-add. */
export function dispatchAssembly(res: FemGpuResources): void {
  const { device } = res;
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  const zeroBind = bindGroup(res, res.zeroKernel, [res.values]);
  pass.setPipeline(res.zeroKernel.pipeline);
  pass.setBindGroup(0, zeroBind);
  pass.dispatchWorkgroups(ceilDiv(res.n, WORKGROUP));

  pass.setPipeline(res.assembleKernel.pipeline);
  // The assembly kernel's bind group needs a uniform for Params; reuse the
  // scalar uniform (16 bytes, layout: nNodes, nElements, pad, pad).
  device.queue.writeBuffer(res.scalar, 0, new Uint32Array([res.n, res.nElements, 0, 0]));
  const assembleEntries: GpuBindGroupEntry[] = [
    { binding: 0, resource: res.nodes },
    { binding: 1, resource: res.elements },
    { binding: 2, resource: res.coo },
    { binding: 3, resource: res.scalar },
  ];
  pass.setBindGroup(0, device.createBindGroup({ layout: res.assembleKernel.pipeline.getBindGroupLayout(0), entries: assembleEntries }));
  pass.dispatchWorkgroups(ceilDiv(res.nElements, WORKGROUP));

  const scatterBind = bindGroup(res, res.scatterKernel, [res.coo, res.slotMap, res.values]);
  pass.setPipeline(res.scatterKernel.pipeline);
  pass.setBindGroup(0, scatterBind);
  pass.dispatchWorkgroups(ceilDiv(res.nCoo, WORKGROUP));
  pass.end();
  device.queue.submit(encoder.finish());
}

/** Blocking read of a 4-f32 staging buffer. */
async function readDot(res: FemGpuResources): Promise<Float32Array> {
  await res.dotOut.mapAsync(MAP_READ_MODE);
  const copy = new Float32Array(res.dotOut.getMappedRange().slice(0));
  res.dotOut.unmap();
  return copy;
}

/** Two-stage dot product dispatched and read back. */
export async function dispatchDot(res: FemGpuResources, a: GpuBuffer, b: GpuBuffer): Promise<number> {
  const { device } = res;
  // The dot kernel takes {n, workgroups} as its uniform (binding 3); the same
  // 16-byte uniform buffer is shared with the scalar updates, so write it
  // here and let the CG loop rewrite α/β afterwards (queue-ordered).
  device.queue.writeBuffer(res.scalar, 0, new Uint32Array([res.n, res.dotWorkgroups, 0, 0]));
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(res.dotKernel.pipeline);
  pass.setBindGroup(0, bindGroup(res, res.dotKernel, [a, b, res.partials, res.scalar]));
  pass.dispatchWorkgroups(res.dotWorkgroups);
  pass.setPipeline(res.finalReduceKernel.pipeline);
  pass.setBindGroup(0, bindGroup(res, res.finalReduceKernel, [res.partials, res.dotOut]));
  pass.dispatchWorkgroups(1);
  pass.end();
  device.queue.submit(encoder.finish());
  const out = await readDot(res);
  return out[0]!;
}

/** Full on-device conjugate gradient. */
export async function cgOnDevice(
  res: FemGpuResources,
  b: ArrayLike<number>,
  options: CgOptions & { onIteration?: (iteration: number, residual: number) => void; shouldCancel?: () => boolean } = {},
): Promise<CgResult> {
  const { device } = res;
  const n = res.n;
  const tol = options.tol ?? 1e-10;
  const maxIter = options.maxIter ?? 4 * n + 100;

  // Scale the RHS like the CPU driver (max|b|) for a scale-free tolerance.
  let bMax = 0;
  for (let i = 0; i < n; i += 1) bMax = Math.max(bMax, Math.abs(b[i] ?? 0));
  const bScale = bMax > 0 ? bMax : 1;
  const bData = new Float32Array(n);
  for (let i = 0; i < n; i += 1) bData[i] = (b[i] ?? 0) / bScale;
  device.queue.writeBuffer(res.bVec, 0, bData);
  // x = 0, r = b, p = b (unpreconditioned on-device; M⁻¹ hooks land in C2).
  device.queue.writeBuffer(res.scalar, 0, new Float32Array([0, 0, 0, 0]));
  {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(res.vecKernelCopy.pipeline);
    pass.setBindGroup(0, bindGroup(res, res.vecKernelCopy, [res.bVec, res.r]));
    pass.dispatchWorkgroups(ceilDiv(n, WORKGROUP));
    pass.setBindGroup(0, bindGroup(res, res.vecKernelCopy, [res.bVec, res.p]));
    pass.dispatchWorkgroups(ceilDiv(n, WORKGROUP));
    pass.end();
    device.queue.submit(encoder.finish());
  }

  const start = performance.now();
  let iterations = 0;
  let rr = await dispatchDot(res, res.r, res.r);
  let converged = rr <= tol * tol;
  while (!converged && iterations < maxIter) {
    // q = A·p
    {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(res.spmvKernel.pipeline);
      pass.setBindGroup(0, bindGroup(res, res.spmvKernel, [res.values, res.colIdx, res.rowPtr, res.p, res.q]));
      pass.dispatchWorkgroups(ceilDiv(n, WORKGROUP));
      pass.end();
      device.queue.submit(encoder.finish());
    }
    const pq = await dispatchDot(res, res.p, res.q);
    if (pq <= 0 || !Number.isFinite(pq)) break;
    const alpha = rr / pq;
    // x += α·p
    device.queue.writeBuffer(res.scalar, 0, new Float32Array([alpha]));
    {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(res.vecKernelAxpy.pipeline);
      pass.setBindGroup(0, bindGroup(res, res.vecKernelAxpy, [res.p, res.x]));
      pass.dispatchWorkgroups(ceilDiv(n, WORKGROUP));
      pass.end();
      device.queue.submit(encoder.finish());
    }
    // r -= α·q (writeBuffer calls are queue-ordered before the submit below)
    device.queue.writeBuffer(res.scalar, 0, new Float32Array([-alpha]));
    {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(res.vecKernelAxpy.pipeline);
      pass.setBindGroup(0, bindGroup(res, res.vecKernelAxpy, [res.q, res.r]));
      pass.dispatchWorkgroups(ceilDiv(n, WORKGROUP));
      pass.end();
      device.queue.submit(encoder.finish());
    }
    const rnNew = await dispatchDot(res, res.r, res.r);
    iterations += 1;
    if (options.onIteration) options.onIteration(iterations, Math.sqrt(rnNew));
    if (options.shouldCancel?.()) {
      return { solution: new Float64Array(n), iterations, residual: Math.sqrt(rnNew), converged: false };
    }
    if (rnNew <= tol * tol) {
      rr = rnNew;
      converged = true;
      break;
    }
    const beta = rnNew / rr;
    rr = rnNew;
    // p = r + β·p
    device.queue.writeBuffer(res.scalar, 0, new Float32Array([beta, 0, 0, 0]));
    {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(res.vecKernelXpay.pipeline);
      pass.setBindGroup(0, bindGroup(res, res.vecKernelXpay, [res.r, res.p]));
      pass.dispatchWorkgroups(ceilDiv(n, WORKGROUP));
      pass.end();
      device.queue.submit(encoder.finish());
    }
  }
  const elapsed = performance.now() - start;
  void elapsed;
  // Read the solution back (single blocking copy at the end).
  const staging = device.createBuffer({ size: Math.max(16, n * 4), usage: BUFFER_USAGE_COPY_DST | BUFFER_USAGE_MAP_READ });
  {
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(res.x, 0, staging, 0, n * 4);
    device.queue.submit(encoder.finish());
  }
  await staging.mapAsync(MAP_READ_MODE);
  const raw = new Float32Array(staging.getMappedRange().slice(0));
  staging.unmap();
  staging.destroy();
  const solution = new Float64Array(n);
  for (let i = 0; i < n; i += 1) solution[i] = raw[i]! * bScale;
  return {
    solution,
    iterations,
    residual: Math.sqrt(rr) * bScale,
    converged,
  };
}

/** Release every GPU buffer owned by the resource set. */
export function destroyFemGpuResources(res: FemGpuResources): void {
  for (const buffer of [
    res.values, res.colIdx, res.rowPtr, res.nodes, res.elements, res.coo, res.slotMap,
    res.x, res.r, res.p, res.q, res.bVec, res.scalar, res.partials, res.dotOut,
  ]) {
    buffer.destroy();
  }
  res.device.destroy();
}
