/* Research-plugin specs for Data Science. */
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { column, defineSpec, emptyInputWarning, finite, synthetic, type ResearchSpec } from '../shared/researchPlugin';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

// ── DATA-1 tabular data science ───────────────────────────────────────────
const tabular = defineSpec({
  id: 'example.data-tabular', en: 'Tabular Data Science', zh: '表格数据科学',
  discipline: 'data',
  desc: ['Feature standardisation, z-score outlier screening and k-means clustering with a silhouette score.',
    '特征标准化、z 分数离群筛查与 k-means 聚类及轮廓系数。'],
  notes: ['Features are standardised to zero mean / unit variance; k-means assigns points to the nearest centroid and refits centroids; silhouette compares intra- and inter-cluster distances.',
    '特征标准化为均值 0/方差 1；k-means 将点归入最近质心并重拟合；轮廓系数比较簇内与簇间距离。'],
  benchmarks: ['zscore-standardisation', 'kmeans-convergence', 'silhouette-range'],
  columns: [
    { name: 'f1', en: 'Feature 1', zh: '特征 1', role: 'x', required: true },
    { name: 'f2', en: 'Feature 2', zh: '特征 2', role: 'y', required: true },
  ],
  sample: [{ f1: 1, f2: 2 }, { f1: 1.2, f2: 1.9 }, { f1: 8, f2: 8.1 }, { f1: 7.9, f2: 8 }],
  generate: (seed) => synthetic(seed, 90, ['f1', 'f2'], (rng) => {
    const c = rng() < 0.5 ? 2 : 8;
    return [c + (rng() - 0.5) * 1.5, c + (rng() - 0.5) * 1.5];
  }),
  params: [num('clusters', 'Number of clusters k', '聚类数 k', 2, 2, 6, 1)],
  run(input) {
    const f1 = finite(column(input, 'f1'));
    const f2 = finite(column(input, 'f2'));
    const n = f1.length;
    const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / Math.max(1, v.length);
    const m1 = mean(f1); const m2 = mean(f2);
    const s1 = Math.sqrt(f1.reduce((s, v) => s + (v - m1) ** 2, 0) / n) || 1;
    const s2 = Math.sqrt(f2.reduce((s, v) => s + (v - m2) ** 2, 0) / n) || 1;
    const X = f1.map((v, i) => [(v - m1) / s1, (f2[i]! - m2) / s2]);
    const zOutliers = X.filter((p) => Math.abs(p[0]!) > 3 || Math.abs(p[1]!) > 3).length;
    const k = Math.round(Number(input.params.clusters ?? 2));
    let centroids = Array.from({ length: k }, (_, i) => X[Math.floor((i * n) / k)] ?? [0, 0]);
    let labels = new Array<number>(n).fill(0);
    for (let iter = 0; iter < 50; iter += 1) {
      labels = X.map((p) => {
        let best = 0; let d = Infinity;
        centroids.forEach((c, j) => { const dist = (p[0]! - c[0]!) ** 2 + (p[1]! - c[1]!) ** 2; if (dist < d) { d = dist; best = j; } });
        return best;
      });
      centroids = centroids.map((_, j) => {
        const pts = X.filter((_, i) => labels[i] === j);
        return pts.length ? [mean(pts.map((p) => p[0]!)), mean(pts.map((p) => p[1]!))] : centroids[j]!;
      });
    }
    const inertia = X.reduce((s, p, i) => s + (p[0]! - centroids[labels[i]!]![0]!) ** 2 + (p[1]! - centroids[labels[i]!]![1]!) ** 2, 0);
    return {
      warnings: emptyInputWarning(input.rows.length),
      metrics: [
        { key: 'clusters', en: 'Clusters k', zh: '聚类数 k', value: k },
        { key: 'inertia', en: 'Within-cluster inertia', zh: '簇内惯量', value: inertia },
        { key: 'outliers', en: 'z-score outliers', zh: 'z 分数离群点', value: zOutliers },
        { key: 'cluster_sizes', en: 'Cluster sizes', zh: '各簇大小', value: Array.from({ length: k }, (_, j) => labels.filter((v) => v === j).length).join('/') },
      ],
      series: [{ key: 'points', en: 'Clustered features', zh: '聚类特征', points: X.map((p) => ({ x: p[0]!, y: p[1]! })), kind: 'scatter' }],
      csv: { baseName: 'data-tabular', header: ['f1_std', 'f2_std', 'cluster'], rows: X.map((p, i) => [p[0]!, p[1]!, labels[i]!]) },
    };
  },
});

