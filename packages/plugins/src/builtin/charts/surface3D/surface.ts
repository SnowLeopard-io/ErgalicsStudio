// ==========================================================================
// Height-field analysis for the 3-D surface plot (spec 018)
//
// Declares where the grid came from (an analytic function or a file) and which
// interpolation resamples it, computes the surface normals analytically or by
// finite differences, and reports the height range, the cell count, the bad
// (non-finite) cells and the normal statistics. Slicing and two-node
// measurement close the loop between the picture and the numbers.
//
// Pure TypeScript: no DOM, no WebGL. The camera helpers are shared with the
// 3-D point-cloud viewer so both declare the same spherical camera.
// ==========================================================================

import { dataFingerprint } from '../../shared/chartResearch';
import { cameraFingerprint, cameraPosition } from '../pointCloud3D/camera';

export type SurfaceFunction = 'sine' | 'gaussian' | 'saddle' | 'ripple' | 'paraboloid';
export type GridSource = 'file' | 'analytic';
export type Interpolation = 'nearest' | 'bilinear' | 'bicubic';
export type NormalMethod = 'analytic' | 'finite-diff';
export type SliceAxis = 'x' | 'y' | 'z';

/** Largest side the analysis runs on. */
export const MAX_GRID_SIDE = 256;
/** The grid spans this physical domain in x and y (matching the sampler). */
export const GRID_EXTENT = 1;

export { cameraFingerprint, cameraPosition };

// ---- analytic source -----------------------------------------------------------

/** Built-in height functions on the normalised [-1, 1]² domain. */
export function surfaceHeight(fn: SurfaceFunction, x: number, y: number, extent = 1.5): number {
  switch (fn) {
    case 'sine':
      return Math.sin(x * Math.PI * 2) * Math.cos(y * Math.PI * 2) * extent;
    case 'gaussian':
      return Math.exp(-(x * x + y * y) * 3) * extent;
    case 'saddle':
      return (x * x - y * y) * extent;
    case 'ripple': {
      const r = Math.sqrt(x * x + y * y);
      return Math.cos(r * Math.PI * 6) * Math.exp(-r * 1.5) * extent;
    }
    case 'paraboloid':
      return ((x * x + y * y) * 2 - 1) * extent;
  }
}

/** Exact partial derivatives of the built-in functions (∂z/∂x, ∂z/∂y). */
export function surfaceGradient(fn: SurfaceFunction, x: number, y: number, extent = 1.5): [number, number] {
  switch (fn) {
    case 'sine': {
      const k = 2 * Math.PI;
      return [k * Math.cos(k * x) * Math.cos(k * y) * extent, -k * Math.sin(k * x) * Math.sin(k * y) * extent];
    }
    case 'gaussian': {
      const value = Math.exp(-(x * x + y * y) * 3) * extent;
      return [-6 * x * value, -6 * y * value];
    }
    case 'saddle':
      return [2 * x * extent, -2 * y * extent];
    case 'ripple': {
      const r = Math.sqrt(x * x + y * y);
      const decay = Math.exp(-r * 1.5);
      const dr = (-6 * Math.PI * Math.sin(r * Math.PI * 6) - 1.5 * Math.cos(r * Math.PI * 6)) * decay * extent;
      if (r < 1e-12) return [0, 0];
      return [(dr * x) / r, (dr * y) / r];
    }
    case 'paraboloid':
      return [4 * x * extent, 4 * y * extent];
  }
}

/** Sample an analytic function into a `resolution × resolution` grid. */
export function buildAnalyticGrid(fn: SurfaceFunction, resolution: number, extent = 1.5): number[][] {
  const n = Math.max(2, Math.min(MAX_GRID_SIDE, Math.round(resolution)));
  const grid: number[][] = [];
  for (let row = 0; row < n; row += 1) {
    const y = physicalY(row, n);
    const line: number[] = [];
    for (let col = 0; col < n; col += 1) line.push(surfaceHeight(fn, physicalX(col, n), y, extent));
    grid.push(line);
  }
  return grid;
}

/** Physical x of a column index: the grid spans [-GRID_EXTENT, GRID_EXTENT]. */
export function physicalX(col: number, cols: number): number {
  return cols > 1 ? -GRID_EXTENT + (2 * GRID_EXTENT * col) / (cols - 1) : 0;
}

/** Physical y of a row index. */
export function physicalY(row: number, rows: number): number {
  return rows > 1 ? -GRID_EXTENT + (2 * GRID_EXTENT * row) / (rows - 1) : 0;
}

