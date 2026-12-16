/* Research-plugin specs for Materials Science. */
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { column, defineSpec, finite, synthetic, type ResearchSpec } from '../shared/researchPlugin';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

/** Equivalent-circle diameter and截线 grain size from a lineal intercept series. */
const microstructure = defineSpec({
  id: 'example.mats-microstructure', en: 'Microstructure Quantification', zh: '显微组织定量',
  discipline: 'materials',
  desc: ['Grain size by lineal-intercept and equivalent-circle methods, porosity and phase fraction from image measurements.',
    '截线法与等效圆直径法测晶粒度，由图像测量计算孔隙率与相分数。'],
  notes: ['The mean lineal intercept L̄ gives ASTM grain size G = 3.322·log₁₀(1/L̄) − 2.95 (L̄ in mm at 1×). Equivalent-circle diameter is 2·√(area/π). Phase fraction is area fraction of the labelled phase.',
    '平均截距 L̄ 换算 ASTM 晶粒度 G = 3.322·log₁₀(1/L̄) − 2.95（L̄ 为 1× 下的 mm）；等效圆直径 2·√(面积/π)；相分数为目标相面积占比。'],
  benchmarks: ['intercept-astn-grain-size', 'equivalent-circle-diameter', 'area-fraction'],
  columns: [
    { name: 'intercept', en: 'Intercept length (µm)', zh: '截线长度 (µm)', role: 'x', required: true },
    { name: 'area', en: 'Grain area (µm²)', zh: '晶粒面积 (µm²)', role: 'y', required: true },
  ],
  sample: [
    { intercept: 12, area: 118 }, { intercept: 16, area: 205 }, { intercept: 10, area: 79 },
    { intercept: 14, area: 154 }, { intercept: 9, area: 64 },
  ],
  generate: (seed) => synthetic(seed, 60, ['intercept', 'area'], (rng) => {
    const d = 8 + rng() * 12;
    return [d, Math.PI * (d / 2) ** 2 * (0.9 + rng() * 0.2)];
  }),
  params: [num('porosityArea', 'Porosity area (µm²)', '孔隙面积 (µm²)', 240, 0, 5000, 10)],
  run(input) {
    const L = finite(column(input, 'intercept'));
    const area = finite(column(input, 'area'));
    const meanL = L.reduce((s, v) => s + v, 0) / Math.max(1, L.length);
    // ASTM at 100×: G = 3.322 log10(N_A) - 2.95, N_A per in² at 100×.
    const lMm = meanL / 1000;
    const grainsPerMm2 = 1 / (lMm * lMm);
    const grainsPerIn2at100x = grainsPerMm2 * (25.4 ** 2) / 100;
    const astmG = 3.322 * Math.log10(Math.max(1e-9, grainsPerIn2at100x)) - 2.95;
    const diameters = area.map((a) => 2 * Math.sqrt(Math.max(0, a) / Math.PI));
    const eqD = diameters.reduce((s, v) => s + v, 0) / Math.max(1, diameters.length);
    const totalArea = area.reduce((s, v) => s + v, 0);
    const pore = Number(input.params.porosityArea ?? 240);
    const porosity = pore / Math.max(1, totalArea + pore);
    const phaseFraction = totalArea / Math.max(1, totalArea + pore);
    return {
      metrics: [
        { key: 'mean_intercept', en: 'Mean intercept', zh: '平均截距', value: meanL, hintEn: 'µm', hintZh: 'µm' },
        { key: 'astm_g', en: 'ASTM grain size G', zh: 'ASTM 晶粒度 G', value: astmG },
        { key: 'equivalent_d', en: 'Equivalent diameter', zh: '等效圆直径', value: eqD, hintEn: 'µm', hintZh: 'µm' },
        { key: 'porosity', en: 'Porosity', zh: '孔隙率', value: porosity },
        { key: 'phase_fraction', en: 'Phase fraction', zh: '相分数', value: phaseFraction },
      ],
      series: [
        { key: 'intercept', en: 'Intercept length', zh: '截线长度', points: L.map((v, i) => ({ x: i, y: v })), kind: 'scatter' },
        { key: 'diameter', en: 'Equivalent diameter', zh: '等效圆直径', points: diameters.map((v, i) => ({ x: i, y: v })), kind: 'scatter', color: '#5ee6d0' },
      ],
      csv: { baseName: 'mats-microstructure', header: ['intercept_um', 'area_um2', 'equiv_d_um'], rows: L.map((v, i) => [v, area[i] ?? '', diameters[i] ?? '']) },
    };
  },
});

