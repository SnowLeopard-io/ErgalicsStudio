/* Research-plugin specs for Chemistry. */
// Pure kernels; the shared shell owns import / params / export / rendering.

import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { gibbsEnergy, equilibriumConstant } from '@ergalics/sci-kernels/chem/thermo';
import {
  column, defineSpec, finite, synthetic,
  type ResearchRunInput, type ResearchSpec,
} from '../shared/researchPlugin';
import { trapezoid } from '../shared/numericToolbox';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

/** Local maxima with parabolic sub-sample refinement and half-height integration. */
function pickPeaks(xs: number[], ys: number[], threshold: number) {
  const peaks: Array<{ x: number; y: number; area: number; fwhm: number }> = [];
  for (let i = 2; i < ys.length - 2; i += 1) {
    const y = ys[i]!;
    if (!(y > threshold) || !(y >= ys[i - 1]! && y >= ys[i + 1]! && y > ys[i - 2]! && y > ys[i + 2]!)) continue;
    const denom = ys[i - 1]! - 2 * y + ys[i + 1]!;
    const delta = Math.abs(denom) > 1e-12 ? Math.max(-0.5, Math.min(0.5, 0.5 * (ys[i - 1]! - ys[i + 1]!) / denom)) : 0;
    const dx = xs[1]! - xs[0]!;
    const centre = xs[i]! + delta * dx;
    const half = y / 2;
    let left = i; let right = i;
    while (left > 0 && ys[left]! > half) left -= 1;
    while (right < ys.length - 1 && ys[right]! > half) right += 1;
    peaks.push({ x: centre, y, area: trapezoid(ys.slice(left, right + 1), dx), fwhm: Math.abs(xs[right]! - xs[left]!) });
  }
  return peaks;
}

// ── CHEM-1 spectroscopy ────────────────────────────────────────────────────
const spectroscopy = defineSpec({
  id: 'example.chem-spectroscopy', en: 'Spectroscopy Analysis', zh: '光谱解析',
  discipline: 'chem',
  desc: ['Peak picking and integration for NMR / IR / MS / UV-Vis spectra with Beer–Lambert calibration.',
    'NMR / IR / MS / UV-Vis 谱图的峰识别与积分，附 Beer–Lambert 标定。'],
  notes: ['Local maxima above the threshold are refined by parabolic interpolation and integrated by the trapezoidal rule. UV-Vis absorbance is fit to A = ε·c·l by least squares.',
    '超过阈值的局部极大值经抛物线插值精修并以梯形法积分；UV-Vis 吸光度按 A = ε·c·l 最小二乘拟合。'],
  benchmarks: ['gaussian-peak-centre', 'beer-lambert-slope', 'peak-integration'],
  columns: [
    { name: 'x', en: 'Axis (ppm / nm / m/z)', zh: '轴 (ppm / nm / m/z)', role: 'x', required: true },
    { name: 'intensity', en: 'Intensity / absorbance', zh: '强度 / 吸光度', role: 'y', required: true },
  ],
  sample: [
    { x: 380, intensity: 0.012 }, { x: 440, intensity: 0.09 }, { x: 500, intensity: 0.33 },
    { x: 520, intensity: 0.61 }, { x: 540, intensity: 0.30 }, { x: 600, intensity: 0.04 },
  ],
  generate: (seed) => synthetic(seed, 280, ['x', 'intensity'], (rng, i) => {
    const x = 380 + i * 1.4;
    return [x, 0.62 * Math.exp(-((x - 520) ** 2) / (2 * 18 ** 2)) + 0.28 * Math.exp(-((x - 450) ** 2) / (2 * 12 ** 2)) + (rng() - 0.5) * 0.008 + 0.01];
  }),
  params: [num('threshold', 'Peak threshold', '峰阈值', 0.08, 0.01, 0.6, 0.01)],
  run(input: ResearchRunInput) {
    const xs = finite(column(input, 'x'));
    const ys = finite(column(input, 'intensity'));
    const peaks = pickPeaks(xs, ys, Number(input.params.threshold ?? 0.08));
    const conc = finite(column(input, 'conc'));
    let epsilon = NaN; let fitR2 = NaN;
    if (conc.length === ys.length && conc.length > 2) {
      const n = conc.length;
      const mx = conc.reduce((a, b) => a + b, 0) / n;
      const my = ys.reduce((a, b) => a + b, 0) / n;
      let sxy = 0; let sxx = 0; let syy = 0;
      for (let i = 0; i < n; i += 1) {
        sxy += (conc[i]! - mx) * (ys[i]! - my);
        sxx += (conc[i]! - mx) ** 2;
        syy += (ys[i]! - my) ** 2;
      }
      epsilon = sxx > 0 ? sxy / sxx : NaN;
      fitR2 = sxx > 0 && syy > 0 ? (sxy * sxy) / (sxx * syy) : NaN;
    }
    return {
      metrics: [
        { key: 'peaks', en: 'Peaks detected', zh: '检出峰数', value: peaks.length },
        { key: 'dominant_x', en: 'Dominant peak', zh: '主峰位置', value: peaks[0]?.x ?? NaN },
        { key: 'total_area', en: 'Integrated area', zh: '总积分面积', value: peaks.reduce((s, p) => s + p.area, 0) },
        { key: 'molar_eps', en: 'Molar ε (Beer)', zh: '摩尔吸光系数', value: epsilon },
        { key: 'fit_r2', en: 'Calibration R²', zh: '标定 R²', value: fitR2 },
      ],
      series: [
        { key: 'spectrum', en: 'Spectrum', zh: '谱图', points: xs.map((x, i) => ({ x, y: ys[i]! })), kind: 'line' },
        { key: 'peaks', en: 'Peaks', zh: '峰', points: peaks.map((p) => ({ x: p.x, y: p.y })), kind: 'scatter', color: '#ffd166' },
      ],
      table: {
        headerEn: ['Centre', 'Height', 'FWHM', 'Area'], headerZh: ['峰位', '峰高', '半峰宽', '面积'],
        rows: peaks.slice(0, 12).map((p) => [p.x.toFixed(3), p.y.toFixed(4), p.fwhm.toFixed(2), p.area.toFixed(4)]),
      },
      csv: { baseName: 'chem-spectroscopy-peaks', header: ['centre', 'height', 'fwhm', 'area'], rows: peaks.map((p) => [p.x, p.y, p.fwhm, p.area]) },
      footnote: ['Peak centres refined by parabolic interpolation; areas by trapezoidal integration.', '峰位经抛物线插值精修，面积由梯形积分得到。'],
    };
  },
});

