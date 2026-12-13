// ==========================================================================
// geo-terrain — DEM terrain analysis (pure, dependency-free)
//
// ESRI ASCII grid parsing, Horn / Zevenbergen–Thorne slope, priority-flood
// depression filling, D8 flow directions and flow accumulation. Validation
// benchmark recovers the analytic slope and steepest-descent flow directions
// of a known paraboloid DEM.
// ==========================================================================

import type { AscGrid } from '@ergalics/sci-kernels/geo/terrainMesh';

// ---- Parsing & terrain math (exported for tests) ---------------------------

const HEADER_KEYS = /^(ncols|nrows|xllcorner|yllcorner|cellsize|nodata_value)$/i;

export function parseAsciiGrid(text: string): AscGrid | null {
  const lines = text.split(/\r?\n/);
  const header: Record<string, number> = {};
  let valueStart = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const m = /^(\w+)\s+(-?[\d.eE+]+)$/.exec(line);
    if (m && HEADER_KEYS.test(m[1]!)) {
      header[m[1]!.toLowerCase()] = Number(m[2]);
    } else {
      valueStart = i;
      break;
    }
  }
  if (valueStart < 0) return null;
  const ncols = header['ncols'] ?? -1;
  const nrows = header['nrows'] ?? -1;
  if (!Number.isFinite(ncols) || !Number.isFinite(nrows) || ncols < 1 || nrows < 1) return null;
  const values = new Float64Array(ncols * nrows);
  const nodata = Number.isFinite(header['nodata_value']) ? header['nodata_value']! : -9999;

  const tokens: string[] = [];
  for (let i = valueStart; i < lines.length; i += 1) {
    const line = lines[i]!.trim();
    if (!line) continue;
    for (const tok of line.split(/\s+/)) tokens.push(tok);
  }
  if (tokens.length < ncols * nrows) return null;
  for (let i = 0; i < ncols * nrows; i += 1) {
    const v = Number(tokens[i]);
    values[i] = Number.isFinite(v) && v !== nodata ? v : NaN;
  }
  return {
    ncols,
    nrows,
    xllcorner: header['xllcorner'] ?? 0,
    yllcorner: header['yllcorner'] ?? 0,
    cellsize: header['cellsize'] ?? 1,
    nodata,
    values,
  };
}

export interface SlopeAspect {
  /** Slope in degrees (Horn 3×3); NaN on edges and NoData-adjacent cells. */
  slope: Float64Array;
  /** Compass aspect in degrees 0-360 (0 = north-facing); NaN likewise. */
  aspect: Float64Array;
}

/** Horn's method finite differences over a 3×3 window. */
export function hornSlopeAspect(values: Float64Array, ncols: number, nrows: number, cellsize: number): SlopeAspect {
  const slope = new Float64Array(ncols * nrows).fill(NaN);
  const aspect = new Float64Array(ncols * nrows).fill(NaN);
  const at = (x: number, y: number): number => values[y * ncols + x]!;
  for (let y = 1; y + 1 < nrows; y += 1) {
    for (let x = 1; x + 1 < ncols; x += 1) {
      // Window: a b c / d e f / g h i  (row-major, top-left a).
      const a = at(x - 1, y - 1);
      const b = at(x, y - 1);
      const c = at(x + 1, y - 1);
      const d = at(x - 1, y);
      const f = at(x + 1, y);
      const g2 = at(x - 1, y + 1);
      const h = at(x, y + 1);
      const i2 = at(x + 1, y + 1);
      if ([a, b, c, d, f, g2, h, i2].some((v) => !Number.isFinite(v))) continue;
      const dzdx = (c + 2 * f + i2 - (a + 2 * d + g2)) / (8 * cellsize);
      const dzdy = (g2 + 2 * h + i2 - (a + 2 * b + c)) / (8 * cellsize);
      const sl = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI;
      // ESRI-style conversion to compass aspect.
      let asp = (Math.atan2(dzdy, -dzdx) * 180) / Math.PI;
      asp = asp < 90 ? 90 - asp : 360 - asp + 90;
      const idx = y * ncols + x;
      slope[idx] = sl;
      aspect[idx] = asp;
    }
  }
  return { slope, aspect };
}

/**
 * Single-source hillshade from precomputed slope/aspect rasters.
 * Returns 0..1 (NaN where inputs are NaN).
 */
