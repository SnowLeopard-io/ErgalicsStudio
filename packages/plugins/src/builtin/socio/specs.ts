/* Research-plugin specs for Social Science. */
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { column, defineSpec, finite, synthetic, type ResearchSpec } from '../shared/researchPlugin';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

// ── SOCIO-1 survey & sampling ─────────────────────────────────────────────
const survey = defineSpec({
  id: 'example.socio-survey', en: 'Survey & Sampling', zh: '调查与抽样',
  discipline: 'socio',
  desc: ['Design weights, post-stratification calibration and weighted estimates with effective sample size.',
    '设计权重、事后分层校准与加权估计及有效样本量。'],
  notes: ['A design weight is the inverse inclusion probability. Post-stratification rescales weights so weighted stratum totals match known population shares. Effective n = (Σw)²/Σw².',
    '设计权重为入样概率的倒数；事后分层重标权重使加权层总和匹配已知人口份额；有效样本量 n_eff = (Σw)²/Σw²。'],
  benchmarks: ['weight-normalisation', 'poststrat-balance', 'effective-sample-size'],
  columns: [
    { name: 'weight', en: 'Design weight', zh: '设计权重', role: 'value', required: true },
    { name: 'value', en: 'Survey value', zh: '调查值', role: 'y', required: true },
    { name: 'stratum', en: 'Stratum id', zh: '层编号', role: 'group', required: true },
  ],
  sample: [
    { weight: 2, value: 10, stratum: 1 }, { weight: 1, value: 20, stratum: 1 },
    { weight: 4, value: 15, stratum: 2 }, { weight: 2, value: 25, stratum: 2 },
  ],
  generate: (seed) => synthetic(seed, 200, ['weight', 'value', 'stratum'], (rng) => {
    const stratum = rng() < 0.6 ? 1 : 2;
    return [stratum === 1 ? 1 + rng() : 3 + rng() * 2, 10 + stratum * 8 + (rng() - 0.5) * 10, stratum];
  }),
  params: [num('popShare1', 'Population share stratum 1', '第 1 层人口份额', 0.6, 0.05, 0.95, 0.01)],
  run(input) {
    const w = finite(column(input, 'weight'));
    const v = finite(column(input, 'value'));
    const st = finite(column(input, 'stratum'));
    const share1 = Number(input.params.popShare1 ?? 0.6);
    const strata = [...new Set(st)];
    const target = new Map<number, number>([[1, share1], [2, 1 - share1]]);
    const totalW = w.reduce((s, x) => s + x, 0);
    const calibrated = w.map((wi, i) => {
      const s = st[i]!;
      const groupW = w.reduce((a, x, j) => a + (st[j] === s ? x : 0), 0);
      const currentShare = totalW > 0 ? groupW / totalW : 0;
      const targetShare = target.get(s) ?? currentShare;
      return currentShare > 0 ? wi * targetShare / currentShare : wi;
    });
    const sw = calibrated.reduce((s, x) => s + x, 0);
    const weightedMean = calibrated.reduce((s, x, i) => s + x * v[i]!, 0) / sw;
    const rawMean = v.reduce((s, x) => s + x, 0) / v.length;
    const nEff = (sw ** 2) / calibrated.reduce((s, x) => s + x * x, 0);
    const groups = strata.map((s) => {
      const idx = st.map((x, i) => x === s ? i : -1).filter((i) => i >= 0);
      return { s, share: idx.reduce((a, i) => a + calibrated[i]!, 0) / sw };
    });
    return {
      metrics: [
        { key: 'weighted_mean', en: 'Weighted mean', zh: '加权均值', value: weightedMean },
        { key: 'raw_mean', en: 'Unweighted mean', zh: '未加权均值', value: rawMean },
        { key: 'design_effect', en: 'Design effect', zh: '设计效应', value: v.length / Math.max(1, nEff) },
        { key: 'n_eff', en: 'Effective n', zh: '有效样本量', value: nEff },
      ],
      series: [{ key: 'strata', en: 'Calibrated stratum share', zh: '校准后层占比', points: groups.map((g) => ({ x: g.s, y: g.share })), kind: 'bars' }],
      table: { headerEn: ['Stratum', 'Calibrated share'], headerZh: ['层', '校准占比'], rows: groups.map((g) => [g.s, g.share.toFixed(3)]) },
      csv: { baseName: 'socio-survey', header: ['weight', 'calibrated_weight', 'value', 'stratum'], rows: w.map((x, i) => [x, calibrated[i]!, v[i] ?? '', st[i] ?? '']) },
    };
  },
});

