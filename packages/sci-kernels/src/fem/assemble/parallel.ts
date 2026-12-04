// ==========================================================================
// FEM core — parallel assembly worker-pool bridge.
//
// R2.3: element-block (chunk) assembly farmed out to a pool of workers. Each
// worker returns local COO triplets; the main thread merges them into one CSR
// matrix with exactly the same sparsity pattern and floating-point summation
// order as a sequential CsrBuilder assembly.
//
// Environment contract
// --------------------
// * No dependency on the global `Worker` constructor: callers inject a
//   `WorkerFactory`, so the module runs in browsers, Node and vitest.
// * Without a factory every chunk is computed on the calling thread, which
//   makes the serial path deterministic and usable in tests.
// * Workers normally reply asynchronously. Because `assembleParallel` has a
//   synchronous return type, a lazy CSR view is returned when replies have
//   not arrived yet: reading any field materialises the matrix from the
//   collected replies (or recomputes missing chunks serially). Code that
//   needs an eagerly materialised result may use a worker that answers
//   synchronously inside `postMessage`, or simply omit `workerFactory`.
//
// Worker protocol (structured-cloneable messages)
// ------------------------------------------------
//   main -> worker: { type: 'chunk', id, meshInfo, mesh, chunk }
//   worker -> main: { type: 'result', id, triplets }
//                 | { type: 'error', id, message }
// Any throw, error reply, `onerror` event or (optional) timeout marks the
// offending worker dead; its outstanding chunks are recomputed serially.
// ==========================================================================

import { CsrMatrix, csrFromTriplets } from './stiffness';
import { HexMesh, hexNodeCount } from '../mesh/hex';
import { isotropicD3D } from '../physics/elasticity3d';

