/* Research-plugin specs for Environmental Science. */
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { column, defineSpec, emptyInputWarning, finite, synthetic, type ResearchSpec } from '../shared/researchPlugin';
import { autocorrelation, linearTrend, ljungBox, mannKendall, seasonalDecomposition } from '../shared/timeseries';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

// ── ENV-1 remote sensing ───────────────────────────────────────────────────
const remoteSensing = defineSpec({
  id: 'example.env-remotesensing', en: 'Remote Sensing Indices', zh: '遥感与光谱指数',
  discipline: 'env',
  desc: ['NDVI, EVI, NDWI and land-surface temperature from multispectral band reflectance.',
    '由多光谱波段反射率计算 NDVI、EVI、NDWI 与地表温度。'],
  notes: ['NDVI = (NIR−RED)/(NIR+RED); EVI = 2.5·(NIR−RED)/(NIR+6RED−2.5BLUE+1); NDWI = (GREEN−NIR)/(GREEN+NIR).',
    'NDVI = (近红外−红)/(近红外+红)；EVI = 2.5·(近红外−红)/(近红外+6红−2.5蓝+1)；NDWI = (绿−近红外)/(绿+近红外)。'],
  benchmarks: ['ndvi-vegetation', 'evi-formula', 'ndwi-water'],
  columns: [
    { name: 'red', en: 'RED reflectance', zh: '红光反射率', role: 'value', required: true },
    { name: 'nir', en: 'NIR reflectance', zh: '近红外反射率', role: 'y', required: true },
    { name: 'blue', en: 'BLUE reflectance', zh: '蓝光反射率', role: 'value' },
    { name: 'green', en: 'GREEN reflectance', zh: '绿光反射率', role: 'value' },
  ],
  sample: [
    { red: 0.05, nir: 0.4, blue: 0.03, green: 0.08 },
    { red: 0.2, nir: 0.15, blue: 0.1, green: 0.18 },
    { red: 0.08, nir: 0.02, blue: 0.06, green: 0.3 },
  ],
  generate: (seed) => synthetic(seed, 100, ['red', 'nir', 'blue', 'green'], (rng) => {
    const red = 0.03 + rng() * 0.25;
    return [red, 0.05 + rng() * 0.5, red * 0.6, red * (0.8 + rng() * 0.6)];
  }),
  params: [],
  run(input) {
    const red = finite(column(input, 'red'));
    const nir = finite(column(input, 'nir'));
    const blue = finite(column(input, 'blue'));
    const green = finite(column(input, 'green'));
    const ndvi = red.map((r, i) => (nir[i]! - r) / (nir[i]! + r || 1));
    const evi = red.map((r, i) => 2.5 * (nir[i]! - r) / (nir[i]! + 6 * r - 2.5 * (blue[i] ?? 0) + 1));
    const ndwi = nir.map((n, i) => ((green[i] ?? 0) - n) / ((green[i] ?? 0) + n || 1));
    const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / Math.max(1, v.length);
    const empty = red.length === 0 || nir.length === 0;
    return {
      metrics: [
        { key: 'ndvi', en: 'Mean NDVI', zh: '平均 NDVI', value: empty ? Number.NaN : mean(ndvi) },
        { key: 'evi', en: 'Mean EVI', zh: '平均 EVI', value: empty ? Number.NaN : mean(evi) },
        { key: 'ndwi', en: 'Mean NDWI', zh: '平均 NDWI', value: empty ? Number.NaN : mean(ndwi) },
        { key: 'vegetated', en: 'Vegetated pixels', zh: '植被像元', value: ndvi.filter((v) => v > 0.3).length },
        { key: 'water', en: 'Water pixels', zh: '水体像元', value: ndwi.filter((v) => v > 0.3).length },
      ],
      warnings: empty ? [['No RED/NIR observations; spectral indices are undefined.', '缺少 RED/NIR 观测，光谱指数未定义。']] : undefined,
      series: [
        { key: 'ndvi', en: 'NDVI', zh: 'NDVI', points: ndvi.map((v, i) => ({ x: i, y: v })), kind: 'line' },
        { key: 'ndwi', en: 'NDWI', zh: 'NDWI', points: ndwi.map((v, i) => ({ x: i, y: v })), kind: 'line', color: '#5ee6d0' },
      ],
      csv: { baseName: 'env-remotesensing', header: ['red', 'nir', 'ndvi', 'evi', 'ndwi'], rows: red.map((r, i) => [r, nir[i] ?? '', ndvi[i] ?? '', evi[i] ?? '', ndwi[i] ?? '']) },
    };
  },
});

