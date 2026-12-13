// ==========================================================================
// Example plugin: DEM Terrain Analysis
//
// Reads an ESRI ASCII Grid (.asc) digital elevation model and draws it as
// colour-ramped elevation, a computed hillshade, Horn's slope / aspect
// rasters, or plain elevation with contour lines from marching squares.
//
// The hillshade follows the classic single-source formulation: with solar
// azimuth A and altitude h, shade = cos(zenith)·cos(slope)
//                                    + sin(zenith)·sin(slope)·cos(A − aspect),
// using Horn's 3×3 (ROOK+SIGNED style) finite differences for dz/dx, dz/dy.
// NoData cells propagate as NaN and render as the canvas background.
//
// The watershed mode runs the classic hydrological pipeline: priority-flood
// depression filling (Barnes et al. 2014, epsilon gradient), D8 flow
// directions (steepest strict descent) and flow accumulation in Kahn
// topological order. Watershed statistics (basin area, drainage density) are
// extracted from the outlet of the highest-accumulation sink.
//
// Scientific outputs: Horn vs Zevenbergen–Thorne slope error band, watershed
// statistics, and the assumed CRS/unit note. An embedded analytic benchmark
// (z = 0.05·(u²+v²) paraboloid DEM) scores slope/flow-direction recovery —
// always labelled as a benchmark, never as user data.
// ==========================================================================