export function hillshadeFromSlope(
  slope: Float64Array,
  aspect: Float64Array,
  azimuthDeg = 315,
  altitudeDeg = 45,
): Float64Array {
  const out = new Float64Array(slope.length).fill(NaN);
  const zenith = ((90 - altitudeDeg) * Math.PI) / 180;
  const az = azimuthDeg * (Math.PI / 180);
  for (let i = 0; i < slope.length; i += 1) {
    const sl = slope[i]!;
    const asp = aspect[i]!;
    if (!Number.isFinite(sl) || !Number.isFinite(asp)) continue;
    const slopeRad = (sl * Math.PI) / 180;
    const aspectRad = (asp * Math.PI) / 180;
    out[i] = Math.cos(zenith) * Math.cos(slopeRad) + Math.sin(zenith) * Math.sin(slopeRad) * Math.cos(az - aspectRad);
  }
  return out;
}

// ---- Watershed analysis (priority-flood + D8, exported for tests) -----------

/** Binary min-heap over grid indices keyed by external numeric keys. */
class MinHeap {
  private idx: number[] = [];
  private keys: number[] = [];

  get size(): number {
    return this.idx.length;
  }

  push(idx: number, key: number): void {
    this.idx.push(idx);
    this.keys.push(key);
    let i = this.idx.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if ((this.keys[parent] ?? Infinity) <= (this.keys[i] ?? Infinity)) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  /** Remove and return the index carrying the smallest key. */
  pop(): number {
    const top = this.idx[0]!;
    const last = this.idx.length - 1;
    this.swap(0, last);
    this.idx.pop();
    this.keys.pop();
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let s = i;
      if (l < this.idx.length && (this.keys[l] ?? Infinity) < (this.keys[s] ?? Infinity)) s = l;
      if (r < this.idx.length && (this.keys[r] ?? Infinity) < (this.keys[s] ?? Infinity)) s = r;
      if (s === i) break;
      this.swap(i, s);
      i = s;
    }
    return top;
  }

  private swap(a: number, b: number): void {
    const ti = this.idx[a]!;
    this.idx[a] = this.idx[b]!;
    this.idx[b] = ti;
    const tk = this.keys[a]!;
    this.keys[a] = this.keys[b]!;
    this.keys[b] = tk;
  }
}

/**
 * Priority-flood depression filling (Barnes et al. 2014) with an epsilon
 * gradient: cells inside depressions are raised to just above their spill
 * level so the filled surface strictly increases away from the drainage
 * seeds — this guarantees D8 finds a downslope neighbour even on flats.
 * Boundary cells seed the flood; NoData cells (also interior holes) seed at
 * key −Infinity so they act as drains, and stay NaN in the output.
 */
export function fillDepressions(values: Float64Array, ncols: number, nrows: number): Float64Array {
  const n = ncols * nrows;
  const filled = new Float64Array(n);
  const closed = new Uint8Array(n);
  const heap = new MinHeap();
  for (let y = 0; y < nrows; y += 1) {
    for (let x = 0; x < ncols; x += 1) {
      const i = y * ncols + x;
      const v = values[i]!;
      filled[i] = v;
      if (x === 0 || y === 0 || x === ncols - 1 || y === nrows - 1 || !Number.isFinite(v)) {
        closed[i] = 1;
        heap.push(i, Number.isFinite(v) ? v : -Infinity);
      }
    }
  }
  while (heap.size > 0) {
    const cur = heap.pop();
    const cy = Math.floor(cur / ncols);
    const cx = cur % ncols;
    const zc = filled[cur]!;
    const curNoData = !Number.isFinite(zc);
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= ncols || ny >= nrows) continue;
        const ni = ny * ncols + nx;
        if (closed[ni]) continue;
        closed[ni] = 1;
        const zv = values[ni]!;
        if (!Number.isFinite(zv)) {
          filled[ni] = NaN;
          heap.push(ni, -Infinity);
          continue;
        }
        const eps = Math.max(1e-6, Math.abs(zc) * 1e-9);
        filled[ni] = curNoData || zv > zc ? zv : zc + eps;
        heap.push(ni, filled[ni]!);
      }
    }
  }
  return filled;
}

/** Direction code meaning "no downslope neighbour" (NoData or outlet). */
export const D8_NODIR = -1;

/**
 * D8 flow directions on the filled surface: each cell points at its steepest
 * strictly-downslope neighbour (cardinal distance = cellsize, diagonal =
 * cellsize·√2). Strictly positive slope makes cycles impossible, so the
 * graph is a DAG ready for topological accumulation.
 */
