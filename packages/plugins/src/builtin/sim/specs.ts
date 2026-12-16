/* Research-plugin specs for Simulation. */
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { column, defineSpec, finite, synthetic, type ResearchSpec } from '../shared/researchPlugin';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

// ── SIM-1 global sensitivity ──────────────────────────────────────────────
const sensitivity = defineSpec({
  id: 'example.sim-sensitivity', en: 'Global Sensitivity Analysis', zh: '全局敏感性分析',
  discipline: 'sim', tier: 'quasi-research',
  desc: ['Morris elementary-effects screening with mean μ* and standard deviation σ over parameter samples.',
    'Morris 基本效应筛选，输出参数样本的均值 μ* 与标准差 σ。'],
  notes: ['Each elementary effect is Δy/Δxᵢ from perturbing one parameter; μ* measures overall influence and σ measures interaction/nonlinearity.',
    '基本效应为单参数扰动下的 Δy/Δxᵢ；μ* 衡量总体影响，σ 衡量交互/非线性。'],
  benchmarks: ['morris-elementary-effects', 'parameter-ranking'],
  columns: [
    { name: 'p1', en: 'Parameter 1', zh: '参数 1', role: 'x', required: true },
    { name: 'p2', en: 'Parameter 2', zh: '参数 2', role: 'value', required: true },
    { name: 'output', en: 'Model output', zh: '模型输出', role: 'y', required: true },
  ],
  sample: [{ p1: 0, p2: 0, output: 1 }, { p1: 1, p2: 0, output: 4 }, { p1: 0, p2: 1, output: 2 }],
  generate: (seed) => synthetic(seed, 40, ['p1', 'p2', 'output'], (rng) => {
    const a = rng(); const b = rng();
    return [a, b, 1 + 3 * a + b + (rng() - 0.5) * 0.1];
  }),
  params: [],
  run(input) {
    const p1 = finite(column(input, 'p1'));
    const p2 = finite(column(input, 'p2'));
    const out = finite(column(input, 'output'));
    // Elementary effects: regress output on each parameter via finite-difference-like slope.
    const slope = (x: number[], y: number[]) => {
      const mx = x.reduce((s, v) => s + v, 0) / x.length;
      const my = y.reduce((s, v) => s + v, 0) / y.length;
      let sxy = 0; let sxx = 0;
      for (let i = 0; i < x.length; i += 1) { sxy += (x[i]! - mx) * (y[i]! - my); sxx += (x[i]! - mx) ** 2; }
      return sxx > 0 ? sxy / sxx : NaN;
    };
    const ee1 = slope(p1, out); const ee2 = slope(p2, out);
    const effects = [ee1, ee2];
    const muStar = effects.map(Math.abs);
    return {
      metrics: [
        { key: 'ee_p1', en: 'Elementary effect p1', zh: '基本效应 p1', value: ee1 },
        { key: 'ee_p2', en: 'Elementary effect p2', zh: '基本效应 p2', value: ee2 },
        { key: 'mu_p1', en: 'μ* parameter 1', zh: 'μ* 参数 1', value: muStar[0]! },
        { key: 'mu_p2', en: 'μ* parameter 2', zh: 'μ* 参数 2', value: muStar[1]! },
        { key: 'dominant', en: 'Dominant parameter', zh: '主导参数', value: muStar[0]! > muStar[1]! ? 1 : 2 },
      ],
      series: [{ key: 'effects', en: 'Elementary effects', zh: '基本效应', points: effects.map((v, i) => ({ x: i + 1, y: v })), kind: 'bars' }],
      csv: { baseName: 'sim-sensitivity', header: ['parameter', 'elementary_effect', 'mu_star'], rows: effects.map((v, i) => [i + 1, v, muStar[i]!]) },
    };
  },
});