/** Random-intercept HLM via OLS on group-centered designs (Mundlak equivalent for balanced groups). */
const multilevel = defineSpec({
  id: 'example.socio-multilevel', en: 'Multilevel & Categorical Models', zh: '多层与回归模型',
  discipline: 'socio', tier: 'quasi-research',
  desc: ['Random-intercept estimation via group means, plus logistic regression by iteratively reweighted least squares.',
    '由组均值估计随机截距，并以迭代加权最小二乘拟合 logistic 回归。'],
  notes: ['For balanced groups the random-intercept slope equals the OLS slope on group-centered predictors; the variance component is estimated from between-group residual means. Logistic regression uses IRLS with the logistic link.',
    '平衡组设计中随机截距斜率等于组中心化预测变量的 OLS 斜率；方差分量由组间残差均值估计；Logistic 回归采用 logistic 联结的 IRLS。'],
  benchmarks: ['random-intercept-slope', 'between-group-variance', 'logistic-irls'],
  columns: [
    { name: 'group', en: 'Group id', zh: '组 id', role: 'group', required: true },
    { name: 'x', en: 'Predictor x', zh: '预测变量 x', role: 'x', required: true },
    { name: 'y', en: 'Outcome y', zh: '结局 y', role: 'y', required: true },
  ],
  sample: [
    { group: 1, x: 1, y: 3 }, { group: 1, x: 2, y: 5 },
    { group: 2, x: 1, y: 2 }, { group: 2, x: 3, y: 6 },
  ],
  generate: (seed) => synthetic(seed, 120, ['group', 'x', 'y'], (rng, i) => {
    const g = Math.floor(i / 20) + 1;
    const x = rng() * 5;
    return [g, x, 2 + g * 0.3 + 1.2 * x + (rng() - 0.5) * 2];
  }),
  params: [],
  run(input) {
    const g = finite(column(input, 'group'));
    const x = finite(column(input, 'x'));
    const y = finite(column(input, 'y'));
    const groups = [...new Set(g)];
    const means = new Map<number, { x: number; y: number; n: number }>();
    groups.forEach((grp) => {
      const idx = g.map((v, i) => v === grp ? i : -1).filter((i) => i >= 0);
      const mx = idx.reduce((s, i) => s + x[i]!, 0) / idx.length;
      const my = idx.reduce((s, i) => s + y[i]!, 0) / idx.length;
      means.set(grp, { x: mx, y: my, n: idx.length });
    });
    let sxy = 0; let sxx = 0;
    x.forEach((v, i) => {
      const m = means.get(g[i]!)!;
      sxy += (v - m.x) * (y[i]! - m.y);
      sxx += (v - m.x) ** 2;
    });
    const slope = sxx > 0 ? sxy / sxx : NaN;
    const intercepts = groups.map((grp) => means.get(grp)!.y - slope * means.get(grp)!.x);
    const grand = intercepts.reduce((s, v) => s + v, 0) / intercepts.length;
    const tau2 = intercepts.reduce((s, v) => s + (v - grand) ** 2, 0) / Math.max(1, intercepts.length - 1);
    // Logistic IRLS on a binary outcome if the data has a 'binary' column.
    const bin = finite(column(input, 'binary'));
    let betaLogit = NaN;
    if (bin.length === x.length && bin.length > 2) {
      let b0 = 0; let b1 = 0;
      for (let it = 0; it < 25; it += 1) {
        let a00 = 0; let a01 = 0; let a11 = 0; let g0 = 0; let g1 = 0;
        bin.forEach((yy, i) => {
          const eta = b0 + b1 * x[i]!;
          const p = 1 / (1 + Math.exp(-eta));
          const wgt = Math.max(1e-8, p * (1 - p));
          a00 += wgt; a01 += wgt * x[i]!; a11 += wgt * x[i]! * x[i]!;
          g0 += yy - p; g1 += (yy - p) * x[i]!;
        });
        const det = a00 * a11 - a01 * a01;
        if (Math.abs(det) < 1e-12) break;
        b0 += (a11 * g0 - a01 * g1) / det;
        b1 += (-a01 * g0 + a00 * g1) / det;
      }
      betaLogit = b1;
    }
    return {
      metrics: [
        { key: 'slope', en: 'Level-1 slope', zh: '层内斜率', value: slope },
        { key: 'grand_intercept', en: 'Grand intercept', zh: '总截距', value: grand },
        { key: 'tau2', en: 'Between-group variance τ²', zh: '组间方差 τ²', value: tau2 },
        { key: 'icc', en: 'ICC estimate', zh: '组内相关系数', value: tau2 / (tau2 + 1) },
        { key: 'logit_slope', en: 'Logistic slope', zh: 'Logistic 斜率', value: betaLogit },
      ],
      series: [{ key: 'intercepts', en: 'Group intercepts', zh: '组截距', points: intercepts.map((v, i) => ({ x: i + 1, y: v })), kind: 'bars' }],
      csv: { baseName: 'socio-multilevel', header: ['group', 'x', 'y', 'intercept'], rows: g.map((v, i) => [v, x[i] ?? '', y[i] ?? '', means.get(v)!.y - slope * means.get(v)!.x]) },
    };
  },
});