export function d8FlowDirections(filled: Float64Array, ncols: number, nrows: number, cellsize: number): Int32Array {
  const dir = new Int32Array(ncols * nrows).fill(D8_NODIR);
  const at = (x: number, y: number): number =>
    x < 0 || y < 0 || x >= ncols || y >= nrows ? NaN : filled[y * ncols + x]!;
  for (let y = 0; y < nrows; y += 1) {
    for (let x = 0; x < ncols; x += 1) {
      const i = y * ncols + x;
      const z = filled[i]!;
      if (!Number.isFinite(z)) continue;
      let bestSlope = 0;
      let bestIdx = D8_NODIR;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nz = at(x + dx, y + dy);
          if (!Number.isFinite(nz)) continue;
          const dist = dx !== 0 && dy !== 0 ? cellsize * Math.SQRT2 : cellsize;
          const slope = (z - nz) / dist;
          if (slope > bestSlope) {
            bestSlope = slope;
            bestIdx = (y + dy) * ncols + (x + dx);
          }
        }
      }
      dir[i] = bestIdx;
    }
  }
  return dir;
}

/**
 * Flow accumulation by Kahn topological traversal of the D8 graph: every
 * valid cell contributes 1 unit of rain and passes its running total to its
 * downstream neighbour. NoData cells contribute 0.
 */
export function flowAccumulation(filled: Float64Array, dir: Int32Array): Float64Array {
  const n = filled.length;
  const acc = new Float64Array(n);
  const indeg = new Int32Array(n);
  for (let i = 0; i < n; i += 1) {
    acc[i] = Number.isFinite(filled[i]!) ? 1 : 0;
    const d = dir[i]!;
    if (d >= 0) indeg[d]! += 1;
  }
  const queue: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (indeg[i] === 0 && Number.isFinite(filled[i]!)) queue.push(i);
  }
  for (let head = 0; head < queue.length; head += 1) {
    const cur = queue[head]!;
    const d = dir[cur]!;
    if (d < 0) continue;
    acc[d]! += acc[cur]!;
    indeg[d]! -= 1;
    if (indeg[d] === 0) queue.push(d);
  }
  return acc;
}

/**
 * Zevenbergen–Thorne slope (degrees) — 4-neighbour central differences:
 * dz/dx = (f − d)/(2·cellsize), dz/dy = (h − b)/(2·cellsize). Curvature-
 * sensitive (fits a plane through the nine cells), so it diverges from Horn
 * on convex/convex tops and in pits; the disagreement band is published.
 */
export function zevenbergenThorneSlope(values: Float64Array, ncols: number, nrows: number, cellsize: number): Float64Array {
  const slope = new Float64Array(ncols * nrows).fill(NaN);
  const at = (x: number, y: number): number => values[y * ncols + x]!;
  for (let y = 1; y + 1 < nrows; y += 1) {
    for (let x = 1; x + 1 < ncols; x += 1) {
      const d = at(x - 1, y);
      const f = at(x + 1, y);
      const b = at(x, y - 1);
      const h = at(x, y + 1);
      if (!Number.isFinite(d) || !Number.isFinite(f) || !Number.isFinite(b) || !Number.isFinite(h)) continue;
      const dzdx = (f - d) / (2 * cellsize);
      const dzdy = (h - b) / (2 * cellsize);
      slope[y * ncols + x] = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI;
    }
  }
  return slope;
}

/** Agreement band of two slope algorithms (Horn vs Zevenbergen–Thorne). */
export interface SlopeErrorBand {
  n: number;
  /** Median |slope_Horn − slope_ZT| in degrees. */
  medianDeg: number;
  /** Maximum |slope_Horn − slope_ZT| in degrees. */
  maxDeg: number;
}

/**
 * Slope error band between two algorithms: the median and maximum absolute
 * disagreement over cells where both are defined. A proxy for the
 * algorithm-induced uncertainty of terrain derivatives.
 */
export function slopeErrorBand(horn: Float64Array, zt: Float64Array): SlopeErrorBand | null {
  const diffs: number[] = [];
  for (let i = 0; i < horn.length && i < zt.length; i += 1) {
    const a = horn[i]!;
    const b = zt[i]!;
    if (Number.isFinite(a) && Number.isFinite(b)) diffs.push(Math.abs(a - b));
  }
  if (diffs.length === 0) return null;
  diffs.sort((x, y) => x - y);
  const mid = diffs.length >> 1;
  const median = diffs.length % 2 ? diffs[mid]! : (diffs[mid - 1]! + diffs[mid]!) / 2;
  return { n: diffs.length, medianDeg: median, maxDeg: diffs[diffs.length - 1]! };
}