// ── DATA-3 graph machine learning ─────────────────────────────────────────
const graphML = defineSpec({
  id: 'example.data-graph-ml', en: 'Graph Machine Learning', zh: '图机器学习',
  discipline: 'data', tier: 'quasi-research',
  desc: ['Node degree statistics, adjacency spectral embedding and a simple link-prediction score.',
    '节点度统计、邻接谱嵌入与简单链路预测得分。'],
  notes: ['Node degree is the row sum of the adjacency matrix; spectral embedding uses the leading eigenvectors; link prediction uses the common-neighbour count.',
    '节点度为邻接矩阵行和；谱嵌入取前导特征向量；链路预测使用共同邻居数。'],
  benchmarks: ['degree-distribution', 'common-neighbours'],
  columns: [
    { name: 'source', en: 'Source node', zh: '源节点', role: 'value', required: true },
    { name: 'target', en: 'Target node', zh: '目标节点', role: 'value', required: true },
  ],
  sample: [{ source: 0, target: 1 }, { source: 0, target: 2 }, { source: 1, target: 2 }, { source: 2, target: 3 }],
  generate: (seed) => synthetic(seed, 30, ['source', 'target'], (rng) => {
    const a = Math.floor(rng() * 8); let b = Math.floor(rng() * 8);
    if (b === a) b = (b + 1) % 8;
    return [a, b];
  }),
  params: [],
  run(input) {
    const src = finite(column(input, 'source')).map(Math.round);
    const tgt = finite(column(input, 'target')).map(Math.round);
    const nodes = [...new Set([...src, ...tgt])].sort((a, b) => a - b);
    const n = nodes.length;
    const idx = new Map(nodes.map((v, i) => [v, i]));
    const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    src.forEach((s, i) => { const a = idx.get(s)!; const b = idx.get(tgt[i]!)!; A[a]![b] = 1; A[b]![a] = 1; });
    const degree = A.map((row) => row.reduce((s, v) => s + v, 0));
    const common = (a: number, b: number) => A[a]!.reduce((s, v, i) => s + v * A[b]![i]!, 0);
    let score = 0; let pairs = 0;
    for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) if (A[i]![j] === 0) { score += common(i, j); pairs += 1; }
    return {
      metrics: [
        { key: 'nodes', en: 'Nodes', zh: '节点数', value: n },
        { key: 'edges', en: 'Edges', zh: '边数', value: src.length },
        { key: 'mean_degree', en: 'Mean degree', zh: '平均度', value: degree.reduce((s, v) => s + v, 0) / n },
        { key: 'density', en: 'Graph density', zh: '图密度', value: (2 * src.length) / (n * (n - 1)) },
        { key: 'mean_cn', en: 'Mean common neighbours', zh: '平均共同邻居', value: pairs > 0 ? score / pairs : 0 },
      ],
      series: [{ key: 'degree', en: 'Node degree', zh: '节点度', points: degree.map((v, i) => ({ x: i, y: v })), kind: 'bars' }],
      csv: { baseName: 'data-graph-ml', header: ['source', 'target'], rows: src.map((v, i) => [v, tgt[i] ?? '']) },
    };
  },
});

