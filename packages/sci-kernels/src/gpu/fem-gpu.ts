// ==========================================================================
// GPU-accelerated FEM: per-element stiffness assembly and a full-GPU
// conjugate-gradient loop over WebGPU compute shaders, with a transparent
// CPU fallback that exposes the identical `FemGpuSolver` interface.
//
// Pipeline (WebGPU path):
//   1. `femP1AssemblyWGSL` — one thread per triangle element: assembles the
//      element tangent and writes its 9 (scalar) / 36 (2-dof block) COO
//      contributions (row, col, value) into a storage buffer.
//   2. The CPU sorts the COO stream once and builds the static CSR pattern
//      (`cooReduceToCsr`); subsequent solves reuse the pattern, only the
//      values buffer is refreshed by a scatter-add pass.
//   3. `cgKernelWGSL` set — SpMV (one thread per row), block-reduced dot
//      products (workgroup reduction → partial sums → tiny final reduce) and
//      the vector-update kernels run entirely on-device; the JS loop only
//      reads the small partial-sum buffer to test convergence.
//
// When WebGPU is unavailable (Node, unsupported browsers) the factory returns
// a CPU solver with the same contract, so callers never branch on the backend.
// ==========================================================================

import { CsrMatrix } from '../fem/assemble/stiffness';
import { conjugateGradient, CgOptions, CgResult } from '../fem/solve/cg';
import { PlanarMesh, nodeCount } from '../fem/mesh/types';
import { p1Basis } from '../fem/assemble/basis';

// ---------------------------------------------------------------------------
// WGSL kernels
// ---------------------------------------------------------------------------

/**
 * Element-assembly kernel for scalar P1 triangles (Poisson/Laplace). One
 * thread per element writes 9 COO triplets (3×3 element stiffness) into
 * `coo` (layout: [row, col, value] × 9 per element, row-major).
 *
 * Bind group:
 *   @binding(0) storage read        — nodes [x, y] × nNodes
 *   @binding(1) storage read        — elements [a, b, c] × nElements
 *   @binding(2) storage read_write  — COO stream, 9 × 3 f32/u32 per element
 *   @binding(3) uniform             — { nNodes, nElements, _pad0, _pad1 }
 */
export function femP1AssemblyWGSL(): string {
  return `struct Params {
  nNodes: u32,
  nElements: u32,
  _pad0: u32,
  _pad1: u32,
};

@group(0) @binding(0) var<storage, read> nodes: array<f32>;
@group(0) @binding(1) var<storage, read> elements: array<u32>;
@group(0) @binding(2) var<storage, read_write> coo: array<f32>;
@group(0) @binding(3) var<uniform> params: Params;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let e = gid.x;
  if (e >= params.nElements) { return; }
  let a = elements[3u * e];
  let b = elements[3u * e + 1u];
  let c = elements[3u * e + 2u];
  let ax = nodes[2u * a]; let ay = nodes[2u * a + 1u];
  let bx = nodes[2u * b]; let by = nodes[2u * b + 1u];
  let cx = nodes[2u * c]; let cy = nodes[2u * c + 1u];
  // Signed double area; |2A| used as the weight, orientation-independent.
  let area = abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) * 0.5;
  if (area <= 0.0) { return; }
  // Gradients of the P1 basis (constant per element).
  let gx0 = (by - cy) / (2.0 * area);
  let gy0 = (cx - bx) / (2.0 * area);
  let gx1 = (cy - ay) / (2.0 * area);
  let gy1 = (ax - cx) / (2.0 * area);
  let gx2 = (ay - by) / (2.0 * area);
  let gy2 = (bx - ax) / (2.0 * area);
  let nodes3 = vec3<u32>(a, b, c);
  let gx = vec3<f32>(gx0, gx1, gx2);
  let gy = vec3<f32>(gy0, gy1, gy2);
  let base = 27u * e; // 9 triplets × 3 fields
  for (var i: u32 = 0u; i < 3u; i++) {
    for (var j: u32 = 0u; j < 3u; j++) {
      let k = 3u * (3u * i + j);
      coo[base + k] = f32(nodes3[i]);
      coo[base + k + 1u] = f32(nodes3[j]);
      coo[base + k + 2u] = area * (gx[i] * gx[j] + gy[i] * gy[j]);
    }
  }
}`;
}

