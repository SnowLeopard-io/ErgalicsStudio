/* Research-plugin specs for Geoscience. */
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { column, defineSpec, emptyInputWarning, finite, synthetic, type ResearchSpec } from '../shared/researchPlugin';
import { autocorrelation, linearTrend, ljungBox, mannKendall, seasonalDecomposition } from '../shared/timeseries';
import { solveLinear } from '../shared/numericToolbox';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

// ── GEO-1 multispectral / classification ──────────────────────────────────
const remoteImaging = defineSpec({
  id: 'example.geo-imaging', en: 'Remote-Sensing Imaging', zh: '遥感影像分析',
  discipline: 'geo', tier: 'quasi-research',
  desc: ['Band-ratio indices and a minimum-distance classification for multispectral pixels.',
    '多光谱像元的波段比值指数与最小距离分类。'],
  notes: ['Band ratios enhance material contrasts; minimum-distance to class means assigns each pixel to the nearest spectral class.',
    '波段比值增强地物对比；最小距离法将像元归入光谱均值最近的类别。'],
  benchmarks: ['band-ratio', 'minimum-distance-classification'],
  columns: [
    { name: 'b1', en: 'Band 1', zh: '波段 1', role: 'value', required: true },
    { name: 'b2', en: 'Band 2', zh: '波段 2', role: 'y', required: true },
  ],
  sample: [{ b1: 0.1, b2: 0.3 }, { b1: 0.5, b2: 0.2 }, { b1: 0.2, b2: 0.6 }],
  generate: (seed) => synthetic(seed, 120, ['b1', 'b2'], (rng) => {
    const k = Math.floor(rng() * 3);
    return [[0.1, 0.3], [0.5, 0.2], [0.2, 0.6]][k]!.map((v) => v + (rng() - 0.5) * 0.08);
  }),
  params: [],
  run(input) {
    const b1 = finite(column(input, 'b1'));
    const b2 = finite(column(input, 'b2'));
    const ratio = b2.map((v, i) => v / Math.max(1e-9, b1[i]!));
    const targets = [0.3, 0.4, 3];
    const classes = ratio.map((v) => {
      let best = 0; let d = Infinity;
      targets.forEach((target, i) => { const dist = Math.abs(v - target); if (dist < d) { d = dist; best = i; } });
      return best;
    });
    const counts = [0, 1, 2].map((c) => classes.filter((v) => v === c).length);
    return {
      metrics: [
        { key: 'mean_ratio', en: 'Mean band ratio', zh: '平均波段比值', value: ratio.reduce((s, v) => s + v, 0) / ratio.length },
        { key: 'class_counts', en: 'Classified pixels', zh: '分类像元', value: b1.length },
        { key: 'dominant_class', en: 'Dominant class', zh: '主导类别', value: counts.indexOf(Math.max(...counts)) },
      ],
      series: [{ key: 'ratio', en: 'Band ratio', zh: '波段比值', points: ratio.map((v, i) => ({ x: i, y: v })), kind: 'scatter' }],
      table: { headerEn: ['Class', 'Pixels'], headerZh: ['类别', '像元数'], rows: counts.map((c, i) => [i, c]) },
      csv: { baseName: 'geo-imaging', header: ['b1', 'b2', 'ratio', 'class'], rows: b1.map((v, i) => [v, b2[i] ?? '', ratio[i] ?? '', classes[i] ?? '']) },
    };
  },
});

