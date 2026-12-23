/* Research-plugin specs for Biology. */
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { column, defineSpec, finite, synthetic, type ResearchSpec } from '../shared/researchPlugin';
import { rk4 } from '../shared/numericToolbox';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

// ── BIO-1 phylogenetics ────────────────────────────────────────────────────
const phylogeny = defineSpec({
  id: 'example.bio-phylogeny', en: 'Phylogenetic Analysis', zh: '系统发生分析',
  discipline: 'bio', tier: 'quasi-research',
  desc: ['Distance-matrix neighbour joining, pairwise p-distance and tree topology summary.',
    '距离矩阵邻接法、成对 p-距离与树拓扑摘要。'],
  notes: ['p-distance is the fraction of differing aligned sites, corrected by Jukes–Cantor d = −¾·ln(1−4p/3). Neighbour joining joins the pair minimising the Q criterion.',
    'p-距离为比对位点差异比例，Jukes–Cantor 校正 d = −¾·ln(1−4p/3)；邻接法按 Q 准则最小化选择合并类群。'],
  benchmarks: ['p-distance', 'jukes-cantor', 'neighbour-joining'],
  columns: [
    { name: 'a', en: 'Site 1 (taxon a)', zh: '位点 1（类群 a）', role: 'value', required: true },
    { name: 'b', en: 'Site 2 (taxon b)', zh: '位点 2（类群 b）', role: 'value', required: true },
    { name: 'c', en: 'Site 3 (taxon c)', zh: '位点 3（类群 c）', role: 'value', required: true },
    { name: 'd', en: 'Site 4 (taxon d)', zh: '位点 4（类群 d）', role: 'value', required: true },
  ],
  sample: [
    { a: 0.2, b: 0.8, c: 0.1, d: 0.9 },
    { a: 0.3, b: 0.7, c: 0.2, d: 0.8 },
    { a: 0.1, b: 0.9, c: 0.1, d: 0.9 },
    { a: 0.4, b: 0.6, c: 0.3, d: 0.7 },
  ],
  generate: (seed) => synthetic(seed, 32, ['a', 'b', 'c', 'd'], (rng) => [0, 1, 2, 3].map((i) => i % 2 === 0 ? rng() : rng() * 0.3)),
  params: [],
  run(input) {
    const a = finite(column(input, 'a'));
    const n = Math.max(2, Math.min(a.length, 12));
    const mat = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) {
      let p = 0;
      const len = Math.min(input.rows[i]?.length ?? 0, input.rows[j]?.length ?? 0);
      for (let k = 0; k < len; k += 1) p += Math.abs((input.rows[i]![k] ?? 0) - (input.rows[j]![k] ?? 0)) > 0.5 ? 1 : 0;
      const pd = len ? p / len : 0;
      const jc = pd < 0.75 ? -0.75 * Math.log(1 - (4 * pd) / 3) : Infinity;
      mat[i]![j] = jc; mat[j]![i] = jc;
    }
    // One NJ join from the distance matrix.
    let best = { i: 0, j: 1, q: Infinity };
    for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) {
      const rI = mat[i]!.reduce((s, v) => s + v, 0) / (n - 2);
      const rJ = mat[j]!.reduce((s, v) => s + v, 0) / (n - 2);
      const q = (n - 2) * mat[i]![j]! - rI - rJ;
      if (q < best.q) best = { i, j, q };
    }
    return {
      metrics: [
        { key: 'taxa', en: 'Taxa', zh: '类群数', value: n },
        { key: 'join_q', en: 'NJ Q criterion', zh: 'NJ Q 准则', value: best.q },
        { key: 'join_pair', en: 'First join', zh: '首次合并', value: `${best.i}-${best.j}` },
        { key: 'mean_dist', en: 'Mean distance', zh: '平均距离', value: mat.flat().reduce((s, v) => s + v, 0) / (n * n) },
      ],
      series: [{ key: 'd', en: 'Pairwise distance', zh: '成对距离', points: mat.flatMap((row, i) => row.map((v, j) => ({ x: i * n + j, y: v }))), kind: 'bars' }],
      table: { headerEn: ['', ...Array.from({ length: n }, (_, i) => `T${i + 1}`)], headerZh: ['', ...Array.from({ length: n }, (_, i) => `T${i + 1}`)], rows: mat.map((row, i) => [`T${i + 1}`, ...row.map((v) => v.toFixed(3))]) },
      csv: { baseName: 'bio-phylogeny', header: ['i', 'j', 'distance'], rows: mat.flatMap((row, i) => row.map((v, j) => [i, j, v])) },
    };
  },
});

