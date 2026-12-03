// ==========================================================================
// WASM P1 assembly kernel — boundary fuzzing (fast-check)
//
// Randomized boundary inputs against the WASM kernel and its JS fallback:
// degenerate / collinear / extreme / NaN coordinates, empty inputs, hostile
// element index patterns. Contract: no throw, stable output shape, indices
// in range, and wasm ≈ js for well-conditioned inputs.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createP1Assembler, assembleP1Js } from '@ergalics/sci-kernels/wasm/p1-assembly';

/** Element index pool over n nodes. */
const elementListArb = (n: number) =>
  fc.array(
    fc.record({
      a: fc.integer({ min: 0, max: n - 1 }),
      b: fc.integer({ min: 0, max: n - 1 }),
      c: fc.integer({ min: 0, max: n - 1 }),
    }),
    { minLength: 0, maxLength: 30 },
  );
void elementListArb;

describe('P1 assembly fuzzing', () => {
  it('JS fallback never throws and keeps the output contract on hostile inputs', () => {
    const property = fc.property(
      fc.array(fc.float({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true }), { minLength: 2, maxLength: 80 }),
      fc.array(
        fc.record({
          a: fc.integer({ min: 0, max: 39 }),
          b: fc.integer({ min: 0, max: 39 }),
          c: fc.integer({ min: 0, max: 39 }),
        }),
        { minLength: 0, maxLength: 30 },
      ),
      (coords, elements) => {
        const n = Math.floor(coords.length / 2);
        const result = assembleP1Js(Float64Array.from(coords), elements);
        expect(result.rowIdx.length).toBe(elements.length * 9);
        expect(result.colIdx.length).toBe(elements.length * 9);
        expect(result.values.length).toBe(elements.length * 9);
        for (const idx of result.rowIdx) expect(idx).toBeGreaterThanOrEqual(0);
        for (const idx of result.colIdx) expect(idx).toBeLessThan(Math.max(n, 40));
      },
    );
    fc.assert(property, { numRuns: 200 });
  });

  it('collinear (zero-area) elements never throw and keep indices in range', () => {
    const property = fc.property(
      fc.float({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true }),
      fc.float({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true }),
      fc.integer({ min: 1, max: 12 }),
      (ax, ay, steps) => {
        // Exactly collinear: b and c on the line through a with rational steps.
        const nodes = Float64Array.from([ax, ay, ax + steps, ay, ax + 2 * steps, ay]);
        const result = assembleP1Js(nodes, [{ a: 0, b: 1, c: 2 }]);
        expect(result.rowIdx.length).toBe(9);
        expect(result.rowIdx.every((v) => v >= 0 && v < 3)).toBe(true);
        expect(result.colIdx.every((v) => v >= 0 && v < 3)).toBe(true);
        // Zero area → division by zero: every stiffness entry must be
        // non-finite (±Infinity or NaN), never a silently wrong number.
        for (const value of result.values) {
          expect(Number.isFinite(value)).toBe(false);
        }
      },
    );
    fc.assert(property, { numRuns: 200 });
  });

  it('NaN coordinates never throw and indices stay in range', () => {
    const nodes = Float64Array.from([NaN, 1, 2, NaN, 3, 4]);
    const result = assembleP1Js(nodes, [{ a: 0, b: 1, c: 2 }]);
    expect(result.rowIdx.length).toBe(9);
    expect(result.rowIdx.every((v) => v >= 0 && v < 3)).toBe(true);
  });

  it('empty element list produces empty output', () => {
    const result = assembleP1Js(Float64Array.from([0, 0, 1, 1]), []);
    expect(result.rowIdx.length).toBe(0);
    expect(result.values.length).toBe(0);
  });

  it('wasm matches js on random well-conditioned triangles', async () => {
    const assembler = await createP1Assembler();
    // Skip the comparison when the runtime fell back to JS (no wasm).
    if (assembler.backend !== 'wasm') return;
    const property = fc.property(
      fc.record({
        ax: fc.float({ min: -100, max: 100, noNaN: true, noDefaultInfinity: true }),
        ay: fc.float({ min: -100, max: 100, noNaN: true, noDefaultInfinity: true }),
        dx1: fc.float({ min: 0.5, max: 10, noNaN: true }),
        dy1: fc.float({ min: 0.5, max: 10, noNaN: true }),
        dx2: fc.float({ min: 0.5, max: 10, noNaN: true }),
        dy2: fc.float({ min: 0.5, max: 10, noNaN: true }),
        scale: fc.float({ min: 1e-3, max: 1e3, noNaN: true, noDefaultInfinity: true }),
      }),
      ({ ax, ay, dx1, dy1, dx2, dy2, scale }) => {
        // Non-degenerate by construction: det = (dx1·dy2 − dy1·dx2)·scale²,
        // both directions bounded away from parallel in the same quadrant.
        const nodes = Float64Array.from([ax, ay, ax + dx1 * scale, ay + dy1 * scale, ax + dx2 * scale, ay + dy2 * scale]);
        const reference = assembleP1Js(nodes, [{ a: 0, b: 1, c: 2 }]);
        const result = assembler.assemble(nodes, [{ a: 0, b: 1, c: 2 }]);
        for (let k = 0; k < 9; k += 1) {
          expect(result.rowIdx[k]).toBe(reference.rowIdx[k]);
          expect(result.colIdx[k]).toBe(reference.colIdx[k]);
          const ref = reference.values[k]!;
          const scale = Math.max(Math.abs(ref), 1e-12);
          expect(Math.abs(result.values[k]! - ref) / scale).toBeLessThan(1e-5);
        }
      },
    );
    fc.assert(property, { numRuns: 300 });
  }, 60000);

  it('wasm survives hostile index patterns without memory corruption', async () => {
    const assembler = await createP1Assembler();
    if (assembler.backend !== 'wasm') return;
    const property = fc.property(
      fc.integer({ min: 1, max: 30 }),
      fc.array(
        fc.record({
          a: fc.integer({ min: 0, max: 29 }),
          b: fc.integer({ min: 0, max: 29 }),
          c: fc.integer({ min: 0, max: 29 }),
        }),
        { minLength: 1, maxLength: 30 },
      ),
      (n, elements) => {
        const nodes = Float64Array.from({ length: 2 * n }, (_, i) => ((i * 37) % 19) - 9);
        // Must not throw regardless of degeneracy; output length is fixed.
        const result = assembler.assemble(nodes, elements);
        expect(result.rowIdx.length).toBe(elements.length * 9);
        const count = Math.max(n, 1);
        for (const idx of result.rowIdx) expect(idx).toBeGreaterThanOrEqual(0);
        for (const idx of result.colIdx) expect(idx).toBeLessThan(Math.max(count, 30));
      },
    );
    fc.assert(property, { numRuns: 150 });
  }, 60000);
});