/** Lattice parameter and microstrain from Bragg peak positions (Williamson–Hall). */
const diffraction = defineSpec({
  id: 'example.mats-diffraction', en: 'Advanced Diffraction Analysis', zh: '衍射进阶分析',
  discipline: 'materials',
  desc: ['Lattice constant refinement, crystallite size and microstrain by Williamson–Hall from XRD peak broadening.',
    '由 XRD 峰展宽精修晶格常数，并用 Williamson–Hall 分离晶粒尺寸与微应变。'],
  notes: ['Bragg’s law 2d·sinθ = λ gives d = λ/(2sinθ); for cubic systems a = d·√(h²+k²+l²). Williamson–Hall: β·cosθ = Kλ/L + 4ε·sinθ, with slope 4ε and intercept Kλ/L.',
    'Bragg 定律 2d·sinθ = λ 给出 d = λ/(2sinθ)，立方晶系 a = d·√(h²+k²+l²)；Williamson–Hall：β·cosθ = Kλ/L + 4ε·sinθ，斜率 4ε、截距 Kλ/L。'],
  benchmarks: ['bragg-lattice-cubic', 'williamson-hall-strain', 'scherrer-size'],
  columns: [
    { name: 'two_theta', en: '2θ (deg)', zh: '2θ (°)', role: 'x', required: true },
    { name: 'fwhm', en: 'FWHM (rad)', zh: '半峰宽 (rad)', role: 'y', required: true },
    { name: 'h2_sum', en: 'h²+k²+l²', zh: 'h²+k²+l²', role: 'value', required: true },
  ],
  sample: [
    { two_theta: 43.3, fwhm: 0.004, h2_sum: 3 }, { two_theta: 50.4, fwhm: 0.005, h2_sum: 4 },
    { two_theta: 74.7, fwhm: 0.007, h2_sum: 8 },
  ],
  generate: (seed) => {
    const allowed = [3, 4, 8, 11, 12, 16, 19, 20, 24, 27, 32, 35, 40, 43];
    return synthetic(seed, 48, ['two_theta', 'fwhm', 'h2_sum'], (rng, i) => {
      const h2 = allowed[i % allowed.length]!;
      const a = 4.05 + (rng() - 0.5) * 0.02;
      const lambdaR = 1.5406;
      const theta = Math.asin(Math.min(0.999, lambdaR * Math.sqrt(h2) / (2 * a)));
      return [
        theta * 360 / Math.PI,
        0.002 + 0.004 * 2 * theta + (rng() - 0.5) * 0.0008,
        h2,
      ];
    });
  },
  params: [num('wavelength', 'Wavelength λ (Å)', '波长 λ (Å)', 1.5406, 0.5, 2.5, 0.0001)],
  run(input) {
    const tt = finite(column(input, 'two_theta'));
    const fwhm = finite(column(input, 'fwhm'));
    const h2 = finite(column(input, 'h2_sum'));
    const lambda = Number(input.params.wavelength ?? 1.5406);
    const lattices = tt.map((v, i) => {
      const theta = (v * Math.PI / 180) / 2;
      const d = lambda / (2 * Math.sin(theta));
      return d * Math.sqrt(Math.max(1, h2[i] ?? 1));
    });
    const aBar = lattices.reduce((s, v) => s + v, 0) / Math.max(1, lattices.length);
    const K = 0.9;
    const xWH = tt.map((v) => 4 * Math.sin((v * Math.PI / 180) / 2));
    const yWH = tt.map((v, i) => fwhm[i]! * Math.cos((v * Math.PI / 180) / 2));
    let slope = 0; let intercept = 0;
    if (xWH.length > 1) {
      const mx = xWH.reduce((s, v) => s + v, 0) / xWH.length;
      const my = yWH.reduce((s, v) => s + v, 0) / yWH.length;
      let sxy = 0; let sxx = 0;
      for (let i = 0; i < xWH.length; i += 1) { sxy += (xWH[i]! - mx) * (yWH[i]! - my); sxx += (xWH[i]! - mx) ** 2; }
      slope = sxx > 0 ? sxy / sxx : 0;
      intercept = my - slope * mx;
    }
    const microstrain = slope / 4;
    const crystallite = intercept > 0 ? K * lambda / intercept : NaN;
    return {
      metrics: [
        { key: 'lattice_a', en: 'Lattice a (Å)', zh: '晶格常数 a (Å)', value: aBar },
        { key: 'microstrain', en: 'Microstrain ε', zh: '微应变 ε', value: microstrain },
        { key: 'crystallite', en: 'Crystallite L (Å)', zh: '晶粒尺寸 L (Å)', value: crystallite },
      ],
      series: [
        { key: 'wh', en: 'Williamson–Hall', zh: 'Williamson–Hall', points: xWH.map((v, i) => ({ x: v, y: yWH[i]! })), kind: 'scatter' },
        { key: 'whfit', en: 'W–H fit', zh: 'W–H 拟合', points: xWH.map((v) => ({ x: v, y: intercept + slope * v })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'mats-diffraction', header: ['two_theta', 'lattice_a', 'beta_cos', 'four_sin'], rows: tt.map((v, i) => [v, lattices[i] ?? '', yWH[i] ?? '', xWH[i] ?? '']) },
    };
  },
});

/** S–N fatigue curve (Basquin) and creep life from stress-rupture data. */
const fatigue = defineSpec({
  id: 'example.mats-fatigue', en: 'Constitutive & Fatigue', zh: '本构与疲劳',
  discipline: 'materials',
  desc: ['Basquin S–N fatigue-life fitting, endurance limit and power-law creep parameters from test data.',
    '由试验数据拟合 Basquin S–N 疲劳寿命曲线、持久极限与幂律蠕变参数。'],
  notes: ['Basquin: σₐ = σ′f·(2Nf)^b, fit by log–log regression. Power-law creep: ε̇ = A·σⁿ, with n the stress exponent from log ε̇ vs log σ.',
    'Basquin：σₐ = σ′f·(2Nf)^b，以双对数回归拟合；幂律蠕变：ε̇ = A·σⁿ，由 log ε̇ 对 log σ 求应力指数 n。'],
  benchmarks: ['basquin-sn-slope', 'endurance-limit', 'creep-stress-exponent'],
  columns: [
    { name: 'stress', en: 'Stress amplitude σₐ (MPa)', zh: '应力幅 σₐ (MPa)', role: 'x', required: true },
    { name: 'cycles', en: 'Cycles to failure Nf', zh: '失效循环 Nf', role: 'y', required: true },
  ],
  sample: [
    { stress: 500, cycles: 10000 }, { stress: 400, cycles: 45000 },
    { stress: 320, cycles: 180000 }, { stress: 260, cycles: 900000 },
  ],
  generate: (seed) => synthetic(seed, 80, ['stress', 'cycles'], (rng, i) => {
    // The stress must stay positive: a negative stress has no meaning in a
    // fatigue life and turns the Basquin law into NaN.
    const s = 520 - i * 6;
    return [s, 1e12 * (s ** -3.2) * (0.9 + rng() * 0.2)];
  }),
  params: [num('targetStress', 'Design stress (MPa)', '设计应力 (MPa)', 300, 100, 600, 10)],
  run(input) {
    const s = finite(column(input, 'stress'));
    const nf = finite(column(input, 'cycles')).filter((v) => v > 0);
    const lx = s.slice(0, nf.length).map(Math.log10);
    const ly = nf.map(Math.log10);
    let b = NaN; let af = NaN;
    if (lx.length > 2) {
      const mx = lx.reduce((a, c) => a + c, 0) / lx.length;
      const my = ly.reduce((a, c) => a + c, 0) / ly.length;
      let sxy = 0; let sxx = 0;
      for (let i = 0; i < lx.length; i += 1) { sxy += (lx[i]! - mx) * (ly[i]! - my); sxx += (lx[i]! - mx) ** 2; }
      b = sxx > 0 ? sxy / sxx : NaN;
      af = 10 ** (my - b * mx);
    }
    const design = Number(input.params.targetStress ?? 300);
    const life = af * design ** b;
    const endurance = Math.min(...s);
    // Creep exponent: use stress vs a synthetic strain-rate column when present.
    const rate = finite(column(input, 'creepRate'));
    let nExp = NaN;
    if (rate.length > 2) {
      const lx2 = s.slice(0, rate.length).map(Math.log10);
      const ly2 = rate.map((v) => Math.log10(Math.max(1e-30, v)));
      const mx = lx2.reduce((a, c) => a + c, 0) / lx2.length;
      const my = ly2.reduce((a, c) => a + c, 0) / ly2.length;
      let sxy = 0; let sxx = 0;
      for (let i = 0; i < lx2.length; i += 1) { sxy += (lx2[i]! - mx) * (ly2[i]! - my); sxx += (lx2[i]! - mx) ** 2; }
      nExp = sxx > 0 ? sxy / sxx : NaN;
    }
    return {
      metrics: [
        { key: 'basquin_b', en: 'Basquin exponent b', zh: 'Basquin 指数 b', value: b },
        { key: 'fatigue_strength', en: 'σ′f (MPa)', zh: '疲劳强度系数 σ′f', value: af },
        { key: 'design_life', en: 'Life at design stress', zh: '设计应力寿命', value: life },
        { key: 'endurance', en: 'Endurance limit (MPa)', zh: '持久极限 (MPa)', value: endurance },
        { key: 'creep_n', en: 'Creep exponent n', zh: '蠕变指数 n', value: nExp },
      ],
      series: [
        { key: 'sn', en: 'S–N data', zh: 'S–N 数据', points: s.map((v, i) => ({ x: v, y: nf[i] ?? 0 })), kind: 'scatter' },
        { key: 'fit', en: 'Basquin fit', zh: 'Basquin 拟合', points: s.map((v) => ({ x: v, y: af * v ** b })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'mats-fatigue', header: ['stress', 'cycles', 'basquin_fit'], rows: s.map((v, i) => [v, nf[i] ?? '', af * v ** b]) },
    };
  },
});

/** Binary phase-diagram lever rule and TTT/CCT schematic. */
const phaseDiagram = defineSpec({
  id: 'example.mats-phase-diagram', en: 'Phase Diagram & Heat Treatment', zh: '相图与热处理',
  discipline: 'materials', tier: 'quasi-research',
  desc: ['Lever-rule phase fractions on a binary isotherm and a schematic time–temperature–transformation path.',
    '二元等温相图的杠杆定律相分数与示意性的时间–温度–转变路径。'],
  notes: ['At temperature T the tie-line endpoints Cα and Cβ bracket bulk C₀; fα = (Cβ−C₀)/(Cβ−Cα) and fβ = 1−fα. The TTT start curve is modelled as t = τ·exp(Q/R·(1/T−1/T₀)) with a nose at 0.5·Tm.',
    '温度 T 下连线端点 Cα、Cβ 夹住整体成分 C₀；fα = (Cβ−C₀)/(Cβ−Cα)，fβ = 1−fα；TTT 起始线以 t = τ·exp(Q/R·(1/T−1/T₀)) 建模，鼻尖位于 0.5·Tm。'],
  benchmarks: ['lever-rule-mass-balance', 'ttt-nose-temperature'],
  columns: [
    { name: 'composition', en: 'Bulk composition C₀ (wt%)', zh: '整体成分 C₀ (wt%)', role: 'x', required: true },
    { name: 'c_alpha', en: 'Cα at T (wt%)', zh: 'T 下 Cα (wt%)', role: 'y', required: true },
    { name: 'c_beta', en: 'Cβ at T (wt%)', zh: 'T 下 Cβ (wt%)', role: 'value', required: true },
  ],
  sample: [
    { composition: 20, c_alpha: 5, c_beta: 60 }, { composition: 35, c_alpha: 5, c_beta: 60 },
    { composition: 50, c_alpha: 5, c_beta: 60 },
  ],
  generate: (seed) => synthetic(seed, 60, ['composition', 'c_alpha', 'c_beta'], (rng, i) => [
    5 + i * 1.5,
    2 + 6 * (1 - i / 60) + (rng() - 0.5) * 1.2,
    55 + 10 * (i / 60) + (rng() - 0.5) * 1.5,
  ]),
  params: [num('temperature', 'Temperature (K)', '温度 (K)', 900, 300, 1500, 10)],
  run(input) {
    const c0 = finite(column(input, 'composition'));
    const ca = finite(column(input, 'c_alpha'));
    const cb = finite(column(input, 'c_beta'));
    const rows = c0.map((c, i) => {
      const alpha = (cb[i]! - c) / (cb[i]! - ca[i]!);
      return { c, alpha, beta: 1 - alpha, valid: c >= ca[i]! && c <= cb[i]! };
    });
    const T = Number(input.params.temperature ?? 900);
    const tm = 1500; const Q = 120000; const R = 8.314; const tau = 1;
    const ttt = Array.from({ length: 30 }, (_, i) => {
      const temp = 400 + i * 35;
      const t = tau * Math.exp((Q / R) * (1 / temp - 1 / tm));
      return { temp, t: Math.min(t, 1e8) };
    });
    return {
      metrics: [
        { key: 'f_alpha', en: 'α fraction (first row)', zh: 'α 相分数（首行）', value: rows[0]?.alpha ?? NaN },
        { key: 'f_beta', en: 'β fraction (first row)', zh: 'β 相分数（首行）', value: rows[0]?.beta ?? NaN },
        { key: 'all_in_field', en: 'All tie-lines valid', zh: '全部落在两相区', value: rows.every((r) => r.valid) ? 1 : 0 },
        { key: 'ttt_time', en: 'TTT start at T (s)', zh: 'T 下 TTT 开始时间 (s)', value: Math.min(tau * Math.exp((Q / R) * (1 / T - 1 / tm)), 1e8) },
      ],
      series: [
        { key: 'ttt', en: 'TTT start curve', zh: 'TTT 起始曲线', points: ttt.map((p) => ({ x: p.t, y: p.temp })), kind: 'line', color: '#ff8b86' },
      ],
      table: { headerEn: ['C₀', 'fα', 'fβ'], headerZh: ['C₀', 'fα', 'fβ'], rows: rows.map((r) => [r.c.toFixed(1), r.alpha.toFixed(3), r.beta.toFixed(3)]) },
      csv: { baseName: 'mats-phase', header: ['c0', 'f_alpha', 'f_beta', 'valid'], rows: rows.map((r) => [r.c, r.alpha, r.beta, r.valid ? 1 : 0]) },
    };
  },
});

/** Electrochemical / functional materials: charge–discharge and hysteresis loops. */
const functional = defineSpec({
  id: 'example.mats-functional', en: 'Functional Materials', zh: '电化学与功能材料',
  discipline: 'materials',
  desc: ['Battery charge–discharge capacity and coulombic efficiency, dielectric spectra and magnetic hysteresis metrics.',
    '电池充放电容量与库仑效率、介电频谱与磁滞回线指标。'],
  notes: ['Specific capacity Q = ∫I·dt/m; coulombic efficiency = Qdischarge/Qcharge. Hysteresis loop area is ∮B·dH and coercivity Hc is the field at B = 0.',
    '比容量 Q = ∫I·dt/m，库仑效率 = 放电容量/充电容量；磁滞回线面积为 ∮B·dH，矫顽力 Hc 为 B = 0 时的磁场。'],
  benchmarks: ['capacity-integral', 'coulombic-efficiency', 'hysteresis-loop-area'],
  columns: [
    { name: 'time', en: 'Time t (s)', zh: '时间 t (s)', role: 'x', required: true },
    { name: 'current', en: 'Current I (A)', zh: '电流 I (A)', role: 'y', required: true },
  ],
  sample: [
    { time: 0, current: 1 }, { time: 100, current: 1 }, { time: 200, current: -1 }, { time: 300, current: -1 },
  ],
  generate: (seed) => synthetic(seed, 160, ['time', 'current'], (rng, i) => [i * 3, i < 80 ? 1 + (rng() - 0.5) * 0.02 : -1 + (rng() - 0.5) * 0.02]),
  params: [num('mass', 'Active mass (g)', '活性物质质量 (g)', 2, 0.1, 20, 0.1)],
  run(input) {
    const t = finite(column(input, 'time'));
    const cur = finite(column(input, 'current'));
    const mass = Number(input.params.mass ?? 2);
    let qCharge = 0; let qDischarge = 0;
    for (let i = 1; i < t.length; i += 1) {
      const dq = ((cur[i]! + cur[i - 1]!) / 2) * (t[i]! - t[i - 1]!);
      if (dq > 0) qCharge += dq; else qDischarge -= dq;
    }
    const capCharge = qCharge / mass / 3600;
    const capDischarge = qDischarge / mass / 3600;
    const efficiency = qCharge > 0 ? qDischarge / qCharge : NaN;
    const h = finite(column(input, 'field'));
    const b = finite(column(input, 'induction'));
    let loopArea = NaN; let coercivity = NaN;
    if (h.length > 3 && b.length === h.length) {
      loopArea = 0;
      for (let i = 1; i < h.length; i += 1) loopArea += ((b[i]! + b[i - 1]!) / 2) * (h[i]! - h[i - 1]!);
      for (let i = 1; i < b.length; i += 1) {
        if (b[i - 1]! * b[i]! <= 0 && Math.abs(b[i]! - b[i - 1]!) > 1e-12) {
          coercivity = h[i - 1]! - b[i - 1]! * (h[i]! - h[i - 1]!) / (b[i]! - b[i - 1]!);
          break;
        }
      }
    }
    return {
      metrics: [
        { key: 'charge_capacity', en: 'Charge capacity (mAh/g)', zh: '充电比容量 (mAh/g)', value: capCharge },
        { key: 'discharge_capacity', en: 'Discharge capacity (mAh/g)', zh: '放电比容量 (mAh/g)', value: capDischarge },
        { key: 'coulombic_eff', en: 'Coulombic efficiency', zh: '库仑效率', value: efficiency },
        { key: 'loop_area', en: 'Hysteresis area', zh: '磁滞回线面积', value: loopArea },
        { key: 'coercivity', en: 'Coercivity Hc', zh: '矫顽力 Hc', value: coercivity },
      ],
      series: [{ key: 'current', en: 'Current profile', zh: '电流曲线', points: t.map((v, i) => ({ x: v, y: cur[i]! })), kind: 'line' }],
      csv: { baseName: 'mats-functional', header: ['time', 'current'], rows: t.map((v, i) => [v, cur[i]!]) },
    };
  },
});

export const MATS_SPECS: ResearchSpec[] = [microstructure, diffraction, fatigue, phaseDiagram, functional];