/** Physical spacing of the grid along x and y. */
export function gridSpacing(grid: readonly number[][]): { x: number; y: number } {
  const cols = grid[0]?.length ?? 0;
  return {
    x: cols > 1 ? (2 * GRID_EXTENT) / (cols - 1) : 0,
    y: grid.length > 1 ? (2 * GRID_EXTENT) / (grid.length - 1) : 0,
  };
}

/** "row,col" (or "row col") → grid coordinates; null when it does not parse. */
export function parseGridNode(text: string): [number, number] | null {
  const values: number[] = [];
  for (const token of text.split(/[,;\s]+/)) {
    if (token.trim() === '') continue;
    const value = Number(token);
    if (!Number.isInteger(value) || value < 0) return null;
    values.push(value);
    if (values.length === 2) break;
  }
  if (values.length < 2) return null;
  return [values[0]!, values[1]!];
}

// ---- interpolation -------------------------------------------------------------

function finiteOrNull(value: number | undefined): number | null {
  return value !== undefined && Number.isFinite(value) ? value : null;
}

/**
 * Height at a fractional (row, col) position. Non-finite cells never invent a
 * value: they are replaced by the nearest finite contributor of the same
 * stencil, and the result is NaN only when the whole stencil is missing.
 */
export function sampleGridAt(
  grid: readonly number[][],
  rowF: number,
  colF: number,
  interpolation: Interpolation,
): number {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  if (rows === 0 || cols === 0) return Number.NaN;
  const row = Math.max(0, Math.min(rows - 1, rowF));
  const col = Math.max(0, Math.min(cols - 1, colF));
  if (interpolation === 'nearest') {
    const nearestRow = Math.max(0, Math.min(rows - 1, Math.round(row)));
    const nearestCol = Math.max(0, Math.min(cols - 1, Math.round(col)));
    return nearestFinite(grid, nearestRow, nearestCol);
  }
  const r0 = Math.floor(row);
  const c0 = Math.floor(col);
  const tr = row - r0;
  const tc = col - c0;
  const at = (r: number, c: number): number | null =>
    finiteOrNull(grid[Math.max(0, Math.min(rows - 1, r))]?.[Math.max(0, Math.min(cols - 1, c))]);
  if (interpolation === 'bilinear') {
    // The weights of a complete stencil add up to 1; a missing corner is
    // dropped and the remaining weights are renormalised.
    const corners: Array<[number | null, number]> = [
      [at(r0, c0), (1 - tr) * (1 - tc)],
      [at(r0 + 1, c0), tr * (1 - tc)],
      [at(r0, c0 + 1), (1 - tr) * tc],
      [at(r0 + 1, c0 + 1), tr * tc],
    ];
    let sum = 0;
    let weight = 0;
    for (const [value, w] of corners) {
      if (value === null || w === 0) continue;
      sum += value * w;
      weight += w;
    }
    return weight > 0 ? sum / weight : nearestFinite(grid, Math.round(row), Math.round(col));
  }
  // Bicubic (Catmull–Rom) over the 4×4 neighbourhood.
  const weights = (t: number): [number, number, number, number] => {
    const t2 = t * t;
    const t3 = t2 * t;
    return [
      -0.5 * t3 + t2 - 0.5 * t,
      1.5 * t3 - 2.5 * t2 + 1,
      -1.5 * t3 + 2 * t2 + 0.5 * t,
      0.5 * t3 - 0.5 * t2,
    ];
  };
  const wr = weights(tr);
  const wc = weights(tc);
  let sum = 0;
  let weight = 0;
  for (let i = 0; i < 4; i += 1) {
    for (let j = 0; j < 4; j += 1) {
      const value = at(r0 - 1 + i, c0 - 1 + j);
      if (value === null) continue;
      const w = wr[i]! * wc[j]!;
      sum += value * w;
      weight += w;
    }
  }
  if (weight !== 0) return sum / weight;
  return nearestFinite(grid, Math.round(row), Math.round(col));
}

/** Nearest finite cell to (row, col), searching outward in rings. */
export function nearestFinite(grid: readonly number[][], row: number, col: number): number {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  const start = finiteOrNull(grid[row]?.[col]);
  if (start !== null) return start;
  const limit = Math.max(rows, cols);
  for (let radius = 1; radius < limit; radius += 1) {
    for (let dr = -radius; dr <= radius; dr += 1) {
      for (let dc = -radius; dc <= radius; dc += 1) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== radius) continue;
        const value = finiteOrNull(grid[row + dr]?.[col + dc]);
        if (value !== null) return value;
      }
    }
  }
  return Number.NaN;
}

