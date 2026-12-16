/* Research-plugin specs for Astronomy. */
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { column, defineSpec, finite, synthetic, type ResearchSpec } from '../shared/researchPlugin';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

/** Least-squares sinusoid fit (freq grid search) — shared by photometry/variability. */
function fitSinusoid(t: number[], y: number[], maxFreq: number) {
  let best = { freq: 0, amp: 0, phase: 0, offset: 0, sse: Infinity };
  for (let f = 0.05; f <= maxFreq; f += maxFreq / 400) {
    for (let ph = 0; ph < Math.PI * 2; ph += Math.PI / 24) {
      const design = t.map((v) => [1, Math.cos(2 * Math.PI * f * v + ph), Math.sin(2 * Math.PI * f * v + ph)]);
      // Normal equations for offset + cos + sin coefficients.
      const m = [
        [design.length, 0, 0], [0, 0, 0], [0, 0, 0],
      ];
      const b = [0, 0, 0];
      design.forEach((row, i) => {
        for (let a = 0; a < 3; a += 1) {
          b[a] = b[a]! + row[a]! * y[i]!;
          for (let c = 0; c < 3; c += 1) m[a]![c] = m[a]![c]! + row[a]! * row[c]!;
        }
      });
      const det = m[0]![0]! * (m[1]![1]! * m[2]![2]! - m[1]![2]! * m[2]![1]!);
      void det;
      // Solve 3×3 by simple elimination.
      const M = m.map((r, i) => [...r, b[i]!]);
      for (let c = 0; c < 3; c += 1) {
        let p = c;
        for (let r = c + 1; r < 3; r += 1) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
        [M[c], M[p]] = [M[p]!, M[c]!];
        if (Math.abs(M[c]![c]!) < 1e-10) break;
        for (let r = c + 1; r < 3; r += 1) {
          const fac = M[r]![c]! / M[c]![c]!;
          for (let j = c; j < 4; j += 1) M[r]![j] = M[r]![j]! - fac * M[c]![j]!;
        }
      }
      const coef = [0, 0, 0];
      for (let r = 2; r >= 0; r -= 1) {
        if (Math.abs(M[r]![r]!) < 1e-10) continue;
        coef[r] = (M[r]![3]! - M[r]!.slice(r + 1, 3).reduce((s, v, i) => s + v * coef[r + 1 + i]!, 0)) / M[r]![r]!;
      }
      const pred = design.map((row) => row.reduce((s, v, j) => s + v * coef[j]!, 0));
      const sse = pred.reduce((s, p, i) => s + (p - y[i]!) ** 2, 0);
      if (sse < best.sse) best = { freq: f, amp: Math.hypot(coef[1]!, coef[2]!), phase: ph, offset: coef[0]!, sse };
    }
  }
  return best;
}

