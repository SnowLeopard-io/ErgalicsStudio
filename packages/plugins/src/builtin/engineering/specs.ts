/* Research-plugin specs for Engineering. */
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { column, defineSpec, finite, synthetic, type ResearchSpec } from '../shared/researchPlugin';
import {
  weibullB10,
  weibullCdf,
  weibullFitMLE,
  weibullFitRegression,
  weibullHazard,
  weibullMtbf,
  weibullReliability,
} from '../shared/reliability';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

// ── ENGI-2 material library & constitutive ────────────────────────────────
const materialsLib = defineSpec({
  id: 'example.eng-materials', en: 'Engineering Materials Library', zh: '工程材料库与本构',
  discipline: 'engineering', tier: 'quasi-research',
  desc: ['Elastic–plastic stress–strain fitting, Ramberg–Osgood parameters and a lookup of common material properties.',
    '弹塑性应力–应变拟合、Ramberg–Osgood 参数与常用材料属性查询。'],
  notes: ['Ramberg–Osgood σ = E·ε for σ<σy and ε = σ/E + 0.002·(σ/σy)ⁿ beyond yield; n is fit by log–log regression on the plastic strain.',
    'Ramberg–Osgood：σ<σy 时 σ = E·ε，屈服后 ε = σ/E + 0.002·(σ/σy)ⁿ；n 由塑性应变的双对数回归拟合。'],
  benchmarks: ['ramberg-osgood-fit', 'youngs-modulus-slope'],
  columns: [
    { name: 'strain', en: 'Strain ε', zh: '应变 ε', role: 'x', required: true },
    { name: 'stress', en: 'Stress σ (MPa)', zh: '应力 σ (MPa)', role: 'y', required: true },
  ],
  sample: [{ strain: 0.001, stress: 200 }, { strain: 0.002, stress: 400 }, { strain: 0.005, stress: 480 }],
  generate: (seed) => synthetic(seed, 30, ['strain', 'stress'], (rng, i) => {
    const e = i * 0.0005;
    return [e, e <= 0.002 ? 200000 * e : 400 + 80 * Math.log10(e / 0.002) + (rng() - 0.5) * 5];
  }),
  params: [num('yield', 'Yield stress σy (MPa)', '屈服应力 σy (MPa)', 400, 50, 1000, 10)],
  run(input) {
    const e = finite(column(input, 'strain'));
    const s = finite(column(input, 'stress'));
    const elastic = e.map((v, i) => v <= 0.002 ? i : -1).filter((i) => i >= 0);
    const E = elastic.length > 1
      ? elastic.reduce((sum, i) => sum + s[i]! / e[i]!, 0) / elastic.length
      : (s[0] ?? 0) / Math.max(1e-9, e[0] ?? 1);
    const sy = Number(input.params.yield ?? 400);
    const plasticX: number[] = []; const plasticY: number[] = [];
    s.forEach((v, i) => { if (v > sy && e[i]! > 0) { plasticX.push(Math.log(v / sy)); plasticY.push(Math.log(Math.max(1e-9, e[i]! - v / E / 0.002))); } });
    let n = 1;
    if (plasticX.length > 2) {
      const mx = plasticX.reduce((a, b) => a + b, 0) / plasticX.length;
      const my = plasticY.reduce((a, b) => a + b, 0) / plasticY.length;
      let sxy = 0; let sxx = 0;
      for (let i = 0; i < plasticX.length; i += 1) { sxy += (plasticX[i]! - mx) * (plasticY[i]! - my); sxx += (plasticX[i]! - mx) ** 2; }
      n = sxx > 0 ? sxy / sxx : 1;
    }
    const materials = [
      { name: 'Steel E', value: 200000 }, { name: 'Aluminium E', value: 70000 }, { name: 'Titanium E', value: 110000 },
    ];
    return {
      metrics: [
        { key: 'youngs_modulus', en: 'Young’s modulus E (MPa)', zh: '杨氏模量 E (MPa)', value: E },
        { key: 'hardening_n', en: 'Hardening exponent n', zh: '硬化指数 n', value: n },
        { key: 'yield', en: 'Yield stress (MPa)', zh: '屈服应力 (MPa)', value: sy },
        { key: 'library', en: 'Materials in library', zh: '库中材料数', value: materials.length },
      ],
      series: [{ key: 'ss', en: 'Stress–strain', zh: '应力–应变', points: e.map((v, i) => ({ x: v, y: s[i]! })), kind: 'line' }],
      csv: { baseName: 'eng-materials', header: ['strain', 'stress'], rows: e.map((v, i) => [v, s[i] ?? '']) },
    };
  },
});