/** Resample the grid to `resolution × resolution` with the declared interpolation. */
export function resampleGrid(
  grid: readonly number[][],
  resolution: number,
  interpolation: Interpolation,
): number[][] {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  const n = Math.max(2, Math.min(MAX_GRID_SIDE, Math.round(resolution)));
  if (rows === 0 || cols === 0) return [];
  const out: number[][] = [];
  for (let row = 0; row < n; row += 1) {
    const rowF = rows > 1 ? (row / (n - 1)) * (rows - 1) : 0;
    const line: number[] = [];
    for (let col = 0; col < n; col += 1) {
      const colF = cols > 1 ? (col / (n - 1)) * (cols - 1) : 0;
      line.push(sampleGridAt(grid, rowF, colF, interpolation));
    }
    out.push(line);
  }
  return out;
}

// ---- grid statistics -----------------------------------------------------------

export interface GridStats {
  rows: number;
  cols: number;
  /** Cells in the rectangular grid (rows × cols). */
  vertices: number;
  zMin: number;
  zMax: number;
  zMean: number;
  /** Cells that are not finite (a ragged file is padded with those). */
  badCells: number;
  /** Cells whose four neighbours are all non-finite — a normal cannot exist. */
  isolatedCells: number;
  spacingX: number;
  spacingY: number;
}

/** Height range, resolution and the bad-cell census of a grid. */
export function analyseGrid(grid: readonly number[][]): GridStats {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  let zMin = Infinity;
  let zMax = -Infinity;
  let sum = 0;
  let good = 0;
  let badCells = 0;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const value = grid[row]?.[col];
      if (value === undefined || !Number.isFinite(value)) {
        badCells += 1;
        continue;
      }
      good += 1;
      sum += value;
      if (value < zMin) zMin = value;
      if (value > zMax) zMax = value;
    }
  }
  let isolatedCells = 0;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const neighbours = [
        grid[row - 1]?.[col],
        grid[row + 1]?.[col],
        grid[row]?.[col - 1],
        grid[row]?.[col + 1],
      ];
      if (neighbours.every((value) => value === undefined || !Number.isFinite(value))) isolatedCells += 1;
    }
  }
  const spacing = gridSpacing(grid);
  return {
    rows,
    cols,
    vertices: rows * cols,
    zMin: good > 0 ? zMin : Number.NaN,
    zMax: good > 0 ? zMax : Number.NaN,
    zMean: good > 0 ? sum / good : Number.NaN,
    badCells,
    isolatedCells,
    spacingX: spacing.x,
    spacingY: spacing.y,
  };
}

// ---- normals -------------------------------------------------------------------

export interface NormalField {
  /** Packed normals, three numbers per cell, row-major. */
  normals: number[];
  /** Cells whose neighbourhood carries no finite height: the normal is (0,0,1). */
  degenerate: number;
  method: NormalMethod;
  /** True when 'analytic' was asked for but the grid has no analytic source. */
  fellBack: boolean;
}

export interface NormalOptions {
  method: NormalMethod;
  /** Analytic function behind the grid, when there is one. */
  fn?: SurfaceFunction;
  extent?: number;
  spacing: { x: number; y: number };
}

/** Central difference in x at (row, col); null when a neighbour is missing. */
function centralX(grid: readonly number[][], row: number, col: number): number | null {
  const left = grid[row]?.[col - 1];
  const right = grid[row]?.[col + 1];
  if (left === undefined || right === undefined) return null;
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
  return right - left;
}

function centralY(grid: readonly number[][], row: number, col: number): number | null {
  const up = grid[row - 1]?.[col];
  const down = grid[row + 1]?.[col];
  if (up === undefined || down === undefined) return null;
  if (!Number.isFinite(up) || !Number.isFinite(down)) return null;
  return down - up;
}

/** One-sided difference at a border; falls back to the interior neighbour. */
function oneSided(grid: readonly number[][], row: number, col: number, axis: 'x' | 'y'): number | null {
  const here = grid[row]?.[col];
  if (here === undefined || !Number.isFinite(here)) return null;
  const forward = axis === 'x' ? grid[row]?.[col + 1] : grid[row + 1]?.[col];
  if (forward !== undefined && Number.isFinite(forward)) return forward - here;
  const backward = axis === 'x' ? grid[row]?.[col - 1] : grid[row - 1]?.[col];
  if (backward !== undefined && Number.isFinite(backward)) return here - backward;
  return null;
}