/** Minimal worker surface used by the pool (compatible with a Web Worker). */
export interface AssemblyWorker {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

/** Creates one worker; `index` is its slot number in the pool. */
export type WorkerFactory = (index: number) => AssemblyWorker;

/** Flat COO triplet stream returned by one chunk. */
export interface Triplets {
  rows: Int32Array;
  cols: Int32Array;
  values: Float64Array;
}

export interface ParallelAssembleOptions<TMesh> {
  /** Pool size; defaults to `navigator.hardwareConcurrency` (2 in Node). */
  workers?: number;
  /** When absent, all chunks are computed on the calling thread. */
  workerFactory?: WorkerFactory;
  /** Target elements per chunk (used by the Hex8 convenience wrapper). */
  chunkSize?: number;
  /** Serial fallback — must produce the same triplets as the worker code. */
  computeChunk: (mesh: TMesh, chunk: number[]) => Triplets;
  /** Explicit matrix dimensions; inferred from the triplets when omitted. */
  rows?: number;
  cols?: number;
  /** Optional per-chunk watchdog; expired chunks fall back to serial compute. */
  timeoutMs?: number;
}

/** Main-to-worker request. */
export interface ChunkRequest<TMesh> {
  type: 'chunk';
  id: number;
  meshInfo: { rows: number; cols: number };
  mesh: TMesh;
  chunk: number[];
}

/** Worker-to-main reply. */
export type ChunkReply =
  | { type: 'result'; id: number; triplets: Triplets }
  | { type: 'error'; id: number; message: string };

/** Worker count in Node is deliberately small (no browser main thread). */
function defaultWorkerCount(): number {
  // Duck-typing keeps the kernel free of `@types/node` (the package tsconfig
  // sets `types: []`), while still distinguishing Node from the browser.
  const env = globalThis as {
    process?: { versions?: { node?: string } };
    navigator?: { hardwareConcurrency?: number };
  };
  const inNode = typeof env.process?.versions?.node === 'string';
  if (!inNode) {
    const hc = env.navigator?.hardwareConcurrency;
    if (typeof hc === 'number' && Number.isFinite(hc) && hc > 0) return Math.max(1, Math.floor(hc));
  }
  return 2;
}

/** Split [0, n) into `count` contiguous, balanced chunks (original order). */
function splitChunks(n: number, count: number): number[][] {
  const chunks: number[][] = [];
  const base = Math.floor(n / count);
  const extra = n % count;
  for (let i = 0; i < count; i += 1) {
    const start = i * base + Math.min(i, extra);
    const size = base + (i < extra ? 1 : 0);
    const chunk = new Array<number>(size);
    for (let k = 0; k < size; k += 1) chunk[k] = start + k;
    chunks.push(chunk);
  }
  return chunks;
}

/** Infer matrix dimensions from the largest observed row / column index. */
function inferDimensions(triplets: Triplets[]): { rows: number; cols: number } {
  let rows = 0;
  let cols = 0;
  for (const t of triplets) {
    for (let i = 0; i < t.rows.length; i += 1) {
      rows = Math.max(rows, t.rows[i]! + 1);
      cols = Math.max(cols, t.cols[i]! + 1);
    }
  }
  return { rows, cols };
}

/**
 * Merge local COO streams in chunk order and build CSR. Concatenation keeps
 * the exact triplet order of a sequential assembly, so `csrFromTriplets`
 * reproduces its duplicate-summation order bit for bit.
 */
export function tripletsToCsr(rows: number, cols: number, triplets: Triplets[]): CsrMatrix {
  let nnz = 0;
  for (const t of triplets) nnz += t.rows.length;
  const rowIdx = new Int32Array(nnz);
  const colIdx = new Int32Array(nnz);
  const values = new Float64Array(nnz);
  let offset = 0;
  for (const t of triplets) {
    const len = t.rows.length;
    rowIdx.set(t.rows.subarray(0, len), offset);
    colIdx.set(t.cols.subarray(0, len), offset);
    values.set(t.values.subarray(0, len), offset);
    offset += len;
  }
  return csrFromTriplets(rows, cols, rowIdx, colIdx, values);
}

function isTriplets(value: unknown): value is Triplets {
  if (value === null || typeof value !== 'object') return false;
  const t = value as Partial<Triplets>;
  return t.rows instanceof Int32Array && t.cols instanceof Int32Array && t.values instanceof Float64Array
    && t.rows.length === t.cols.length && t.rows.length === t.values.length;
}

function asReply(data: unknown): ChunkReply | null {
  if (data === null || typeof data !== 'object') return null;
  const m = data as Record<string, unknown>;
  if (m.type === 'result' && typeof m.id === 'number' && isTriplets(m.triplets)) {
    return { type: 'result', id: m.id, triplets: m.triplets };
  }
  if (m.type === 'error' && typeof m.id === 'number') {
    return { type: 'error', id: m.id, message: typeof m.message === 'string' ? m.message : 'worker error' };
  }
  return null;
}

/** Lazy CSR view: materialises the matrix on the first field read. */
function lazyCsr(build: () => CsrMatrix): CsrMatrix {
  let cached: CsrMatrix | null = null;
  const field = <K extends keyof CsrMatrix>(key: K): CsrMatrix[K] => {
    if (cached === null) cached = build();
    return cached[key];
  };
  return {
    get rows() { return field('rows'); },
    get cols() { return field('cols'); },
    get rowPtr() { return field('rowPtr'); },
    get colIdx() { return field('colIdx'); },
    get values() { return field('values'); },
  };
}

interface WorkerSlot {
  worker: AssemblyWorker;
  alive: boolean;
  pending: Set<number>;
}

/**
 * Assemble a CSR matrix by distributing element chunks over workers.
 *
 * Missing results (worker error, timeout or an asynchronous reply that has
 * not arrived yet) are recomputed with `computeChunk` on the calling thread;
 * the result is therefore always identical to the serial assembly.
 */
export function assembleParallel<TMesh>(
  mesh: TMesh,
  chunkCount: number,
  options: ParallelAssembleOptions<TMesh>,
): CsrMatrix {
  const count = Math.max(1, Math.floor(chunkCount));
  const container = mesh as { elements?: unknown };
  const nElem = container !== null && container !== undefined && Array.isArray(container.elements)
    ? container.elements.length
    : 0;
  return assembleFromChunks(mesh, splitChunks(nElem, count), options);
}

/** Internal driver shared by the generic and Hex8 entry points. */
function assembleFromChunks<TMesh>(
  mesh: TMesh,
  chunks: number[][],
  options: ParallelAssembleOptions<TMesh>,
): CsrMatrix {
  const results: Array<Triplets | null> = new Array(chunks.length).fill(null);
  const timers: Array<ReturnType<typeof setTimeout> | null> = new Array(chunks.length).fill(null);
  const slots: WorkerSlot[] = [];
  let finished = false;

  const clearTimers = (): void => {
    for (const timer of timers) if (timer !== null) clearTimeout(timer);
    timers.fill(null);
  };
  const cleanup = (): void => {
    finished = true;
    clearTimers();
    for (const slot of slots) {
      if (slot.alive) {
        slot.alive = false;
        try { slot.worker.terminate(); } catch { /* worker already gone */ }
      }
      slot.worker.onmessage = null;
    }
  };
  const killSlot = (slot: WorkerSlot): void => {
    if (!slot.alive) return;
    slot.alive = false;
    try { slot.worker.terminate(); } catch { /* worker already gone */ }
    slot.worker.onmessage = null;
    // Outstanding chunks stay `null` and are recomputed in `finalise`.
    slot.pending.clear();
  };
  const accept = (id: number, triplets: Triplets): void => {
    if (finished || id < 0 || id >= results.length || results[id] !== null) return;
    results[id] = triplets;
    const timer = timers[id];
    if (timer !== null) { clearTimeout(timer); timers[id] = null; }
  };

  if (options.workerFactory !== undefined) {
    const wanted = Math.max(1, Math.floor(options.workers ?? defaultWorkerCount()));
    const poolSize = Math.min(wanted, chunks.length);
    for (let s = 0; s < poolSize; s += 1) {
      let slot: WorkerSlot;
      try {
        slot = { worker: options.workerFactory(s), alive: true, pending: new Set<number>() };
      } catch {
        // A factory failure degrades to serial compute for its chunks.
        continue;
      }
      slots.push(slot);
      slot.worker.onmessage = (event): void => {
        if (finished) return;
        const reply = asReply(event.data);
        if (!reply) return;
        if (reply.type === 'error') {
          killSlot(slot);
          return;
        }
        accept(reply.id, reply.triplets);
        slot.pending.delete(reply.id);
      };
      const withError = slot.worker as AssemblyWorker & { onerror?: ((event: unknown) => void) | null };
      if ('onerror' in withError) withError.onerror = (): void => { if (!finished) killSlot(slot); };
    }
    for (let i = 0; i < chunks.length; i += 1) {
      const slot = slots[i % slots.length];
      if (!slot || !slot.alive) continue;
      slot.pending.add(i);
      if (options.timeoutMs !== undefined && options.timeoutMs > 0) {
        timers[i] = setTimeout((): void => { if (!finished && results[i] === null) killSlot(slot); }, options.timeoutMs);
      }
      const request: ChunkRequest<TMesh> = {
        type: 'chunk',
        id: i,
        meshInfo: { rows: options.rows ?? 0, cols: options.cols ?? 0 },
        mesh,
        chunk: chunks[i]!,
      };
      try {
        slot.worker.postMessage(request);
      } catch {
        killSlot(slot);
      }
    }
  }

  const finalise = (): CsrMatrix => {
    const merged: Triplets[] = [];
    for (let i = 0; i < chunks.length; i += 1) {
      let t = results[i];
      if (t === null || t === undefined) {
        // Serial recomputation: the worker that owned this chunk is stopped.
        const slot = slots[i % slots.length];
        if (slot?.alive) killSlot(slot);
        t = options.computeChunk(mesh, chunks[i]!);
        results[i] = t;
      }
      merged.push(t);
    }
    cleanup();
    const dims = inferDimensions(merged);
    return tripletsToCsr(options.rows ?? dims.rows, options.cols ?? dims.cols, merged);
  };

  if (options.workerFactory === undefined) return finalise();
  for (const t of results) if (t === null) return lazyCsr(finalise);
  return finalise();
}

// --------------------------------------------------------------------------
// Hex8 stiffness convenience wrapper.
// --------------------------------------------------------------------------

const HEX_XI = [-1, 1, 1, -1, -1, 1, 1, -1];
const HEX_ETA = [-1, -1, 1, 1, -1, -1, 1, 1];
const HEX_ZETA = [-1, -1, -1, -1, 1, 1, 1, 1];

/** 3×3 inverse (row-major); mirrors elasticity3d.ts exactly. */
function invert3(J: Float64Array): Float64Array | null {
  const a = J[0]!, b = J[1]!, c = J[2]!;
  const d = J[3]!, e = J[4]!, f = J[5]!;
  const g = J[6]!, h = J[7]!, i = J[8]!;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (det === 0 || !Number.isFinite(det)) return null;
  const inv = new Float64Array(9);
  inv[0] = (e * i - f * h) / det;
  inv[1] = (c * h - b * i) / det;
  inv[2] = (b * f - c * e) / det;
  inv[3] = (f * g - d * i) / det;
  inv[4] = (a * i - c * g) / det;
  inv[5] = (c * d - a * f) / det;
  inv[6] = (d * h - e * g) / det;
  inv[7] = (b * g - a * h) / det;
  inv[8] = (a * e - b * d) / det;
  return inv;
}

/** Fill the 6×24 strain-displacement matrix (mirrors elasticity3d.ts). */
function fillB(B: Float64Array, dNdx: Float64Array, dNdy: Float64Array, dNdz: Float64Array): void {
  B.fill(0);
  for (let a = 0; a < 8; a += 1) {
    const col = 3 * a;
    const dx = dNdx[a]!;
    const dy = dNdy[a]!;
    const dz = dNdz[a]!;
    B[0 * 24 + col] = dx;
    B[3 * 24 + col] = dy;
    B[5 * 24 + col] = dz;
    B[1 * 24 + col + 1] = dy;
    B[3 * 24 + col + 1] = dx;
    B[4 * 24 + col + 1] = dz;
    B[2 * 24 + col + 2] = dz;
    B[4 * 24 + col + 2] = dy;
    B[5 * 24 + col + 2] = dx;
  }
}

/**
 * Compute the 24×24 stiffness of the listed elements and return it as a
 * COO stream. The operation order is copied from `addHex8Stiffness`, and the
 * triplets are emitted in the same (element, row, column) order, so merging
 * chunks reproduces the direct assembly exactly.
 */
function computeHex8Chunk(
  mesh: HexMesh,
  E: number | ((tag: number) => number),
  nu: number | ((tag: number) => number),
  chunk: number[],
): Triplets {
  const rows: number[] = [];
  const cols: number[] = [];
  const values: number[] = [];
  const nodes = mesh.nodes;
  const gauss = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
  const dN = new Float64Array(8);
  const dNdx = new Float64Array(8);
  const dNdy = new Float64Array(8);
  const J = new Float64Array(9);
  const B = new Float64Array(6 * 24);
  const ke = new Float64Array(24 * 24);

  for (const elementIndex of chunk) {
    const el = mesh.elements[elementIndex]!;
    const eMod = typeof E === 'function' ? E(el.tag) : E;
    const eNu = typeof nu === 'function' ? nu(el.tag) : nu;
    const D = isotropicD3D(eMod, eNu);
    ke.fill(0);
    for (const xi of gauss) {
      for (const eta of gauss) {
        for (const zeta of gauss) {
          J.fill(0);
          for (let a = 0; a < 8; a += 1) {
            const xa = HEX_XI[a]!, ya = HEX_ETA[a]!, za = HEX_ZETA[a]!;
            const px = nodes[el.nodes[a]! * 3]!;
            const py = nodes[el.nodes[a]! * 3 + 1]!;
            const pz = nodes[el.nodes[a]! * 3 + 2]!;
            const dxi = (xa * (1 + ya * eta) * (1 + za * zeta)) / 8;
            const deta = (ya * (1 + xa * xi) * (1 + za * zeta)) / 8;
            const dzeta = (za * (1 + xa * xi) * (1 + ya * eta)) / 8;
            J[0] = J[0]! + dxi * px;
            J[1] = J[1]! + dxi * py;
            J[2] = J[2]! + dxi * pz;
            J[3] = J[3]! + deta * px;
            J[4] = J[4]! + deta * py;
            J[5] = J[5]! + deta * pz;
            J[6] = J[6]! + dzeta * px;
            J[7] = J[7]! + dzeta * py;
            J[8] = J[8]! + dzeta * pz;
            dN[a] = dxi;
            dNdx[a] = deta;
            dNdy[a] = dzeta;
          }
          const detJ = J[0]! * (J[4]! * J[8]! - J[5]! * J[7]!) - J[1]! * (J[3]! * J[8]! - J[5]! * J[6]!) + J[2]! * (J[3]! * J[7]! - J[4]! * J[6]!);
          const inv = invert3(J);
          if (!inv || detJ <= 0) {
            throw new Error('fem: degenerate Hex8 Jacobian (negative or zero volume)');
          }
          const cartX = new Float64Array(8);
          const cartY = new Float64Array(8);
          const cartZ = new Float64Array(8);
          for (let a = 0; a < 8; a += 1) {
            const gxi = dN[a]!;
            const geta = dNdx[a]!;
            const gzeta = dNdy[a]!;
            cartX[a] = inv[0]! * gxi + inv[1]! * geta + inv[2]! * gzeta;
            cartY[a] = inv[3]! * gxi + inv[4]! * geta + inv[5]! * gzeta;
            cartZ[a] = inv[6]! * gxi + inv[7]! * geta + inv[8]! * gzeta;
          }
          fillB(B, cartX, cartY, cartZ);
          const scale = detJ;
          const DB = new Float64Array(6 * 24);
          for (let r = 0; r < 6; r += 1) {
            for (let c = 0; c < 24; c += 1) {
              let s = 0;
              for (let k = 0; k < 6; k += 1) s += D[r * 6 + k]! * B[k * 24 + c]!;
              DB[r * 24 + c] = s;
            }
          }
          for (let a = 0; a < 24; a += 1) {
            for (let b = 0; b < 24; b += 1) {
              let s = 0;
              for (let k = 0; k < 6; k += 1) s += B[k * 24 + a]! * DB[k * 24 + b]!;
              ke[a * 24 + b] = ke[a * 24 + b]! + scale * s;
            }
          }
        }
      }
    }
    for (let a = 0; a < 8; a += 1) {
      for (let b = 0; b < 8; b += 1) {
        const rowNode = el.nodes[a]!;
        const colNode = el.nodes[b]!;
        for (let ca = 0; ca < 3; ca += 1) {
          for (let cb = 0; cb < 3; cb += 1) {
            const value = ke[(3 * a + ca) * 24 + (3 * b + cb)]!;
            if (value !== 0) {
              rows.push(3 * rowNode + ca);
              cols.push(3 * colNode + cb);
              values.push(value);
            }
          }
        }
      }
    }
  }
  return { rows: Int32Array.from(rows), cols: Int32Array.from(cols), values: Float64Array.from(values) };
}

/**
 * Parallel Hex8 stiffness assembly. Without a `workerFactory` this is a
 * deterministic serial chunked assembly over the same element order as
 * `addHex8Stiffness`.
 */
export function assembleParallelHex8Stiffness(
  mesh: HexMesh,
  E: number | ((tag: number) => number),
  nu: number | ((tag: number) => number),
  options: Omit<ParallelAssembleOptions<HexMesh>, 'computeChunk'> = {},
): CsrMatrix {
  const nElem = mesh.elements.length;
  const ndof = 3 * hexNodeCount(mesh);
  const wanted = Math.max(1, Math.floor(options.workers ?? defaultWorkerCount()));
  const chunkSize = Math.max(1, Math.floor(options.chunkSize ?? Math.max(1, Math.ceil(nElem / wanted))));
  const chunkCount = Math.max(1, Math.ceil(nElem / chunkSize));
  return assembleParallel(mesh, chunkCount, {
    ...options,
    rows: ndof,
    cols: ndof,
    computeChunk: (m, chunk) => computeHex8Chunk(m, E, nu, chunk),
  });
}