// ── ENGI-3 signal & system identification ─────────────────────────────────
const signalId = defineSpec({
  id: 'example.eng-signal', en: 'Signal & System Identification', zh: '系统与信号辨识',
  discipline: 'engineering', tier: 'quasi-research',
  desc: ['First-order system identification by step-response fitting and exponential decay time constant.',
    '由阶跃响应拟合一阶系统并估计指数衰减时间常数。'],
  notes: ['A first-order step response is y(t) = K·(1−exp(−t/τ)); the time constant τ and gain K are found by grid search minimising SSE.',
    '一阶阶跃响应 y(t) = K·(1−exp(−t/τ))；时间常数 τ 与增益 K 由最小化残差平方和的网格搜索确定。'],
  benchmarks: ['first-order-tau', 'step-response-gain'],
  columns: [
    { name: 'time', en: 'Time t', zh: '时间 t', role: 'x', required: true },
    { name: 'response', en: 'Response y', zh: '响应 y', role: 'y', required: true },
  ],
  sample: [{ time: 0, response: 0 }, { time: 1, response: 4 }, { time: 2, response: 6 }, { time: 5, response: 8 }],
  generate: (seed) => synthetic(seed, 40, ['time', 'response'], (rng, i) => [i * 0.25, 10 * (1 - Math.exp(-i * 0.25 / 1.5)) + (rng() - 0.5) * 0.2]),
  params: [],
  run(input) {
    const t = finite(column(input, 'time'));
    const y = finite(column(input, 'response'));
    let best = { tau: 1, k: 1, sse: Infinity };
    for (let tau = 0.1; tau <= 10; tau += 0.1) {
      for (let k = 0.5; k <= 20; k += 0.5) {
        let sse = 0;
        for (let i = 0; i < t.length; i += 1) {
          const pred = k * (1 - Math.exp(-t[i]! / tau));
          sse += (pred - y[i]!) ** 2;
        }
        if (sse < best.sse) best = { tau, k, sse };
      }
    }
    return {
      metrics: [
        { key: 'tau', en: 'Time constant τ', zh: '时间常数 τ', value: best.tau },
        { key: 'gain', en: 'Steady-state gain K', zh: '稳态增益 K', value: best.k },
        { key: 'sse', en: 'Fit SSE', zh: '拟合残差平方和', value: best.sse },
        { key: 'rise_time', en: '10–90% rise time', zh: '10–90% 上升时间', value: 2.2 * best.tau },
      ],
      series: [
        { key: 'response', en: 'Measured response', zh: '实测响应', points: t.map((v, i) => ({ x: v, y: y[i]! })), kind: 'scatter' },
        { key: 'fit', en: 'First-order fit', zh: '一阶拟合', points: t.map((v) => ({ x: v, y: best.k * (1 - Math.exp(-v / best.tau)) })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'eng-signal', header: ['time', 'response', 'fit'], rows: t.map((v, i) => [v, y[i] ?? '', best.k * (1 - Math.exp(-v / best.tau))]) },
    };
  },
});

// ── ENGI-4 reliability ────────────────────────────────────────────────────
const reliability = defineSpec({
  id: 'example.eng-reliability', en: 'Reliability & Weibull', zh: '可靠性分析',
  discipline: 'engineering', tier: 'quasi-research',
  desc: ['Weibull shape/scale estimation by log–log regression and reliability / hazard curves.',
    '双对数回归估计 Weibull 形状/尺度参数及可靠度与失效率曲线。'],
  notes: ['F(t)=1−exp(−(t/η)ᵝ); ln(−ln(1−F)) = β·ln t − β·ln η. Median-rank F=(i−0.3)/(n+0.4) gives the regression points.',
    'F(t)=1−exp(−(t/η)ᵝ)；ln(−ln(1−F)) = β·ln t − β·ln η；中位秩 F=(i−0.3)/(n+0.4) 给出回归点。'],
  benchmarks: ['weibull-shape', 'weibull-scale', 'median-rank'],
  columns: [{ name: 'life', en: 'Time to failure', zh: '失效时间', role: 'y', required: true }],
  sample: [{ life: 10 }, { life: 20 }, { life: 35 }, { life: 60 }],
  generate: (seed) => synthetic(seed, 30, ['life'], (rng) => [50 * (-Math.log(Math.max(1e-9, 1 - rng()))) ** (1 / 2)]),
  primaryMetric: 'shape_beta',
  params: [
    {
      key: 'method', label: 'Estimator', labelI18n: { 'zh-CN': '参数估计法', 'en-US': 'Estimator' },
      type: 'select', value: 'mle',
      options: [
        { value: 'mle', label: 'Maximum likelihood', labelI18n: { 'zh-CN': '极大似然', 'en-US': 'Maximum likelihood' } },
        { value: 'regression', label: 'Log–log regression', labelI18n: { 'zh-CN': '双对数回归', 'en-US': 'Log–log regression' } },
      ],
    },
    num('missionTime', 'Mission time t', '任务时间 t', 50, 1, 1000, 1),
    num('confidence', 'Confidence level', '置信水平', 0.95, 0.5, 0.999, 0.005),
  ],
  run(input) {
    const life = finite(column(input, 'life')).sort((a, b) => a - b);
    const method = String(input.params.method ?? 'mle');
    const missionTime = Math.max(0, Number(input.params.missionTime ?? 50));
    const confidence = Math.min(0.999, Math.max(0.5, Number(input.params.confidence ?? 0.95)));
    const fit = method === 'regression'
      ? weibullFitRegression(life, confidence)
      : weibullFitMLE(life, confidence);
    const beta = fit.beta;
    const eta = fit.eta;
    const reliabilityCurve = life.map((v) => weibullReliability(v, beta, eta));
    const hazardCurve = life.map((v) => weibullHazard(v, beta, eta));
    const warnings: Array<[string, string]> = [];
    if (!fit.converged) {
      warnings.push([
        'The Weibull fit did not converge — the parameters and everything derived from them are unreliable.',
        'Weibull 拟合未收敛，参数及其派生量不可靠。',
      ]);
    }
    if (life.length < 20) {
      warnings.push([
        `Only ${life.length} failure(s): Weibull parameters with fewer than 20 observations are unstable.`,
        `仅 ${life.length} 个失效观测，少于 20 个时 Weibull 参数不稳定。`,
      ]);
    }
    if (Number.isFinite(beta) && beta < 1) {
      warnings.push([
        `The shape β = ${beta.toFixed(2)} is below 1: the hazard is decreasing, so failures are concentrated early (infant mortality).`,
        `形状 β = ${beta.toFixed(2)} 小于 1，失效率递减，失效集中在早期（婴儿死亡率型）。`,
      ]);
    }
    const pct = (confidence * 100).toFixed(0);
    return {
      metrics: [
        { key: 'shape_beta', en: 'Weibull shape β', zh: 'Weibull 形状 β', value: beta },
        { key: 'shape_beta_se', en: 'Shape β std. error', zh: '形状 β 标准误', value: fit.betaStdError },
        { key: 'shape_beta_ci_low', en: `Shape β lower ${pct}%`, zh: `形状 β 下限 ${pct}%`, value: fit.betaCiLower },
        { key: 'shape_beta_ci_high', en: `Shape β upper ${pct}%`, zh: `形状 β 上限 ${pct}%`, value: fit.betaCiUpper },
        { key: 'scale_eta', en: 'Weibull scale η', zh: 'Weibull 尺度 η', value: eta },
        { key: 'scale_eta_se', en: 'Scale η std. error', zh: '尺度 η 标准误', value: fit.etaStdError },
        { key: 'mtbf', en: 'Mean time to failure', zh: '平均失效时间', value: weibullMtbf(beta, eta) },
        { key: 'b10_life', en: 'B10 life', zh: 'B10 寿命', value: weibullB10(beta, eta) },
        { key: 'mission_time', en: 'Mission time', zh: '任务时间', value: missionTime },
        { key: 'reliability_at_mission', en: `R(t) at ${missionTime}`, zh: `t = ${missionTime} 时的可靠度`, value: weibullReliability(missionTime, beta, eta) },
        { key: 'failure_prob_mission', en: 'Failure probability', zh: '失效概率', value: weibullCdf(missionTime, beta, eta) },
        { key: 'hazard_at_mission', en: 'Hazard at t', zh: 't 处失效率', value: weibullHazard(missionTime, beta, eta) },
        { key: 'observations', en: 'Failures', zh: '失效数', value: fit.n },
      ],
      series: [
        { key: 'reliability', en: 'Reliability R(t)', zh: '可靠度 R(t)', points: life.map((v, i) => ({ x: v, y: reliabilityCurve[i]! })), kind: 'line' },
        { key: 'hazard', en: 'Hazard h(t)', zh: '失效率 h(t)', points: life.map((v, i) => ({ x: v, y: hazardCurve[i]! })), kind: 'line', color: '#ef6f6c' },
      ],
      csv: {
        baseName: 'eng-reliability',
        header: ['life', 'reliability', 'hazard'],
        rows: life.map((v, i) => [v, reliabilityCurve[i] ?? '', hazardCurve[i] ?? '']),
      },
      ...(warnings.length ? { warnings } : {}),
    };
  },
});

// ── ENGI-5 geotechnical & municipal hydraulics ───────────────────────────
const geotech = defineSpec({
  id: 'example.eng-geotech', en: 'Geotechnical & Municipal', zh: '岩土与市政水力',
  discipline: 'engineering',
  desc: ['Infinite-slope stability, one-dimensional consolidation and pipe-network head loss.',
    '无限边坡稳定、一维固结与管网水头损失。'],
  notes: ['FS = c/(γH·sinβ·cosβ) + tanφ/tanβ for an infinite slope. Terzaghi 1D consolidation gives U = 1 − (8/π²)Σₘ exp[−(2m+1)²π²Tv/4]/(2m+1)². Pipe loss uses Darcy–Weisbach with a Blasius friction factor.',
    '无限边坡 FS = c/(γH·sinβ·cosβ) + tanφ/tanβ；Terzaghi 一维固结 U = 1 − (8/π²)Σₘ exp[−(2m+1)²π²Tv/4]/(2m+1)²；管流损失采用 Darcy–Weisbach 与 Blasius 摩阻系数。'],
  benchmarks: ['infinite-slope-fs', 'terzaghi-consolidation', 'darcy-weisbach'],
  columns: [
    { name: 'depth', en: 'Depth (m)', zh: '深度 (m)', role: 'x', required: true },
    { name: 'cohesion', en: 'Cohesion (kPa)', zh: '黏聚力 (kPa)', role: 'value', required: true },
    { name: 'friction', en: 'Friction angle (°)', zh: '内摩擦角 (°)', role: 'value', required: true },
  ],
  sample: [
    { depth: 2, cohesion: 12, friction: 30 }, { depth: 5, cohesion: 18, friction: 32 },
    { depth: 8, cohesion: 20, friction: 34 }, { depth: 12, cohesion: 25, friction: 36 },
  ],
  generate: (seed) => synthetic(seed, 40, ['depth', 'cohesion', 'friction'], (rng, i) => {
    const z = 1 + i * 0.5;
    return [z, 8 + z * 1.4 + (rng() - 0.5) * 4, 28 + z * 0.4 + (rng() - 0.5) * 3];
  }),
  params: [
    num('beta', 'Slope angle (°)', '坡角 (°)', 30, 5, 60, 1),
    num('gamma', 'Unit weight (kN/m³)', '重度 (kN/m³)', 19, 12, 26, 0.5),
    num('H', 'Slide depth (m)', '滑动面深度 (m)', 6, 0.5, 30, 0.5),
    num('cv', 'Consolidation cv (m²/day)', '固结系数 cv (m²/day)', 0.05, 0.001, 1, 0.005),
    num('time', 'Consolidation time (day)', '固结时间 (day)', 100, 1, 2000, 10),
    num('mv', 'Compressibility (1/kPa)', '压缩系数 (1/kPa)', 0.0005, 0.00001, 0.01, 0.00005),
    num('stress', 'Stress increment (kPa)', '应力增量 (kPa)', 60, 1, 500, 5),
    num('length', 'Pipe length (m)', '管长 (m)', 200, 10, 5000, 10),
    num('diameter', 'Pipe diameter (m)', '管径 (m)', 0.3, 0.05, 2, 0.05),
    num('flow', 'Flow (m³/s)', '流量 (m³/s)', 0.05, 0.001, 2, 0.005),
  ],
  run(input) {
    const depth = finite(column(input, 'depth'));
    const coh = finite(column(input, 'cohesion'));
    const phi = finite(column(input, 'friction'));
    const beta = Math.max(1, Number(input.params.beta ?? 30)) * Math.PI / 180;
    const gamma = Math.max(1, Number(input.params.gamma ?? 19));
    const H = Math.max(0.1, Number(input.params.H ?? 6));
    const fs = depth.map((_, i) => coh[i]! / (gamma * H * Math.sin(beta) * Math.cos(beta)) + Math.tan((phi[i] ?? 30) * Math.PI / 180) / Math.tan(beta));
    const cv = Math.max(1e-9, Number(input.params.cv ?? 0.05));
    const t = Math.max(0, Number(input.params.time ?? 100));
    const drain = Math.max(0.1, H / 2);
    const Tv = cv * t / (drain * drain);
    let sum = 0;
    for (let m = 0; m < 200; m += 1) {
      const odd = 2 * m + 1;
      sum += Math.exp(-odd * odd * Math.PI * Math.PI * Tv / 4) / (odd * odd);
    }
    const U = Math.max(0, Math.min(1, 1 - 8 / (Math.PI * Math.PI) * sum));
    const settlement = U * Math.max(0, Number(input.params.mv ?? 0.0005)) * Math.max(0, Number(input.params.stress ?? 60)) * H;
    const D = Math.max(0.01, Number(input.params.diameter ?? 0.3));
    const Q = Math.max(1e-9, Number(input.params.flow ?? 0.05));
    const v = 4 * Q / (Math.PI * D * D);
    const Re = v * D / 1e-6;
    const f = Re > 0 ? 0.3164 / Math.pow(Math.max(1, Re), 0.25) : 0;
    const headLoss = f * (Math.max(1, Number(input.params.length ?? 200)) / D) * (v * v / (2 * 9.80665));
    const uSeries = Array.from({ length: 40 }, (_, i) => {
      const tt = i / 39 * Math.max(10, t * 2);
      const tvv = cv * tt / (drain * drain);
      let s = 0;
      for (let m = 0; m < 60; m += 1) { const odd = 2 * m + 1; s += Math.exp(-odd * odd * Math.PI * Math.PI * tvv / 4) / (odd * odd); }
      return { x: tt, y: Math.max(0, Math.min(1, 1 - 8 / (Math.PI * Math.PI) * s)) };
    });
    return {
      metrics: [
        { key: 'fs_min', en: 'Minimum FS', zh: '最小安全系数', value: Math.min(...fs) },
        { key: 'consolidation', en: 'Consolidation U', zh: '固结度 U', value: U },
        { key: 'settlement', en: 'Settlement (m)', zh: '沉降量 (m)', value: settlement },
        { key: 'reynolds', en: 'Reynolds number', zh: '雷诺数', value: Re },
        { key: 'head_loss', en: 'Head loss (m)', zh: '水头损失 (m)', value: headLoss },
      ],
      series: [
        { key: 'fs', en: 'Factor of safety', zh: '安全系数', points: depth.map((d, i) => ({ x: d, y: fs[i] ?? 0 })), kind: 'line' },
        { key: 'consolidation', en: 'Consolidation', zh: '固结过程', points: uSeries, kind: 'line', color: '#5ee6d0' },
      ],
      csv: { baseName: 'eng-geotech', header: ['depth', 'cohesion', 'friction', 'fs'], rows: depth.map((d, i) => [d, coh[i] ?? '', phi[i] ?? '', fs[i] ?? '']) },
    };
  },
});

export const ENG_SPECS: ResearchSpec[] = [materialsLib, signalId, reliability, geotech];