/**
 * Unit normals of the height field. The analytic route uses the exact
 * derivatives of the declared function; the finite-difference route uses
 * central differences (one-sided at the border, where the central stencil
 * would leave the grid). Cells with no usable stencil fall back to (0, 0, 1)
 * and are counted as degenerate.
 */
export function computeNormals(grid: readonly number[][], options: NormalOptions): NormalField {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  const normals: number[] = [];
  let degenerate = 0;
  const wantsAnalytic = options.method === 'analytic';
  const canAnalytic = wantsAnalytic && options.fn !== undefined;
  const slope = (delta: number | null, oneSidedDelta: number | null, spacing: number): number | null => {
    if (!(spacing > 0)) return null;
    if (delta !== null) return delta / (2 * spacing);
    if (oneSidedDelta !== null) return oneSidedDelta / spacing;
    return null;
  };
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      let gx: number | null;
      let gy: number | null;
      if (canAnalytic) {
        const [ax, ay] = surfaceGradient(
          options.fn!,
          physicalX(col, cols),
          physicalY(row, rows),
          options.extent ?? 1.5,
        );
        gx = ax;
        gy = ay;
      } else {
        gx = slope(centralX(grid, row, col), oneSided(grid, row, col, 'x'), options.spacing.x);
        gy = slope(centralY(grid, row, col), oneSided(grid, row, col, 'y'), options.spacing.y);
      }
      if (gx === null || gy === null || !Number.isFinite(gx) || !Number.isFinite(gy)) {
        degenerate += 1;
        normals.push(0, 0, 1);
        continue;
      }
      const nx = -gx;
      const ny = -gy;
      const length = Math.hypot(nx, ny, 1);
      if (!Number.isFinite(length) || length === 0) {
        degenerate += 1;
        normals.push(0, 0, 1);
        continue;
      }
      normals.push(nx / length, ny / length, 1 / length);
    }
  }
  return {
    normals,
    degenerate,
    method: canAnalytic ? 'analytic' : 'finite-diff',
    fellBack: wantsAnalytic && !canAnalytic,
  };
}

export interface NormalStats {
  count: number;
  /** ‖n‖ statistics — 1 for every normal the field could compute. */
  min: number;
  max: number;
  mean: number;
  /** Largest |‖n‖ − 1|. */
  maxDeviation: number;
}

/** Norm statistics of a packed normal field. */
export function normalNormStats(field: NormalField): NormalStats {
  const count = Math.floor(field.normals.length / 3);
  if (count === 0) return { count: 0, min: Number.NaN, max: Number.NaN, mean: Number.NaN, maxDeviation: Number.NaN };
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let maxDeviation = 0;
  for (let i = 0; i < count; i += 1) {
    const norm = Math.hypot(field.normals[i * 3]!, field.normals[i * 3 + 1]!, field.normals[i * 3 + 2]!);
    min = Math.min(min, norm);
    max = Math.max(max, norm);
    sum += norm;
    maxDeviation = Math.max(maxDeviation, Math.abs(norm - 1));
  }
  return { count, min, max, mean: sum / count, maxDeviation };
}

// ---- slicing and measurement ----------------------------------------------------

export interface SliceResult {
  axis: SliceAxis;
  from: number;
  to: number;
  cells: number;
  zMin: number;
  zMax: number;
  zMean: number;
  /** Cells that fell outside the slice (so the two add up to the grid). */
  outside: number;
  /** Profile of the slice: for x / y the mean height per line, for z the row means. */
  profile: Array<{ p: number; z: number; cells: number }>;
}

/**
 * Axis-aligned slice. Along x the slab keeps whole columns, along y whole rows;
 * along z it keeps the cells whose height lies inside the range. The profile
 * averages the kept cells of each column (x), row (y) or row (z).
 */