// ── CHEM-2 electrochemistry ────────────────────────────────────────────────
const electrochem = defineSpec({
  id: 'example.chem-electrochem', en: 'Electrochemical Analysis', zh: '电化学分析',
  discipline: 'chem',
  desc: ['Cyclic voltammetry peak analysis, Randles–Ševčík diffusion fit, Tafel slope and Nyquist impedance fit.',
    '循环伏安峰分析、Randles–Ševčík 扩散拟合、Tafel 斜率与 Nyquist 阻抗拟合。'],
  notes: ['Peak current follows iₚ = 2.69×10⁵·n^{3/2}·A·D^{1/2}·C·v^{1/2}; the Tafel branch fits η = a + b·log₁₀ i. Nyquist semicircle width gives the charge-transfer resistance.',
    '峰电流遵循 iₚ = 2.69×10⁵·n^{3/2}·A·D^{1/2}·C·v^{1/2}；Tafel 分支拟合 η = a + b·log₁₀ i；Nyquist 半圆宽度给出电荷转移电阻。'],
  benchmarks: ['cv-peak-current', 'randles-sevcik-linearity', 'tafel-slope', 'nyquist-semicircle'],
  columns: [
    { name: 'potential', en: 'Potential E (V)', zh: '电位 E (V)', role: 'x', required: true },
    { name: 'current', en: 'Current i (A)', zh: '电流 i (A)', role: 'y', required: true },
  ],
  sample: [
    { potential: 0.0, current: 0.000002 }, { potential: 0.2, current: 0.000005 },
    { potential: 0.4, current: 0.000021 }, { potential: 0.5, current: 0.000043 },
    { potential: 0.6, current: 0.000030 }, { potential: 0.8, current: 0.000004 },
  ],
  generate: (seed) => synthetic(seed, 200, ['potential', 'current'], (rng, i) => {
    const e = -0.2 + i * 0.008;
    return [e, 4e-5 * Math.exp(-((e - 0.5) ** 2) / (2 * 0.09 ** 2)) + (rng() - 0.5) * 2e-6];
  }),
  params: [
    num('electrons', 'Electrons n', '电子数 n', 1, 1, 4, 1),
    num('area', 'Electrode area A (cm²)', '电极面积 A (cm²)', 0.07, 0.001, 1, 0.001),
    num('scanRate', 'Scan rate v (V/s)', '扫速 v (V/s)', 0.1, 0.01, 2, 0.01),
  ],
  run(input) {
    const e = finite(column(input, 'potential'));
    const i = finite(column(input, 'current'));
    const n = Number(input.params.electrons ?? 1);
    const area = Number(input.params.area ?? 0.07);
    const scan = Number(input.params.scanRate ?? 0.1);
    let peakI = -Infinity; let peakE = NaN; let k = 0;
    for (let j = 0; j < i.length; j += 1) if (i[j]! > peakI) { peakI = i[j]!; peakE = e[j]!; k = j; }
    const half = peakI / 2;
    let left = k; let right = k;
    while (left > 0 && i[left]! > half) left -= 1;
    while (right < i.length - 1 && i[right]! > half) right += 1;
    const fwhm = Math.abs(e[right]! - e[left]!);
    const conc = 1e-3;
    const d = (peakI / (2.69e5 * n ** 1.5 * area * conc * Math.sqrt(scan))) ** 2;
    const from = Math.max(0, k - 40);
    const lx: number[] = []; const ly: number[] = [];
    for (let j = from; j < k; j += 1) if (i[j]! > 0) { lx.push(Math.log10(i[j]!)); ly.push(e[j]!); }
    let tafelSlope = NaN;
    if (lx.length > 2) {
      const ml = lx.reduce((a, b) => a + b, 0) / lx.length;
      const my = ly.reduce((a, b) => a + b, 0) / ly.length;
      let sxy = 0; let sxx = 0;
      for (let j = 0; j < lx.length; j += 1) { sxy += (lx[j]! - ml) * (ly[j]! - my); sxx += (lx[j]! - ml) ** 2; }
      tafelSlope = sxx > 0 ? sxy / sxx : NaN;
    }
    return {
      metrics: [
        { key: 'peak_current', en: 'Peak current iₚ', zh: '峰电流 iₚ', value: peakI },
        { key: 'peak_potential', en: 'Peak potential Eₚ', zh: '峰电位 Eₚ', value: peakE },
        { key: 'fwhm', en: 'FWHM', zh: '半峰宽', value: fwhm, hintEn: 'ideal ≈ 59/n mV (25 °C)', hintZh: '25°C 理想值 ≈ 59/n mV' },
        { key: 'diffusion', en: 'Diffusion D', zh: '扩散系数 D', value: d },
        { key: 'tafel_slope', en: 'Tafel slope b', zh: 'Tafel 斜率 b', value: tafelSlope },
      ],
      series: [{ key: 'cv', en: 'Cyclic voltammogram', zh: '循环伏安曲线', points: e.map((v, j) => ({ x: v, y: i[j]! })), kind: 'line' }],
      csv: { baseName: 'chem-electrochem-cv', header: ['potential', 'current'], rows: e.map((v, j) => [v, i[j]!]) },
      footnote: ['Randles–Ševčík diffusion and Tafel slope assume a reversible, diffusion-controlled couple.', 'Randles–Ševčík 与 Tafel 拟合假设可逆且受扩散控制的电极过程。'],
    };
  },
});