import type { ContainerCapabilities, ParamDefinition, Plugin, PluginApi, Scene3DHandle } from '@ergalics/plugin-sdk';
import {
  actionButton,
  actionFired,
  notify,
} from '@ergalics/plugin-sdk/tools';
import { heatmapColor } from '@ergalics/sci-kernels/gpu/wgsl';
import { marchingSquares } from '../shared/geoCore';
import { isZh } from '@ergalics/plugin-sdk/tools';
import { setScienceOutputs, clearScienceOutputs, fmtMetric } from '@ergalics/plugin-sdk/bridges';
import type { ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import { pushPanelsToFigure, panelTag, panelPlace, FIGURE_PANEL_WIDTH, FIGURE_PANEL_HEIGHT } from '@ergalics/plugin-sdk/bridges';
import type { FigurePanelSpec, Bilingual } from '@ergalics/plugin-sdk/bridges';
import { terrainManifest } from './manifest';
import { buildTerrainGroup, fitTerrainCamera } from './terrain3d';
import type { Group } from 'three';
import type { AscGrid } from '@ergalics/sci-kernels/geo/terrainMesh';

export type { AscGrid };

export { terrainManifest } from './manifest';

// DEM numerics live in kernel.ts (pure, validated).
export {
  parseAsciiGrid, hornSlopeAspect, hillshadeFromSlope, fillDepressions, d8FlowDirections,
  flowAccumulation, zevenbergenThorneSlope, slopeErrorBand, watershedStats,
  watershedStatsCsv, analyticParaboloidDem, runAnalyticSurfaceBenchmark,
  D8_NODIR, ANALYTIC_BENCH_TAG,
  type SlopeAspect, type SlopeErrorBand, type WatershedStats, type AnalyticSurfaceBenchmark,
} from './kernel';
import {
  parseAsciiGrid, hornSlopeAspect, fillDepressions, d8FlowDirections,
  flowAccumulation, watershedStats, slopeErrorBand, hillshadeFromSlope,
  zevenbergenThorneSlope, ANALYTIC_BENCH_TAG, runAnalyticSurfaceBenchmark,
} from './kernel';

// ---- Figure Studio panels (exported for tests) ------------------------------

/**
 * Research sheet for one DEM: (a) elevation field, (b) Horn slope,
 * (c) D8 flow accumulation on a log₁₀ scale after priority-flood filling.
 */
export function terrainFigurePanels(grid: AscGrid): FigurePanelSpec[] {
  const panels: FigurePanelSpec[] = [];
  const { ncols, nrows, values, cellsize } = grid;

  // (a) elevation, NoData mapped to the field minimum.
  let zmin = Infinity;
  let zmax = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < zmin) zmin = v;
    if (v > zmax) zmax = v;
  }
  if (!Number.isFinite(zmin) || !Number.isFinite(zmax)) {
    zmin = 0;
    zmax = 1;
  }
  panels.push({
    ...panelPlace(panels.length),
    tag: panelTag(panels.length),
    spec: {
      width: FIGURE_PANEL_WIDTH,
      height: FIGURE_PANEL_HEIGHT,
      title: 'Elevation [m]',
      xLabel: 'col',
      yLabel: 'row',
      ticks: 4,
      series: [
        {
          name: 'elevation',
          kind: 'field',
          color: '#3CA0FF',
          field: {
            values: Array.from(values, (v) => (Number.isFinite(v) ? v : zmin)),
            rows: nrows,
            cols: ncols,
            domain: [zmin, zmax],
          },
        },
      ],
    },
  });

  // (b) Horn slope, NoData mapped to 0.
  const { slope } = hornSlopeAspect(values, ncols, nrows, cellsize);
  let smax = 0;
  for (const s of slope) {
    if (Number.isFinite(s) && s > smax) smax = s;
  }
  panels.push({
    ...panelPlace(panels.length),
    tag: panelTag(panels.length),
    spec: {
      width: FIGURE_PANEL_WIDTH,
      height: FIGURE_PANEL_HEIGHT,
      title: 'Slope (Horn 3×3) [°]',
      xLabel: 'col',
      yLabel: 'row',
      ticks: 4,
      series: [
        {
          name: 'slope',
          kind: 'field',
          color: '#E6A23C',
          field: {
            values: Array.from(slope, (s) => (Number.isFinite(s) ? s : 0)),
            rows: nrows,
            cols: ncols,
            domain: [0, smax],
          },
        },
      ],
    },
  });

  // (c) flow accumulation on a log₁₀ scale after depression filling.
  const filled = fillDepressions(values, ncols, nrows);
  const dir = d8FlowDirections(filled, ncols, nrows, cellsize);
  const acc = flowAccumulation(filled, dir);
  let amax = 1;
  for (const a of acc) {
    if (a > amax) amax = a;
  }
  panels.push({
    ...panelPlace(panels.length),
    tag: panelTag(panels.length),
    spec: {
      width: FIGURE_PANEL_WIDTH,
      height: FIGURE_PANEL_HEIGHT,
      title: 'Flow accumulation (D8, log₁₀)',
      xLabel: 'col',
      yLabel: 'row',
      ticks: 4,
      series: [
        {
          name: 'log10(acc)',
          kind: 'field',
          color: '#5FD0A5',
          field: {
            values: Array.from(acc, (a) => (Number.isFinite(a) ? Math.log10(a + 1) : 0)),
            rows: nrows,
            cols: ncols,
            domain: [0, Math.log10(amax + 1)],
          },
        },
      ],
    },
  });
  return panels;
}

// ---- Plugin ----------------------------------------------------------------

type TerrainMode = 'elevation' | 'hillshade' | 'slope' | 'aspect' | 'watershed' | '3d';

interface State {
  grid: AscGrid | null;
  mode: TerrainMode;
  showContours: boolean;
  verticalExaggeration: number;
}

const CONTOUR_TARGET = 10;