export function sliceSurface(
  grid: readonly number[][],
  axis: SliceAxis,
  from: number,
  to: number,
): SliceResult {
  const stats = analyseGrid(grid);
  const [low, high] = from <= to ? [from, to] : [to, from];
  const cols = stats.cols;
  const rows = stats.rows;
  const groups = axis === 'x' ? cols : rows;
  const sums = new Array<number>(groups).fill(0);
  const counts = new Array<number>(groups).fill(0);
  let cells = 0;
  let zMin = Infinity;
  let zMax = -Infinity;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const value = grid[row]?.[col];
      if (value === undefined || !Number.isFinite(value)) continue;
      const coordinate = axis === 'x' ? physicalX(col, cols) : axis === 'y' ? physicalY(row, rows) : value;
      if (!(coordinate >= low && coordinate <= high)) continue;
      cells += 1;
      sums[axis === 'x' ? col : row] = (sums[axis === 'x' ? col : row] ?? 0) + value;
      counts[axis === 'x' ? col : row] = (counts[axis === 'x' ? col : row] ?? 0) + 1;
      if (value < zMin) zMin = value;
      if (value > zMax) zMax = value;
    }
  }
  const profile: Array<{ p: number; z: number; cells: number }> = [];
  for (let g = 0; g < groups; g += 1) {
    const count = counts[g] ?? 0;
    if (count === 0) continue;
    profile.push({
      p: axis === 'x' ? physicalX(g, cols) : axis === 'y' ? physicalY(g, rows) : g,
      z: (sums[g] ?? 0) / count,
      cells: count,
    });
  }
  const good = stats.vertices - stats.badCells;
  return {
    axis,
    from: low,
    to: high,
    cells,
    zMin: cells > 0 ? zMin : Number.NaN,
    zMax: cells > 0 ? zMax : Number.NaN,
    zMean: cells > 0 ? profile.reduce((sum, entry) => sum + entry.z * entry.cells, 0) / cells : Number.NaN,
    outside: Math.max(0, good - cells),
    profile,
  };
}

export interface Measurement {
  /** Grid coordinates of the two nodes. */
  from: [number, number];
  to: [number, number];
  dx: number;
  dy: number;
  dz: number;
  /** Euclidean distance in data units. */
  length: number;
  /** Slope dz / √(dx² + dy²), NaN when the two nodes share a column. */
  slope: number;
  /** Difference in height only, which is what a contour map shows. */
  rise: number;
}

/** Distance and rise between two grid nodes, in physical units. */
export function measureSurface(
  grid: readonly number[][],
  a: readonly [number, number],
  b: readonly [number, number],
): Measurement | null {
  const stats = analyseGrid(grid);
  const inside = (row: number, col: number): boolean =>
    row >= 0 && row < stats.rows && col >= 0 && col < stats.cols;
  if (!inside(a[0], a[1]) || !inside(b[0], b[1])) return null;
  const za = grid[a[0]]?.[a[1]];
  const zb = grid[b[0]]?.[b[1]];
  if (za === undefined || zb === undefined || !Number.isFinite(za) || !Number.isFinite(zb)) return null;
  const dx = (b[1] - a[1]) * stats.spacingX;
  const dy = (b[0] - a[0]) * stats.spacingY;
  const dz = zb - za;
  const planar = Math.hypot(dx, dy);
  return {
    from: [a[0], a[1]],
    to: [b[0], b[1]],
    dx,
    dy,
    dz,
    length: Math.hypot(dx, dy, dz),
    slope: planar > 0 ? dz / planar : Number.NaN,
    rise: dz,
  };
}

// ---- fingerprints ---------------------------------------------------------------

/** Hash of the rounded heights plus the grid shape. */
export function gridFingerprint(grid: readonly number[][]): string {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  const parts: string[] = [`${rows}x${cols}`];
  let budget = 4096;
  for (let row = 0; row < rows && budget > 0; row += 1) {
    for (let col = 0; col < cols && budget > 0; col += 1) {
      const value = grid[row]?.[col];
      parts.push(Number.isFinite(value) ? (value as number).toFixed(6) : 'x');
      budget -= 1;
    }
  }
  return dataFingerprint(parts.join(','));
}

/** Hash of the first normals of the field. */
export function normalsFingerprint(field: NormalField): string {
  const count = Math.min(512, Math.floor(field.normals.length / 3));
  const parts: string[] = [String(count), field.method, String(field.degenerate)];
  for (let i = 0; i < count; i += 1) {
    parts.push(
      `${field.normals[i * 3]!.toFixed(6)},${field.normals[i * 3 + 1]!.toFixed(6)},${field.normals[i * 3 + 2]!.toFixed(6)}`,
    );
  }
  return dataFingerprint(parts.join(';'));
}