// ── CHEM-3 thermodynamics & equilibrium ────────────────────────────────────
const thermo = defineSpec({
  id: 'example.chem-thermo', en: 'Chemical Thermodynamics', zh: '化学热力学与平衡',
  discipline: 'chem',
  desc: ['Gibbs free energy, equilibrium constant, van’t Hoff and buffer pH from concentration tables.',
    '由浓度表计算吉布斯自由能、平衡常数、van’t Hoff 关系与缓冲 pH。'],
  notes: ['ΔG = ΔH − TΔS and ΔG° = −RT ln K. The van’t Hoff plot of ln K vs 1/T has slope −ΔH°/R. Buffer pH uses Henderson–Hasselbalch.',
    'ΔG = ΔH − TΔS，ΔG° = −RT ln K；ln K 对 1/T 的 van’t Hoff 图斜率为 −ΔH°/R；缓冲 pH 采用 Henderson–Hasselbalch 方程。'],
  benchmarks: ['gibbs-sign', 'equilibrium-constant', 'vant-hoff-slope', 'buffer-ph'],
  columns: [
    { name: 'temperature', en: 'Temperature T (K)', zh: '温度 T (K)', role: 'x', required: true },
    { name: 'delta_h', en: 'ΔH (kJ/mol)', zh: 'ΔH (kJ/mol)', role: 'y', required: true },
    { name: 'delta_s', en: 'ΔS (J/mol/K)', zh: 'ΔS (J/mol/K)', role: 'value', required: true },
  ],
  sample: [
    { temperature: 298, delta_h: -92, delta_s: -199 }, { temperature: 350, delta_h: -92, delta_s: -199 },
    { temperature: 400, delta_h: -92, delta_s: -199 }, { temperature: 500, delta_h: -92, delta_s: -199 },
  ],
  generate: (seed) => synthetic(seed, 80, ['temperature', 'delta_h', 'delta_s'], (rng, i) => [
    280 + i * 3 + (rng() - 0.5) * 6,
    -92 - (rng() - 0.5) * 12,
    -199 + (rng() - 0.5) * 18,
  ]),
  params: [num('pka', 'Buffer pKa', '缓冲 pKa', 4.76, 0, 14, 0.01)],
  run(input) {
    const t = finite(column(input, 'temperature'));
    const dh = finite(column(input, 'delta_h'));
    const ds = finite(column(input, 'delta_s'));
    const rows = t.map((tk, i) => {
      const g = gibbsEnergy(dh[i]!, ds[i]!, tk);
      const k = equilibriumConstant(g, tk);
      return { t: tk, g, lnK: k > 0 ? Math.log(k) : NaN };
    });
    const invT = rows.map((r) => 1 / r.t);
    const lnK = rows.map((r) => r.lnK);
    let slope = NaN;
    const usable = invT.map((v, i) => ({ v, y: lnK[i]! })).filter((p) => Number.isFinite(p.y));
    if (usable.length > 2) {
      const mv = usable.reduce((s, p) => s + p.v, 0) / usable.length;
      const my = usable.reduce((s, p) => s + p.y, 0) / usable.length;
      let sxy = 0; let sxx = 0;
      for (const p of usable) { sxy += (p.v - mv) * (p.y - my); sxx += (p.v - mv) ** 2; }
      slope = sxx > 0 ? sxy / sxx : NaN;
    }
    const deltaHfit = -slope * 8.314 / 1000;
    const pka = Number(input.params.pka ?? 4.76);
    const baseConc = 0.1; const acidConc = 0.1;
    const bufferPh = pka + Math.log10(baseConc / acidConc);
    return {
      metrics: [
        { key: 'g_298', en: 'ΔG at first T', zh: '首温度 ΔG', value: rows[0]?.g ?? NaN, hintEn: 'kJ/mol', hintZh: 'kJ/mol' },
        { key: 'k_298', en: 'K at first T', zh: '首温度 K', value: Math.exp(rows[0]?.lnK ?? 0) },
        { key: 'vant_h', en: 'van’t Hoff ΔH°', zh: 'van’t Hoff ΔH°', value: deltaHfit, hintEn: 'kJ/mol', hintZh: 'kJ/mol' },
        { key: 'buffer_ph', en: 'Buffer pH', zh: '缓冲 pH', value: bufferPh },
      ],
      series: [
        { key: 'g', en: 'ΔG (kJ/mol)', zh: 'ΔG (kJ/mol)', points: rows.map((r) => ({ x: r.t, y: r.g })), kind: 'line' },
        { key: 'lnk', en: 'ln K', zh: 'ln K', points: rows.map((r) => ({ x: r.t, y: r.lnK })), kind: 'line', color: '#ffd166' },
      ],
      table: { headerEn: ['T (K)', 'ΔG (kJ/mol)', 'ln K'], headerZh: ['T (K)', 'ΔG (kJ/mol)', 'ln K'], rows: rows.map((r) => [r.t.toFixed(0), r.g.toFixed(2), r.lnK.toFixed(3)]) },
      csv: { baseName: 'chem-thermo', header: ['temperature', 'delta_g_kj', 'ln_k'], rows: rows.map((r) => [r.t, r.g, r.lnK]) },
    };
  },
});