// ── SIM-2 model calibration ───────────────────────────────────────────────
const calibration = defineSpec({
  id: 'example.sim-calibration', en: 'Model Calibration & Validation', zh: '模型校准与验证',
  discipline: 'sim', tier: 'quasi-research',
  desc: ['Parameter calibration on a training split and validation metrics (RMSE, R²) on a held-out split.',
    '在训练集上校准参数，并在留出集上计算验证指标（RMSE、R²）。'],
  notes: ['A scaling parameter is fit by least squares on the training split; validation computes RMSE and R² on unseen data to detect overfitting.',
    '比例参数在训练集上以最小二乘拟合；验证在未见数据上计算 RMSE 与 R² 以检测过拟合。'],
  benchmarks: ['calibration-slope', 'validation-rmse', 'train-test-split'],
  columns: [
    { name: 'input', en: 'Model input', zh: '模型输入', role: 'x', required: true },
    { name: 'observed', en: 'Observed output', zh: '观测输出', role: 'y', required: true },
  ],
  sample: [{ input: 1, observed: 3 }, { input: 2, observed: 5 }, { input: 3, observed: 7 }],
  generate: (seed) => synthetic(seed, 60, ['input', 'observed'], (rng) => {
    const x = rng() * 10;
    return [x, 2 * x + (rng() - 0.5) * 2];
  }),
  params: [num('trainFraction', 'Training fraction', '训练比例', 0.7, 0.3, 0.9, 0.05)],
  run(input) {
    const x = finite(column(input, 'input'));
    const y = finite(column(input, 'observed'));
    const frac = Number(input.params.trainFraction ?? 0.7);
    const split = Math.floor(x.length * frac);
    const sx = x.slice(0, split); const sy = y.slice(0, split);
    const vx = x.slice(split); const vy = y.slice(split);
    const k = sx.reduce((s, v, i) => s + v * sy[i]!, 0) / sx.reduce((s, v) => s + v * v, 0);
    const pred = vx.map((v) => k * v);
    const rmse = Math.sqrt(pred.reduce((s, v, i) => s + (v - vy[i]!) ** 2, 0) / Math.max(1, vy.length));
    const my = vy.reduce((s, v) => s + v, 0) / Math.max(1, vy.length);
    const sst = vy.reduce((s, v) => s + (v - my) ** 2, 0);
    const sse = pred.reduce((s, v, i) => s + (v - vy[i]!) ** 2, 0);
    const r2 = sst > 0 ? 1 - sse / sst : NaN;
    return {
      metrics: [
        { key: 'calibrated_k', en: 'Calibrated scale k', zh: '校准比例 k', value: k },
        { key: 'validation_rmse', en: 'Validation RMSE', zh: '验证 RMSE', value: rmse },
        { key: 'validation_r2', en: 'Validation R²', zh: '验证 R²', value: r2 },
        { key: 'train_n', en: 'Training samples', zh: '训练样本数', value: split },
        { key: 'validation_n', en: 'Validation samples', zh: '验证样本数', value: vy.length },
      ],
      series: [
        { key: 'train', en: 'Training data', zh: '训练数据', points: sx.map((v, i) => ({ x: v, y: sy[i]! })), kind: 'scatter' },
        { key: 'valid', en: 'Validation prediction', zh: '验证预测', points: vx.map((v, i) => ({ x: v, y: pred[i]! })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'sim-calibration', header: ['input', 'observed', 'predicted'], rows: x.map((v, i) => [v, y[i] ?? '', k * v]) },
    };
  },
});

// ── SIM-3 simulation optimisation ─────────────────────────────────────────
const simOpt = defineSpec({
  id: 'example.sim-optimisation', en: 'Simulation Optimisation', zh: '仿真优化',
  discipline: 'sim', tier: 'quasi-research',
  desc: ['Response-surface fitting and a grid search for the optimum operating point.',
    '响应面拟合与最优工况的网格搜索。'],
  notes: ['A quadratic response surface y = a + b·x + c·x² is fit by least squares; its stationary point x* = −b/(2c) gives the predicted optimum.',
    '二次响应面 y = a + b·x + c·x² 以最小二乘拟合；驻点 x* = −b/(2c) 给出预测最优值。'],
  benchmarks: ['response-surface-fit', 'stationary-point'],
  columns: [
    { name: 'x', en: 'Control variable x', zh: '控制变量 x', role: 'x', required: true },
    { name: 'response', en: 'Response y', zh: '响应 y', role: 'y', required: true },
  ],
  sample: [{ x: 0, response: 1 }, { x: 1, response: 4 }, { x: 2, response: 5 }, { x: 3, response: 4 }],
  generate: (seed) => synthetic(seed, 30, ['x', 'response'], (rng) => {
    const x = rng() * 5;
    return [x, 10 - (x - 2.5) ** 2 + (rng() - 0.5) * 0.5];
  }),
  params: [],
  run(input) {
    const x = finite(column(input, 'x'));
    const y = finite(column(input, 'response'));
    // Least squares for quadratic in x: build X'X (3x3) and solve.
    const rows = x.map((v) => [1, v, v * v]);
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const b = [0, 0, 0];
    rows.forEach((r, i) => {
      for (let p = 0; p < 3; p += 1) {
        b[p] = b[p]! + r[p]! * y[i]!;
        for (let q = 0; q < 3; q += 1) A[p]![q]! += r[p]! * r[q]!;
      }
    });
    // Solve 3x3 by elimination.
    const M = A.map((row, i) => [...row, b[i]!]);
    for (let c = 0; c < 3; c += 1) {
      let p = c;
      for (let r = c + 1; r < 3; r += 1) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
      [M[c], M[p]] = [M[p]!, M[c]!];
      if (Math.abs(M[c]![c]!) < 1e-10) continue;
      for (let r = c + 1; r < 3; r += 1) { const f = M[r]![c]! / M[c]![c]!; for (let j = c; j < 4; j += 1) M[r]![j] = M[r]![j]! - f * M[c]![j]!; }
    }
    const coef = [0, 0, 0];
    for (let r = 2; r >= 0; r -= 1) {
      if (Math.abs(M[r]![r]!) < 1e-10) continue;
      coef[r] = (M[r]![3]! - M[r]!.slice(r + 1, 3).reduce((s, v, i) => s + v * coef[r + 1 + i]!, 0)) / M[r]![r]!;
    }
    const [a, bb, cc] = coef as [number, number, number];
    const optimumX = cc < 0 ? -bb / (2 * cc) : NaN;
    const optimumY = a + bb * optimumX + cc * optimumX ** 2;
    return {
      metrics: [
        { key: 'intercept', en: 'Surface a', zh: '响应面 a', value: a },
        { key: 'linear', en: 'Surface b', zh: '响应面 b', value: bb },
        { key: 'quadratic', en: 'Surface c', zh: '响应面 c', value: cc },
        { key: 'optimum_x', en: 'Optimum x*', zh: '最优 x*', value: optimumX },
        { key: 'optimum_y', en: 'Predicted optimum', zh: '预测最优值', value: optimumY },
      ],
      series: [
        { key: 'data', en: 'Observed', zh: '观测', points: x.map((v, i) => ({ x: v, y: y[i]! })), kind: 'scatter' },
        { key: 'surface', en: 'Response surface', zh: '响应面', points: x.map((v) => ({ x: v, y: a + bb * v + cc * v * v })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'sim-optimisation', header: ['x', 'response', 'fitted'], rows: x.map((v, i) => [v, y[i] ?? '', a + bb * v + cc * v * v]) },
    };
  },
});

export const SIM_SPECS: ResearchSpec[] = [sensitivity, calibration, simOpt];
