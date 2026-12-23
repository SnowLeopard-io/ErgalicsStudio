/* Research-plugin specs for Physics. */
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { column, defineSpec, emptyInputWarning, finite, synthetic, type ResearchSpec } from '../shared/researchPlugin';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

// ── PHYS-1 statistical physics ────────────────────────────────────────────
const statistical = defineSpec({
  id: 'example.physics-statistical', en: 'Statistical Physics', zh: '热力学与统计物理',
  discipline: 'physics',
  desc: ['Ising-model magnetisation and energy versus temperature from a small-grid simulation.',
    '小网格模拟的 Ising 模型磁化强度与能量随温度变化。'],
  notes: ['A Metropolis Monte Carlo sweep flips spins with probability min(1, exp(−ΔE/kT)); magnetisation is the mean spin and energy sums nearest-neighbour bonds.',
    'Metropolis 蒙特卡洛扫描以概率 min(1, exp(−ΔE/kT)) 翻转自旋；磁化强度为自旋均值，能量累加最近邻键。'],
  benchmarks: ['ising-critical-temperature', 'metropolis-detailed-balance'],
  columns: [{ name: 'temperature', en: 'Temperature T', zh: '温度 T', role: 'x', required: true }],
  sample: [{ temperature: 1 }, { temperature: 2 }, { temperature: 3 }, { temperature: 4 }],
  generate: (seed) => synthetic(seed, 80, ['temperature'], (rng) => [0.5 + rng() * 4]),
  params: [num('grid', 'Lattice size L', '格子尺寸 L', 8, 4, 16, 2)],
  run(input) {
    const temps = finite(column(input, 'temperature'));
    const L = Math.round(Number(input.params.grid ?? 8));
    // Deterministic pseudo-random walk keyed by temperature index for reproducibility.
    const results = temps.map((T, ti) => {
      let seed = (ti + 1) * 2654435761 >>> 0;
      const rng = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
      const spin: number[] = Array.from({ length: L * L }, (): number => rng() < 0.5 ? 1 : -1);
      const energy = () => {
        let e = 0;
        for (let x = 0; x < L; x += 1) for (let y = 0; y < L; y += 1) {
          const s = spin[x * L + y]!;
          e -= s * (spin[((x + 1) % L) * L + y]! + spin[x * L + ((y + 1) % L)]!);
        }
        return e;
      };
      for (let sweep = 0; sweep < 200; sweep += 1) {
        for (let step = 0; step < L * L; step += 1) {
          const x = Math.floor(rng() * L); const y = Math.floor(rng() * L);
          const idx = x * L + y;
          const dE = 2 * spin[idx]! * (spin[((x + 1) % L) * L + y]! + spin[x * L + ((y + 1) % L)]! + spin[((x - 1 + L) % L) * L + y]! + spin[x * L + ((y - 1 + L) % L)]!);
          if (dE <= 0 || rng() < Math.exp(-dE / Math.max(0.1, T))) spin[idx] = -spin[idx]!;
        }
      }
      return { T, mag: spin.reduce((s, v) => s + v, 0) / spin.length, energy: energy() / spin.length };
    });
    return {
      metrics: [
        { key: 'critical_t', en: 'Tc (2D square, exact)', zh: '临界温度 Tc (二维方格精确值)', value: 2 / Math.log(1 + Math.SQRT2) },
        { key: 'max_mag', en: 'Max |magnetisation|', zh: '最大磁化强度', value: Math.max(...results.map((r) => Math.abs(r.mag))) },
        { key: 'min_energy', en: 'Min energy/spin', zh: '最低单自旋能量', value: Math.min(...results.map((r) => r.energy)) },
      ],
      series: [
        { key: 'mag', en: 'Magnetisation', zh: '磁化强度', points: results.map((r) => ({ x: r.T, y: r.mag })), kind: 'line' },
        { key: 'energy', en: 'Energy/spin', zh: '单自旋能量', points: results.map((r) => ({ x: r.T, y: r.energy })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'physics-statistical', header: ['temperature', 'magnetisation', 'energy_per_spin'], rows: results.map((r) => [r.T, r.mag, r.energy]) },
    };
  },
});

// ── PHYS-2 quantum information ────────────────────────────────────────────
const quantumInfo = defineSpec({
  id: 'example.physics-qinfo', en: 'Quantum Information', zh: '量子信息',
  discipline: 'physics',
  desc: ['Single-qubit state evolution under Pauli rotations, Bloch vector and concurrence for Bell states.',
    '单量子比特在 Pauli 旋转下的态演化、Bloch 矢量与 Bell 态纠缠度。'],
  notes: ['A qubit state (α,β) evolves by unitary rotation Rₙ(θ)=cos(θ/2)I−i·sin(θ/2)·σ·n. Bloch vector components are ⟨σx⟩,⟨σy⟩,⟨σz⟩; Bell-state concurrence is 1.',
    '量子比特态 (α,β) 在酉旋转 Rₙ(θ)=cos(θ/2)I−i·sin(θ/2)·σ·n 下演化；Bloch 矢量为 ⟨σx⟩,⟨σy⟩,⟨σz⟩；Bell 态并发度为 1。'],
  benchmarks: ['bloch-purity', 'pauli-rotation-unitarity', 'bell-concurrence'],
  columns: [{ name: 'angle', en: 'Rotation angle θ (rad)', zh: '旋转角 θ (rad)', role: 'x', required: true }],
  sample: [{ angle: 0 }, { angle: Math.PI / 4 }, { angle: Math.PI / 2 }, { angle: Math.PI }],
  generate: (seed) => synthetic(seed, 24, ['angle'], (rng) => [rng() * 2 * Math.PI]),
  params: [
    { key: 'axis', label: 'Rotation axis', labelI18n: { 'zh-CN': '旋转轴', 'en-US': 'Rotation axis' }, type: 'select', value: 'z',
      options: [{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }, { value: 'z', label: 'Z' }] },
    num('phase', 'Phase φ (rad)', '相位 φ (rad)', 0, -Math.PI, Math.PI, 0.05),
  ],
  run(input) {
    const angles = finite(column(input, 'angle'));
    const axis = String(input.params.axis ?? 'z');
    const phase = Number(input.params.phase ?? 0);
    // Pure qubit state with polar angle θ (data column) and azimuth φ (phase):
    // |ψ⟩ = cos(θ/2)|0⟩ + e^{iφ}·sin(θ/2)|1⟩, Bloch = (sinθcosφ, sinθsinφ, cosθ).
    // `axis` selects the measurement basis, i.e. which Bloch pair is plotted.
    const bloch = angles.map((theta) => ({
      x: Math.sin(theta) * Math.cos(phase),
      y: Math.sin(theta) * Math.sin(phase),
      z: Math.cos(theta),
    }));
    const expectations = bloch.map((b) => (axis === 'x' ? b.x : axis === 'y' ? b.y : b.z));
    const purity = bloch.map((b) => b.x ** 2 + b.y ** 2 + b.z ** 2);
    const meanBloch = (key: 'x' | 'y' | 'z') => bloch.reduce((s, b) => s + b[key], 0) / Math.max(1, bloch.length);
    const second = bloch.map((b, i) => ({
      x: angles[i]!,
      y: axis === 'x' ? b.z : b.x,
    }));
    return {
      warnings: emptyInputWarning(input.rows.length),
      metrics: [
        { key: 'purity', en: 'State purity', zh: '态纯度', value: purity.reduce((s, v) => s + v, 0) / Math.max(1, purity.length) },
        { key: 'bell_concurrence', en: 'Bell concurrence', zh: 'Bell 态并发度', value: 1 },
        { key: 'mean_expectation', en: `⟨σ${axis}⟩ mean`, zh: `⟨σ${axis}⟩ 均值`, value: expectations.reduce((s, v) => s + v, 0) / Math.max(1, expectations.length) },
        { key: 'bloch_x', en: '⟨σx⟩ mean', zh: '⟨σx⟩ 均值', value: meanBloch('x') },
        { key: 'bloch_y', en: '⟨σy⟩ mean', zh: '⟨σy⟩ 均值', value: meanBloch('y') },
      ],
      series: [
        { key: 'primary', en: `⟨σ${axis}⟩`, zh: `⟨σ${axis}⟩`, points: bloch.map((_, i) => ({ x: angles[i]!, y: expectations[i]! })), kind: 'line' },
        { key: 'secondary', en: axis === 'x' ? '⟨σz⟩' : '⟨σx⟩', zh: axis === 'x' ? '⟨σz⟩' : '⟨σx⟩', points: second, kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'physics-qinfo', header: ['angle', 'bloch_x', 'bloch_y', 'bloch_z', `expect_${axis}`], rows: angles.map((a, i) => [a, bloch[i]!.x, bloch[i]!.y, bloch[i]!.z, expectations[i]!]) },
    };
  },
});

// ── PHYS-4 particle & nuclear ─────────────────────────────────────────────
const particle = defineSpec({
  id: 'example.physics-particle', en: 'Particle & Nuclear', zh: '粒子与核物理',
  discipline: 'physics', tier: 'quasi-research',
  desc: ['Exponential decay law and Monte Carlo event sampling for a simple cross-section.',
    '指数衰变定律与简单截面下的蒙特卡洛事件抽样。'],
  notes: ['Decay follows N(t)=N₀·exp(−λt) with λ=ln2/t½. Event counts are Poisson-distributed with mean σ·L·ρ.',
    '衰变遵循 N(t)=N₀·exp(−λt)，λ=ln2/t½；事件数服从均值 σ·L·ρ 的泊松分布。'],
  benchmarks: ['decay-half-life', 'poisson-event-count'],
  columns: [{ name: 'time', en: 'Time', zh: '时间', role: 'x', required: true }],
  sample: [{ time: 0 }, { time: 1 }, { time: 2 }, { time: 3 }],
  generate: (seed) => synthetic(seed, 40, ['time'], (rng) => [rng() * 10]),
  params: [num('halfLife', 'Half-life t½', '半衰期 t½', 2, 0.1, 20, 0.1)],
  run(input) {
    const t = finite(column(input, 'time'));
    const half = Number(input.params.halfLife ?? 2);
    const lambda = Math.log(2) / half;
    const n0 = 1000;
    const remaining = t.map((v) => n0 * Math.exp(-lambda * v));
    // Deterministic Poisson-like sample via uniform inversion.
    const meanEvents = 20;
    let seed = 12345;
    const rng = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    let k = 0; let term = Math.exp(-meanEvents); let acc = term; const u = rng();
    while (u > acc && k < 200) { k += 1; term = term * meanEvents / k; acc += term; }
    return {
      metrics: [
        { key: 'lambda', en: 'Decay constant λ', zh: '衰变常数 λ', value: lambda },
        { key: 'remaining', en: 'Fraction remaining', zh: '剩余比例', value: remaining[remaining.length - 1]! / n0 },
        { key: 'mean_lifetime', en: 'Mean lifetime τ', zh: '平均寿命 τ', value: 1 / lambda },
        { key: 'events', en: 'Sampled events', zh: '抽样事件数', value: k },
      ],
      series: [{ key: 'decay', en: 'N(t)', zh: 'N(t)', points: t.map((v, i) => ({ x: v, y: remaining[i]! })), kind: 'line' }],
      csv: { baseName: 'physics-particle', header: ['time', 'remaining'], rows: t.map((v, i) => [v, remaining[i] ?? '']) },
    };
  },
});

// ── PHYS-5 relativity & cosmology ─────────────────────────────────────────
const relativity = defineSpec({
  id: 'example.physics-relativity', en: 'Relativity & Cosmology', zh: '相对论与宇宙学',
  discipline: 'physics', tier: 'quasi-research',
  desc: ['Lorentz factor, relativistic momentum and gravitational lensing deflection angle.',
    '洛伦兹因子、相对论动量与引力透镜偏折角。'],
  notes: ['γ = 1/√(1−β²) with β = v/c; momentum p = γmv. Light deflection by a point mass is α = 4GM/(c²b).',
    'γ = 1/√(1−β²)，β = v/c；动量 p = γmv；点质量对光线的偏折角 α = 4GM/(c²b)。'],
  benchmarks: ['lorentz-factor', 'lensing-deflection'],
  columns: [{ name: 'velocity', en: 'Velocity fraction β', zh: '速度分数 β', role: 'x', required: true }],
  sample: [{ velocity: 0.1 }, { velocity: 0.5 }, { velocity: 0.9 }, { velocity: 0.99 }],
  generate: (seed) => synthetic(seed, 30, ['velocity'], (rng) => [rng() * 0.99]),
  params: [num('mass', 'Lens mass (solar masses)', '透镜质量 (太阳质量)', 1e12, 1e9, 1e15, 1e9)],
  run(input) {
    const beta = finite(column(input, 'velocity'));
    const mass = Number(input.params.mass ?? 1e12);
    const G = 6.674e-11; const c = 3e8; const Msun = 1.989e30; const b = 1e20;
    const gamma = beta.map((v) => 1 / Math.sqrt(Math.max(1e-9, 1 - v * v)));
    const deflection = 4 * G * (mass * Msun) / (c * c * b);
    return {
      metrics: [
        { key: 'max_gamma', en: 'Max Lorentz γ', zh: '最大洛伦兹 γ', value: Math.max(...gamma) },
        { key: 'deflection', en: 'Deflection angle (rad)', zh: '偏折角 (rad)', value: deflection },
        { key: 'deflection_arcsec', en: 'Deflection (arcsec)', zh: '偏折角 (角秒)', value: deflection * 206265 },
      ],
      series: [{ key: 'gamma', en: 'Lorentz γ vs β', zh: '洛伦兹 γ-β', points: beta.map((v, i) => ({ x: v, y: gamma[i]! })), kind: 'line' }],
      csv: { baseName: 'physics-relativity', header: ['beta', 'gamma'], rows: beta.map((v, i) => [v, gamma[i] ?? '']) },
    };
  },
});

// ── PHYS-3 atomic & molecular spectroscopy ───────────────────────────────
const atomic = defineSpec({
  id: 'example.physics-atomic', en: 'Atomic & Molecular Spectra', zh: '原子与分子光谱',
  discipline: 'physics',
  desc: ['Hydrogen fine structure, diatomic rotational constant and vibrational band origins.',
    '氢原子精细结构、双原子转动常数与振动带原点。'],
  notes: ['Eₙ = −13.6057·Z²/n² eV; the leading fine-structure correction scales as Z⁴α²/n³. The rigid-rotor constant B̃ = 16.8576/(μ·r²) cm⁻¹ (μ in amu, r in Å) and the harmonic band origin ν̃ ≈ 130.2√(k/μ) cm⁻¹. Allowed electric-dipole transitions obey ΔJ = ±1 and Δv = ±1.',
    'Eₙ = −13.6057·Z²/n² eV；精细结构领头修正正比于 Z⁴α²/n³。刚性转子常数 B̃ = 16.8576/(μ·r²) cm⁻¹（μ 以 amu、r 以 Å 计），谐振带原点 ν̃ ≈ 130.2√(k/μ) cm⁻¹；电偶极允许跃迁满足 ΔJ = ±1、Δv = ±1。'],
  benchmarks: ['hydrogen-levels', 'fine-structure-scaling', 'rigid-rotor', 'harmonic-oscillator'],
  columns: [
    { name: 'n', en: 'Principal quantum number n', zh: '主量子数 n', role: 'x', required: true },
    { name: 'energy', en: 'Measured energy (eV)', zh: '实测能量 (eV)', role: 'y', required: true },
  ],
  sample: [
    { n: 1, energy: -13.6 }, { n: 2, energy: -3.4 }, { n: 3, energy: -1.51 }, { n: 4, energy: -0.85 },
  ],
  generate: (seed) => synthetic(seed, 60, ['n', 'energy'], (rng, i) => {
    const n = i + 1;
    return [n, -13.6057 / (n * n) * (0.98 + rng() * 0.04)];
  }),
  params: [
    num('Z', 'Nuclear charge Z', '核电荷数 Z', 1, 1, 20, 1),
    num('bondLength', 'Bond length (Å)', '键长 (Å)', 1.1, 0.5, 3, 0.05),
    num('forceConstant', 'Force constant (N/m)', '力常数 (N/m)', 500, 50, 3000, 50),
    num('mu', 'Reduced mass (amu)', '约化质量 (amu)', 1, 0.5, 100, 0.5),
  ],
  run(input) {
    const ns = finite(column(input, 'n'));
    const observed = finite(column(input, 'energy'));
    const Z = Math.max(1, Number(input.params.Z ?? 1));
    const r = Math.max(0.1, Number(input.params.bondLength ?? 1.1));
    const k = Math.max(1, Number(input.params.forceConstant ?? 500));
    const mu = Math.max(0.1, Number(input.params.mu ?? 1));
    const alpha = 1 / 137.035999;
    const levels = ns.map((n) => -13.605693 * Z * Z / Math.max(1, n * n));
    const fine = ns.map((n) => 13.605693 * Z ** 4 * alpha * alpha / Math.max(1, n ** 3));
    const B = 16.8576 / (mu * r * r);
    const vib = 130.2 * Math.sqrt(k / mu);
    const lines = Array.from({ length: 12 }, (_, j) => ({ x: 2 * B * (j + 1), y: 1 / (j + 1) }));
    const rms = Math.sqrt(levels.reduce((s, e, i) => s + (e - (observed[i] ?? e)) ** 2, 0) / Math.max(1, levels.length));
    return {
      metrics: [
        { key: 'ground_energy', en: 'E₁ (eV)', zh: '基态能量 (eV)', value: levels[0] ?? NaN },
        { key: 'fine_split', en: 'Fine structure (eV)', zh: '精细结构分裂 (eV)', value: fine[0] ?? NaN },
        { key: 'rotational_B', en: 'B̃ (cm⁻¹)', zh: '转动常数 B̃ (cm⁻¹)', value: B },
        { key: 'vibrational_nu', en: 'ν̃ (cm⁻¹)', zh: '振动波数 ν̃ (cm⁻¹)', value: vib },
        { key: 'level_rms', en: 'Level RMS error (eV)', zh: '能级均方根误差 (eV)', value: rms },
      ],
      table: {
        headerEn: ['n', 'Predicted (eV)', 'Fine structure (eV)'], headerZh: ['n', '预测能量 (eV)', '精细结构 (eV)'],
        rows: levels.map((e, i) => [String(ns[i] ?? i + 1), e.toFixed(6), (fine[i] ?? 0).toExponential(3)]),
      },
      series: [
        { key: 'levels', en: 'Predicted levels', zh: '预测能级', points: ns.map((n2, i) => ({ x: n2, y: levels[i] ?? 0 })), kind: 'line' },
        { key: 'observed', en: 'Observed levels', zh: '观测能级', points: ns.map((n2, i) => ({ x: n2, y: observed[i] ?? 0 })), kind: 'scatter', color: '#ffd166' },
        { key: 'rotational', en: 'Rotational lines (ΔJ = +1)', zh: '转动谱线 (ΔJ = +1)', points: lines, kind: 'bars', color: '#5ee6d0' },
      ],
      csv: { baseName: 'physics-atomic', header: ['n', 'predicted_ev', 'observed_ev', 'fine_structure_ev'], rows: levels.map((e, i) => [ns[i] ?? '', e, observed[i] ?? '', fine[i] ?? '']) },
    };
  },
});

export const PHYS_SPECS: ResearchSpec[] = [statistical, quantumInfo, particle, relativity, atomic];