/**
 * CSR SpMV: y = A·x. One thread per row.
 *
 * Bind group:
 *   @binding(0) storage read        — CSR values
 *   @binding(1) storage read        — CSR column indices
 *   @binding(2) storage read        — CSR row pointers (n+1)
 *   @binding(3) storage read        — x
 *   @binding(4) storage read_write  — y
 */
export function spmvWGSL(): string {
  return `@group(0) @binding(0) var<storage, read> values: array<f32>;
@group(0) @binding(1) var<storage, read> colIdx: array<u32>;
@group(0) @binding(2) var<storage, read> rowPtr: array<u32>;
@group(0) @binding(3) var<storage, read> x: array<f32>;
@group(0) @binding(4) var<storage, read_write> y: array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let row = gid.x;
  if (row + 1u >= arrayLength(&rowPtr)) { return; }
  var sum: f32 = 0.0;
  for (var p = rowPtr[row]; p < rowPtr[row + 1u]; p++) {
    sum += values[p] * x[colIdx[p]];
  }
  y[row] = sum;
}`;
}

/**
 * Two-stage dot product. Stage 1: each thread block reduces a strided chunk
 * of ⟨a, b⟩ into `partials` (one entry per workgroup) with a workgroup-wide
 * reduction; stage 2 is a single-thread sum of the partials.
 *
 * Bind group:
 *   @binding(0) storage read        — a
 *   @binding(1) storage read        — b
 *   @binding(2) storage read_write  — partial sums (one per workgroup)
 *   @binding(3) uniform             — { n, workgroups, _pad0, _pad1 }
 */
export function dotReduceWGSL(workgroupSize = 256): string {
  return `struct Params { n: u32, workgroups: u32, _pad0: u32, _pad1: u32, };

@group(0) @binding(0) var<storage, read> a: array<f32>;
@group(0) @binding(1) var<storage, read> b: array<f32>;
@group(0) @binding(2) var<storage, read_write> partials: array<f32>;
@group(0) @binding(3) var<uniform> params: Params;

var<workgroup> shared: array<f32, ${workgroupSize}>;

@compute @workgroup_size(${workgroupSize})
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wid: vec3<u32>,
) {
  let tid = lid.x;
  var acc: f32 = 0.0;
  // Grid-stride loop over the vector.
  var i = gid.x;
  loop {
    if (i >= params.n) { break; }
    acc += a[i] * b[i];
    i += params.workgroups * ${workgroupSize}u;
  }
  shared[tid] = acc;
  workgroupBarrier();
  // Tree reduction in shared memory.
  var stride: u32 = ${workgroupSize / 2}u;
  loop {
    if (stride == 0u) { break; }
    if (tid < stride) { shared[tid] = shared[tid] + shared[tid + stride]; }
    workgroupBarrier();
    stride = stride / 2u;
  }
  if (tid == 0u) { partials[wid.x] = shared[0]; }
}`;
}

/**
 * Vector update kernels compiled as one module with three entry points:
 *   axpy:  y += alpha·x   (alpha from a uniform scalar buffer)
 *   xpay:  y = x + beta·y (beta from a uniform scalar buffer)
 *   copy:  y = x
 */
export function vectorKernelsWGSL(): string {
  return `@group(0) @binding(0) var<storage, read> x: array<f32>;
@group(0) @binding(1) var<storage, read_write> y: array<f32>;
@group(0) @binding(2) var<uniform> scalar: array<f32, 4>;

@compute @workgroup_size(64)
fn axpy(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= arrayLength(&y)) { return; }
  y[gid.x] = y[gid.x] + scalar[0] * x[gid.x];
}

@compute @workgroup_size(64)
fn xpay(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= arrayLength(&y)) { return; }
  y[gid.x] = x[gid.x] + scalar[0] * y[gid.x];
}

@compute @workgroup_size(64)
fn copy(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= arrayLength(&y)) { return; }
  y[gid.x] = x[gid.x];
}`;
}

