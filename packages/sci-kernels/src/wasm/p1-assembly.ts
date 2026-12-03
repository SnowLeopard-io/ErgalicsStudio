// ==========================================================================
// FEM core — WASM P1 assembly kernel (relaxed SIMD) with JS fallback
//
// Bridges the hand-written WAT kernel in `p1-assembly.wat` into the kernel's
// assembly contract. The module is compiled from WAT text at runtime (wabt,
// dynamically imported so bundlers code-split it) and instantiated once,
// then reused for every solve. When WebAssembly, relaxed-SIMD or the wabt
// toolchain is unavailable, `createP1Assembler` falls back to a pure-JS
// assembler with identical f64 semantics.
//
// Triplets produced: 9 per triangle — 3 diagonal plus BOTH symmetric
// partners of each off-diagonal pair — ready for `cooReduceToCsr` (the same
// COO→CSR path the GPU kernel uses).
// ==========================================================================

import watSource from './p1-assembly.wat?raw';

export interface AssemblyTriplets {
  rowIdx: Int32Array;
  colIdx: Int32Array;
  values: Float32Array;
}

export interface P1Assembler {
  /** 'wasm' = relaxed-SIMD WebAssembly kernel, 'js' = f64 fallback. */
  backend: 'wasm' | 'js';
  /** Assemble 6 triplets per triangle into the provided (or fresh) buffers. */
  assemble(
    nodes: Float64Array,
    elements: Array<{ a: number; b: number; c: number }>,
    out?: Partial<AssemblyTriplets>,
  ): AssemblyTriplets;
}

/** Compiled module handle (cached for the process lifetime). */
let cached: WebAssembly.WebAssemblyInstantiatedSource | null = null;

/** Compile + instantiate the WAT kernel (wabt is a dynamic dev-time dep). */
async function instantiateWat(): Promise<WebAssembly.WebAssemblyInstantiatedSource> {
  if (cached) return cached;
  const wabtFactory = (await import('wabt')).default;
  const wabt = await wabtFactory() as unknown as {
    wat2wasm(source: string, options?: Record<string, boolean>): { toBuffer(): Uint8Array };
  };
  const wasmBinary = wabt
    .wat2wasm(watSource, { enable_relaxed_simd: true })
    .toBuffer();
  cached = await WebAssembly.instantiate(wasmBinary, {});
  return cached;
}

/**
 * Build a P1 assembler. Tries the WASM relaxed-SIMD kernel first; any
 * failure (no WebAssembly, no relaxed-SIMD, missing wabt) returns the JS
 * fallback with the exact same output contract.
 */
export async function createP1Assembler(): Promise<P1Assembler> {
  try {
    const instance = await instantiateWat();
    const assemble = instance.instance.exports.assemble as (
      nodesPtr: number,
      elemsPtr: number,
      count: number,
      outPtr: number,
      scratchPtr: number,
    ) => number;
    const memory = instance.instance.exports.memory as WebAssembly.Memory;
    return {
      backend: 'wasm',
      assemble(nodes, elements, out) {
        const count = elements.length;
        const nnz = count * 9;
        const rows = out?.rowIdx && out.rowIdx.length >= nnz ? out.rowIdx as Int32Array : new Int32Array(nnz);
        const cols = out?.colIdx && out.colIdx.length >= nnz ? out.colIdx as Int32Array : new Int32Array(nnz);
        const values = out?.values && out.values.length >= nnz ? out.values as Float32Array : new Float32Array(nnz);
        // Linear memory layout: nodes f32 | elements i32 | rows | cols | vals | scratch.
        const nodesBytes = nodes.length * 4;
        const elemsBytes = count * 12;
        const nodesPtr = 0;
        const elemsPtr = nodesPtr + nodesBytes;
        const rowsPtr = elemsPtr + elemsBytes;
        const colsPtr = rowsPtr + nnz * 4;
        const valsPtr = colsPtr + nnz * 4;
        const scratchPtr = valsPtr + nnz * 4;
        const needed = scratchPtr + 32;
        if (memory.buffer.byteLength < needed) {
          memory.grow(Math.ceil((needed - memory.buffer.byteLength) / 65536));
        }
        const heap = new DataView(memory.buffer);
        for (let i = 0; i < nodes.length; i += 1) {
          heap.setFloat32(nodesPtr + i * 4, nodes[i]!, true);
        }
        for (let e = 0; e < count; e += 1) {
          const element = elements[e]!;
          heap.setInt32(elemsPtr + e * 12, element.a, true);
          heap.setInt32(elemsPtr + e * 12 + 4, element.b, true);
          heap.setInt32(elemsPtr + e * 12 + 8, element.c, true);
        }
        assemble(nodesPtr, elemsPtr, count, rowsPtr, scratchPtr);
        // Copy results out of linear memory before any future grow invalidates
        // the current buffer views.
        for (let i = 0; i < nnz; i += 1) {
          rows[i] = heap.getInt32(rowsPtr + i * 4, true);
          cols[i] = heap.getInt32(colsPtr + i * 4, true);
          values[i] = heap.getFloat32(valsPtr + i * 4, true);
        }
        return { rowIdx: rows, colIdx: cols, values };
      },
    };
  } catch {
    return { backend: 'js', assemble: assembleP1Js };
  }
}