export class TerrainPlugin implements Plugin {
  readonly manifest = terrainManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private state: State = { grid: null, mode: 'hillshade', showContours: false, verticalExaggeration: 1 };
  // 3D scene plumbing (see terrain3d.ts) — the group is cached against the
  // grid + exaggeration it was built from and rebuilt when either changes.
  private three: Scene3DHandle | null = null;
  private sceneHandle: Scene3DHandle | null = null;
  private terrainGroup: Group | null = null;
  private groupFor: AscGrid | null = null;
  private groupExag = -1;
  // Flow-accumulation cache (fill + D8 + Kahn is O(n log n) per run).
  private accFor: AscGrid | null = null;
  private accCache: Float64Array | null = null;

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.teardown3d();
    this.ctx = null;
    this.state.grid = null;
    this.accFor = null;
    this.accCache = null;
    clearScienceOutputs(this.manifest.id);
  }

  async activate(context: { container: ContainerCapabilities }) {
    this.ctx = context.container;
    if (context.container.three) this.three = context.container.three;
  }

  async deactivate() {
    this.teardown3d();
  }

  /** Host entry for 3D-capable plugins (see pluginStore activation). */
  renderToScene(scene: Scene3DHandle) {
    this.three = scene;
    this.draw();
  }

  render(container: ContainerCapabilities) {
    this.ctx = container;
    if (container.three) this.three = container.three;
    this.draw();
  }

  updateParams(params: Record<string, unknown>) {

    if (actionFired(params, 'sendToFigure')) {
      void this.sendToFigure();
      return;
    }
    let redraw = false;
    if (
      params.mode === 'elevation' ||
      params.mode === 'hillshade' ||
      params.mode === 'slope' ||
      params.mode === 'aspect' ||
      params.mode === 'watershed' ||
      params.mode === '3d'
    ) {
      this.state.mode = params.mode;
      redraw = true;
    }
    if (typeof params.showContours === 'boolean') {
      this.state.showContours = params.showContours;
      redraw = true;
    }
    if (typeof params.verticalExaggeration === 'number') {
      this.state.verticalExaggeration = Math.max(0.5, Math.min(3, params.verticalExaggeration));
      redraw = true;
    }
    if (redraw) this.draw();
  }

  getParams(): ParamDefinition[] {
    return [
      {
        key: 'mode',
        label: 'View mode',
        labelI18n: { 'zh-CN': '视图模式', 'en-US': 'View mode' },
        type: 'select',
        value: this.state.mode,
        options: [
          { value: 'elevation', label: 'Elevation', labelI18n: { 'zh-CN': '高程设色', 'en-US': 'Elevation' } },
          { value: 'hillshade', label: 'Hillshade', labelI18n: { 'zh-CN': '山体阴影', 'en-US': 'Hillshade' } },
          { value: 'slope', label: 'Slope', labelI18n: { 'zh-CN': '坡度', 'en-US': 'Slope' } },
          { value: 'aspect', label: 'Aspect', labelI18n: { 'zh-CN': '坡向', 'en-US': 'Aspect' } },
          { value: 'watershed', label: 'Flow accumulation (D8)', labelI18n: { 'zh-CN': '汇流累积（D8）', 'en-US': 'Flow accumulation (D8)' } },
          { value: '3d', label: '3D Mesh', labelI18n: { 'zh-CN': '3D 建模视图', 'en-US': '3D Mesh View' } },
        ],
      },
      {
        key: 'verticalExaggeration',
        label: 'Vertical exaggeration',
        labelI18n: { 'zh-CN': '垂直夸张系数', 'en-US': 'Vertical exaggeration' },
        type: 'range',
        min: 0.5,
        max: 3,
        step: 0.1,
        value: this.state.verticalExaggeration,
      },
      {
        key: 'showContours',
        label: 'Contour overlay',
        labelI18n: { 'zh-CN': '等高线叠加', 'en-US': 'Contour overlay' },
        type: 'checkbox',
        value: this.state.showContours,
      },
      actionButton('sendToFigure', 'Send to Figure Studio', '发送到 Figure Studio'),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const grid = parseAsciiGrid(await file.text());
    if (!grid) {
      notify(this.api, 'warning', 'Not a valid ESRI ASCII Grid', '不是有效的 ESRI ASCII Grid');
      return;
    }
    this.state.grid = grid;
    this.api.reportDataScale(grid.ncols * grid.nrows);
    notify(
      this.api,
      'success',
      `Loaded ${grid.ncols}×${grid.nrows} grid, cell ${grid.cellsize}`,
      `已加载 ${grid.ncols}×${grid.nrows} 网格，像元 ${grid.cellsize}`,
    );
    this.publishScience();
    this.draw();
  }

  /**
   * Publish the terrain scientific outputs: Horn vs Zevenbergen–Thorne slope
   * error band, watershed summary, and the embedded analytic-surface
   * benchmark (explicitly tagged, never presented as user data).
   */
  private publishScience() {
    const grid = this.state.grid;
    if (!grid) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const metrics: ScienceMetric[] = [];

    // (a) Slope algorithm uncertainty: Horn vs Zevenbergen–Thorne.
    const { slope } = hornSlopeAspect(grid.values, grid.ncols, grid.nrows, grid.cellsize);
    const zt = zevenbergenThorneSlope(grid.values, grid.ncols, grid.nrows, grid.cellsize);
    const band = slopeErrorBand(slope, zt);
    if (band) {
      metrics.push({
        key: 'slope_diff_median',
        label: '|Δslope| med',
        value: fmtMetric(band.medianDeg),
        unit: '°',
        severity: 'info',
        hint: isZh(this.api.locale)
          ? 'Horn 与 Zevenbergen–Thorne 坡度差的中位数——坡度导数的算法不确定度代理。'
          : 'Median Horn vs Zevenbergen–Thorne slope disagreement — a proxy for algorithm-induced uncertainty.',
      });
      metrics.push({
        key: 'slope_diff_max',
        label: '|Δslope| max',
        value: fmtMetric(band.maxDeg),
        unit: '°',
        severity: 'info',
      });
    }

    // (b) Watershed summary from the D8/accumulation pipeline.
    const filled = fillDepressions(grid.values, grid.ncols, grid.nrows);
    const dir = d8FlowDirections(filled, grid.ncols, grid.nrows, grid.cellsize);
    const acc = flowAccumulation(filled, dir);
    const stats = watershedStats(filled, dir, acc, grid.ncols, grid.nrows, grid.cellsize);
    if (stats) {
      metrics.push({
        key: 'basin_area',
        label: 'basin area',
        value: fmtMetric(stats.basinAreaKm2),
        unit: 'km²',
        severity: 'info',
        hint: isZh(this.api.locale)
          ? '最大流域（最高累积汇出口的上游集水区）面积。'
          : 'Drainage area of the largest basin (upstream of the highest-accumulation outlet).',
      });
      metrics.push({
        key: 'drainage_density',
        label: 'drainage density',
        value: fmtMetric(stats.drainageDensityKm1),
        unit: '1/km',
        severity: 'info',
        hint: isZh(this.api.locale) ? '河网密度 = 河道长度 / 流域面积。' : 'Stream length per unit basin area.',
      });
    }

    // (c) Embedded analytic benchmark (paraboloid DEM with closed-form slope).
    const bench = runAnalyticSurfaceBenchmark();
    if (bench) {
      metrics.push({
        key: 'bench_slope_err',
        label: 'bench |Δslope|',
        value: fmtMetric(bench.slopeMedianErrDeg),
        unit: '°',
        severity: bench.slopeMedianErrDeg < 0.5 ? 'ok' : 'warn',
        hint: isZh(this.api.locale)
          ? `【基准】解析抛物面 DEM 恢复坡度的中位误差（${ANALYTIC_BENCH_TAG}）。`
          : `[benchmark] Median slope-recovery error on the analytic paraboloid DEM (${ANALYTIC_BENCH_TAG}).`,
      });
      metrics.push({
        key: 'bench_flow_agree',
        label: 'bench flow agree',
        value: `${bench.flowAgreementPct.toFixed(1)}%`,
        severity: bench.flowAgreementPct > 90 ? 'ok' : 'warn',
        hint: isZh(this.api.locale)
          ? '【基准】D8 方向与解析最陡下降方向一致的网格占比。'
          : '[benchmark] Share of cells whose D8 direction matches the analytic steepest descent.',
      });
    }
    setScienceOutputs(this.manifest.id, metrics);
  }

  // ---- drawing -------------------------------------------------------------

  private draw() {
    // 3D mesh view: needs a grid and the host WebGL scene; anything else
    // falls back to the 2D raster path (which also hides the 3D overlay).
    if (this.state.mode === '3d' && this.state.grid && this.three) {
      this.draw3d();
      return;
    }
    this.teardown3d();
    const canvas = this.ctx?.canvas2d;
    if (!canvas) return;
    canvas.width = canvas.clientWidth || 640;
    canvas.height = canvas.clientHeight || 420;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.fillStyle = getComputedStyle(canvas).backgroundColor || '#0a0e13';
    g.fillRect(0, 0, canvas.width, canvas.height);
    const zh = isZh(this.api.locale);
    const grid = this.state.grid;
    if (!grid) {
      g.fillStyle = 'rgba(150, 165, 185, 0.85)';
      g.font = "12px 'Microsoft YaHei', Consolas, monospace";
      g.textAlign = 'center';
      g.fillText(
        zh ? '请从示例或文件加载 ESRI ASCII Grid（.asc）' : 'Load an ESRI ASCII Grid (.asc) from samples or a file',
        canvas.width / 2,
        canvas.height / 2,
      );
      return;
    }

    const { ncols, nrows, values } = grid;
    const raster: Float64Array = this.buildRaster();
    // Raster aspect-correct fit.
    const pad = 14;
    const scale = Math.min((canvas.width - 2 * pad) / ncols, (canvas.height - 2 * pad - 30) / nrows);
    const w = ncols * scale;
    const h = nrows * scale;
    const ox = (canvas.width - w) / 2;
    const oy = (canvas.height - 30 - h) / 2 + 4;

    // Value range for normalisation.
    let vmin = Infinity;
    let vmax = -Infinity;
    for (let i = 0; i < raster.length; i += 1) {
      const v = raster[i]!;
      if (!Number.isFinite(v)) continue;
      if (v < vmin) vmin = v;
      if (v > vmax) vmax = v;
    }
    if (!(vmax > vmin)) vmax = vmin + 1e-9;
    // Watershed accumulations span decades — colour on a log scale.
    const logScale = this.state.mode === 'watershed';
    const logVmin = Math.log(Math.max(vmin, 0) + 1);
    const logVmax = Math.log(vmax + 1);

    const off = document.createElement('canvas');
    off.width = ncols;
    off.height = nrows;
    const og = off.getContext('2d');
    if (!og) return;
    const img = og.createImageData(ncols, nrows);
    for (let i = 0; i < raster.length; i += 1) {
      const v = raster[i]!;
      if (!Number.isFinite(v)) {
        img.data[i * 4 + 3] = 0;
        continue;
      }
      const t = logScale
        ? (Math.log(v + 1) - logVmin) / Math.max(logVmax - logVmin, 1e-9)
        : (v - vmin) / (vmax - vmin);
      let r: number;
      let gg: number;
      let b: number;
      if (this.state.mode === 'hillshade') {
        const s = Math.max(0, Math.min(1, v));
        r = gg = b = 0.12 + 0.8 * s;
      } else if (this.state.mode === 'aspect') {
        // Compass hue: N=teal, E=green, S=amber, W=violet (cosmetic).
        const hue = ((360 - v) / 360) * 6;
        const seg = Math.floor(hue) % 6;
        const f = hue - Math.floor(hue);
        const q = 1 - f;
        const rgb: [number, number, number] =
          seg === 0 ? [1, f * 0.7 + 0.3, 0.45] : seg === 1 ? [q * 0.7 + 0.3, 1, 0.45] : seg === 2 ? [0.45, 1, q * 0.55 + 0.45] : seg === 3 ? [0.45, q * 0.7 + 0.3, 1] : seg === 4 ? [q * 0.55 + 0.45, 0.45, 1] : [1, 0.45, q * 0.55 + 0.45];
        r = rgb[0];
        gg = rgb[1];
        b = rgb[2];
      } else {
        [r, gg, b] = heatmapColor(t);
      }
      img.data[i * 4] = Math.round(r * 255);
      img.data[i * 4 + 1] = Math.round(gg * 255);
      img.data[i * 4 + 2] = Math.round(b * 255);
      img.data[i * 4 + 3] = 255;
    }
    og.putImageData(img, 0, 0);
    g.imageSmoothingEnabled = true;
    g.drawImage(off, ox, oy, w, h);

    // Contour overlay on the elevation field.
    if (this.state.showContours && this.state.mode !== 'aspect' && this.state.mode !== 'watershed') {
      let zmin = Infinity;
      let zmax = -Infinity;
      for (let i = 0; i < values.length; i += 1) {
        const v = values[i]!;
        if (!Number.isFinite(v)) continue;
        if (v < zmin) zmin = v;
        if (v > zmax) zmax = v;
      }
      if (zmax > zmin) {
        const step = niceStep((zmax - zmin) / CONTOUR_TARGET);
        g.strokeStyle = 'rgba(10, 14, 20, 0.75)';
        g.lineWidth = 1;
        g.beginPath();
        for (let level = Math.ceil(zmin / step) * step; level < zmax; level += step) {
          for (const s of marchingSquares(values, ncols, nrows, level)) {
            g.moveTo(ox + (s.x1 / (ncols - 1)) * w, oy + (s.y1 / (nrows - 1)) * h);
            g.lineTo(ox + (s.x2 / (ncols - 1)) * w, oy + (s.y2 / (nrows - 1)) * h);
          }
        }
        g.stroke();
      }
    }

    // Header + legend.
    g.textAlign = 'left';
    g.font = "12px 'Microsoft YaHei', Consolas, monospace";
    g.fillStyle = 'rgba(235, 242, 250, 0.95)';
    const modeNames: Record<TerrainMode, { zh: string; en: string }> = {
      elevation: { zh: '高程设色', en: 'Elevation' },
      hillshade: { zh: '山体阴影（315°/45°）', en: 'Hillshade (315°/45°)' },
      slope: { zh: '坡度', en: 'Slope' },
      aspect: { zh: '坡向', en: 'Aspect' },
      watershed: { zh: '汇流累积（D8）', en: 'Flow accumulation (D8)' },
      '3d': { zh: '3D 建模视图', en: '3D Mesh View' },
    };
    const rangeLabel =
      this.state.mode === 'elevation'
        ? `${fmtM(vmin)}–${fmtM(vmax)} m`
        : this.state.mode === 'slope'
          ? `0–${fmtM(vmax)}°`
          : this.state.mode === 'aspect'
            ? '0–360°'
            : this.state.mode === 'watershed'
              ? `1–${fmtM(vmax)} ${zh ? '格' : 'cells'}`
              : '';
    g.fillText(
      zh
        ? `DEM ${ncols}×${nrows}，像元 ${grid.cellsize} m\u3000|\u3000${modeNames[this.state.mode]!.zh}\u3000${rangeLabel}`
        : `DEM ${ncols}×${nrows}, cell ${grid.cellsize} m\u3000|\u3000${modeNames[this.state.mode]!.en}\u3000${rangeLabel}`,
      14,
      20,
    );
    if (this.state.mode !== 'aspect') {
      const grad = g.createLinearGradient(14, 0, 154, 0);
      for (let i = 0; i <= 10; i += 1) {
        const p = i / 10;
        let rgb: [number, number, number];
        if (this.state.mode === 'hillshade') {
          const s = 0.12 + 0.8 * p;
          rgb = [s, s, s];
        } else if (logScale) {
          // Legend ramp follows the log normalisation used for the pixels.
          const vp = vmin + p * (vmax - vmin);
          const tl = (Math.log(vp + 1) - logVmin) / Math.max(logVmax - logVmin, 1e-9);
          rgb = heatmapColor(Math.max(0, Math.min(1, tl)));
        } else {
          rgb = heatmapColor(p);
        }
        grad.addColorStop(p, `rgb(${Math.round(rgb[0] * 255)},${Math.round(rgb[1] * 255)},${Math.round(rgb[2] * 255)})`);
      }
      g.fillStyle = grad;
      g.fillRect(14, canvas.height - 24, 140, 10);
      g.fillStyle = 'rgba(220, 228, 240, 0.95)';
      g.fillText(this.state.mode === 'elevation' || logScale ? fmtM(vmin) : '0', 14, canvas.height - 28);
      g.textAlign = 'right';
      g.fillText(
        this.state.mode === 'elevation' || logScale
          ? fmtM(vmax)
          : this.state.mode === 'slope'
            ? `${vmax.toFixed(0)}°`
            : '1',
        154,
        canvas.height - 28,
      );
      g.textAlign = 'left';
    }
  }

  /** Raster for the active mode (elevation reused directly). */
  private buildRaster(): Float64Array {
    const grid = this.state.grid!;
    if (this.state.mode === 'elevation') return grid.values;
    if (this.state.mode === 'watershed') {
      if (this.accFor === grid && this.accCache) return this.accCache;
      const filled = fillDepressions(grid.values, grid.ncols, grid.nrows);
      const dir = d8FlowDirections(filled, grid.ncols, grid.nrows, grid.cellsize);
      this.accCache = flowAccumulation(filled, dir);
      this.accFor = grid;
      return this.accCache;
    }
    const { slope, aspect } = hornSlopeAspect(grid.values, grid.ncols, grid.nrows, grid.cellsize);
    if (this.state.mode === 'slope') return slope;
    if (this.state.mode === 'aspect') return aspect;
    return hillshadeFromSlope(slope, aspect);
  }

  /** Stream the elevation / slope / flow-accumulation research sheet to Figure Studio. */
  private async sendToFigure(): Promise<void> {
    const grid = this.state.grid;
    if (!grid) return;
    const caption: Bilingual = {
      zh: `地形分析（${grid.ncols}×${grid.nrows} 网格，像元 ${grid.cellsize} m）：高程场、Horn 3×3 差分坡度，以及填洼后的 D8 汇流累积（log₁₀ 刻度）。洼地填充用 priority-flood 优先级泛洪（Barnes 等 2014，ε 梯度），D8 方向取最陡下降 s = Δz / d（对角 d = √2·像元），汇流按 Kahn 拓扑序逐格累加。`,
      en: `Terrain analysis (${grid.ncols}×${grid.nrows} grid, ${grid.cellsize} m cells): elevation, Horn 3×3 slope, and D8 flow accumulation (log₁₀ scale) after depression filling. Depressions are filled by priority-flood (Barnes et al. 2014, epsilon gradient); D8 picks the steepest descent s = Δz / d (diagonal d = √2·cell); accumulation follows Kahn topological order.`,
    };
    await pushPanelsToFigure(
      this.api,
      { zh: '地形分析', en: 'Terrain analysis' },
      caption,
      terrainFigurePanels(grid),
    );
  }

  /** Show (or reuse) the displaced 3D terrain mesh in the host scene. */
  private draw3d() {
    const three = this.three!;
    const grid = this.state.grid!;
    if (this.groupFor !== grid || this.groupExag !== this.state.verticalExaggeration || this.sceneHandle !== three) {
      this.disposeGroup();
      this.terrainGroup = buildTerrainGroup(grid, this.state.verticalExaggeration);
      this.groupFor = grid;
      this.groupExag = this.state.verticalExaggeration;
      this.sceneHandle = three;
      three.scene.add(this.terrainGroup);
      fitTerrainCamera(three.camera, three.controls, this.state.verticalExaggeration);
    }
    three.setVisible(true);
    three.render();
  }

  /** Hide + free the 3D surface (2D view switch, deactivate, destroy).
   *  Always dispose: the host scene is SHARED, so a later 3-D plugin
   *  re-showing the surface must not find our mesh still in it. */
  private teardown3d() {
    this.disposeGroup();
    this.three?.setVisible(false);
  }

  private disposeGroup() {
    if (!this.terrainGroup) return;
    this.terrainGroup.parent?.remove(this.terrainGroup);
    this.terrainGroup.traverse((obj) => {
      const withGeo = obj as unknown as { geometry?: { dispose(): void }; material?: { dispose(): void } };
      withGeo.geometry?.dispose();
      withGeo.material?.dispose();
    });
    this.terrainGroup = null;
    this.groupFor = null;
    this.groupExag = -1;
    this.sceneHandle = null;
  }
}

function niceStep(raw: number): number {
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9))));
  const norm = raw / pow;
  const nice = norm >= 5 ? 5 : norm >= 2 ? 2 : 1;
  return nice * pow;
}

function fmtM(v: number): string {
  if (Math.abs(v) >= 10000) return `${(v / 1000).toFixed(1)}k`;
  return v.toFixed(Math.abs(v) < 10 ? 1 : 0);
}

export default function createTerrainPlugin(): Plugin {
  return new TerrainPlugin();
}