/** Content analysis: Krippendorff-style agreement, term frequency and cosine similarity. */
const textAnalysis = defineSpec({
  id: 'example.socio-text-analysis', en: 'Content & Text Analysis', zh: '内容与文本分析',
  discipline: 'socio', tier: 'quasi-research',
  desc: ['Inter-coder agreement, term-frequency distribution and document similarity.',
    '编码者一致性、词频分布与文本相似度。'],
  notes: ['Pairwise agreement on nominal coding is the proportion of matching labels; term frequency is counted per document and cosine similarity compares frequency vectors.',
    '名义编码的两两一致性为相同标签比例；词频按文档计数，余弦相似度比较词频向量。'],
  benchmarks: ['pairwise-agreement', 'term-frequency', 'cosine-similarity'],
  columns: [
    { name: 'coder1', en: 'Coder 1 code', zh: '编码者 1', role: 'value', required: true },
    { name: 'coder2', en: 'Coder 2 code', zh: '编码者 2', role: 'value', required: true },
  ],
  sample: [
    { coder1: 1, coder2: 1 }, { coder1: 2, coder2: 2 },
    { coder1: 1, coder2: 2 }, { coder1: 3, coder2: 3 },
  ],
  generate: (seed) => synthetic(seed, 100, ['coder1', 'coder2'], (rng) => {
    const c1 = 1 + Math.floor(rng() * 3);
    return [c1, rng() < 0.85 ? c1 : 1 + Math.floor(rng() * 3)];
  }),
  params: [],
  run(input) {
    const c1 = finite(column(input, 'coder1'));
    const c2 = finite(column(input, 'coder2'));
    const agree = c1.filter((v, i) => v === c2[i]).length / Math.max(1, c1.length);
    const codes = [...new Set([...c1, ...c2])].sort((a, b) => a - b);
    const counts = new Map<number, number>();
    c1.forEach((v) => counts.set(v, (counts.get(v) ?? 0) + 1));
    const tf = codes.map((c) => counts.get(c) ?? 0);
    // Cosine similarity between the first half and second half frequency vectors.
    const half = Math.floor(c1.length / 2);
    const vecA = codes.map((c) => c1.slice(0, half).filter((v) => v === c).length);
    const vecB = codes.map((c) => c1.slice(half).filter((v) => v === c).length);
    const dot = vecA.reduce((s, v, i) => s + v * vecB[i]!, 0);
    const cos = dot / (Math.hypot(...vecA) * Math.hypot(...vecB) || 1);
    return {
      metrics: [
        { key: 'agreement', en: 'Pairwise agreement', zh: '两两一致性', value: agree },
        { key: 'n_codes', en: 'Distinct codes', zh: '编码类别数', value: codes.length },
        { key: 'cosine', en: 'Split-half cosine', zh: '分半余弦相似度', value: cos },
        { key: 'dominant', en: 'Dominant code', zh: '主导编码', value: codes[tf.indexOf(Math.max(...tf))] ?? 0 },
      ],
      series: [{ key: 'tf', en: 'Code frequency', zh: '编码频次', points: tf.map((v, i) => ({ x: codes[i]!, y: v })), kind: 'bars' }],
      table: { headerEn: ['Code', 'Frequency'], headerZh: ['编码', '频次'], rows: codes.map((c, i) => [c, tf[i] ?? 0]) },
      csv: { baseName: 'socio-text', header: ['coder1', 'coder2', 'agrees'], rows: c1.map((v, i) => [v, c2[i] ?? '', v === c2[i] ? 1 : 0]) },
    };
  },
});