/**
 * Pure-JS fallback: identical math in f64 (the WASM kernel is f32), same
 * triplet order and output contract.
 */
export function assembleP1Js(
  nodes: Float64Array,
  elements: Array<{ a: number; b: number; c: number }>,
  out?: Partial<AssemblyTriplets>,
): AssemblyTriplets {
  const count = elements.length;
  const nnz = count * 9;
  const rows = out?.rowIdx && out.rowIdx.length >= nnz ? out.rowIdx as Int32Array : new Int32Array(nnz);
  const cols = out?.colIdx && out.colIdx.length >= nnz ? out.colIdx as Int32Array : new Int32Array(nnz);
  const values = out?.values && out.values.length >= nnz ? out.values as Float32Array : new Float32Array(nnz);
  for (let e = 0; e < count; e += 1) {
    const { a, b, c } = elements[e]!;
    const ax = nodes[a * 2]!;
    const ay = nodes[a * 2 + 1]!;
    const bx = nodes[b * 2]!;
    const by = nodes[b * 2 + 1]!;
    const cx = nodes[c * 2]!;
    const cy = nodes[c * 2 + 1]!;
    const det = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const gax = (by - cy) / det;
    const gay = (cx - bx) / det;
    const gbx = (cy - ay) / det;
    const gby = (ax - cx) / det;
    const gcx = (ay - by) / det;
    const gcy = (bx - ax) / det;
    // |det|/2 multiplier: clockwise triangles (det < 0) keep a positive
    // definite element stiffness because the gradients already carry the
    // signed det in their denominator.
    const halfDet = 0.5 * Math.abs(det);
    const base = e * 9;
    // Diagonals, then both symmetric partners of every off-diagonal pair.
    const pairs: Array<[number, number, number]> = [
      [a, a, halfDet * (gax * gax + gay * gay)],
      [b, b, halfDet * (gbx * gbx + gby * gby)],
      [c, c, halfDet * (gcx * gcx + gcy * gcy)],
      [a, b, halfDet * (gax * gbx + gay * gby)],
      [b, a, halfDet * (gax * gbx + gay * gby)],
      [a, c, halfDet * (gax * gcx + gay * gcy)],
      [c, a, halfDet * (gax * gcx + gay * gcy)],
      [b, c, halfDet * (gbx * gcx + gby * gcy)],
      [c, b, halfDet * (gbx * gcx + gby * gcy)],
    ];
    for (let k = 0; k < 9; k += 1) {
      const [r, col, v] = pairs[k]!;
      rows[base + k] = r;
      cols[base + k] = col;
      values[base + k] = v;
    }
  }
  return { rowIdx: rows, colIdx: cols, values };
}