// ── ENV-2 emissions inventory ─────────────────────────────────────────────
const emissions = defineSpec({
  id: 'example.env-emissions', en: 'Emission Inventory', zh: '排放清单',
  discipline: 'env',
  desc: ['Emission totals and trends by sector with annual growth and cumulative totals.',
    '按部门汇总排放总量与趋势，计算年增长率与累计排放。'],
  notes: ['Total emissions are the activity sum per sector; annual growth is (Eₜ−Eₜ₋₁)/Eₜ₋₁; cumulative is the running sum.',
    '排放总量为各部门活动量求和；年增长率为 (Eₜ−Eₜ₋₁)/Eₜ₋₁；累计排放为逐年累加。'],
  benchmarks: ['emission-total', 'annual-growth', 'cumulative-sum'],
  columns: [
    { name: 'year', en: 'Year', zh: '年份', role: 'x', required: true },
    { name: 'co2', en: 'CO₂ (Mt)', zh: 'CO₂ (Mt)', role: 'y', required: true },
    { name: 'ch4', en: 'CH₄ (kt)', zh: 'CH₄ (kt)', role: 'value' },
  ],
  sample: [{ year: 2020, co2: 100, ch4: 500 }, { year: 2021, co2: 105, ch4: 520 }, { year: 2022, co2: 103, ch4: 510 }],
  generate: (seed) => synthetic(seed, 20, ['year', 'co2', 'ch4'], (rng, i) => [2000 + i, 80 + i * 1.5 + rng() * 5, 400 + rng() * 200]),
  params: [num('gw_ch4', 'CH₄ GWP-100', 'CH₄ 百年全球增温潜势', 28, 1, 100, 1)],
  run(input) {
    const year = finite(column(input, 'year'));
    const co2 = finite(column(input, 'co2'));
    const ch4 = finite(column(input, 'ch4'));
    const gwp = Number(input.params.gw_ch4 ?? 28);
    const co2e = co2.map((v, i) => v + (ch4.length === co2.length ? ch4[i]! / 1000 * gwp : 0));
    const growth = co2e.map((v, i) => i === 0 ? NaN : (v - co2e[i - 1]!) / co2e[i - 1]!);
    let cum = 0;
    const cumulative = co2e.map((v) => { cum += v; return cum; });
    return {
      warnings: emptyInputWarning(input.rows.length),
      metrics: [
        { key: 'total_co2', en: 'Total CO₂ (Mt)', zh: 'CO₂ 总量 (Mt)', value: co2.reduce((s, v) => s + v, 0) },
        { key: 'total_co2e', en: 'Total CO₂e (Mt)', zh: 'CO₂e 总量 (Mt)', value: co2e.reduce((s, v) => s + v, 0) },
        { key: 'mean_growth', en: 'Mean annual growth', zh: '平均年增长率', value: growth.filter(Number.isFinite).reduce((s, v) => s + v, 0) / Math.max(1, growth.filter(Number.isFinite).length) },
        { key: 'cumulative', en: 'Cumulative CO₂e (Mt)', zh: '累计 CO₂e (Mt)', value: cum },
      ],
      series: [
        { key: 'co2e', en: 'CO₂e', zh: 'CO₂e', points: year.map((v, i) => ({ x: v, y: co2e[i]! })), kind: 'line' },
        { key: 'cum', en: 'Cumulative', zh: '累计', points: year.map((v, i) => ({ x: v, y: cumulative[i]! })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'env-emissions', header: ['year', 'co2', 'co2e', 'cumulative'], rows: year.map((v, i) => [v, co2[i] ?? '', co2e[i] ?? '', cumulative[i] ?? '']) },
    };
  },
});

// ── ENV-3 life-cycle assessment ────────────────────────────────────────────
const lca = defineSpec({
  id: 'example.env-lca', en: 'Life-Cycle Assessment', zh: '生命周期评价',
  discipline: 'env', tier: 'quasi-research',
  desc: ['Impact-category scores from inventory flows and characterisation factors with normalisation.',
    '由清单流量与特征化因子计算影响类型得分并归一化。'],
  notes: ['Impact score = Σ (flowᵢ × CFᵢ) per category; normalised score divides by a reference value.',
    '影响得分 = 各影响类型的 Σ(流量ᵢ × 特征化因子ᵢ)；归一化得分除以参考值。'],
  benchmarks: ['impact-characterisation', 'normalisation'],
  columns: [
    { name: 'flow', en: 'Flow amount (kg)', zh: '流量 (kg)', role: 'y', required: true },
    { name: 'cf', en: 'Characterisation factor', zh: '特征化因子', role: 'value', required: true },
  ],
  sample: [{ flow: 10, cf: 1 }, { flow: 2, cf: 28 }, { flow: 0.5, cf: 100 }],
  generate: (seed) => synthetic(seed, 30, ['flow', 'cf'], (rng) => [rng() * 20, [1, 28, 100, 0.02][Math.floor(rng() * 4)]!]),
  params: [num('reference', 'Normalisation reference', '归一化参考值', 100, 1, 10000, 10)],
  run(input) {
    const flow = finite(column(input, 'flow'));
    const cf = finite(column(input, 'cf'));
    const ref = Number(input.params.reference ?? 100);
    const impacts = flow.map((v, i) => v * cf[i]!);
    const total = impacts.reduce((s, v) => s + v, 0);
    return {
      metrics: [
        { key: 'total_impact', en: 'Total impact', zh: '总影响', value: total },
        { key: 'normalised', en: 'Normalised score', zh: '归一化得分', value: total / ref },
        { key: 'flows', en: 'Inventory flows', zh: '清单流量数', value: flow.length },
        { key: 'dominant', en: 'Dominant flow impact', zh: '主导流量影响', value: Math.max(...impacts) },
      ],
      series: [{ key: 'impact', en: 'Impact by flow', zh: '各流量影响', points: impacts.map((v, i) => ({ x: i, y: v })), kind: 'bars' }],
      csv: { baseName: 'env-lca', header: ['flow', 'cf', 'impact'], rows: flow.map((v, i) => [v, cf[i] ?? '', impacts[i] ?? '']) },
    };
  },
});

// ── ENV-5 water-quality time series ───────────────────────────────────────
const waterQuality = defineSpec({
  id: 'example.env-water-ts', en: 'Water Quality Time Series', zh: '水质时间序列',
  discipline: 'env', tier: 'quasi-research',
  desc: ['Trend detection by Mann–Kendall and Sen slope on water-quality observations.',
    '以 Mann–Kendall 检验与 Sen 斜率分析水质观测趋势。'],
  notes: ['The Mann–Kendall S statistic counts concordant minus discordant pairs; Sen slope is the median of pairwise slopes.',
    'Mann–Kendall S 统计量为一致对减不一致对；Sen 斜率为成对斜率的中位数。'],
  benchmarks: ['mann-kendall-s', 'sen-slope'],
  columns: [
    { name: 'time', en: 'Time', zh: '时间', role: 'x', required: true },
    { name: 'value', en: 'Measurement', zh: '测量值', role: 'y', required: true },
  ],
  sample: [{ time: 1, value: 2 }, { time: 2, value: 2.4 }, { time: 3, value: 2.1 }, { time: 4, value: 3.0 }],
  generate: (seed) => synthetic(seed, 60, ['time', 'value'], (rng, i) => [i, 2 + i * 0.02 + (rng() - 0.5) * 0.5]),
  primaryMetric: 'sen_slope',
  params: [
    num('seasonLength', 'Season length', '季节长度', 12, 2, 90, 1),
    num('maxLag', 'Max autocorrelation lag', '最大自相关滞后', 12, 1, 60, 1),
    num('confidence', 'Confidence level', '置信水平', 0.95, 0.5, 0.999, 0.005),
  ],
  run(input) {
    const t = finite(column(input, 'time'));
    const v = finite(column(input, 'value'));
    const season = Math.max(2, Math.floor(Number(input.params.seasonLength ?? 12)));
    const maxLag = Math.max(1, Math.floor(Number(input.params.maxLag ?? 12)));
    const confidence = Math.min(0.999, Math.max(0.5, Number(input.params.confidence ?? 0.95)));
    // Mann–Kendall on the values, Sen slope on the (possibly irregular) time axis.
    const mk = mannKendall(v);
    const slopes: number[] = [];
    for (let i = 0; i < v.length; i += 1) {
      for (let j = i + 1; j < v.length; j += 1) {
        const dt = (t[j] ?? j) - (t[i] ?? i);
        slopes.push((v[j]! - v[i]!) / (dt || 1));
      }
    }
    slopes.sort((a, b) => a - b);
    const sen = slopes[Math.floor(slopes.length / 2)] ?? NaN;
    // The Sen slope interval comes from the pairwise slopes themselves; the
    // quantiles follow the requested confidence level.
    const alpha = (1 - confidence) / 2;
    const senLow = slopes[Math.floor(slopes.length * alpha)] ?? NaN;
    const senHigh = slopes[Math.floor(slopes.length * (1 - alpha))] ?? NaN;
    const trend = linearTrend(v, confidence);
    const acf = autocorrelation(v, maxLag);
    const ljung = ljungBox(v, maxLag);
    const decomposition = seasonalDecomposition(v, season);
    const warnings: Array<[string, string]> = [];
    if (mk.trend !== 'none') {
      warnings.push([
        `A ${mk.trend} trend is detected (Mann–Kendall p = ${mk.pValue.toFixed(4)}).`,
        `检测到${mk.trend === 'increasing' ? '上升' : '下降'}趋势（Mann–Kendall p = ${mk.pValue.toFixed(4)}）。`,
      ]);
    }
    if (Number.isFinite(ljung.pValue) && ljung.pValue < 0.05) {
      warnings.push([
        'The series is autocorrelated (Ljung–Box p < 0.05); the effective sample size is smaller than n.',
        '序列存在自相关（Ljung–Box p < 0.05），有效样本量小于 n。',
      ]);
    }
    if (v.length < 4) {
      warnings.push(['At least four observations are needed for a trend test.', '趋势检验至少需要四个观测值。']);
    }
    const pct = (confidence * 100).toFixed(0);
    return {
      metrics: [
        { key: 'mann_kendall_s', en: 'Mann–Kendall S', zh: 'Mann–Kendall S', value: mk.statistic },
        { key: 'z', en: 'Standardised Z', zh: '标准化 Z', value: mk.z },
        { key: 'mann_kendall_p', en: 'Mann–Kendall p', zh: 'Mann–Kendall p 值', value: mk.pValue },
        { key: 'sen_slope', en: 'Sen slope', zh: 'Sen 斜率', value: sen },
        { key: 'sen_slope_low', en: `Sen slope lower ${pct}%`, zh: `Sen 斜率下限 ${pct}%`, value: senLow },
        { key: 'sen_slope_high', en: `Sen slope upper ${pct}%`, zh: `Sen 斜率上限 ${pct}%`, value: senHigh },
        { key: 'trend', en: 'Trend direction', zh: '趋势方向', value: mk.trend === 'increasing' ? 1 : mk.trend === 'decreasing' ? -1 : 0 },
        { key: 'ols_slope', en: 'OLS slope', zh: 'OLS 斜率', value: trend.slope },
        { key: 'ols_slope_ci_low', en: `OLS slope lower ${pct}%`, zh: `OLS 斜率下限 ${pct}%`, value: trend.slopeCiLower },
        { key: 'ols_slope_ci_high', en: `OLS slope upper ${pct}%`, zh: `OLS 斜率上限 ${pct}%`, value: trend.slopeCiUpper },
        { key: 'ols_p', en: 'OLS trend p', zh: 'OLS 趋势 p 值', value: trend.pValue },
        { key: 'ljung_box_p', en: 'Ljung–Box p', zh: 'Ljung–Box p 值', value: ljung.pValue },
        { key: 'acf_lag1', en: 'ACF lag 1', zh: '1 阶自相关', value: acf[1] ?? NaN },
      ],
      series: [
        { key: 'series', en: 'Measurement', zh: '测量值', points: t.map((x, i) => ({ x, y: v[i]! })), kind: 'line' },
        { key: 'trend', en: 'Trend', zh: '趋势', points: decomposition.trend.map((val, i) => ({ x: t[i] ?? i, y: val })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'env-water-ts', header: ['time', 'value', 'trend'], rows: t.map((x, i) => [x, v[i] ?? '', decomposition.trend[i] ?? '']) },
      ...(warnings.length ? { warnings } : {}),
    };
  },
});

// ── ENV-4 atmospheric dispersion & exposure ──────────────────────────────
const airDispersion = defineSpec({
  id: 'example.env-air-dispersion', en: 'Air Dispersion & Exposure', zh: '大气扩散与暴露评估',
  discipline: 'env',
  desc: ['Multi-source Gaussian plume with dry deposition and a street-canyon box estimate.',
    '多源高斯烟羽叠加、干沉降与街谷箱式浓度估计。'],
  notes: ['Ground-level centreline concentration C = Q/(πuσ_yσ_z)·exp(−v_d x/u) with σ_y = a·x^b and σ_z = c·x^d (Pasquill–Gifford style). Dry deposition flux is v_d·C; the street-canyon box uses Q/(u·H·W).',
    '地面中心线浓度 C = Q/(πuσ_yσ_z)·exp(−v_d x/u)，σ_y = a·x^b、σ_z = c·x^d（Pasquill–Gifford 形式）；干沉降通量为 v_d·C，街谷箱式浓度为 Q/(u·H·W)。'],
  benchmarks: ['gaussian-plume-centreline', 'dry-depletion', 'street-canyon-box'],
  columns: [
    { name: 'distance', en: 'Downwind x (m)', zh: '下风向距离 x (m)', role: 'x', required: true },
    { name: 'source', en: 'Source code', zh: '污染源编号', role: 'group', required: true },
    { name: 'strength', en: 'Emission Q (g/s)', zh: '排放强度 Q (g/s)', role: 'value', required: true },
  ],
  sample: [
    { distance: 100, source: 1, strength: 20 }, { distance: 300, source: 1, strength: 20 },
    { distance: 100, source: 2, strength: 8 }, { distance: 300, source: 2, strength: 8 },
  ],
  generate: (seed) => synthetic(seed, 60, ['distance', 'source', 'strength'], (rng, i) => {
    const s = (i % 3) + 1;
    return [50 + (i % 20) * 50, s, 5 + s * 6 + rng() * 4];
  }),
  params: [
    {
      key: 'stability', label: 'Stability', labelI18n: { 'zh-CN': '稳定度', 'en-US': 'Stability' },
      type: 'select', value: 'D',
      options: [
        { value: 'B', label: 'B — unstable' }, { value: 'D', label: 'D — neutral' }, { value: 'F', label: 'F — stable' },
      ],
    },
    num('wind', 'Wind u (m/s)', '风速 u (m/s)', 3, 0.5, 15, 0.1),
    num('deposition', 'Deposition vd (m/s)', '沉降速度 vd (m/s)', 0.005, 0, 0.05, 0.001),
    num('canyonH', 'Canyon height (m)', '街谷高度 (m)', 30, 5, 100, 5),
    num('canyonW', 'Canyon width (m)', '街谷宽度 (m)', 20, 2, 80, 2),
  ],
  run(input) {
    const x = finite(column(input, 'distance'));
    const src = finite(column(input, 'source'));
    const q = finite(column(input, 'strength'));
    const n = Math.min(x.length, src.length, q.length);
    const stability = String(input.params.stability ?? 'D');
    const coeff: Record<string, [number, number, number, number]> = {
      B: [0.32, 0.84, 0.24, 0.73], D: [0.16, 0.88, 0.08, 0.81], F: [0.06, 0.92, 0.03, 0.87],
    };
    const [ay, by, az, dz] = coeff[stability] ?? coeff.D!;
    const u = Math.max(0.1, Number(input.params.wind ?? 3));
    const vd = Math.max(0, Number(input.params.deposition ?? 0.005));
    const H = Math.max(1, Number(input.params.canyonH ?? 30));
    const W = Math.max(1, Number(input.params.canyonW ?? 20));
    const conc = Array.from({ length: n }, (_, i) => {
      const d = Math.max(1, x[i] ?? 1);
      const sy = ay! * Math.pow(d, by!);
      const sz = az! * Math.pow(d, dz!);
      return (q[i] ?? 0) / (Math.PI * u * Math.max(1e-9, sy * sz)) * Math.exp(-vd * d / u);
    });
    const distances = [...new Set(x.slice(0, n))].sort((a, b) => a - b);
    const totals = distances.map((d) => conc.reduce((s, c, i) => s + ((x[i] ?? 0) === d ? c : 0), 0));
    const maxIdx = totals.indexOf(Math.max(...totals));
    const totalEmission = q.slice(0, n).reduce((a, b) => a + b, 0);
    const canyon = totalEmission / (u * H * W);
    const depositionFlux = conc.reduce((a, b) => a + vd * b, 0);
    const sourceIds = [...new Set(src.slice(0, n))];
    return {
      metrics: [
        { key: 'peak_conc', en: 'Peak concentration (g/m³)', zh: '峰值浓度 (g/m³)', value: totals[maxIdx] ?? NaN },
        { key: 'peak_at', en: 'Peak distance (m)', zh: '峰值距离 (m)', value: distances[maxIdx] ?? NaN },
        { key: 'deposition', en: 'Deposition flux', zh: '沉降通量', value: depositionFlux },
        { key: 'canyon_conc', en: 'Street-canyon C (g/m³)', zh: '街谷浓度 (g/m³)', value: canyon },
        { key: 'sources', en: 'Sources', zh: '污染源数', value: sourceIds.length },
      ],
      series: [
        { key: 'total', en: 'Total concentration', zh: '总浓度', points: distances.map((d, i) => ({ x: d, y: totals[i] ?? 0 })), kind: 'line' },
        ...sourceIds.slice(0, 3).map((s) => ({
          key: `src-${s}`, en: `Source ${s}`, zh: `污染源 ${s}`,
          points: distances.map((d) => ({ x: d, y: conc.reduce((acc, c2, i) => acc + ((x[i] ?? 0) === d && (src[i] ?? 0) === s ? c2 : 0), 0) })),
          kind: 'line' as const,
        })),
      ],
      csv: { baseName: 'env-air-dispersion', header: ['distance', 'source', 'strength', 'conc', 'deposition_flux'], rows: conc.map((c, i) => [x[i] ?? '', src[i] ?? '', q[i] ?? '', c, vd * c]) },
    };
  },
});

export const ENV_SPECS: ResearchSpec[] = [remoteSensing, emissions, lca, waterQuality, airDispersion];