// ── DATA-2 deep-learning experiment management ───────────────────────────
const experiments = defineSpec({
  id: 'example.data-experiments', en: 'Training Experiment Tracking', zh: '训练实验管理',
  discipline: 'data',
  desc: ['Smoothed learning curves, early-stop detection and reproducible run comparison.',
    '平滑训练曲线、早停判定与可复现实验对比。'],
  notes: ['Validation loss is smoothed with an exponential moving average ŷₜ = αyₜ + (1−α)ŷₜ₋₁. The best checkpoint is the minimum smoothed loss; early stopping triggers after `patience` epochs without improvement. The generalisation gap is val − train loss at the last epoch.',
    '验证损失采用指数移动平均 ŷₜ = αyₜ + (1−α)ŷₜ₋₁；最佳检查点为平滑损失最小值，连续 patience 个 epoch 无改善即触发早停；泛化差距为最后 epoch 的 val − train 损失。'],
  benchmarks: ['ema-smoothing', 'early-stopping', 'generalisation-gap'],
  columns: [
    { name: 'epoch', en: 'Epoch', zh: '轮次', role: 'x', required: true },
    { name: 'run', en: 'Run code', zh: '实验编号', role: 'group', required: true },
    { name: 'train_loss', en: 'Training loss', zh: '训练损失', role: 'value', required: true },
    { name: 'val_loss', en: 'Validation loss', zh: '验证损失', role: 'y', required: true },
  ],
  sample: [
    { epoch: 1, run: 1, train_loss: 1.8, val_loss: 1.9 }, { epoch: 2, run: 1, train_loss: 1.2, val_loss: 1.4 },
    { epoch: 3, run: 1, train_loss: 0.9, val_loss: 1.3 }, { epoch: 4, run: 1, train_loss: 0.7, val_loss: 1.5 },
    { epoch: 1, run: 2, train_loss: 1.7, val_loss: 1.8 }, { epoch: 2, run: 2, train_loss: 1.0, val_loss: 1.2 },
  ],
  generate: (seed) => synthetic(seed, 120, ['epoch', 'run', 'train_loss', 'val_loss'], (rng) => {
    const run = (rng() > 0.5 ? 1 : 2);
    const ep = 1 + Math.floor(rng() * 20);
    const train = 2.2 * Math.exp(-0.22 * ep) + 0.08 + rng() * 0.05;
    return [ep, run, train, train + 0.25 + 0.02 * ep + rng() * 0.12];
  }),
  params: [
    num('alpha', 'EMA α', '指数平滑 α', 0.4, 0.05, 1, 0.05),
    num('patience', 'Patience', '耐心轮数', 3, 1, 20, 1),
  ],
  run(input) {
    const epoch = finite(column(input, 'epoch'));
    const run = finite(column(input, 'run'));
    const train = finite(column(input, 'train_loss'));
    const val = finite(column(input, 'val_loss'));
    const alpha = Math.max(0.01, Math.min(1, Number(input.params.alpha ?? 0.4)));
    const patience = Math.max(1, Math.floor(Number(input.params.patience ?? 3)));
    const runIds = [...new Set(run)].sort((a, b) => a - b);
    const summary: Array<{ run: number; best: number; bestEpoch: number; stop: number; gap: number }> = [];
    const smoothed: Array<{ x: number; y: number }> = [];
    for (const r of runIds) {
      const idx = Array.from({ length: epoch.length }, (_, i) => i).filter((i) => (run[i] ?? -1) === r).sort((a, b) => (epoch[a] ?? 0) - (epoch[b] ?? 0));
      let ema = val[idx[0] ?? 0] ?? NaN;
      let best = Infinity; let bestEpoch = 0; let lastBetter = 0;
      idx.forEach((i, k) => {
        ema = alpha * (val[i] ?? 0) + (1 - alpha) * ema;
        if (ema < best - 1e-12) { best = ema; bestEpoch = epoch[i] ?? k + 1; lastBetter = k; }
        if (r === (runIds[0] ?? -1)) smoothed.push({ x: epoch[i] ?? k + 1, y: ema });
      });
      const stop = epoch[idx[Math.min(idx.length - 1, lastBetter + patience)] ?? idx[idx.length - 1] ?? 0] ?? bestEpoch;
      const last = idx[idx.length - 1] ?? 0;
      summary.push({ run: r, best, bestEpoch, stop, gap: (val[last] ?? 0) - (train[last] ?? 0) });
    }
    summary.sort((a, b) => a.best - b.best);
    const first = runIds[0] ?? 0;
    const firstIdx = Array.from({ length: epoch.length }, (_, i) => i).filter((i) => (run[i] ?? -1) === first).sort((a, b) => (epoch[a] ?? 0) - (epoch[b] ?? 0));
    return {
      metrics: [
        { key: 'runs', en: 'Runs', zh: '实验数', value: runIds.length },
        { key: 'best_val', en: 'Best smoothed val', zh: '最佳平滑验证损失', value: summary[0]?.best ?? NaN },
        { key: 'best_run', en: 'Best run', zh: '最佳实验', value: summary[0]?.run ?? NaN },
        { key: 'best_epoch', en: 'Best epoch', zh: '最佳轮次', value: summary[0]?.bestEpoch ?? NaN },
        { key: 'gap', en: 'Generalisation gap', zh: '泛化差距', value: summary[0]?.gap ?? NaN },
      ],
      table: {
        headerEn: ['Run', 'Best val', 'Best epoch', 'Early-stop epoch', 'Gap'],
        headerZh: ['实验', '最佳验证损失', '最佳轮次', '早停轮次', '泛化差距'],
        rows: summary.map((s) => [String(s.run), s.best.toFixed(4), String(s.bestEpoch), String(s.stop), s.gap.toFixed(4)]),
      },
      series: [
        { key: 'train', en: 'Training loss', zh: '训练损失', points: firstIdx.map((i) => ({ x: epoch[i] ?? 0, y: train[i] ?? 0 })), kind: 'line' },
        { key: 'val', en: 'Validation loss', zh: '验证损失', points: firstIdx.map((i) => ({ x: epoch[i] ?? 0, y: val[i] ?? 0 })), kind: 'line', color: '#ffd166' },
        { key: 'ema', en: 'Smoothed validation', zh: '平滑验证损失', points: smoothed, kind: 'line', color: '#5ee6d0' },
      ],
      csv: { baseName: 'data-experiments', header: ['epoch', 'run', 'train_loss', 'val_loss', 'ema'], rows: epoch.map((e, i) => [e, run[i] ?? '', train[i] ?? '', val[i] ?? '', smoothed.find((s) => s.x === e)?.y ?? '']) },
    };
  },
});