// ── GEO-2 potential-field inversion ───────────────────────────────────────
const geophysics = defineSpec({
  id: 'example.geo-inversion', en: 'Potential-Field Inversion', zh: '地球物理反演',
  discipline: 'geo', tier: 'quasi-research',
  desc: ['Estimate a buried source depth from the half-width of a gravity anomaly peak.',
    '由重力异常峰的半宽度估计埋藏源深度。'],
  notes: ['For a horizontal cylinder the half-width method gives depth z ≈ 1.305·x½ where x½ is the half-width at half maximum.',
    '水平圆柱体的半宽度法给出深度 z ≈ 1.305·x½，x½ 为半高宽。'],
  benchmarks: ['half-width-depth', 'anomaly-peak'],
  columns: [
    { name: 'distance', en: 'Distance (m)', zh: '距离 (m)', role: 'x', required: true },
    { name: 'anomaly', en: 'Gravity anomaly (mGal)', zh: '重力异常 (mGal)', role: 'y', required: true },
  ],
  sample: [{ distance: 0, anomaly: 1 }, { distance: 10, anomaly: 5 }, { distance: 20, anomaly: 1 }, { distance: 30, anomaly: 0.5 }],
  generate: (seed) => synthetic(seed, 80, ['distance', 'anomaly'], (rng, i) => [i, 5 / (1 + ((i - 40) / 8) ** 2) + rng() * 0.05]),
  params: [],
  run(input) {
    const x = finite(column(input, 'distance'));
    const a = finite(column(input, 'anomaly'));
    let peak = 0;
    for (let i = 0; i < a.length; i += 1) if (a[i]! > a[peak]!) peak = i;
    const half = a[peak]! / 2;
    let left = peak; let right = peak;
    while (left > 0 && a[left]! > half) left -= 1;
    while (right < a.length - 1 && a[right]! > half) right += 1;
    const halfWidth = (x[right]! - x[left]!) / 2;
    const depth = 1.305 * halfWidth;
    return {
      metrics: [
        { key: 'peak_anomaly', en: 'Peak anomaly (mGal)', zh: '峰值异常 (mGal)', value: a[peak] ?? NaN },
        { key: 'half_width', en: 'Half-width (m)', zh: '半宽度 (m)', value: halfWidth },
        { key: 'estimated_depth', en: 'Estimated depth (m)', zh: '估计深度 (m)', value: depth },
      ],
      series: [{ key: 'anomaly', en: 'Gravity anomaly', zh: '重力异常', points: x.map((v, i) => ({ x: v, y: a[i]! })), kind: 'line' }],
      csv: { baseName: 'geo-inversion', header: ['distance', 'anomaly'], rows: x.map((v, i) => [v, a[i] ?? '']) },
    };
  },
});

// ── GEO-3 structural geology ──────────────────────────────────────────────
const structural = defineSpec({
  id: 'example.geo-structural', en: 'Structural Geology', zh: '地层与构造',
  discipline: 'geo',
  desc: ['Attitude conversion from strike/dip to dip direction and stereographic projection.',
    '产状由走向/倾角转换到倾向并作赤平投影。'],
  notes: ['Dip direction is strike + 90° adjusted to [0,360); the lower-hemisphere stereonet point is (r, θ) with r = tan((90−dip)/2), θ = dip direction.',
    '倾向 = 走向 + 90° 归一到 [0,360)；下半球赤平投影点 (r, θ)，r = tan((90−倾角)/2)，θ = 倾向。'],
  benchmarks: ['strike-dip-conversion', 'stereonet-projection'],
  columns: [
    { name: 'strike', en: 'Strike (deg)', zh: '走向 (°)', role: 'x', required: true },
    { name: 'dip', en: 'Dip (deg)', zh: '倾角 (°)', role: 'y', required: true },
  ],
  sample: [{ strike: 30, dip: 45 }, { strike: 120, dip: 60 }, { strike: 300, dip: 20 }],
  generate: (seed) => synthetic(seed, 24, ['strike', 'dip'], (rng) => [rng() * 360, rng() * 90]),
  params: [],
  run(input) {
    const strike = finite(column(input, 'strike'));
    const dip = finite(column(input, 'dip'));
    const dir = strike.map((v) => (v + 90) % 360);
    const r = dip.map((v) => Math.tan(((90 - v) * Math.PI / 180) / 2));
    return {
      metrics: [
        { key: 'mean_dip', en: 'Mean dip (deg)', zh: '平均倾角 (°)', value: dip.reduce((s, v) => s + v, 0) / dip.length },
        { key: 'mean_direction', en: 'Mean dip direction', zh: '平均倾向 (°)', value: dir.reduce((s, v) => s + v, 0) / dir.length },
        { key: 'n', en: 'Attitudes', zh: '产状数', value: dip.length },
      ],
      series: [{ key: 'stereo', en: 'Stereonet', zh: '赤平投影', points: r.map((v, i) => ({ x: v * Math.cos(dir[i]! * Math.PI / 180), y: v * Math.sin(dir[i]! * Math.PI / 180) })), kind: 'scatter' }],
      csv: { baseName: 'geo-structural', header: ['strike', 'dip', 'dip_direction', 'r'], rows: strike.map((v, i) => [v, dip[i] ?? '', dir[i] ?? '', r[i] ?? '']) },
    };
  },
});