// ---------------------------------------------------------------------------
// COO → CSR reduction (runs once per problem on the CPU; the pattern is
// static so later solves only refresh the values buffer on-device).
// ---------------------------------------------------------------------------

export interface CooEntry {
  row: number;
  col: number;
  value: number;
}

/**
 * Reduce an unsorted COO stream into a CSR matrix. Duplicate (row, col)
 * entries are summed; zero-valued cancellations are dropped.
 */
export function cooReduceToCsr(entries: CooEntry[], rows: number, cols: number): CsrMatrix {
  const map = new Map<number, number>();
  for (const { row, col, value } of entries) {
    if (row < 0 || row >= rows || col < 0 || col >= cols) {
      throw new Error(`fem: COO entry (${row}, ${col}) out of bounds for ${rows}×${cols}`);
    }
    const key = row * cols + col;
    map.set(key, (map.get(key) ?? 0) + value);
  }
  const perRow: Array<Array<[number, number]>> = Array.from({ length: rows }, () => []);
  for (const [key, value] of map) {
    if (value === 0) continue;
    perRow[Math.floor(key / cols)]!.push([key % cols, value]);
  }
  let nnz = 0;
  for (const row of perRow) {
    row.sort((a, b) => a[0] - b[0]);
    nnz += row.length;
  }
  const rowPtr = new Int32Array(rows + 1);
  for (let i = 0; i < rows; i += 1) rowPtr[i + 1] = rowPtr[i]! + perRow[i]!.length;
  const colIdx = new Int32Array(nnz);
  const values = new Float64Array(nnz);
  let p = 0;
  for (let i = 0; i < rows; i += 1) {
    for (const [col, value] of perRow[i]!) {
      colIdx[p] = col;
      values[p] = value;
      p += 1;
    }
  }
  return { rows, cols, rowPtr, colIdx, values };
}

// ---------------------------------------------------------------------------
// Solver interface
// ---------------------------------------------------------------------------

export interface FemGpuSolveOptions extends CgOptions {
  /** Called after each iteration with (iteration, relative residual). */
  onIteration?: (iteration: number, residual: number) => void;
  /** Abort signal for cooperative cancellation (checked between dispatches). */
  shouldCancel?: () => boolean;
}

export interface FemGpuSolver {
  /** `'webgpu'` when running on-device, `'cpu'` for the fallback. */
  readonly backend: 'webgpu' | 'cpu';
  /** Number of unknowns. */
  readonly size: number;
  /** Solve A·x = b. Constrained systems must be pre-eliminated. */
  solve(b: ArrayLike<number>, options?: FemGpuSolveOptions): Promise<CgResult>;
  /** Release GPU resources (no-op for the CPU backend). */
  dispose(): void;
}

/** True when the current runtime exposes a usable WebGPU adapter. */
export async function isWebGPUAvailable(): Promise<boolean> {
  const gpu = (globalThis as { navigator?: { gpu?: { requestAdapter(): Promise<unknown> } } }).navigator?.gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}

/**
 * Create a full-GPU CG solver for the SPD system assembled from `mesh`
 * (scalar P1 Laplace). Falls back to an equivalent CPU solver when WebGPU is
 * not available, keeping the calling code backend-agnostic.
 */
export async function createFemGpuSolver(
  mesh: PlanarMesh,
  options: { assemble?: (mesh: PlanarMesh) => CsrMatrix } = {},
): Promise<FemGpuSolver> {
  const assemble = options.assemble ?? defaultPoissonAssembly;
  const cpuMatrix = assemble(mesh);
  if (await isWebGPUAvailable()) {
    try {
      return createWebGpuSolver(mesh, cpuMatrix);
    } catch {
      // Device creation or shader compilation failed → CPU fallback.
    }
  }
  return createCpuSolver(cpuMatrix);
}