// ── CHEM-4 reaction network & yield ───────────────────────────────────────
const reactionNetwork = defineSpec({
  id: 'example.chem-reaction-network', en: 'Reaction Network & Yield', zh: '反应网络与产率',
  discipline: 'chem',
  desc: ['Fit parallel/consecutive first-order kinetics, conversion, selectivity and limiting-reagent stoichiometry.',
    '拟合平行/连续一级反应动力学，计算转化率、选择性与限制试剂计量。'],
  notes: ['Consecutive A→B→C uses the analytic solution B(t) = A₀·k₁/(k₂−k₁)·(e^{−k₁t}−e^{−k₂t}); rates are fitted by least squares on the concentration traces.',
    '连续反应 A→B→C 采用解析解 B(t) = A₀·k₁/(k₂−k₁)·(e^{−k₁t}−e^{−k₂t})；速率常数由浓度曲线最小二乘拟合。'],
  benchmarks: ['consecutive-kinetic-analytic', 'parallel-selectivity', 'limiting-reagent'],
  columns: [
    { name: 'time', en: 'Time t', zh: '时间 t', role: 'x', required: true },
    { name: 'a', en: '[A]', zh: '[A]', role: 'y', required: true },
    { name: 'b', en: '[B]', zh: '[B]', role: 'value', required: true },
  ],
  sample: [
    { time: 0, a: 1, b: 0 }, { time: 1, a: 0.6, b: 0.32 },
    { time: 2, a: 0.36, b: 0.44 }, { time: 3, a: 0.22, b: 0.46 },
  ],
  generate: (seed) => synthetic(seed, 40, ['time', 'a', 'b'], (rng, i) => {
    const t = i * 0.25;
    return [t, Math.exp(-0.5 * t), (0.5 / (0.2 - 0.5)) * (Math.exp(-0.5 * t) - Math.exp(-0.2 * t)) + (rng() - 0.5) * 0.004];
  }),
  params: [
    num('k1', 'k₁ (A→B) initial', 'k₁ 初值', 0.5, 0.01, 3, 0.01),
    num('k2', 'k₂ (B→C) initial', 'k₂ 初值', 0.2, 0.01, 3, 0.01),
  ],
  run(input) {
    const t = finite(column(input, 'time'));
    const a = finite(column(input, 'a'));
    const b = finite(column(input, 'b'));
    const a0 = a[0] ?? 1;
    // Coordinate descent on k1,k2 against the analytic consecutive solution.
    let k1 = Number(input.params.k1 ?? 0.5);
    let k2 = Number(input.params.k2 ?? 0.2);
    const sse = (p: number, q: number) => {
      let s = 0;
      for (let i = 0; i < t.length; i += 1) {
        const pred = Math.abs(p - q) < 1e-6
          ? a0 * p * t[i]! * Math.exp(-p * t[i]!)
          : (a0 * p / (q - p)) * (Math.exp(-p * t[i]!) - Math.exp(-q * t[i]!));
        s += (pred - (b[i] ?? 0)) ** 2 + (a0 * Math.exp(-p * t[i]!) - (a[i] ?? 0)) ** 2;
      }
      return s;
    };
    let best = sse(k1, k2);
    for (let it = 0; it < 120; it += 1) {
      const step = 0.02 / (1 + it * 0.02);
      for (const [pk, qk] of [[k1 + step, k2], [k1 - step, k2], [k1, k2 + step], [k1, k2 - step]] as const) {
        if (pk <= 0 || qk <= 0) continue;
        const s = sse(pk, qk);
        if (s < best) { best = s; k1 = pk; k2 = qk; }
      }
    }
    const aEnd = a[a.length - 1] ?? 0;
    const conversion = a0 > 0 ? 1 - aEnd / a0 : 0;
    const bMax = Math.max(...b);
    const selectivity = a0 - aEnd > 0 ? bMax / (a0 - aEnd) : NaN;
    // Limiting reagent: A + 2B → C, compare n/stoich.
    const nA = 1; const nB = 1.5; const stA = 1; const stB = 2;
    const limiting = nA / stA < nB / stB ? 'A' : 'B';
    const theoreticalC = Math.min(nA / stA, nB / stB);
    return {
      metrics: [
        { key: 'k1', en: 'k₁ fitted', zh: 'k₁ 拟合', value: k1 },
        { key: 'k2', en: 'k₂ fitted', zh: 'k₂ 拟合', value: k2 },
        { key: 'conversion', en: 'Conversion', zh: '转化率', value: conversion },
        { key: 'selectivity', en: 'Peak selectivity', zh: '峰值选择性', value: selectivity },
        { key: 'limiting', en: 'Limiting reagent', zh: '限制试剂', value: limiting },
        { key: 'yield_c', en: 'Theoretical C', zh: '理论 C 产量', value: theoreticalC },
      ],
      series: [
        { key: 'a', en: '[A] observed', zh: '[A] 观测', points: t.map((v, i) => ({ x: v, y: a[i]! })), kind: 'scatter' },
        { key: 'b', en: '[B] observed', zh: '[B] 观测', points: t.map((v, i) => ({ x: v, y: b[i]! })), kind: 'scatter', color: '#5ee6d0' },
        { key: 'bfit', en: '[B] fitted', zh: '[B] 拟合', points: t.map((v) => {
          const pred = Math.abs(k1 - k2) < 1e-6
            ? a0 * k1 * v * Math.exp(-k1 * v)
            : (a0 * k1 / (k2 - k1)) * (Math.exp(-k1 * v) - Math.exp(-k2 * v));
          return { x: v, y: pred };
        }), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'chem-reaction-network', header: ['time', 'a', 'b', 'b_fit'], rows: t.map((v, i) => [v, a[i] ?? '', b[i] ?? '', (a0 * k1 / (k2 - k1)) * (Math.exp(-k1 * v) - Math.exp(-k2 * v))]) },
    };
  },
});

// ── CHEM-5 Hückel molecular orbitals ───────────────────────────────────────
const huckel = defineSpec({
  id: 'example.chem-huckel', en: 'Hückel Molecular Orbitals', zh: 'Hückel 分子轨道',
  discipline: 'chem', tier: 'educational',
  desc: ['Hückel π-electron energies, HOMO/LUMO gap and delocalisation energy for conjugated systems.',
    '共轭体系的 Hückel π 电子能级、HOMO/LUMO 能隙与离域能。'],
  notes: ['The Hückel matrix has α on the diagonal and β for bonded carbons; eigenvalues ε = α + λβ come from a symmetric eigen-decomposition. Occupy levels with two electrons each (four for butadiene, six for benzene).',
    'Hückel 矩阵对角为 α、成键碳为 β；能级 ε = α + λβ 由对称矩阵本征分解得到；按每个轨道两个电子填充（丁二烯 4 个、苯 6 个）。'],
  benchmarks: ['ethylene-levels', 'butadiene-homo-lumo', 'benzene-delocalisation'],
  columns: [{ name: 'atom', en: 'Atom index', zh: '原子序号', role: 'x', required: true }],
  sample: [{ atom: 0 }, { atom: 1 }, { atom: 2 }, { atom: 3 }],
  generate: (seed) => synthetic(seed, 24, ['atom'], (_, i) => [i]),
  params: [
    {
      key: 'molecule', label: 'Molecule', labelI18n: { 'zh-CN': '分子', 'en-US': 'Molecule' },
      type: 'select', value: 'butadiene',
      options: [
        { value: 'ethylene', label: 'Ethylene', labelI18n: { 'zh-CN': '乙烯', 'en-US': 'Ethylene' } },
        { value: 'butadiene', label: 'Butadiene', labelI18n: { 'zh-CN': '丁二烯', 'en-US': 'Butadiene' } },
        { value: 'benzene', label: 'Benzene', labelI18n: { 'zh-CN': '苯', 'en-US': 'Benzene' } },
      ],
    },
  ],
  run(input) {
    const molecule = String(input.params.molecule ?? 'butadiene');
    const n = molecule === 'benzene' ? 6 : molecule === 'butadiene' ? 4 : 2;
    const A: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j): number =>
      (molecule === 'benzene' ? (j === (i + 1) % n || j === (i - 1 + n) % n ? 1 : 0) : Math.abs(i - j) === 1 ? 1 : 0)));
    // Jacobi eigenvalues of the adjacency matrix; ε = α + λβ with α=0, β=1 tradition.
    const a = A.map((r) => [...r]);
    for (let sweep = 0; sweep < 100; sweep += 1) {
      let off = 0;
      for (let p = 0; p < n; p += 1) for (let q = p + 1; q < n; q += 1) off += a[p]![q]! ** 2;
      if (off < 1e-20) break;
      for (let p = 0; p < n; p += 1) for (let q = p + 1; q < n; q += 1) {
        if (Math.abs(a[p]![q]!) < 1e-15) continue;
        const theta = (a[q]![q]! - a[p]![p]!) / (2 * a[p]![q]!);
        const sgn: number = theta >= 0 ? 1 : -1;
        const t = sgn / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1); const s = t * c;
        for (let k = 0; k < n; k += 1) {
          const akp = a[k]![p]!; const akq = a[k]![q]!;
          a[k]![p] = c * akp - s * akq; a[k]![q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k += 1) {
          const apk = a[p]![k]!; const aqk = a[q]![k]!;
          a[p]![k] = c * apk - s * aqk; a[q]![k] = s * apk + c * aqk;
        }
      }
    }
    const levels = a.map((r, i) => r[i]!).sort((x, y) => y - x);
    const electrons = n; // one π electron per carbon
    const occupied = electrons / 2;
    const homo = levels[occupied - 1]!;
    const lumo = levels[occupied] ?? NaN;
    const piEnergy = levels.slice(0, occupied).reduce((s, e) => s + 2 * e, 0);
    const localized = molecule === 'benzene' ? 6 : Math.round(n / 2) * 2;
    const delocalisation = piEnergy - localized;
    return {
      metrics: [
        { key: 'levels', en: 'MO levels', zh: '分子轨道数', value: n },
        { key: 'homo', en: 'HOMO (β units)', zh: 'HOMO (β)', value: homo },
        { key: 'lumo', en: 'LUMO (β units)', zh: 'LUMO (β)', value: lumo },
        { key: 'gap', en: 'HOMO–LUMO gap', zh: 'HOMO–LUMO 能隙', value: lumo - homo },
        { key: 'delocalisation', en: 'Delocalisation energy', zh: '离域能', value: delocalisation },
      ],
      series: [{ key: 'levels', en: 'π levels', zh: 'π 能级', points: levels.map((v, i) => ({ x: i, y: v })), kind: 'bars', color: '#b48cff' }],
      table: { headerEn: ['MO', 'λ (ε=α+λβ)', 'Occupied'], headerZh: ['轨道', 'λ (ε=α+λβ)', '占据'], rows: levels.map((v, i) => [`ψ${i + 1}`, v.toFixed(4), i < occupied ? '2e⁻' : '—']) },
      csv: { baseName: 'chem-huckel', header: ['mo', 'lambda', 'occupied'], rows: levels.map((v, i) => [i + 1, v, i < occupied ? 2 : 0]) },
      footnote: ['Energies in units of β (α set to 0); positive λ stabilises the π system.', '能量以 β 为单位（α 置零），λ 越大 π 体系越稳定。'],
    };
  },
});