// ── GEO-4 hydrological time series ────────────────────────────────────────
const hydro = defineSpec({
  id: 'example.geo-hydro-ts', en: 'Hydrological Time Series', zh: '水文时间序列',
  discipline: 'geo', tier: 'quasi-research',
  desc: ['Flow-duration curve and baseflow separation from a streamflow series.',
    '由流量序列计算流量历时曲线与基流分割。'],
  notes: ['The flow-duration curve is the sorted discharge against exceedance probability. Baseflow uses a simple moving minimum filter.',
    '流量历时曲线为排序流量对应超渗概率；基流采用滑动最小值滤波。'],
  benchmarks: ['flow-duration', 'baseflow-filter'],
  columns: [{ name: 'flow', en: 'Discharge', zh: '流量', role: 'y', required: true }],
  sample: [{ flow: 2 }, { flow: 5 }, { flow: 3 }, { flow: 8 }],
  generate: (seed) => synthetic(seed, 90, ['flow'], (rng, i) => [2 + Math.sin(i / 6) + rng() * 3]),
  primaryMetric: 'trend_slope',
  params: [
    num('window', 'Baseflow window', '基流窗口', 9, 3, 31, 2),
    num('seasonLength', 'Season length', '季节长度', 12, 2, 90, 1),
    num('maxLag', 'Max autocorrelation lag', '最大自相关滞后', 12, 1, 60, 1),
    num('confidence', 'Confidence level', '置信水平', 0.95, 0.5, 0.999, 0.005),
  ],
  run(input) {
    const flow = finite(column(input, 'flow'));
    const sorted = [...flow].sort((a, b) => b - a);
    const fdc = sorted.map((v, i) => ({ x: (i + 1) / sorted.length, y: v }));
    const w = Math.round(Number(input.params.window ?? 9));
    const season = Math.max(2, Math.floor(Number(input.params.seasonLength ?? 12)));
    const maxLag = Math.max(1, Math.floor(Number(input.params.maxLag ?? 12)));
    const confidence = Math.min(0.999, Math.max(0.5, Number(input.params.confidence ?? 0.95)));
    const baseflow = flow.map((_, i) => {
      let lo = Infinity;
      for (let j = Math.max(0, i - w); j <= Math.min(flow.length - 1, i + w); j += 1) lo = Math.min(lo, flow[j]!);
      return lo;
    });
    // Trend, seasonality and autocorrelation of the discharge series.
    const trend = linearTrend(flow, confidence);
    const mk = mannKendall(flow);
    const decomposition = seasonalDecomposition(flow, season);
    const acf = autocorrelation(flow, maxLag);
    const ljung = ljungBox(flow, maxLag);
    const warnings: Array<[string, string]> = [];
    if (mk.trend !== 'none') {
      warnings.push([
        `The Mann–Kendall test detects a ${mk.trend} trend (p = ${mk.pValue.toFixed(4)}).`,
        `Mann–Kendall 检验显示存在${mk.trend === 'increasing' ? '上升' : '下降'}趋势（p = ${mk.pValue.toFixed(4)}）。`,
      ]);
    }
    if (Number.isFinite(ljung.pValue) && ljung.pValue < 0.05) {
      warnings.push([
        `The Ljung–Box test rejects white noise (Q = ${ljung.q.toFixed(2)}, p = ${ljung.pValue.toFixed(4)}) — the series is autocorrelated.`,
        `Ljung–Box 检验拒绝白噪声假设（Q = ${ljung.q.toFixed(2)}，p = ${ljung.pValue.toFixed(4)}），序列存在自相关。`,
      ]);
    }
    if (flow.length < 2 * season) {
      warnings.push([
        `The series is shorter than two seasons (${flow.length} < ${2 * season}); the seasonal component is unreliable.`,
        `序列长度不足两个季节（${flow.length} < ${2 * season}），季节分量不可靠。`,
      ]);
    }
    const pct = (confidence * 100).toFixed(0);
    return {
      metrics: [
        { key: 'mean_flow', en: 'Mean flow', zh: '平均流量', value: flow.reduce((s, v) => s + v, 0) / flow.length },
        { key: 'q90', en: 'Q90 exceedance', zh: 'Q90 流量', value: sorted[Math.floor(sorted.length * 0.1)] ?? NaN },
        { key: 'baseflow_index', en: 'Baseflow index', zh: '基流指数', value: baseflow.reduce((s, v) => s + v, 0) / flow.reduce((s, v) => s + v, 0) },
        { key: 'trend_slope', en: 'Trend slope / step', zh: '趋势斜率 / 步', value: trend.slope },
        { key: 'trend_slope_ci_low', en: `Slope lower ${pct}%`, zh: `斜率下限 ${pct}%`, value: trend.slopeCiLower },
        { key: 'trend_slope_ci_high', en: `Slope upper ${pct}%`, zh: `斜率上限 ${pct}%`, value: trend.slopeCiUpper },
        { key: 'trend_p', en: 'Trend p-value', zh: '趋势 p 值', value: trend.pValue },
        { key: 'trend_r2', en: 'Trend R²', zh: '趋势 R²', value: trend.r2 },
        { key: 'mann_kendall_p', en: 'Mann–Kendall p', zh: 'Mann–Kendall p 值', value: mk.pValue },
        { key: 'mann_kendall_z', en: 'Mann–Kendall z', zh: 'Mann–Kendall z 值', value: mk.z },
        { key: 'ljung_box_q', en: 'Ljung–Box Q', zh: 'Ljung–Box Q', value: ljung.q },
        { key: 'ljung_box_p', en: 'Ljung–Box p', zh: 'Ljung–Box p 值', value: ljung.pValue },
        { key: 'acf_lag1', en: 'ACF lag 1', zh: '1 阶自相关', value: acf[1] ?? NaN },
        { key: 'seasonal_amplitude', en: 'Seasonal amplitude', zh: '季节振幅', value: seasonalAmplitude(decomposition.seasonal) },
      ],
      series: [
        { key: 'fdc', en: 'Flow-duration curve', zh: '流量历时曲线', points: fdc, kind: 'line' },
        { key: 'base', en: 'Baseflow', zh: '基流', points: baseflow.map((v, i) => ({ x: i, y: v })), kind: 'line', color: '#5ee6d0' },
        { key: 'trend', en: 'Trend', zh: '趋势', points: decomposition.trend.map((v, i) => ({ x: i, y: v })), kind: 'line', color: '#ffd166' },
        { key: 'residual', en: 'Residual', zh: '残差', points: decomposition.residual.map((v, i) => ({ x: i, y: v })), kind: 'scatter', color: '#ef6f6c' },
      ],
      csv: { baseName: 'geo-hydro-ts', header: ['flow', 'baseflow', 'trend', 'seasonal', 'residual'], rows: flow.map((v, i) => [v, baseflow[i] ?? '', decomposition.trend[i] ?? '', decomposition.seasonal[i] ?? '', decomposition.residual[i] ?? '']) },
      ...(warnings.length ? { warnings } : {}),
    };
  },
});