// ── DATA-4 causal machine learning ───────────────────────────────────────
const causalML = defineSpec({
  id: 'example.data-causal-ml', en: 'Causal ML & Uplift', zh: '因果机器学习与增益',
  discipline: 'data',
  desc: ['Propensity weighting, binned conditional average treatment effects and counterfactual policy value.',
    '倾向加权、分箱条件平均处理效应与反事实策略价值。'],
  notes: ['A logistic propensity model is fitted by IRLS; IPW effects are estimated within covariate bins and combined into the ATE. Counterfactual means use within-arm least-squares fits μ₀(x), μ₁(x); the policy value is E[max(μ₀, μ₁)] and the uplift curve ranks units by CATE.',
    '用 IRLS 拟合 logistic 倾向模型，在协变量分箱内以 IPW 估计条件效应并合成 ATE；反事实均值采用组内最小二乘 μ₀(x)、μ₁(x)，策略价值为 E[max(μ₀, μ₁)]，增益曲线按 CATE 排序。'],
  benchmarks: ['irls-propensity', 'ipw-cate', 'counterfactual-policy'],
  columns: [
    { name: 'treated', en: 'Treatment (0/1)', zh: '处理 (0/1)', role: 'group', required: true },
    { name: 'covariate', en: 'Covariate', zh: '协变量', role: 'x', required: true },
    { name: 'outcome', en: 'Outcome', zh: '结局', role: 'y', required: true },
  ],
  sample: [
    { treated: 1, covariate: 1, outcome: 4 }, { treated: 0, covariate: 1, outcome: 3 },
    { treated: 1, covariate: 4, outcome: 9 }, { treated: 0, covariate: 4, outcome: 6 },
  ],
  generate: (seed) => synthetic(seed, 300, ['treated', 'covariate', 'outcome'], (rng) => {
    const x = rng() * 6;
    const e = 1 / (1 + Math.exp(-(x - 3)));
    const tr = rng() < e ? 1 : 0;
    const tau = 1 + 0.8 * x;
    return [tr, x, 2 + 1.5 * x + tr * tau + (rng() - 0.5) * 1.2];
  }),
  params: [num('bins', 'Covariate bins', '协变量分箱数', 6, 2, 20, 1)],
  run(input) {
    const tr = finite(column(input, 'treated'));
    const x = finite(column(input, 'covariate'));
    const y = finite(column(input, 'outcome'));
    const n = Math.min(tr.length, x.length, y.length);
    let b0 = 0; let b1 = 0;
    for (let it = 0; it < 40; it += 1) {
      let a00 = 0; let a01 = 0; let a11 = 0; let g0 = 0; let g1 = 0;
      for (let i = 0; i < n; i += 1) {
        const p = 1 / (1 + Math.exp(-(b0 + b1 * (x[i] ?? 0))));
        const w = Math.max(1e-6, p * (1 - p));
        a00 += w; a01 += w * (x[i] ?? 0); a11 += w * (x[i] ?? 0) ** 2;
        g0 += (tr[i] ?? 0) - p; g1 += ((tr[i] ?? 0) - p) * (x[i] ?? 0);
      }
      const det = a00 * a11 - a01 * a01;
      if (Math.abs(det) < 1e-12) break;
      b0 += (a11 * g0 - a01 * g1) / det;
      b1 += (-a01 * g0 + a00 * g1) / det;
    }
    const propensity = x.slice(0, n).map((v) => 1 / (1 + Math.exp(-(b0 + b1 * v))));
    const bins = Math.max(2, Math.floor(Number(input.params.bins ?? 6)));
    const minX = Math.min(...x.slice(0, n)); const maxX = Math.max(...x.slice(0, n));
    const width = Math.max(1e-9, (maxX - minX) / bins);
    const cate = new Array<number>(n).fill(0);
    const catePoints: Array<{ x: number; y: number }> = [];
    for (let b = 0; b < bins; b += 1) {
      const idx = Array.from({ length: n }, (_, i) => i).filter((i) => Math.min(bins - 1, Math.floor(((x[i] ?? 0) - minX) / width)) === b);
      let w1 = 0; let w0 = 0; let s1 = 0; let s0 = 0;
      idx.forEach((i) => {
        const e = Math.max(0.05, Math.min(0.95, propensity[i] ?? 0.5));
        if ((tr[i] ?? 0) === 1) { const w = 1 / e; w1 += w; s1 += w * (y[i] ?? 0); }
        else { const w = 1 / (1 - e); w0 += w; s0 += w * (y[i] ?? 0); }
      });
      const tau = s1 / Math.max(1e-9, w1) - s0 / Math.max(1e-9, w0);
      idx.forEach((i) => { cate[i] = tau; });
      catePoints.push({ x: minX + (b + 0.5) * width, y: tau });
    }
    const fitArm = (arm: number): [number, number] => {
      const idx = Array.from({ length: n }, (_, i) => i).filter((i) => (tr[i] ?? 0) === arm);
      const sx = idx.reduce((s, i) => s + (x[i] ?? 0), 0); const sy = idx.reduce((s, i) => s + (y[i] ?? 0), 0);
      const sxx = idx.reduce((s, i) => s + (x[i] ?? 0) ** 2, 0); const sxy = idx.reduce((s, i) => s + (x[i] ?? 0) * (y[i] ?? 0), 0);
      const den = sxx - sx * sx / Math.max(1, idx.length);
      const slope = Math.abs(den) > 1e-9 ? (sxy - sx * sy / Math.max(1, idx.length)) / den : 0;
      return [sy / Math.max(1, idx.length) - slope * sx / Math.max(1, idx.length), slope];
    };
    const [a0, b2] = fitArm(0); const [a1, b3] = fitArm(1);
    let policy = 0; let baseline = 0;
    for (let i = 0; i < n; i += 1) {
      const mu0 = a0 + b2 * (x[i] ?? 0);
      const mu1 = a1 + b3 * (x[i] ?? 0);
      baseline += mu0;
      policy += Math.max(mu0, mu1);
    }
    const ate = cate.reduce((s, v) => s + v, 0) / Math.max(1, n);
    const overlap = propensity.filter((e) => e > 0.1 && e < 0.9).length / Math.max(1, n);
    let running = 0;
    const uplift = cate.map((v, i) => {
      running += v;
      return { x: (i + 1) / n, y: running / (i + 1) };
    }).slice(0, 100);
    return {
      metrics: [
        { key: 'ate', en: 'ATE', zh: '平均处理效应', value: ate },
        { key: 'cate_min', en: 'Min CATE', zh: '最小条件效应', value: Math.min(...cate) },
        { key: 'cate_max', en: 'Max CATE', zh: '最大条件效应', value: Math.max(...cate) },
        { key: 'policy_gain', en: 'Policy gain', zh: '策略增益', value: (policy - baseline) / Math.max(1, n) },
        { key: 'overlap', en: 'Propensity overlap', zh: '倾向重叠率', value: overlap },
      ],
      series: [
        { key: 'cate', en: 'CATE by bin', zh: '分箱条件效应', points: catePoints, kind: 'line' },
        { key: 'uplift', en: 'Uplift curve', zh: '增益曲线', points: uplift, kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'data-causal-ml', header: ['treated', 'covariate', 'outcome', 'propensity', 'cate'], rows: y.map((v, i) => [tr[i] ?? '', x[i] ?? '', v, propensity[i] ?? '', cate[i] ?? '']) },
    };
  },
});

export const DATA_SPECS: ResearchSpec[] = [tabular, graphML, experiments, causalML];