/** Default scalar P1 Poisson assembly (elimination-free Laplacian). */
function defaultPoissonAssembly(mesh: PlanarMesh): CsrMatrix {
  const n = nodeCount(mesh);
  const entries: CooEntry[] = [];
  const nodes = mesh.nodes;
  for (const el of mesh.elements) {
    const basis = p1Basis(
      nodes[el.a * 2]!, nodes[el.a * 2 + 1]!,
      nodes[el.b * 2]!, nodes[el.b * 2 + 1]!,
      nodes[el.c * 2]!, nodes[el.c * 2 + 1]!,
    );
    const g = basis.grad;
    const ids = [el.a, el.b, el.c];
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        entries.push({
          row: ids[i]!,
          col: ids[j]!,
          value: basis.area * (g[i * 2]! * g[j * 2]! + g[i * 2 + 1]! * g[j * 2 + 1]!),
        });
      }
    }
  }
  return cooReduceToCsr(entries, n, n);
}

function createCpuSolver(A: CsrMatrix): FemGpuSolver {
  return {
    backend: 'cpu',
    size: A.rows,
    async solve(b, options = {}) {
      const result = conjugateGradient(A, b, options);
      if (options.onIteration) {
        // The CPU driver does not stream per-iteration residuals; report the
        // final state once to keep the callback contract uniform.
        options.onIteration(result.iterations, result.residual);
      }
      return result;
    },
    dispose() {
      /* nothing to release */
    },
  };
}

function createWebGpuSolver(mesh: PlanarMesh, A: CsrMatrix): FemGpuSolver {
  const n = nodeCount(mesh);
  // COO order must match the assembly kernel's write order: element-major,
  // then (i, j) over the 3 element nodes.
  const slotByKey = new Map<number, number>();
  for (let i = 0; i < A.rows; i += 1) {
    for (let p = A.rowPtr[i]!; p < A.rowPtr[i + 1]!; p += 1) {
      slotByKey.set(i * n + A.colIdx[p]!, p);
    }
  }
  const nCoo = mesh.elements.length * 9;
  const slotOfCoo = new Uint32Array(nCoo);
  const SENTINEL = 0xffffffff;
  {
    let k = 0;
    for (const el of mesh.elements) {
      const nodes3 = [el.a, el.b, el.c];
      for (let i = 0; i < 3; i += 1) {
        for (let j = 0; j < 3; j += 1) {
          const row = nodes3[i]!;
          const col = nodes3[j]!;
          slotOfCoo[k] = slotByKey.get(row * n + col) ?? SENTINEL;
          k += 1;
        }
      }
    }
  }
  const nodesF32 = new Float32Array(mesh.nodes);
  const elementsU32 = new Uint32Array(mesh.elements.length * 3);
  {
    let k = 0;
    for (const el of mesh.elements) {
      elementsU32[k++] = el.a;
      elementsU32[k++] = el.b;
      elementsU32[k++] = el.c;
    }
  }
  let disposed = false;
  let resourcesPromise: Promise<import('./fem-gpu-device').FemGpuResources | null> | null = null;
  const ensureResources = async (): Promise<import('./fem-gpu-device').FemGpuResources> => {
    if (!resourcesPromise) {
      resourcesPromise = import('./fem-gpu-device')
        .then((mod) => mod.createFemGpuResources(A, nodesF32, elementsU32, slotOfCoo))
        .catch(() => {
          resourcesPromise = null;
          throw new Error('fem: WebGPU resource creation failed');
        });
    }
    const res = await resourcesPromise;
    if (!res) throw new Error('fem: WebGPU resources unavailable');
    return res;
  };

  return {
    backend: 'webgpu',
    size: n,
    async solve(b, options = {}) {
      if (disposed) throw new Error('fem: solver has been disposed');
      const res = await ensureResources();
      const mod = await import('./fem-gpu-device');
      mod.dispatchAssembly(res); // refresh the value array on-device
      return mod.cgOnDevice(res, b, options);
    },
    dispose() {
      disposed = true;
      if (resourcesPromise) {
        void resourcesPromise.then((res) => {
          if (res) {
            void import('./fem-gpu-device').then((m) => m.destroyFemGpuResources(res));
          }
        }).catch(() => undefined);
        resourcesPromise = null;
      }
    },
  };
}