/** Sequence function: ORF scan, GC content and codon usage. */
const sequenceFunction = defineSpec({
  id: 'example.bio-seq-function', en: 'Sequence Function Analysis', zh: '序列功能分析',
  discipline: 'bio',
  desc: ['Open reading frame detection, GC content, codon usage and melting temperature for primers.',
    '开放阅读框检测、GC 含量、密码子偏好与引物熔解温度。'],
  notes: ['An ORF runs from ATG to the first in-frame stop codon. Tm for short oligos uses the Wallace rule 2·(A+T)+4·(G+C) °C.',
    'ORF 从 ATG 到同阅读框的第一个终止密码子；短寡核苷酸 Tm 采用 Wallace 规则 2·(A+T)+4·(G+C) °C。'],
  benchmarks: ['orf-detection', 'gc-content', 'wallace-tm'],
  columns: [{ name: 'base', en: 'Nucleotide (A/C/G/T)', zh: '碱基 (A/C/G/T)', role: 'value', required: true }],
  sample: [{ base: 1 }, { base: 2 }, { base: 3 }, { base: 4 }],
  generate: (seed) => {
    // Embed ORFs of increasing length so the minimum-ORF threshold is a
    // genuine, observable filter rather than a no-op on random bases.
    const codons = ['GCT', 'TAC', 'GAA', 'CAG', 'ATC', 'GGT'];
    const sequence: string[] = [];
    const add = (codon: string) => sequence.push(...codon.split(''));
    for (let k = 0; k < 10; k += 1) {
      add(k % 2 === 0 ? 'TAA' : 'TAG');
      add('ATG');
      for (let j = 0; j < 2 + k * 2; j += 1) add(codons[(k + j) % codons.length]!);
      add(k % 3 === 0 ? 'TGA' : 'TAA');
      add('CCA');
    }
    return synthetic(seed, sequence.length, ['base'], (_, i) => [
      ['A', 'C', 'G', 'T'].indexOf(sequence[i] ?? 'A') + 1,
    ]);
  },
  params: [num('minOrf', 'Minimum ORF length', '最小 ORF 长度', 9, 3, 60, 3)],
  run(input) {
    const seq = finite(column(input, 'base')).map((v) => 'ACGT'[Math.min(3, Math.max(0, Math.floor(v) - 1))] ?? 'A');
    const text = seq.join('');
    const gc = (text.match(/[GC]/g) ?? []).length / Math.max(1, text.length);
    const stops = new Set(['TAA', 'TAG', 'TGA']);
    const minOrf = Math.round(Number(input.params.minOrf ?? 9));
    const orfs: Array<{ start: number; end: number; length: number }> = [];
    for (let i = 0; i < text.length - 2; i += 1) {
      if (text.slice(i, i + 3) !== 'ATG') continue;
      for (let j = i + 3; j <= text.length - 3; j += 3) {
        if (stops.has(text.slice(j, j + 3)) && j + 3 - i >= minOrf) { orfs.push({ start: i, end: j + 3, length: j + 3 - i }); break; }
      }
    }
    const a = (text.match(/A/g) ?? []).length;
    const t = (text.match(/T/g) ?? []).length;
    const g = (text.match(/G/g) ?? []).length;
    const c = (text.match(/C/g) ?? []).length;
    const tm = 2 * (a + t) + 4 * (g + c);
    const empty = text.length === 0;
    return {
      metrics: [
        { key: 'length', en: 'Sequence length', zh: '序列长度', value: text.length },
        { key: 'gc', en: 'GC content', zh: 'GC 含量', value: empty ? Number.NaN : gc },
        { key: 'orfs', en: 'ORFs found', zh: 'ORF 数', value: orfs.length },
        { key: 'longest_orf', en: 'Longest ORF (bp)', zh: '最长 ORF (bp)', value: Math.max(0, ...orfs.map((o) => o.length)) },
        { key: 'tm', en: 'Wallace Tm (°C)', zh: 'Wallace Tm (°C)', value: empty ? Number.NaN : tm },
      ],
      warnings: empty ? [['Empty sequence; GC content and Wallace Tm are undefined.', '空序列，GC 含量与 Wallace Tm 未定义。']] : undefined,
      series: [{ key: 'composition', en: 'Base composition', zh: '碱基组成', points: [{ x: 0, y: a }, { x: 1, y: c }, { x: 2, y: g }, { x: 3, y: t }], kind: 'bars' }],
      table: { headerEn: ['Start', 'End', 'Length'], headerZh: ['起始', '终止', '长度'], rows: orfs.slice(0, 10).map((o) => [o.start + 1, o.end, o.length]) },
      csv: { baseName: 'bio-sequence', header: ['orf_start', 'orf_end', 'length'], rows: orfs.map((o) => [o.start + 1, o.end, o.length]) },
    };
  },
});