// ---- Watershed statistics (exported for tests) -------------------------------

/** Watershed summary extracted from the D8/accumulation pipeline. */
export interface WatershedStats {
  outletIdx: number;
  outletCol: number;
  outletRow: number;
  /** Flow accumulation at the outlet (= contributing cells). */
  outletAcc: number;
  /** Cells draining to the outlet. */
  basinCells: number;
  basinAreaKm2: number;
  streamCells: number;
  streamLengthKm: number;
  /** Drainage density = stream length / basin area (km⁻¹). */
  drainageDensityKm1: number;
  /** Stream-definition threshold used (cells). */
  streamThreshold: number;
}

/**
 * Watershed statistics for the largest drainage: the outlet is the
 * highest-accumulation sink (D8_NODIR), the basin is its full upstream
 * area, and streams are basin cells with accumulation ≥ max(10, 1 % of the
 * basin) — each contributing one cell-length of channel.
 */
export function watershedStats(
  filled: Float64Array,
  dir: Int32Array,
  acc: Float64Array,
  ncols: number,
  nrows: number,
  cellsize: number,
): WatershedStats | null {
  const n = ncols * nrows;
  let outlet = -1;
  let best = 0;
  for (let i = 0; i < n; i += 1) {
    if (dir[i] === D8_NODIR && Number.isFinite(filled[i]!) && acc[i]! > best) {
      best = acc[i]!;
      outlet = i;
    }
  }
  if (outlet < 0) return null;

  // Reverse D8 adjacency, then upstream BFS from the outlet.
  const upstream: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i += 1) {
    const d = dir[i]!;
    if (d >= 0 && d < n) upstream[d]!.push(i);
  }
  const inBasin = new Uint8Array(n);
  const stack: number[] = [outlet];
  inBasin[outlet] = 1;
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const up of upstream[cur]!) {
      if (!inBasin[up]) {
        inBasin[up] = 1;
        stack.push(up);
      }
    }
  }
  let basinCells = 0;
  for (let i = 0; i < n; i += 1) if (inBasin[i]) basinCells += 1;
  const streamThreshold = Math.max(10, 0.01 * basinCells);
  let streamCells = 0;
  for (let i = 0; i < n; i += 1) {
    if (inBasin[i] && acc[i]! >= streamThreshold) streamCells += 1;
  }
  const basinAreaKm2 = (basinCells * cellsize * cellsize) / 1e6;
  const streamLengthKm = (streamCells * cellsize) / 1000;
  return {
    outletIdx: outlet,
    outletCol: outlet % ncols,
    outletRow: Math.floor(outlet / ncols),
    outletAcc: acc[outlet]!,
    basinCells,
    basinAreaKm2,
    streamCells,
    streamLengthKm,
    drainageDensityKm1: basinAreaKm2 > 0 ? streamLengthKm / basinAreaKm2 : 0,
    streamThreshold,
  };
}

/** Watershed + slope-band summary table as CSV (metric,value,unit rows). */
export function watershedStatsCsv(stats: WatershedStats | null, band: SlopeErrorBand | null, grid: AscGrid): string {
  const rows: string[] = ['# Terrain analysis summary', 'metric,value,unit'];
  const add = (metric: string, value: string, unit: string) => rows.push(`${metric},${value},${unit}`);
  add('grid_ncols', String(grid.ncols), 'cells');
  add('grid_nrows', String(grid.nrows), 'cells');
  add('cellsize', String(grid.cellsize), 'm');
  add('assumed_crs', 'EPSG:4326 (lon/lat, cellsize interpreted as metres)', '');
  if (band) {
    add('slope_diff_median_horn_zt', band.medianDeg.toFixed(4), 'deg');
    add('slope_diff_max_horn_zt', band.maxDeg.toFixed(4), 'deg');
  }
  if (stats) {
    add('outlet_col', String(stats.outletCol), 'cell');
    add('outlet_row', String(stats.outletRow), 'cell');
    add('outlet_accumulation', String(Math.round(stats.outletAcc)), 'cells');
    add('basin_cells', String(stats.basinCells), 'cells');
    add('basin_area', stats.basinAreaKm2.toFixed(4), 'km2');
    add('stream_cells', String(stats.streamCells), 'cells');
    add('stream_length', stats.streamLengthKm.toFixed(4), 'km');
    add('drainage_density', stats.drainageDensityKm1.toFixed(6), '1/km');
    add('stream_threshold', String(Math.round(stats.streamThreshold)), 'cells');
  }
  return rows.join('\n');
}