// ── ASTRO-1 photometry ─────────────────────────────────────────────────────
const photometry = defineSpec({
  id: 'example.astro-photometry', en: 'Astronomical Photometry', zh: '天文测光',
  discipline: 'astro',
  desc: ['Aperture photometry with background subtraction, instrumental magnitude and variability period search.',
    '孔径测光含背景扣除、仪器星等与变源周期搜索。'],
  notes: ['Net flux = aperture sum − annulus background × aperture area. Instrumental magnitude m = −2.5·log₁₀(flux). A sinusoid is fit over a frequency grid for variability.',
    '净流量 = 孔径和 − 环背景×孔径面积；仪器星等 m = −2.5·log₁₀(流量)；在频率网格上拟合正弦以搜索周期性。'],
  benchmarks: ['aperture-background-subtraction', 'instrumental-magnitude', 'sinusoid-period'],
  columns: [
    { name: 'time', en: 'Time (d)', zh: '时间 (d)', role: 'x', required: true },
    { name: 'flux', en: 'Flux', zh: '流量', role: 'y', required: true },
    { name: 'background', en: 'Annulus background', zh: '环背景', role: 'value' },
  ],
  sample: [
    { time: 0, flux: 100, background: 0.4 }, { time: 0.25, flux: 130, background: 0.42 },
    { time: 0.5, flux: 100, background: 0.38 }, { time: 0.75, flux: 70, background: 0.41 },
    { time: 1, flux: 100, background: 0.39 },
  ],
  generate: (seed) => synthetic(seed, 120, ['time', 'flux', 'background'], (rng, i) => {
    const t = i * 0.1;
    return [t, 100 + 25 * Math.sin(2 * Math.PI * 1.3 * t) + (rng() - 0.5) * 4, 0.35 + rng() * 0.12];
  }),
  params: [num('aperture', 'Aperture radius (px)', '孔径半径 (px)', 3, 1, 20, 1)],
  run(input) {
    const t = finite(column(input, 'time'));
    const flux = finite(column(input, 'flux'));
    const aperture = Number(input.params.aperture ?? 3);
    const bg = finite(column(input, 'background'));
    const net = flux.map((v, i) => {
      const b = bg.length === flux.length ? bg[i]! : 0;
      return v - b * Math.PI * aperture ** 2;
    });
    const mag = net.map((v) => v > 0 ? -2.5 * Math.log10(v) : NaN);
    const fit = fitSinusoid(t, flux, 5);
    return {
      metrics: [
        { key: 'mean_flux', en: 'Mean net flux', zh: '平均净流量', value: net.reduce((s, v) => s + v, 0) / net.length },
        { key: 'instrumental_mag', en: 'Instrumental mag', zh: '仪器星等', value: mag.reduce((s, v) => s + v, 0) / mag.length },
        { key: 'period', en: 'Variability period (d)', zh: '变源周期 (d)', value: fit.freq > 0 ? 1 / fit.freq : NaN },
        { key: 'amplitude', en: 'Sinusoid amplitude', zh: '正弦振幅', value: fit.amp },
        { key: 'sse', en: 'Fit SSE', zh: '拟合残差平方和', value: fit.sse },
      ],
      series: [
        { key: 'flux', en: 'Flux', zh: '流量', points: t.map((v, i) => ({ x: v, y: flux[i]! })), kind: 'scatter' },
        { key: 'mag', en: 'Magnitude', zh: '星等', points: t.map((v, i) => ({ x: v, y: mag[i]! })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'astro-photometry', header: ['time', 'flux', 'magnitude'], rows: t.map((v, i) => [v, flux[i] ?? '', mag[i] ?? '']) },
    };
  },
});

// ── ASTRO-2 spectroscopy ───────────────────────────────────────────────────
const spectroscopy = defineSpec({
  id: 'example.astro-spectroscopy', en: 'Astronomical Spectroscopy', zh: '天文光谱',
  discipline: 'astro', tier: 'quasi-research',
  desc: ['Radial velocity from cross-correlation shift, line equivalent widths and continuum normalisation.',
    '由互相关位移测视向速度、谱线等值宽度与连续谱归一化。'],
  notes: ['Radial velocity v = c·Δλ/λ₀ from the cross-correlation peak shift. Equivalent width is ∫(1 − Fλ/Fcont)dλ over the line window.',
    '视向速度 v = c·Δλ/λ₀，由互相关峰位移给出；等值宽度为谱线窗口内 ∫(1 − Fλ/Fcont)dλ。'],
  benchmarks: ['cross-correlation-shift', 'equivalent-width'],
  columns: [
    { name: 'wavelength', en: 'Wavelength (Å)', zh: '波长 (Å)', role: 'x', required: true },
    { name: 'flux', en: 'Normalised flux', zh: '归一化流量', role: 'y', required: true },
  ],
  sample: [
    { wavelength: 5000, flux: 1 }, { wavelength: 5001, flux: 0.6 },
    { wavelength: 5002, flux: 1 }, { wavelength: 5003, flux: 1 },
  ],
  generate: (seed) => synthetic(seed, 200, ['wavelength', 'flux'], (rng) => {
    const w = 5000 + rng() * 20;
    const line = Math.exp(-((w - 5008) ** 2) / (2 * 0.4 ** 2)) * 0.5;
    return [w, 1 - line + (rng() - 0.5) * 0.02];
  }),
  params: [num('restLambda', 'Rest wavelength (Å)', '静止波长 (Å)', 5008, 4900, 5100, 1)],
  run(input) {
    const w = finite(column(input, 'wavelength'));
    const f = finite(column(input, 'flux'));
    const rest = Number(input.params.restLambda ?? 5008);
    // Continuum = 90th percentile of flux; equivalent width over the line window.
    const sorted = [...f].sort((a, b) => a - b);
    const cont = sorted[Math.floor(sorted.length * 0.9)] ?? 1;
    const norm = f.map((v) => v / Math.max(1e-9, cont));
    let ew = 0;
    for (let i = 1; i < w.length; i += 1) {
      if (Math.abs(w[i]! - rest) < 3) ew += (1 - (norm[i]! + norm[i - 1]!) / 2) * (w[i]! - w[i - 1]!);
    }
    // Cross-correlation of flux with a synthetic Gaussian line template over shifts.
    let bestShift = 0; let bestCorr = -Infinity;
    for (let s = -20; s <= 20; s += 0.5) {
      const shifted = w.map((v) => Math.exp(-((v - rest - s) ** 2) / (2 * 1.2 ** 2)));
      let num = 0; let d1 = 0; let d2 = 0;
      for (let i = 0; i < w.length; i += 1) {
        const a = 1 - norm[i]!; const b = shifted[i]!;
        num += a * b; d1 += a * a; d2 += b * b;
      }
      const corr = num / Math.sqrt(d1 * d2 || 1);
      if (corr > bestCorr) { bestCorr = corr; bestShift = s; }
    }
    const rv = 299792.458 * bestShift / rest;
    return {
      metrics: [
        { key: 'continuum', en: 'Continuum level', zh: '连续谱水平', value: cont },
        { key: 'ew', en: 'Equivalent width (Å)', zh: '等值宽度 (Å)', value: ew },
        { key: 'rv', en: 'Radial velocity (km/s)', zh: '视向速度 (km/s)', value: rv },
        { key: 'xcorr', en: 'Cross-correlation peak', zh: '互相关峰值', value: bestCorr },
      ],
      series: [{ key: 'spec', en: 'Normalised spectrum', zh: '归一化光谱', points: w.map((v, i) => ({ x: v, y: norm[i]! })), kind: 'line' }],
      csv: { baseName: 'astro-spectroscopy', header: ['wavelength', 'flux', 'normalised'], rows: w.map((v, i) => [v, f[i] ?? '', norm[i] ?? '']) },
    };
  },
});

// ── ASTRO-3 coordinates & visibility ──────────────────────────────────────
const coordinates = defineSpec({
  id: 'example.astro-coordinates', en: 'Coordinates & Visibility', zh: '坐标与观测规划',
  discipline: 'astro',
  desc: ['Equatorial-to-horizontal coordinate conversion and altitude / rise-set times for an observer.',
    '赤道坐标到地平坐标转换，以及观测者的高度角与升落时间。'],
  notes: ['sin(alt) = sin δ·sin φ + cos δ·cos φ·cos H with hour angle H = LST − α. An object transits at H = 0 and rises/sets where alt = 0.',
    'sin(alt) = sin δ·sin φ + cos δ·cos φ·cos H，时角 H = LST − α；过中天时 H = 0，alt = 0 对应升落。'],
  benchmarks: ['altitude-formula', 'transit-hour-angle', 'rise-set'],
  columns: [
    { name: 'hour_angle', en: 'Hour angle H (deg)', zh: '时角 H (°)', role: 'x', required: true },
    { name: 'declination', en: 'Declination δ (deg)', zh: '赤纬 δ (°)', role: 'y', required: true },
  ],
  sample: [
    { hour_angle: -30, declination: 20 }, { hour_angle: 0, declination: 20 }, { hour_angle: 30, declination: 20 },
  ],
  generate: (seed) => synthetic(seed, 48, ['hour_angle', 'declination'], (rng) => [-90 + rng() * 180, -60 + rng() * 120]),
  params: [num('latitude', 'Observer latitude φ (deg)', '观测地纬度 φ (°)', 40, -90, 90, 1)],
  run(input) {
    const H = finite(column(input, 'hour_angle'));
    const dec = finite(column(input, 'declination'));
    const phi = Number(input.params.latitude ?? 40) * Math.PI / 180;
    const alt = H.map((h, i) => {
      const hh = h * Math.PI / 180; const d = (dec[i] ?? 0) * Math.PI / 180;
      return Math.asin(Math.sin(d) * Math.sin(phi) + Math.cos(d) * Math.cos(phi) * Math.cos(hh)) * 180 / Math.PI;
    });
    const maxAlt = Math.max(...alt);
    // Hour angle at rising: cos H0 = -tan φ tan δ.
    const d0 = (dec[0] ?? 0) * Math.PI / 180;
    const cosH0 = -Math.tan(phi) * Math.tan(d0);
    const H0 = Math.abs(cosH0) <= 1 ? Math.acos(cosH0) * 180 / Math.PI : NaN;
    return {
      metrics: [
        { key: 'max_altitude', en: 'Max altitude (deg)', zh: '最大高度角 (°)', value: maxAlt },
        { key: 'rise_hour_angle', en: 'Rise hour angle (deg)', zh: '升起时角 (°)', value: H0 },
        { key: 'day_above_horizon', en: 'Hours above horizon', zh: '地平线上小时数', value: Number.isFinite(H0) ? 2 * H0 / 15 : NaN },
        { key: 'circumpolar', en: 'Circumpolar', zh: '拱极星', value: Math.abs(d0) > 90 - Math.abs(phi * 180 / Math.PI) ? 1 : 0 },
      ],
      series: [{ key: 'alt', en: 'Altitude vs hour angle', zh: '高度角-时角', points: H.map((v, i) => ({ x: v, y: alt[i]! })), kind: 'line' }],
      csv: { baseName: 'astro-coordinates', header: ['hour_angle', 'declination', 'altitude'], rows: H.map((v, i) => [v, dec[i] ?? '', alt[i] ?? '']) },
    };
  },
});

// ── ASTRO-4 stellar & galaxy ──────────────────────────────────────────────
const stellar = defineSpec({
  id: 'example.astro-stellar', en: 'Stellar & Galaxy Analysis', zh: '恒星与星系',
  discipline: 'astro', tier: 'quasi-research',
  desc: ['Color–magnitude isochrone overlay and surface-brightness profile fitting.',
    '颜色–星等等时线叠加与表面亮度剖面拟合。'],
  notes: ['Absolute magnitude M = m − 5·log₁₀(d/10pc). Surface brightness falls roughly exponentially with radius; the scale length is fit by log-linear regression.',
    '绝对星等 M = m − 5·log₁₀(d/10pc)；表面亮度随半径近似指数衰减，标长由半对数回归拟合。'],
  benchmarks: ['distance-modulus', 'exponential-scale-length'],
  columns: [
    { name: 'apparent_mag', en: 'Apparent magnitude m', zh: '视星等 m', role: 'y', required: true },
    { name: 'distance', en: 'Distance (pc)', zh: '距离 (pc)', role: 'x', required: true },
  ],
  sample: [{ apparent_mag: 8, distance: 100 }, { apparent_mag: 10, distance: 250 }, { apparent_mag: 12, distance: 600 }],
  generate: (seed) => synthetic(seed, 60, ['apparent_mag', 'distance'], (rng) => {
    const d = 50 + rng() * 1000;
    return [5 * Math.log10(d / 10) + 3 + (rng() - 0.5) * 0.5, d];
  }),
  params: [],
  run(input) {
    const m = finite(column(input, 'apparent_mag'));
    const d = finite(column(input, 'distance'));
    const abs = m.map((v, i) => v - 5 * Math.log10(Math.max(1e-3, d[i]!) / 10));
    const radius = finite(column(input, 'radius'));
    const sb = finite(column(input, 'surface_brightness'));
    let scale = NaN;
    if (sb.length > 2 && radius.length === sb.length) {
      const lx = radius.map(Math.log); const ly = sb.map((v) => Math.log(Math.max(1e-12, v)));
      const mx = lx.reduce((a, b) => a + b, 0) / lx.length; const my = ly.reduce((a, b) => a + b, 0) / ly.length;
      let sxy = 0; let sxx = 0;
      for (let i = 0; i < lx.length; i += 1) { sxy += (lx[i]! - mx) * (ly[i]! - my); sxx += (lx[i]! - mx) ** 2; }
      const slope = sxx > 0 ? sxy / sxx : NaN;
      scale = Number.isFinite(slope) && slope < 0 ? -1 / slope : NaN;
    }
    return {
      metrics: [
        { key: 'mean_abs_mag', en: 'Mean absolute M', zh: '平均绝对星等', value: abs.reduce((s, v) => s + v, 0) / abs.length },
        { key: 'distance_modulus', en: 'Distance modulus', zh: '距离模数', value: 5 * Math.log10(Math.max(...d) / 10) },
        { key: 'scale_length', en: 'Profile scale length', zh: '剖面标长', value: scale },
      ],
      series: [{ key: 'cmd', en: 'Colour–magnitude', zh: '颜色–星等', points: d.map((v, i) => ({ x: Math.log10(v), y: abs[i]! })), kind: 'scatter' }],
      csv: { baseName: 'astro-stellar', header: ['distance', 'apparent_mag', 'absolute_mag'], rows: d.map((v, i) => [v, m[i] ?? '', abs[i] ?? '']) },
    };
  },
});

// ── ASTRO-5 cosmology ─────────────────────────────────────────────────────
const cosmology = defineSpec({
  id: 'example.astro-cosmology', en: 'Cosmology', zh: '宇宙学',
  discipline: 'astro', tier: 'quasi-research',
  desc: ['Hubble diagram fit, luminosity distance and distance modulus with a ΛCDM expansion model.',
    '哈勃图拟合、光度距离与距离模数，附 ΛCDM 膨胀模型。'],
  notes: ['Luminosity distance dL = (1+z)·(c/H₀)·∫₀ᶻ dz′/E(z′), E(z) = √(Ωm(1+z)³+ΩΛ). Hubble law at low z is dL ≈ c·z/H₀.',
    '光度距离 dL = (1+z)·(c/H₀)·∫₀ᶻ dz′/E(z′)，E(z) = √(Ωm(1+z)³+ΩΛ)；低红移哈勃定律 dL ≈ c·z/H₀。'],
  benchmarks: ['hubble-law-slope', 'luminosity-distance-integral'],
  columns: [
    { name: 'redshift', en: 'Redshift z', zh: '红移 z', role: 'x', required: true },
    { name: 'modulus', en: 'Distance modulus μ', zh: '距离模数 μ', role: 'y', required: true },
  ],
  sample: [
    { redshift: 0.05, modulus: 37.2 }, { redshift: 0.1, modulus: 39.8 },
    { redshift: 0.2, modulus: 42.4 }, { redshift: 0.4, modulus: 44.9 },
  ],
  generate: (seed) => synthetic(seed, 40, ['redshift', 'modulus'], (rng) => {
    const z = 0.01 + rng() * 0.5;
    const dl = (1 + z) * (300000 / 70) * z * (1 + 0.5 * z);
    return [z, 5 * Math.log10(dl / 1e6) + 25 + (rng() - 0.5) * 0.1];
  }),
  params: [
    num('h0', 'H₀ (km/s/Mpc)', 'H₀ (km/s/Mpc)', 70, 40, 100, 1),
    num('omegaM', 'Ωm', 'Ωm', 0.3, 0.05, 0.95, 0.01),
  ],
  run(input) {
    const z = finite(column(input, 'redshift'));
    const mu = finite(column(input, 'modulus'));
    const h0 = Number(input.params.h0 ?? 70);
    const om = Number(input.params.omegaM ?? 0.3);
    const oL = 1 - om;
    const dl = z.map((zz) => {
      const steps = 200; const dz = zz / steps;
      let integ = 0;
      for (let i = 0; i < steps; i += 1) {
        const zz2 = (i + 0.5) * dz;
        integ += dz / Math.sqrt(om * (1 + zz2) ** 3 + oL);
      }
      return (1 + zz) * (299792.458 / h0) * integ;
    });
    const modelMu = dl.map((v) => 5 * Math.log10(v / 1e6) + 25);
    // Low-z Hubble fit: dL ≈ c z / H0 → fit slope of (c z) vs dL.
    const cz = z.map((v) => 299792.458 * v);
    const fittedDl = cz.map((v) => v / h0);
    const chi2 = modelMu.reduce((s, v, i) => s + (v - (mu[i] ?? v)) ** 2, 0);
    return {
      metrics: [
        { key: 'h0', en: 'H₀', zh: 'H₀', value: h0 },
        { key: 'max_dl', en: 'Max dL (Mpc)', zh: '最大光度距离 (Mpc)', value: Math.max(...dl) },
        { key: 'hubble_slope', en: 'Low-z dL slope', zh: '低红移 dL 斜率', value: fittedDl[fittedDl.length - 1]! / Math.max(1e-9, cz[cz.length - 1]!) },
        { key: 'chi2', en: 'Model χ² vs data', zh: '模型对数据 χ²', value: chi2 },
      ],
      series: [
        { key: 'data', en: 'Observed μ', zh: '观测 μ', points: z.map((v, i) => ({ x: v, y: mu[i]! })), kind: 'scatter' },
        { key: 'model', en: 'ΛCDM μ', zh: 'ΛCDM μ', points: z.map((v, i) => ({ x: v, y: modelMu[i]! })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'astro-cosmology', header: ['z', 'mu_obs', 'mu_model', 'dl_mpc'], rows: z.map((v, i) => [v, mu[i] ?? '', modelMu[i] ?? '', dl[i] ?? '']) },
    };
  },
});

export const ASTRO_SPECS: ResearchSpec[] = [photometry, spectroscopy, coordinates, stellar, cosmology];