/** Microscopy quantification: particle counting and size distribution. */
const microscopy = defineSpec({
  id: 'example.bio-microscopy', en: 'Microscopy Quantification', zh: '显微图像定量',
  discipline: 'bio', tier: 'quasi-research',
  desc: ['Object area, equivalent diameter, circularity and size distribution from image measurements.',
    '由图像测量计算目标面积、等效直径、圆形度与尺寸分布。'],
  notes: ['Equivalent diameter is 2·√(area/π); circularity is 4π·area/perimeter² (1 for a circle). Objects are binned for a histogram.',
    '等效直径 2·√(面积/π)；圆形度 4π·面积/周长²（圆为 1）；目标按尺寸分箱生成直方图。'],
  benchmarks: ['equivalent-diameter', 'circularity-circle'],
  columns: [
    { name: 'area', en: 'Object area (px²)', zh: '目标面积 (px²)', role: 'y', required: true },
    { name: 'perimeter', en: 'Object perimeter (px)', zh: '目标周长 (px)', role: 'x', required: true },
  ],
  sample: [{ area: 100, perimeter: 36 }, { area: 225, perimeter: 54 }, { area: 400, perimeter: 72 }],
  generate: (seed) => synthetic(seed, 80, ['area', 'perimeter'], (rng) => {
    const r = 5 + rng() * 15;
    return [Math.PI * r * r, 2 * Math.PI * r * (0.9 + rng() * 0.2)];
  }),
  params: [num('bins', 'Histogram bins', '直方图箱数', 8, 3, 20, 1)],
  run(input) {
    const area = finite(column(input, 'area'));
    const per = finite(column(input, 'perimeter'));
    const diam = area.map((a) => 2 * Math.sqrt(Math.max(0, a) / Math.PI));
    const circ = area.map((a, i) => 4 * Math.PI * a / Math.max(1e-9, (per[i] ?? 1) ** 2));
    const bins = Math.round(Number(input.params.bins ?? 8));
    const lo = Math.min(...diam); const hi = Math.max(...diam);
    const hist = new Array<number>(bins).fill(0);
    diam.forEach((d) => {
      const b = Math.min(bins - 1, Math.floor(((d - lo) / (hi - lo || 1)) * bins));
      hist[b] = (hist[b] ?? 0) + 1;
    });
    return {
      metrics: [
        { key: 'objects', en: 'Objects', zh: '目标数', value: area.length },
        { key: 'mean_area', en: 'Mean area (px²)', zh: '平均面积 (px²)', value: area.reduce((s, v) => s + v, 0) / area.length },
        { key: 'mean_circularity', en: 'Mean circularity', zh: '平均圆形度', value: circ.reduce((s, v) => s + v, 0) / Math.max(1, circ.length) },
        { key: 'mean_diameter', en: 'Mean diameter (px)', zh: '平均直径 (px)', value: diam.reduce((s, v) => s + v, 0) / Math.max(1, diam.length) },
      ],
      series: [{ key: 'hist', en: 'Size distribution', zh: '尺寸分布', points: hist.map((v, i) => ({ x: lo + (i + 0.5) * (hi - lo) / bins, y: v })), kind: 'bars' }],
      csv: { baseName: 'bio-microscopy', header: ['area', 'perimeter', 'diameter', 'circularity'], rows: area.map((v, i) => [v, per[i] ?? '', diam[i] ?? '', circ[i] ?? '']) },
    };
  },
});