// ---- Analytic-surface benchmark (L4, exported for tests) ---------------------
//
// A paraboloid DEM with an ANALYTIC slope/gradient (z = 0.05·(u²+v²), 1 m
// cells) is piped through the same Horn + D8 code; the recovered slope and
// flow directions are scored against the closed form. Benchmark-tagged.

export const ANALYTIC_BENCH_TAG = 'analytic-surface-benchmark';

export interface AnalyticSurfaceBenchmark {
  tag: typeof ANALYTIC_BENCH_TAG;
  surface: string;
  cells: number;
  /** Median |slope_rec − slope_analytic| in degrees. */
  slopeMedianErrDeg: number;
  slopeMaxErrDeg: number;
  /** Median relative slope error (%) over cells steeper than 5°. */
  slopeMedianErrPct: number;
  /** % of cells whose D8 direction equals the analytic steepest descent. */
  flowAgreementPct: number;
}

/**
 * Build the z = 0.05·(u²+v²) paraboloid DEM (61×61, cellsize 1 m, centred).
 * ∇z = (0.1u, 0.1v), so the analytic slope is atan(0.1·r) degrees.
 */
export function analyticParaboloidDem(n = 61): Float64Array {
  const values = new Float64Array(n * n);
  const c = (n - 1) / 2;
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const u = x - c;
      const v = y - c;
      values[y * n + x] = 0.05 * (u * u + v * v);
    }
  }
  return values;
}

export function runAnalyticSurfaceBenchmark(): AnalyticSurfaceBenchmark | null {
  const n = 61;
  const cs = 1;
  const values = analyticParaboloidDem(n);
  const c = (n - 1) / 2;

  // Slope recovery against atan(0.1·r).
  const { slope } = hornSlopeAspect(values, n, n, cs);
  const errsDeg: number[] = [];
  const errsPct: number[] = [];
  for (let y = 1; y + 1 < n; y += 1) {
    for (let x = 1; x + 1 < n; x += 1) {
      const rec = slope[y * n + x]!;
      if (!Number.isFinite(rec)) continue;
      const r = Math.hypot(x - c, y - c);
      const analytic = (Math.atan(0.1 * r) * 180) / Math.PI;
      const err = Math.abs(rec - analytic);
      errsDeg.push(err);
      if (analytic > 5) errsPct.push((err / analytic) * 100);
    }
  }
  if (errsDeg.length === 0) return null;
  errsDeg.sort((a, b) => a - b);
  const mid = errsDeg.length >> 1;
  const medianDeg = errsDeg.length % 2 ? errsDeg[mid]! : (errsDeg[mid - 1]! + errsDeg[mid]!) / 2;
  errsPct.sort((a, b) => a - b);
  const midP = errsPct.length >> 1;
  const medianPct = errsPct.length % 2 ? errsPct[midP]! : (errsPct[midP - 1]! + errsPct[midP]!) / 2;

  // Flow-direction recovery against the analytic steepest-descent neighbour.
  const filled = fillDepressions(values, n, n);
  const dir = d8FlowDirections(filled, n, n, cs);
  let eligible = 0;
  let matches = 0;
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const gx = 0.1 * (x - c);
      const gy = 0.1 * (y - c);
      if (gx === 0 && gy === 0) continue; // the outlet — no unique direction
      let bestSlope = 0;
      let bestDx = 0;
      let bestDy = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const descent = -(gx * dx + gy * dy) / Math.hypot(dx, dy);
          if (descent > bestSlope) {
            bestSlope = descent;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }
      const d = dir[y * n + x]!;
      eligible += 1;
      const ddx = (d % n) - x;
      const ddy = Math.floor(d / n) - y;
      if (d >= 0 && ddx === bestDx && ddy === bestDy) matches += 1;
    }
  }
  return {
    tag: ANALYTIC_BENCH_TAG,
    surface: 'z = 0.05·(u² + v²), cellsize 1 m',
    cells: n * n,
    slopeMedianErrDeg: medianDeg,
    slopeMaxErrDeg: errsDeg[errsDeg.length - 1]!,
    slopeMedianErrPct: medianPct,
    flowAgreementPct: eligible > 0 ? (matches / eligible) * 100 : 0,
  };
}