/** Peak-to-peak amplitude of a seasonal component. */
function seasonalAmplitude(seasonal: number[]): number {
  const vals = seasonal.filter(Number.isFinite);
  if (vals.length === 0) return NaN;
  return Math.max(...vals) - Math.min(...vals);
}

// ── GEO-5 GNSS deformation ────────────────────────────────────────────────
const gnss = defineSpec({
  id: 'example.geo-gnss', en: 'GNSS Deformation', zh: 'GNSS 形变',
  discipline: 'geo', tier: 'quasi-research',
  desc: ['Linear velocity estimation from a GNSS coordinate time series.',
    '由 GNSS 坐标时间序列估计线性速度。'],
  notes: ['Velocity is the OLS slope of coordinate against time; the residual scatter bounds the velocity uncertainty.',
    '速度为坐标对时间的 OLS 斜率；残差散布给出速度不确定度界限。'],
  benchmarks: ['ols-velocity', 'residual-scatter'],
  columns: [
    { name: 'time', en: 'Time (yr)', zh: '时间 (yr)', role: 'x', required: true },
    { name: 'east', en: 'East (mm)', zh: '东向 (mm)', role: 'y', required: true },
  ],
  sample: [{ time: 0, east: 0 }, { time: 1, east: 3 }, { time: 2, east: 6 }, { time: 3, east: 9 }],
  generate: (seed) => synthetic(seed, 60, ['time', 'east'], (rng, i) => [i * 0.25, 3 * i * 0.25 + (rng() - 0.5) * 2]),
  params: [],
  run(input) {
    const t = finite(column(input, 'time'));
    const e = finite(column(input, 'east'));
    const mt = t.reduce((s, v) => s + v, 0) / t.length;
    const me = e.reduce((s, v) => s + v, 0) / e.length;
    let sxy = 0; let sxx = 0;
    t.forEach((v, i) => { sxy += (v - mt) * (e[i]! - me); sxx += (v - mt) ** 2; });
    const velocity = sxx > 0 ? sxy / sxx : NaN;
    const resid = e.map((v, i) => v - (me + velocity * (t[i]! - mt)));
    const sigma = Math.sqrt(resid.reduce((s, v) => s + v * v, 0) / Math.max(1, e.length - 2));
    return {
      metrics: [
        { key: 'velocity', en: 'East velocity (mm/yr)', zh: '东向速度 (mm/yr)', value: velocity },
        { key: 'sigma', en: 'Residual σ (mm)', zh: '残差 σ (mm)', value: sigma },
        { key: 'duration', en: 'Time span (yr)', zh: '时间跨度 (yr)', value: Math.max(...t) - Math.min(...t) },
      ],
      series: [
        { key: 'east', en: 'East coordinate', zh: '东向坐标', points: t.map((v, i) => ({ x: v, y: e[i]! })), kind: 'scatter' },
        { key: 'fit', en: 'Velocity fit', zh: '速度拟合', points: t.map((v) => ({ x: v, y: me + velocity * (v - mt) })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'geo-gnss', header: ['time', 'east', 'fit'], rows: t.map((v, i) => [v, e[i] ?? '', me + velocity * (v - mt)]) },
    };
  },
});

// ── GEO-6 spatial statistics & kriging ───────────────────────────────────
const spatial = defineSpec({
  id: 'example.geo-spatial-stats', en: 'Spatial Statistics & Kriging', zh: '空间统计与克里金',
  discipline: 'geo',
  desc: ['Empirical semivariogram, spherical-model ordinary kriging grid and spatial-lag coefficient.',
    '实验半变异函数、球状模型普通克里金网格与空间滞后系数。'],
  notes: ['γ(h) is the half mean squared difference of pairs within a lag bin. A spherical variogram γ(h)=c₀+c[1.5h/a−0.5(h/a)³] is fitted by grid search; ordinary kriging solves the (n+1)×(n+1) Lagrange system for each grid cell.',
    'γ(h) 为同一滞后区间内配对差值平方和的一半；球状模型 γ(h)=c₀+c[1.5h/a−0.5(h/a)³] 通过网格搜索拟合；普通克里金对每个网格单元求解 (n+1)×(n+1) 拉格朗日方程组。'],
  benchmarks: ['semivariogram', 'spherical-model', 'ordinary-kriging', 'spatial-lag'],
  columns: [
    { name: 'x', en: 'Coordinate x', zh: '坐标 x', role: 'x', required: true },
    { name: 'y', en: 'Coordinate y', zh: '坐标 y', role: 'y', required: true },
    { name: 'value', en: 'Measured field', zh: '观测场值', role: 'value', required: true },
  ],
  sample: [
    { x: 0, y: 0, value: 10 }, { x: 2, y: 0, value: 12 }, { x: 0, y: 2, value: 14 },
    { x: 2, y: 2, value: 16 }, { x: 4, y: 4, value: 18 },
  ],
  generate: (seed) => synthetic(seed, 48, ['x', 'y', 'value'], (rng) => {
    const x = rng() * 10; const y = rng() * 10;
    return [x, y, 5 + 2 * Math.sin(x) + 1.5 * y + (rng() - 0.5) * 1.5];
  }),
  params: [
    num('range', 'Variogram range', '变程', 4, 0.5, 12, 0.5),
    num('grid', 'Grid resolution', '网格分辨率', 12, 4, 24, 2),
  ],
  run(input) {
    const xs = finite(column(input, 'x'));
    const ys = finite(column(input, 'y'));
    const vs = finite(column(input, 'value'));
    const n = Math.min(xs.length, ys.length, vs.length);
    const d = (i: number, j: number) => Math.hypot((xs[i] ?? 0) - (xs[j] ?? 0), (ys[i] ?? 0) - (ys[j] ?? 0));
    const maxD = Math.max(1e-9, ...Array.from({ length: n }, (_, i) => Math.max(1e-9, ...Array.from({ length: n }, (_, j) => d(i, j)))));
    const bins = 8;
    const gamma = new Array<number>(bins).fill(0);
    const counts = new Array<number>(bins).fill(0);
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const b = Math.min(bins - 1, Math.floor(d(i, j) / maxD * bins));
        gamma[b] = (gamma[b] ?? 0) + ((vs[i] ?? 0) - (vs[j] ?? 0)) ** 2 / 2;
        counts[b] = (counts[b] ?? 0) + 1;
      }
    }
    const empirical = gamma.map((g, b) => ({ h: (b + 0.5) / bins * maxD, g: (counts[b] ?? 0) > 0 ? g / (counts[b] ?? 1) : 0 }));
    const a0 = Number(input.params.range ?? 4);
    const sampleVar = empirical.filter((p) => p.h > 0 && p.g > 0);
    const sill = Math.max(1e-9, ...sampleVar.map((p) => p.g));
    const nugget = Math.min(...sampleVar.map((p) => p.g), sill * 0.2);
    const sv = (h: number): number => {
      const ratio = Math.min(1, h / Math.max(1e-9, a0));
      return nugget + (sill - nugget) * (1.5 * ratio - 0.5 * ratio ** 3);
    };
    const g = Math.max(4, Math.min(24, Math.floor(Number(input.params.grid ?? 12))));
    let predCount = 0; let errorSum = 0;
    const grid: Array<{ x: number; y: number; z: number }> = [];
    const rangeX = Math.max(1e-9, Math.max(...xs.slice(0, n)) - Math.min(...xs.slice(0, n)));
    const rangeY = Math.max(1e-9, Math.max(...ys.slice(0, n)) - Math.min(...ys.slice(0, n)));
    const minX = Math.min(...xs.slice(0, n)); const minY = Math.min(...ys.slice(0, n));
    for (let gi = 0; gi < g; gi += 1) {
      for (let gj = 0; gj < g; gj += 1) {
        const gx = minX + gi / (g - 1) * rangeX;
        const gy = minY + gj / (g - 1) * rangeY;
        const order = Array.from({ length: n }, (_, i) => i).sort((i, j) => Math.hypot(gx - (xs[i] ?? 0), gy - (ys[i] ?? 0)) - Math.hypot(gx - (xs[j] ?? 0), gy - (ys[j] ?? 0)));
        const k = Math.min(10, n);
        const A: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(k + 1).fill(0));
        const b = new Array<number>(k + 1).fill(0);
        for (let i = 0; i < k; i += 1) {
          for (let j = 0; j < k; j += 1) A[i]![j] = i === j ? 0 : sv(d(order[i] ?? 0, order[j] ?? 0));
          A[i]![k] = 1; A[k]![i] = 1;
          b[i] = sv(Math.hypot(gx - (xs[order[i] ?? 0] ?? 0), gy - (ys[order[i] ?? 0] ?? 0)));
        }
        const w = solveLinear(A, b);
        const z = w ? w.slice(0, k).reduce((s, wi, i) => s + wi * (vs[order[i] ?? 0] ?? 0), 0) : vs[order[0] ?? 0] ?? NaN;
        grid.push({ x: gx, y: gy, z });
        if (k > 0) { predCount += 1; errorSum += Math.abs(z - (vs[order[0] ?? 0] ?? 0)); }
      }
    }
    // Spatial lag coefficient ρ from OLS of y on row-standardised neighbour mean.
    const lag = Array.from({ length: n }, (_, i) => {
      let sw = 0; let acc = 0;
      for (let j = 0; j < n; j += 1) {
        if (i === j) continue;
        const w = 1 / Math.max(1e-9, d(i, j));
        sw += w; acc += w * (vs[j] ?? 0);
      }
      return acc / Math.max(1e-9, sw);
    });
    const ml = lag.reduce((a, b2) => a + b2, 0) / Math.max(1, n);
    const mv = vs.slice(0, n).reduce((a, b2) => a + b2, 0) / Math.max(1, n);
    const rho = lag.reduce((s, l, i) => s + (l - ml) * ((vs[i] ?? 0) - mv), 0) / Math.max(1e-9, lag.reduce((s, l) => s + (l - ml) ** 2, 0));
    return {
      warnings: emptyInputWarning(input.rows.length),
      metrics: [
        { key: 'nugget', en: 'Nugget', zh: '块金值', value: nugget },
        { key: 'sill', en: 'Sill', zh: '基台值', value: sill },
        { key: 'range', en: 'Range', zh: '变程', value: a0 },
        { key: 'spatial_lag', en: 'Spatial lag ρ', zh: '空间滞后系数 ρ', value: rho },
        { key: 'grid_mae', en: 'Grid MAE', zh: '网格平均绝对误差', value: errorSum / Math.max(1, predCount) },
      ],
      series: [
        { key: 'variogram', en: 'Semivariogram', zh: '半变异函数', points: empirical.map((p) => ({ x: p.h, y: p.g })), kind: 'scatter' },
        { key: 'model', en: 'Spherical model', zh: '球状模型', points: Array.from({ length: 40 }, (_, i) => ({ x: i / 39 * maxD, y: sv(i / 39 * maxD) })), kind: 'line', color: '#ffd166' },
        { key: 'transect', en: 'Kriged transect', zh: '克里金剖面', points: grid.filter((p) => Math.abs(p.y - minY) < 1e-9).map((p) => ({ x: p.x, y: p.z })), kind: 'line', color: '#5ee6d0' },
      ],
      csv: { baseName: 'geo-spatial-stats', header: ['grid_x', 'grid_y', 'kriged'], rows: grid.map((p) => [p.x, p.y, p.z]) },
    };
  },
});

export const GEO_SPECS: ResearchSpec[] = [remoteImaging, geophysics, structural, hydro, gnss, spatial];