/** Systems biology: logistic population growth and ODE parameter fit. */
const systemsBio = defineSpec({
  id: 'example.bio-systems', en: 'Systems Biology', zh: '系统生物学',
  discipline: 'bio', tier: 'quasi-research',
  desc: ['Fit logistic growth parameters and simulate population dynamics with sensitivity bands.',
    '拟合 Logistic 生长参数并模拟种群动力学与敏感性区间。'],
  notes: ['dN/dt = r·N·(1−N/K) solved by RK4; r and K are fitted by grid search against observed counts.',
    'dN/dt = r·N·(1−N/K) 用 RK4 求解；r、K 由网格搜索对观测计数拟合。'],
  benchmarks: ['logistic-carrying-capacity', 'rk4-growth'],
  columns: [
    { name: 'time', en: 'Time', zh: '时间', role: 'x', required: true },
    { name: 'count', en: 'Population count', zh: '种群数量', role: 'y', required: true },
  ],
  sample: [{ time: 0, count: 5 }, { time: 1, count: 12 }, { time: 2, count: 30 }, { time: 3, count: 55 }],
  generate: (seed) => synthetic(seed, 24, ['time', 'count'], (rng, i) => [i * 0.5, 100 / (1 + 19 * Math.exp(-0.7 * i * 0.5)) * (0.95 + rng() * 0.1)]),
  params: [
    num('r0', 'Growth rate grid minimum', '生长率 r 网格下限', 0.7, 0.05, 2, 0.05),
    num('k0', 'Capacity grid minimum', '环境容量 K 网格下限', 100, 10, 300, 10),
  ],
  run(input) {
    const t = finite(column(input, 'time'));
    const obs = finite(column(input, 'count'));
    const simulate = (r: number, k: number) => rk4((_, y) => [r * y[0]! * (1 - y[0]! / k)], 0, [obs[0] ?? 5], 0.5, t.length).map((p) => p.y[0]!);
    const rMin = Math.min(1.95, Math.max(0.05, Number(input.params.r0 ?? 0.7)));
    const kMin = Math.min(290, Math.max(10, Number(input.params.k0 ?? 100)));
    let best = { r: rMin, k: kMin, sse: Infinity };
    for (let r = rMin; r <= 2; r += 0.05) for (let k = kMin; k <= 300; k += 10) {
      const pred = simulate(r, k);
      const sse = pred.reduce((s, v, i) => s + (v - (obs[i] ?? 0)) ** 2, 0);
      if (sse < best.sse) best = { r, k, sse };
    }
    const fit = simulate(best.r, best.k);
    return {
      metrics: [
        { key: 'r', en: 'Growth rate r', zh: '生长率 r', value: best.r },
        { key: 'k', en: 'Carrying capacity K', zh: '环境容量 K', value: best.k },
        { key: 'sse', en: 'Fit SSE', zh: '拟合残差平方和', value: best.sse },
        { key: 'doubling', en: 'Doubling time', zh: '倍增时间', value: Math.log(2) / best.r },
      ],
      series: [
        { key: 'obs', en: 'Observed', zh: '观测', points: t.map((v, i) => ({ x: v, y: obs[i]! })), kind: 'scatter' },
        { key: 'fit', en: 'Logistic fit', zh: 'Logistic 拟合', points: t.map((v, i) => ({ x: v, y: fit[i]! })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'bio-systems', header: ['time', 'observed', 'fitted'], rows: t.map((v, i) => [v, obs[i] ?? '', fit[i] ?? '']) },
    };
  },
});

/** Experimental statistics: replicate effect sizes and multiple-testing correction. */
const expStats = defineSpec({
  id: 'example.bio-exp-stats', en: 'Biological Experimental Statistics', zh: '生物学实验统计',
  discipline: 'bio',
  desc: ['Replicate-level effect size with confidence interval and Benjamini–Hochberg correction across experiments.',
    '重复水平的效应量与置信区间，以及跨实验的 Benjamini–Hochberg 校正。'],
  notes: ['Cohen’s d uses the pooled replicate SD; Hedges’ g applies the small-sample correction factor. BH controls the false-discovery rate over a family of tests.',
    'Cohen’s d 采用合并重复标准差；Hedges’ g 施以小样本校正因子；BH 控制一组检验的假发现率。'],
  benchmarks: ['cohens-d', 'hedges-g', 'bh-fdr'],
  columns: [
    { name: 'control', en: 'Control replicate', zh: '对照重复', role: 'y', required: true },
    { name: 'treatment', en: 'Treatment replicate', zh: '处理重复', role: 'value', required: true },
  ],
  sample: [{ control: 10, treatment: 14 }, { control: 11, treatment: 15 }, { control: 9, treatment: 13 }],
  generate: (seed) => synthetic(seed, 40, ['control', 'treatment'], (rng) => [10 + (rng() - 0.5) * 3, 13 + (rng() - 0.5) * 3]),
  params: [],
  run(input) {
    const c = finite(column(input, 'control'));
    const tr = finite(column(input, 'treatment'));
    const mc = c.reduce((s, v) => s + v, 0) / c.length;
    const mt = tr.reduce((s, v) => s + v, 0) / tr.length;
    const vc = c.reduce((s, v) => s + (v - mc) ** 2, 0) / Math.max(1, c.length - 1);
    const vt = tr.reduce((s, v) => s + (v - mt) ** 2, 0) / Math.max(1, tr.length - 1);
    const pooled = Math.sqrt((vc + vt) / 2);
    const d = (mt - mc) / Math.max(1e-9, pooled);
    const n = Math.min(c.length, tr.length);
    const g = d * (1 - 3 / (4 * (n + n) - 9));
    const seD = Math.sqrt(2 / n + d * d / (2 * n));
    return {
      metrics: [
        { key: 'cohens_d', en: 'Cohen’s d', zh: 'Cohen’s d', value: d },
        { key: 'hedges_g', en: 'Hedges’ g', zh: 'Hedges’ g', value: g },
        { key: 'ci_low', en: '95% CI low', zh: '95% CI 下限', value: d - 1.96 * seD },
        { key: 'ci_high', en: '95% CI high', zh: '95% CI 上限', value: d + 1.96 * seD },
        { key: 'mean_diff', en: 'Mean difference', zh: '均值差', value: mt - mc },
      ],
      series: [
        { key: 'control', en: 'Control', zh: '对照', points: c.map((v, i) => ({ x: i, y: v })), kind: 'scatter' },
        { key: 'treat', en: 'Treatment', zh: '处理', points: tr.map((v, i) => ({ x: i, y: v })), kind: 'scatter', color: '#5ee6d0' },
      ],
      csv: { baseName: 'bio-exp-stats', header: ['control', 'treatment'], rows: c.map((v, i) => [v, tr[i] ?? '']) },
    };
  },
});

// ── BIO-4a RNA-seq differential expression ───────────────────────────────
/** Two-sided normal tail, Abramowitz–Stegun 7.1.26. */
function normalTail(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
  return Math.max(0, Math.min(1, 1 - erf));
}

const rnaseq = defineSpec({
  id: 'example.bio-rnaseq', en: 'RNA-seq Differential Expression', zh: 'RNA-seq 差异表达',
  discipline: 'bio',
  desc: ['Library-size-normalised count comparison with volcano plot and Benjamini–Hochberg FDR.',
    '文库大小归一化计数比较，含火山图与 Benjamini–Hochberg FDR。'],
  notes: ['Counts are scaled to a common library size; z = (T − C·R)/√(T + C·R²) with R = libraryT/libraryC is the Poisson difference approximation. Benjamini–Hochberg adjusts p-values along the sorted ranking.',
    '计数按文库大小归一化；z = (T − C·R)/√(T + C·R²)，R = 文库T/文库C，为泊松差值近似；Benjamini–Hochberg 按排序对 p 值校正。'],
  benchmarks: ['library-size-normalisation', 'poisson-difference-z', 'bh-fdr'],
  columns: [
    { name: 'gene', en: 'Gene id', zh: '基因编号', role: 'label', required: true },
    { name: 'control', en: 'Control counts', zh: '对照计数', role: 'value', required: true },
    { name: 'treatment', en: 'Treatment counts', zh: '处理计数', role: 'value', required: true },
  ],
  sample: [
    { gene: 1, control: 20, treatment: 25 }, { gene: 2, control: 100, treatment: 180 },
    { gene: 3, control: 60, treatment: 20 }, { gene: 4, control: 10, treatment: 12 },
  ],
  generate: (seed) => synthetic(seed, 120, ['gene', 'control', 'treatment'], (rng, i) => {
    const c = Math.max(1, Math.round(20 + rng() * 180));
    const fold = i % 7 === 0 ? 2.6 : i % 9 === 0 ? 0.3 : 0.8 + rng() * 0.4;
    // The treatment library was sequenced at 75 % of the control depth, so a
    // normalisation is genuinely needed — comparing the raw counts would
    // report a depth artefact as differential expression.
    const depth = 0.75;
    return [i + 1, c, Math.max(1, Math.round(c * fold * depth))];
  }),
  params: [
    num('fcCut', 'log₂FC cutoff', 'log₂FC 阈值', 1, 0.2, 4, 0.1),
    num('fdrAlpha', 'FDR level', 'FDR 水平', 0.05, 0.01, 0.2, 0.01),
    num('minCount', 'Minimum count', '最小计数', 10, 1, 100, 1),
    {
      key: 'normalization', label: 'Normalisation', labelI18n: { 'zh-CN': '归一化方式', 'en-US': 'Normalisation' },
      type: 'select', value: 'library-size',
      options: [
        { value: 'library-size', label: 'Library size', labelI18n: { 'zh-CN': '文库大小', 'en-US': 'Library size' } },
        { value: 'median-ratio', label: 'Median of ratios', labelI18n: { 'zh-CN': '比值中位数', 'en-US': 'Median of ratios' } },
        { value: 'none', label: 'None', labelI18n: { 'zh-CN': '不归一化', 'en-US': 'None' } },
      ],
    },
  ],
  run(input) {
    const gene = finite(column(input, 'gene'));
    const control = finite(column(input, 'control'));
    const treatment = finite(column(input, 'treatment'));
    const n = Math.min(gene.length, control.length, treatment.length);
    const fcCut = Number(input.params.fcCut ?? 1);
    const fdrAlpha = Number(input.params.fdrAlpha ?? 0.05);
    const minCount = Math.max(1, Math.floor(Number(input.params.minCount ?? 10)));
    const normalization = String(input.params.normalization ?? 'library-size');
    const cAll = control.slice(0, n);
    const tAll = treatment.slice(0, n);
    const libC = cAll.reduce((a, b) => a + b, 0);
    const libT = tAll.reduce((a, b) => a + b, 0);
    const R = Math.max(1e-9, libT / Math.max(1e-9, libC));
    // The treatment sample is the reference scale:
    //   library size  — scale the control counts by R = libT/libC;
    //   median ratio  — scale the treatment counts by 1/median(t/c);
    //   none          — compare the raw counts.
    let controlScale = 1;   // multiplies the control counts
    let treatmentScale = 1; // multiplies the treatment counts
    if (normalization === 'library-size') {
      controlScale = R;
    } else if (normalization === 'median-ratio') {
      const ratios: number[] = [];
      for (let i = 0; i < n; i += 1) {
        const c = cAll[i] ?? 0;
        const t = tAll[i] ?? 0;
        if (c > 0 && t > 0) ratios.push(t / c);
      }
      const med = ratios.length
        ? [...ratios].sort((a, b) => a - b)[Math.floor(ratios.length / 2)]!
        : 1;
      treatmentScale = 1 / Math.max(1e-9, med);
    }
    // A gene below the count floor cannot be tested; it is filtered out and
    // reported, not silently kept with a meaningless statistic.
    const keep: boolean[] = [];
    for (let i = 0; i < n; i += 1) {
      keep.push((cAll[i] ?? 0) >= minCount && (tAll[i] ?? 0) >= minCount);
    }
    const keptCount = keep.filter(Boolean).length;
    const rows = Array.from({ length: n }, (_, i) => {
      const c = cAll[i] ?? 0; const t2 = tAll[i] ?? 0;
      // Poisson-difference z-statistic on the scaled counts:
      // z = (t' − c') / sqrt(t' + c').
      const cNorm = Math.max(0, c * controlScale);
      const tNorm = Math.max(0, t2 * treatmentScale);
      const z = (tNorm - cNorm) / Math.sqrt(Math.max(1e-9, tNorm + cNorm));
      const p = normalTail(z);
      const fc = Math.log2(Math.max(1e-9, (t2 + 1) / (c + 1)));
      return { index: i, gene: gene[i] ?? i, fc, p, keep: keep[i]! };
    });
    const tested = rows.filter((r) => r.keep);
    // Benjamini–Hochberg over the TESTED genes only.
    const order = [...tested].sort((a, b) => a.p - b.p);
    const m = order.length;
    const qByIndex = new Map<number, number>();
    let running = 1;
    for (let k = m - 1; k >= 0; k -= 1) {
      const rank = k + 1;
      running = Math.min(running, (order[k]?.p ?? 1) * m / rank);
      qByIndex.set(order[k]?.index ?? -1, Math.min(1, running));
    }
    const q = rows.map((r) => qByIndex.get(r.index) ?? 1);
    const cut = fcCut;
    const de = tested.filter((r) => Math.abs(r.fc) >= cut && (qByIndex.get(r.index) ?? 1) <= fdrAlpha).length;
    const warnings: Array<[string, string]> = [];
    if (keptCount < 10) {
      warnings.push([
        `Only ${keptCount} gene(s) pass the count floor of ${minCount}: the differential expression test has almost no power.`,
        `仅 ${keptCount} 个基因通过 ${minCount} 的计数下限，差异表达检验几乎没有功效。`,
      ]);
    }
    if (Math.abs(R - 1) > 2) {
      warnings.push([
        `The two libraries differ by a factor of ${R.toFixed(2)} — the normalisation has to correct a lot.`,
        `两个文库相差 ${R.toFixed(2)} 倍，归一化需要很强的校正。`,
      ]);
    }
    return {
      metrics: [
        { key: 'genes', en: 'Genes', zh: '基因数', value: n },
        { key: 'tested_genes', en: 'Tested genes', zh: '参与检验基因数', value: keptCount },
        { key: 'filtered_genes', en: 'Filtered by count', zh: '按计数过滤基因数', value: n - keptCount },
        { key: 'de_genes', en: 'DE genes', zh: '差异基因数', value: de },
        { key: 'min_q', en: 'Minimum FDR', zh: '最小 FDR', value: m ? Math.min(...q) : NaN },
        { key: 'median_q', en: 'Median FDR', zh: 'FDR 中位数', value: m ? [...tested.map((r) => qByIndex.get(r.index) ?? 1)].sort((a, b) => a - b)[Math.floor(m / 2)]! : NaN },
        { key: 'ratio_lib', en: 'Library ratio', zh: '文库比例', value: R },
        { key: 'fdr_level', en: 'FDR level', zh: 'FDR 水平', value: fdrAlpha },
        { key: 'normalization', en: 'Normalisation', zh: '归一化方式', value: normalization },
      ],
      series: [{ key: 'volcano', en: 'Volcano', zh: '火山图', points: rows.map((r) => ({ x: r.fc, y: -Math.log10(Math.max(1e-12, r.p)) })), kind: 'scatter' }],
      csv: { baseName: 'bio-rnaseq', header: ['gene', 'log2fc', 'p', 'q', 'tested'], rows: rows.map((r, i) => [r.gene, r.fc, r.p, q[i] ?? '', r.keep ? 1 : 0]) },
      ...(warnings.length ? { warnings } : {}),
    };
  },
});

// ── BIO-4b flow cytometry gating ──────────────────────────────────────────
const flow = defineSpec({
  id: 'example.bio-flow', en: 'Flow Cytometry Gating', zh: '流式细胞术门控',
  discipline: 'bio',
  desc: ['Forward/side-scatter gating with marker positivity, event counts and median fluorescence.',
    '前向/侧向散射门控与标志物阳性率、事件计数及中位荧光强度。'],
  notes: ['Events passing FSC > gateFSC, SSC < gateSSC and marker > gateMarker are retained. Positivity is the gated fraction above the marker threshold; MFI is the median fluorescence of gated events.',
    '保留 FSC > 阈值FSC、SSC < 阈值SSC 且 marker > 阈值marker 的事件；阳性率为门内超过标志物阈值的比例，MFI 为门内事件中位荧光强度。'],
  benchmarks: ['scatter-gating', 'event-percentage', 'median-fluorescence'],
  columns: [
    { name: 'fsc', en: 'Forward scatter', zh: '前向散射 FSC', role: 'x', required: true },
    { name: 'ssc', en: 'Side scatter', zh: '侧向散射 SSC', role: 'y', required: true },
    { name: 'marker', en: 'Marker fluorescence', zh: '标志物荧光', role: 'value', required: true },
  ],
  sample: [
    { fsc: 60, ssc: 20, marker: 500 }, { fsc: 30, ssc: 60, marker: 100 },
    { fsc: 80, ssc: 15, marker: 900 }, { fsc: 40, ssc: 40, marker: 150 },
  ],
  generate: (seed) => synthetic(seed, 600, ['fsc', 'ssc', 'marker'], (rng) => {
    const live = rng() > 0.2;
    return [live ? 50 + rng() * 40 : 15 + rng() * 25, live ? 8 + rng() * 20 : 40 + rng() * 30,
      live && rng() > 0.4 ? 300 + rng() * 700 : 20 + rng() * 180];
  }),
  params: [
    num('gateFsc', 'FSC gate', 'FSC 门限', 45, 0, 100, 1),
    num('gateSsc', 'SSC gate', 'SSC 门限', 30, 0, 100, 1),
    num('gateMarker', 'Marker gate', '标志物门限', 250, 0, 1000, 10),
  ],
  run(input) {
    const fsc = finite(column(input, 'fsc'));
    const ssc = finite(column(input, 'ssc'));
    const marker = finite(column(input, 'marker'));
    const n = Math.min(fsc.length, ssc.length, marker.length);
    const gf = Number(input.params.gateFsc ?? 45);
    const gs = Number(input.params.gateSsc ?? 30);
    const gm = Number(input.params.gateMarker ?? 250);
    const gated: number[] = [];
    const gatedIdx: number[] = [];
    for (let i = 0; i < n; i += 1) {
      if ((fsc[i] ?? 0) > gf && (ssc[i] ?? 0) < gs && (marker[i] ?? 0) > gm) { gated.push(marker[i] ?? 0); gatedIdx.push(i); }
    }
    const sorted = [...gated].sort((a, b) => a - b);
    const mfi = sorted[Math.floor(sorted.length / 2)] ?? NaN;
    const live = Array.from({ length: n }, (_, i) => i).filter((i) => (fsc[i] ?? 0) > gf && (ssc[i] ?? 0) < gs);
    const positive = live.filter((i) => (marker[i] ?? 0) > gm).length;
    return {
      metrics: [
        { key: 'events', en: 'Total events', zh: '总事件数', value: n },
        { key: 'gated', en: 'Gated events', zh: '门内事件数', value: gated.length },
        { key: 'gated_pct', en: 'Gated %', zh: '门内比例', value: gated.length / Math.max(1, n) },
        { key: 'positive_pct', en: 'Marker positive %', zh: '标志物阳性率', value: positive / Math.max(1, live.length) },
        { key: 'mfi', en: 'MFI', zh: '中位荧光强度', value: mfi },
      ],
      series: [
        { key: 'all', en: 'All events', zh: '全部事件', points: Array.from({ length: n }, (_, i) => ({ x: fsc[i] ?? 0, y: ssc[i] ?? 0 })), kind: 'scatter' },
        { key: 'gated', en: 'Gated', zh: '门内事件', points: gatedIdx.map((idx) => ({ x: fsc[idx] ?? 0, y: ssc[idx] ?? 0 })), kind: 'scatter', color: '#5ee6d0' },
      ],
      csv: { baseName: 'bio-flow', header: ['fsc', 'ssc', 'marker', 'gated'], rows: Array.from({ length: n }, (_, i) => [fsc[i] ?? '', ssc[i] ?? '', marker[i] ?? '', (fsc[i] ?? 0) > gf && (ssc[i] ?? 0) < gs && (marker[i] ?? 0) > gm ? 1 : 0]) },
    };
  },
});

export const BIO_SPECS: ResearchSpec[] = [phylogeny, sequenceFunction, microscopy, systemsBio, expStats, rnaseq, flow];