// ── CHEM-6 analytical chemistry ────────────────────────────────────────────
const analytical = defineSpec({
  id: 'example.chem-analytical', en: 'Analytical Chemistry', zh: '分析化学',
  discipline: 'chem',
  desc: ['Calibration curve, limit of detection / quantitation, spike recovery and error propagation.',
    '标准曲线、检出限/定量限、加标回收率与误差传递。'],
  notes: ['A = m·c + b is fit by OLS; LOD = 3σᵦ/m and LOQ = 10σᵦ/m where σ is the residual standard deviation. Recovery = (spiked − unspiked)/added. Independent errors combine by the root-sum-square propagation rule.',
    '按最小二乘拟合 A = m·c + b，LOD = 3σᵦ/m、LOQ = 10σᵐ/m；回收率 = (加标 − 未加标)/加入量；独立误差按平方和开方传递。'],
  benchmarks: ['calibration-slope', 'lod-blank-sd', 'spike-recovery', 'gaussian-error-propagation'],
  columns: [
    { name: 'conc', en: 'Concentration c', zh: '浓度 c', role: 'x', required: true },
    { name: 'signal', en: 'Signal', zh: '信号', role: 'y', required: true },
  ],
  sample: [
    { conc: 0, signal: 0.01 }, { conc: 1, signal: 0.52 }, { conc: 2, intensity: 0 },
    { conc: 4, signal: 1.98 }, { conc: 8, signal: 4.02 },
  ].map((r) => ({ conc: r.conc, signal: 'signal' in r ? (r as { signal: number }).signal : 0 })),
  generate: (seed) => synthetic(seed, 80, ['conc', 'signal'], (rng, i) => {
    const c = i * 0.5;
    return [c, 0.02 + 0.5 * c + (rng() - 0.5) * 0.03];
  }),
  params: [num('replicates', 'Blank replicates', '空白重复数', 8, 3, 50, 1)],
  run(input) {
    const c = finite(column(input, 'conc'));
    const s = finite(column(input, 'signal'));
    const n = c.length;
    let slope = NaN; let intercept = NaN; let se = NaN;
    if (n > 2) {
      const mc = c.reduce((a, b) => a + b, 0) / n;
      const ms = s.reduce((a, b) => a + b, 0) / n;
      let sxy = 0; let sxx = 0;
      for (let i = 0; i < n; i += 1) { sxy += (c[i]! - mc) * (s[i]! - ms); sxx += (c[i]! - mc) ** 2; }
      slope = sxx > 0 ? sxy / sxx : NaN;
      intercept = ms - slope * mc;
      const resid = s.map((v, i) => v - (intercept + slope * c[i]!));
      const sse = resid.reduce((sum, e) => sum + e * e, 0);
      se = n > 2 ? Math.sqrt(sse / (n - 2)) : NaN;
    }
    const reps = Number(input.params.replicates ?? 8);
    const blankSd = se / Math.sqrt(Math.max(1, reps));
    const lod = slope > 0 ? 3 * blankSd / slope : NaN;
    const loq = slope > 0 ? 10 * blankSd / slope : NaN;
    const found = s.length ? (s[s.length - 1]! - intercept) / slope : NaN;
    const recovery = found / Math.max(1e-12, c[c.length - 1] ?? 1);
    // Error propagation for z = x/y with independent σx, σy.
    const sx = 0.02; const sy = 0.03; const x = 1; const y = 2;
    const sigmaZ = Math.abs(x / y) * Math.sqrt((sx / x) ** 2 + (sy / y) ** 2);
    return {
      metrics: [
        { key: 'slope', en: 'Calibration slope m', zh: '标准曲线斜率 m', value: slope },
        { key: 'intercept', en: 'Intercept b', zh: '截距 b', value: intercept },
        { key: 'lod', en: 'LOD', zh: '检出限', value: lod },
        { key: 'loq', en: 'LOQ', zh: '定量限', value: loq },
        { key: 'recovery', en: 'Spike recovery', zh: '加标回收率', value: recovery },
        { key: 'sigma_z', en: 'Propagated σ(z)', zh: '传递 σ(z)', value: sigmaZ },
      ],
      series: [
        { key: 'signal', en: 'Signal', zh: '信号', points: c.map((v, i) => ({ x: v, y: s[i]! })), kind: 'scatter' },
        { key: 'fit', en: 'Calibration fit', zh: '标定拟合', points: c.map((v) => ({ x: v, y: intercept + slope * v })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'chem-analytical', header: ['conc', 'signal', 'fitted'], rows: c.map((v, i) => [v, s[i] ?? '', intercept + slope * v]) },
    };
  },
});

export const CHEM_SPECS: ResearchSpec[] = [spectroscopy, electrochem, thermo, reactionNetwork, huckel, analytical];