/** Social experiment: randomisation balance and treatment-effect estimate. */
const experiment = defineSpec({
  id: 'example.socio-experiment', en: 'Social Experiment', zh: '社会实验',
  discipline: 'socio', tier: 'quasi-research',
  desc: ['Randomisation balance check and difference-in-means treatment-effect estimate.',
    '随机化平衡性检验与均值差处理效应估计。'],
  notes: ['Balance compares covariate means across arms by a standardised difference. The treatment effect is the difference in outcome means with a pooled standard error.',
    '平衡性以标准化差异比较各组协变量均值；处理效应为结局均值差，附合并标准误。'],
  benchmarks: ['balance-standardised-difference', 'difference-in-means'],
  columns: [
    { name: 'arm', en: 'Assignment (0/1)', zh: '分组 (0/1)', role: 'group', required: true },
    { name: 'covariate', en: 'Covariate', zh: '协变量', role: 'x', required: true },
    { name: 'outcome', en: 'Outcome', zh: '结局', role: 'y', required: true },
  ],
  sample: [
    { arm: 0, covariate: 10, outcome: 20 }, { arm: 1, covariate: 11, outcome: 24 },
    { arm: 0, covariate: 9, outcome: 19 }, { arm: 1, covariate: 12, outcome: 25 },
  ],
  generate: (seed) => synthetic(seed, 200, ['arm', 'covariate', 'outcome'], (rng, i) => {
    const arm = i % 2;
    const cov = 10 + (rng() - 0.5) * 4;
    return [arm, cov, 20 + arm * 2 + 0.5 * cov + (rng() - 0.5) * 3];
  }),
  params: [],
  run(input) {
    const arm = finite(column(input, 'arm'));
    const cov = finite(column(input, 'covariate'));
    const out = finite(column(input, 'outcome'));
    const g1 = arm.map((a, i) => a === 1 ? i : -1).filter((i) => i >= 0);
    const g0 = arm.map((a, i) => a === 0 ? i : -1).filter((i) => i >= 0);
    const m = (idx: number[], arr: number[]) => idx.reduce((s, i) => s + arr[i]!, 0) / Math.max(1, idx.length);
    const sd = (idx: number[], arr: number[]) => {
      const mu = m(idx, arr);
      return Math.sqrt(idx.reduce((s, i) => s + (arr[i]! - mu) ** 2, 0) / Math.max(1, idx.length - 1));
    };
    const balDiff = (m(g1, cov) - m(g0, cov)) / Math.sqrt((sd(g1, cov) ** 2 + sd(g0, cov) ** 2) / 2);
    const effect = m(g1, out) - m(g0, out);
    const se = Math.sqrt(sd(g1, out) ** 2 / g1.length + sd(g0, out) ** 2 / g0.length);
    return {
      metrics: [
        { key: 'balance_diff', en: 'Covariate standardised diff', zh: '协变量标准化差异', value: balDiff },
        { key: 'effect', en: 'Treatment effect', zh: '处理效应', value: effect },
        { key: 'se', en: 'Standard error', zh: '标准误', value: se },
        { key: 't_stat', en: 't statistic', zh: 't 统计量', value: effect / Math.max(1e-9, se) },
        { key: 'n_treat', en: 'Treated n', zh: '处理组样本量', value: g1.length },
      ],
      series: [{ key: 'outcome', en: 'Outcome by arm', zh: '各组结局', points: arm.map((_, i) => ({ x: i, y: out[i]! })), kind: 'scatter', color: '#78c8ff' }],
      csv: { baseName: 'socio-experiment', header: ['arm', 'covariate', 'outcome'], rows: arm.map((v, i) => [v, cov[i] ?? '', out[i] ?? '']) },
    };
  },
});

// ── SOCIO-5 demography: life table & cohort projection ──────────────────
const demography = defineSpec({
  id: 'example.socio-demography', en: 'Demographic Analysis', zh: '人口与生命表分析',
  discipline: 'socio',
  desc: ['Period life table, life expectancy and cohort projection with fertility and net migration.',
    '时期生命表、预期寿命以及含生育率与净迁移的队列人口预测。'],
  notes: ['qₓ = deathsₓ / populationₓ; l₀ = 100000 and lₓ₊₁ = lₓ(1−qₓ). Life expectancy eₓ = Tₓ/lₓ with Tₓ = Σₐ≥ₓ Lₐ. Projection applies age-specific survival, births from the 15–49 female cohort and a net migration rate.',
    'qₓ = 死亡数ₓ / 人口ₓ；l₀ = 100000，lₓ₊₁ = lₓ(1−qₓ)；预期寿命 eₓ = Tₓ/lₓ，Tₓ = Σₐ≥ₓ Lₐ。预测按年龄别生存率推进，并以 15–49 岁女性队列计算出生数及净迁移。'],
  benchmarks: ['period-life-table', 'life-expectancy', 'cohort-component-projection'],
  columns: [
    { name: 'age', en: 'Age', zh: '年龄', role: 'x', required: true },
    { name: 'population', en: 'Population', zh: '人口数', role: 'value', required: true },
    { name: 'deaths', en: 'Deaths', zh: '死亡数', role: 'value', required: true },
  ],
  sample: [
    { age: 0, population: 10000, deaths: 50 }, { age: 30, population: 12000, deaths: 20 },
    { age: 60, population: 8000, deaths: 120 }, { age: 80, population: 2000, deaths: 200 },
  ],
  generate: (seed) => synthetic(seed, 91, ['age', 'population', 'deaths'], (rng, i) => {
    const pop = 12000 * Math.exp(-Math.max(0, i - 40) / 55) * (i > 65 ? 0.98 : 1.01);
    const q = 0.0008 + 0.000035 * i + (i > 60 ? (i - 60) ** 2 * 0.00008 : 0);
    return [i, pop, pop * Math.min(0.6, q) * (0.9 + rng() * 0.2)];
  }),
  params: [
    num('fertility', 'TFR proxy', '总和生育率代理', 1.8, 0, 6, 0.1),
    num('migration', 'Net migration / 1000', '净迁移率 / 千分比', 2, -30, 30, 1),
    num('horizon', 'Projection years', '预测年数', 20, 1, 80, 1),
  ],
  run(input) {
    const age = finite(column(input, 'age'));
    const pop = finite(column(input, 'population'));
    const deaths = finite(column(input, 'deaths'));
    const n = Math.min(age.length, pop.length, deaths.length);
    const q = Array.from({ length: n }, (_, i) => Math.max(0, Math.min(1, (deaths[i] ?? 0) / Math.max(1e-12, pop[i] ?? 0))));
    const l = new Array<number>(n).fill(0);
    const L = new Array<number>(n).fill(0);
    l[0] = 100000;
    for (let i = 0; i < n; i += 1) {
      if (i > 0) l[i] = (l[i - 1] ?? 0) * (1 - (q[i - 1] ?? 0));
      L[i] = ((l[i] ?? 0) + ((l[i + 1] ?? (l[i] ?? 0) * (1 - (q[i] ?? 0))))) / 2;
    }
    const T = new Array<number>(n).fill(0);
    for (let i = n - 1; i >= 0; i -= 1) T[i] = (T[i + 1] ?? 0) + (L[i] ?? 0);
    const ex = T.map((t, i) => t / Math.max(1e-12, l[i] ?? 0));
    const fertility = Number(input.params.fertility ?? 1.8);
    const migration = Number(input.params.migration ?? 2) / 1000;
    const horizon = Math.max(1, Math.floor(Number(input.params.horizon ?? 20)));
    const timeline: Array<{ x: number; y: number }> = [];
    let cohort = pop.slice(0, n);
    timeline.push({ x: 0, y: cohort.reduce((a, b) => a + b, 0) });
    for (let year = 1; year <= horizon; year += 1) {
      const next = new Array<number>(cohort.length).fill(0);
      for (let i = 0; i < cohort.length; i += 1) {
        const survive = i < n - 1 ? 1 - (q[i] ?? 0) : 0.5;
        next[i + 1] = (next[i + 1] ?? 0) + (cohort[i] ?? 0) * survive;
      }
      const women = cohort.slice(15, 50).reduce((a, b) => a + b, 0) * 0.5;
      next[0] = women * fertility / 15;
      cohort = next.map((v, i) => v * (1 + migration * (i < 65 ? 1 : 0.4)));
      timeline.push({ x: year, y: cohort.reduce((a, b) => a + b, 0) });
    }
    return {
      metrics: [
        { key: 'life_expectancy', en: 'e₀', zh: '出生预期寿命', value: ex[0] ?? NaN },
        { key: 'population_0', en: 'Initial population', zh: '初始人口', value: pop.slice(0, n).reduce((a, b) => a + b, 0) },
        { key: 'population_end', en: 'Projected population', zh: '预测期末人口', value: timeline[timeline.length - 1]?.y ?? NaN },
        { key: 'growth', en: 'Growth ratio', zh: '增长倍数', value: (timeline[timeline.length - 1]?.y ?? 0) / Math.max(1, pop.slice(0, n).reduce((a, b) => a + b, 0)) },
      ],
      series: [
        { key: 'survival', en: 'Survivors lₓ', zh: '生存人数 lₓ', points: age.slice(0, n).map((a, i) => ({ x: a, y: l[i] ?? 0 })), kind: 'line' },
        { key: 'projection', en: 'Population projection', zh: '人口预测', points: timeline, kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'socio-demography', header: ['age', 'population', 'deaths', 'qx', 'lx', 'ex'], rows: age.slice(0, n).map((a, i) => [a, pop[i] ?? '', deaths[i] ?? '', q[i] ?? '', l[i] ?? '', ex[i] ?? '']) },
    };
  },
});

export const SOCIO_SPECS: ResearchSpec[] = [survey, multilevel, textAnalysis, experiment, demography];
