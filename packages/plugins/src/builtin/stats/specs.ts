/* Research-plugin specs for Statistics. */
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { column, defineSpec, emptyInputWarning, finite, synthetic, type ResearchSpec } from '../shared/researchPlugin';
import { fitLinearModel, normalCritical } from '../shared/inference';
import { bootstrapRows } from '../shared/bootstrap';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

/** Standard normal CDF (Abramowitz–Stegun 7.1.26), accurate to ~1e-7. */
function normCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp(-z * z / 2);
  const p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

/** Inverse standard normal CDF by bisection — deterministic, no lookup tables. */
function normQuantile(p: number): number {
  const target = Math.max(1e-9, Math.min(1 - 1e-9, p));
  let lo = -12; let hi = 12;
  for (let i = 0; i < 90; i += 1) {
    const mid = (lo + hi) / 2;
    if (normCdf(mid) < target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// ── STATS-1 data cleaning ─────────────────────────────────────────────────
const cleaning = defineSpec({
  id: 'example.stats-cleaning', en: 'Data Cleaning & Imputation', zh: '数据清洗与插补',
  discipline: 'stats',
  desc: ['Missingness profiling, outlier detection and mean/median imputation with an audit summary.',
    '缺失模式分析、离群检测与均值/中位数插补及审计摘要。'],
  notes: ['Outliers are flagged beyond median ± 3·1.4826·MAD; imputation replaces non-finite cells with the column median or mean and reports the count.',
    '离群点定义为超出 中位数 ± 3·1.4826·MAD；插补用列中位数或均值替换非有限单元格并报告数量。'],
  benchmarks: ['mad-outlier-flag', 'median-imputation', 'missingness-rate'],
  columns: [
    { name: 'x', en: 'Numeric column x', zh: '数值列 x', role: 'y', required: true },
  ],
  sample: [{ x: 1 }, { x: 2 }, { x: 3 }, { x: 100 }],
  generate: (seed) => synthetic(seed, 50, ['x'], (rng, i) => [i % 10 === 0 ? 100 : 5 + (rng() - 0.5) * 2]),
  primaryMetric: 'outliers',
  params: [
    {
      key: 'method', label: 'Imputation', labelI18n: { 'zh-CN': '插补方法', 'en-US': 'Imputation' },
      type: 'select', value: 'median',
      options: [{ value: 'median', label: 'Median' }, { value: 'mean', label: 'Mean' }],
    },
  ],
  run(input) {
    const raw = column(input, 'x');
    const valid = finite(raw);
    const sorted = [...valid].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)] ?? 0;
    const mean = valid.reduce((s, v) => s + v, 0) / Math.max(1, valid.length);
    const mad = sorted.map((v) => Math.abs(v - med)).sort((a, b) => a - b)[Math.floor(sorted.length / 2)] ?? 1;
    const upper = med + 3 * 1.4826 * mad;
    const lower = med - 3 * 1.4826 * mad;
    const fill = String(input.params.method ?? 'median') === 'mean' ? mean : med;
    const imputed = raw.map((v) => Number.isFinite(v) ? v : fill);
    const outliers = valid.filter((v) => v > upper || v < lower).length;
    return {
      warnings: emptyInputWarning(input.rows.length),
      metrics: [
        { key: 'n', en: 'Rows', zh: '行数', value: raw.length },
        { key: 'missing', en: 'Missing cells', zh: '缺失单元格', value: raw.length - valid.length },
        { key: 'missing_rate', en: 'Missing rate', zh: '缺失率', value: (raw.length - valid.length) / Math.max(1, raw.length) },
        { key: 'outliers', en: 'Outliers flagged', zh: '离群点数', value: outliers },
        { key: 'impute_value', en: 'Imputation value', zh: '插补值', value: fill },
      ],
      series: [
        { key: 'raw', en: 'Raw', zh: '原始', points: raw.map((v, i) => ({ x: i, y: v })), kind: 'scatter' },
        { key: 'clean', en: 'Imputed', zh: '插补后', points: imputed.map((v, i) => ({ x: i, y: v })), kind: 'line', color: '#5ee6d0' },
      ],
      csv: { baseName: 'stats-cleaning', header: ['index', 'raw', 'imputed'], rows: raw.map((v, i) => [i, Number.isFinite(v) ? v : '', imputed[i] ?? '']) },
    };
  },
});

// ── STATS-2 regression modelling ─────────────────────────────────────────
const regression = defineSpec({
  id: 'example.stats-regression', en: 'Regression Modelling', zh: '回归建模',
  discipline: 'stats',
  desc: ['Multiple linear regression with coefficient table, standard errors, t-statistics, p-values, confidence intervals and model diagnostics.',
    '多元线性回归，含系数表、标准误、t 统计量、p 值、置信区间与模型诊断。'],
  notes: ['OLS: β = (XᵀX)⁻¹Xᵀy; covariance = σ²(XᵀX)⁻¹ with σ² = SSE/(n−k). HC1/HC3 switch to a White sandwich for heteroskedasticity. Intervals use the Student-t critical value at the chosen confidence level.',
    'OLS：β = (XᵀX)⁻¹Xᵀy；协方差 = σ²(XᵀX)⁻¹，σ² = SSE/(n−k)。HC1/HC3 改用 White 三明治估计处理异方差。区间使用所选置信水平下的 Student-t 临界值。'],
  benchmarks: ['ols-coefficients', 'residual-standard-error', 'r-squared', 'coefficient-p-values'],
  columns: [
    { name: 'y', en: 'Outcome y', zh: '因变量 y', role: 'y', required: true },
    { name: 'x1', en: 'Predictor x1', zh: '预测变量 x1', role: 'x', required: true },
    { name: 'x2', en: 'Predictor x2', zh: '预测变量 x2', role: 'value' },
  ],
  sample: [{ y: 5, x1: 1, x2: 2 }, { y: 7, x1: 2, x2: 1 }, { y: 9, x1: 3, x2: 4 }],
  generate: (seed) => synthetic(seed, 60, ['y', 'x1', 'x2'], (rng) => {
    const a = rng() * 10; const b = rng() * 10;
    return [2 + 1.5 * a + 0.5 * b + (rng() - 0.5) * 2, a, b];
  }),
  primaryMetric: 'r2',
  params: [
    {
      key: 'confidence', label: 'Confidence level', labelI18n: { 'zh-CN': '置信水平', 'en-US': 'Confidence level' },
      type: 'range', min: 0.5, max: 0.999, step: 0.005, value: 0.95,
    },
    {
      key: 'covariance', label: 'Standard errors', labelI18n: { 'zh-CN': '标准误估计', 'en-US': 'Standard errors' },
      type: 'select', value: 'classical',
      options: [
        { value: 'classical', label: 'Classical', labelI18n: { 'zh-CN': '经典', 'en-US': 'Classical' } },
        { value: 'hc1', label: 'HC1 (robust)', labelI18n: { 'zh-CN': 'HC1（稳健）', 'en-US': 'HC1 (robust)' } },
        { value: 'hc3', label: 'HC3 (robust)', labelI18n: { 'zh-CN': 'HC3（稳健）', 'en-US': 'HC3 (robust)' } },
      ],
    },
    {
      key: 'ridgeLambda', label: 'Ridge λ', labelI18n: { 'zh-CN': '岭惩罚 λ', 'en-US': 'Ridge λ' },
      type: 'range', min: 0, max: 10, step: 0.1, value: 0,
    },
    {
      key: 'useX2', label: 'Include x2', labelI18n: { 'zh-CN': '纳入 x2', 'en-US': 'Include x2' },
      type: 'checkbox', value: true,
    },
  ],
  run(input) {
    const yAll = column(input, 'y');
    const x1All = column(input, 'x1');
    const x2All = column(input, 'x2');
    // Keep only the rows where every used column is finite; report how many
    // rows the analysis actually used.
    const useX2 = input.params.useX2 !== false
      && x2All.length === yAll.length
      && new Set(x2All.filter(Number.isFinite)).size > 1;
    const rows: Array<{ y: number; x1: number; x2: number }> = [];
    for (let i = 0; i < yAll.length; i += 1) {
      const yv = yAll[i]!;
      const a = x1All[i];
      if (!Number.isFinite(yv) || a === undefined || !Number.isFinite(a)) continue;
      const b = x2All[i];
      if (useX2 && (b === undefined || !Number.isFinite(b))) continue;
      rows.push({ y: yv, x1: a, x2: b ?? 0 });
    }
    const y = rows.map((r) => r.y);
    const predictors = useX2
      ? [rows.map((r) => r.x1), rows.map((r) => r.x2)]
      : [rows.map((r) => r.x1)];
    const confidence = Number(input.params.confidence ?? 0.95);
    const covariance = String(input.params.covariance ?? 'classical') as 'classical' | 'hc1' | 'hc3';
    const ridgeLambda = Number(input.params.ridgeLambda ?? 0);

    const fit = fitLinearModel(y, predictors, {
      confidenceLevel: confidence,
      covariance,
      ridgeLambda,
      termNames: useX2 ? ['const', 'x1', 'x2'] : ['const', 'x1'],
    });

    if (!fit) {
      return {
        metrics: [
          { key: 'r2', en: 'R²', zh: 'R²', value: NaN },
          { key: 'n', en: 'Rows used', zh: '参与分析行数', value: rows.length },
        ],
        warnings: [
          ['The design matrix could not be solved — check for collinear or degenerate predictors.',
            '设计矩阵无法求解，请检查预测变量是否共线或退化。'],
        ],
      };
    }

    const warnings: Array<[string, string]> = fit.warnings.map((w) => [w.en, w.zh]);
    if (rows.length < yAll.length) {
      warnings.push([
        `${yAll.length - rows.length} row(s) dropped because a used cell was missing.`,
        `因使用到的单元格缺失，丢弃了 ${yAll.length - rows.length} 行。`,
      ]);
    }

    return {
      metrics: [
        { key: 'r2', en: 'R²', zh: 'R²', value: fit.r2 },
        { key: 'adj_r2', en: 'Adjusted R²', zh: '调整 R²', value: fit.adjustedR2 },
        { key: 'sigma', en: 'Residual σ', zh: '残差 σ', value: fit.residualStdError },
        { key: 'coefficients', en: 'Coefficients', zh: '系数个数', value: fit.k },
        { key: 'n', en: 'Rows used', zh: '参与分析行数', value: fit.n },
        { key: 'rmse', en: 'RMSE', zh: 'RMSE', value: Math.sqrt(fit.sigma2) },
        { key: 'aic', en: 'AIC', zh: 'AIC', value: fit.aic },
        { key: 'bic', en: 'BIC', zh: 'BIC', value: fit.bic },
        { key: 'durbin_watson', en: 'Durbin–Watson', zh: 'Durbin–Watson', value: fit.durbinWatson },
        { key: 'condition_number', en: 'Condition number', zh: '条件数', value: fit.conditionNumber },
        { key: 'max_leverage', en: 'Max leverage', zh: '最大杠杆值', value: Math.max(...fit.leverage) },
        { key: 'conf_level', en: 'Confidence level', zh: '置信水平', value: confidence },
      ],
      table: {
        headerEn: ['Term', 'Estimate', 'Std. error', 't', 'p', `CI ${(confidence * 100).toFixed(1)}% low`, `CI ${(confidence * 100).toFixed(1)}% high`],
        headerZh: ['项', '估计值', '标准误', 't 值', 'p 值', `${(confidence * 100).toFixed(1)}% 置信下限`, `${(confidence * 100).toFixed(1)}% 置信上限`],
        rows: fit.coefficients.map((c) => [
          c.name,
          c.estimate.toFixed(5),
          Number.isFinite(c.stdError) ? c.stdError.toFixed(5) : '—',
          Number.isFinite(c.tStatistic) ? c.tStatistic.toFixed(3) : '—',
          Number.isFinite(c.pValue) ? (c.pValue < 1e-4 ? '<0.0001' : c.pValue.toFixed(4)) : '—',
          Number.isFinite(c.ciLower) ? c.ciLower.toFixed(5) : '—',
          Number.isFinite(c.ciUpper) ? c.ciUpper.toFixed(5) : '—',
        ]),
      },
      series: [
        { key: 'y', en: 'Observed', zh: '观测', points: y.map((v, i) => ({ x: i, y: v })), kind: 'scatter' },
        { key: 'fit', en: 'Fitted', zh: '拟合', points: fit.fitted.map((v, i) => ({ x: i, y: v })), kind: 'line', color: '#ffd166' },
        { key: 'resid', en: 'Residual', zh: '残差', points: fit.residuals.map((v, i) => ({ x: i, y: v })), kind: 'scatter', color: '#ef6f6c' },
      ],
      csv: {
        baseName: 'stats-regression',
        header: ['index', 'y', 'fitted', 'residual', 'leverage'],
        rows: y.map((v, i) => [i, v, fit.fitted[i] ?? '', fit.residuals[i] ?? '', fit.leverage[i] ?? '']),
      },
      ...(warnings.length ? { warnings } : {}),
    };
  },
});

// ── STATS-4 causal inference ─────────────────────────────────────────────
const causal = defineSpec({
  id: 'example.stats-causal', en: 'Causal Inference', zh: '因果推断',
  discipline: 'stats', tier: 'quasi-research',
  desc: ['Propensity-score overlap weighting and inverse-probability-weighted average treatment effect with a bootstrap interval.',
    '倾向得分重叠加权与逆概率加权平均处理效应，含 Bootstrap 置信区间。'],
  notes: ['A logistic propensity model predicts treatment from covariates; IPW weights treated by 1/e and controls by 1/(1−e). The ATT is the weighted mean difference. A percentile bootstrap over rows gives the interval.',
    'Logistic 倾向模型由协变量预测处理；IPW 对处理组加权 1/e、对照组加权 1/(1−e)；ATT 为加权均值差。行级 Bootstrap 给出置信区间。'],
  benchmarks: ['propensity-logistic', 'ipw-att', 'overlap-diagnostic', 'att-bootstrap-interval'],
  columns: [
    { name: 'treated', en: 'Treatment (0/1)', zh: '处理 (0/1)', role: 'group', required: true },
    { name: 'covariate', en: 'Covariate', zh: '协变量', role: 'x', required: true },
    { name: 'outcome', en: 'Outcome', zh: '结局', role: 'y', required: true },
  ],
  sample: [{ treated: 1, covariate: 2, outcome: 8 }, { treated: 0, covariate: 1, outcome: 5 }],
  generate: (seed) => synthetic(seed, 250, ['treated', 'covariate', 'outcome'], (rng) => {
    const cov = rng() * 5;
    const tr = rng() < 1 / (1 + Math.exp(-(cov - 2.5))) ? 1 : 0;
    return [tr, cov, 3 + 2 * cov + 2 * tr + (rng() - 0.5) * 2];
  }),
  primaryMetric: 'att',
  params: [
    {
      key: 'trim', label: 'Propensity trimming', labelI18n: { 'zh-CN': '倾向得分截断', 'en-US': 'Propensity trimming' },
      type: 'range', min: 0.01, max: 0.2, step: 0.01, value: 0.05,
    },
    {
      key: 'bootstrap', label: 'Bootstrap replicates', labelI18n: { 'zh-CN': 'Bootstrap 重抽样次数', 'en-US': 'Bootstrap replicates' },
      type: 'range', min: 0, max: 1000, step: 50, value: 200,
    },
    {
      key: 'confidence', label: 'Confidence level', labelI18n: { 'zh-CN': '置信水平', 'en-US': 'Confidence level' },
      type: 'range', min: 0.5, max: 0.999, step: 0.005, value: 0.95,
    },
  ],
  run(input) {
    const trAll = column(input, 'treated');
    const covAll = column(input, 'covariate');
    const outAll = column(input, 'outcome');
    const trim = Math.min(0.2, Math.max(0.01, Number(input.params.trim ?? 0.05)));
    const replicates = Math.max(0, Math.floor(Number(input.params.bootstrap ?? 200)));
    const confidence = Math.min(0.999, Math.max(0.5, Number(input.params.confidence ?? 0.95)));
    const seed = Number(input.params.seed ?? 42) >>> 0;

    // Rows where every used column is finite.
    const rows: number[][] = [];
    for (let i = 0; i < trAll.length; i += 1) {
      const t = trAll[i]!; const c = covAll[i]; const o = outAll[i];
      if (!Number.isFinite(t) || c === undefined || !Number.isFinite(c)) continue;
      if (o === undefined || !Number.isFinite(o)) continue;
      rows.push([t, c, o]);
    }
    if (rows.length < 10) {
      return {
        metrics: [
          { key: 'att', en: 'IPW ATT', zh: 'IPW 平均处理效应', value: NaN },
          { key: 'n', en: 'Units', zh: '个体数', value: rows.length },
        ],
        warnings: [['Too few complete rows for a propensity model.', '完整行数过少，无法拟合倾向模型。']],
      };
    }

    /** Logistic propensity by IRLS: p = sigmoid(b0 + b1·cov). */
    const fitPropensity = (data: number[][]) => {
      let b0 = 0; let b1 = 0;
      let converged = false;
      for (let it = 0; it < 100; it += 1) {
        let a00 = 0; let a01 = 0; let a11 = 0; let g0 = 0; let g1 = 0;
        for (const [ty, cx] of data) {
          const p = 1 / (1 + Math.exp(-(b0 + b1 * cx!)));
          const w = Math.max(1e-6, p * (1 - p));
          a00 += w; a01 += w * cx!; a11 += w * cx! ** 2;
          g0 += ty! - p; g1 += (ty! - p) * cx!;
        }
        const det = a00 * a11 - a01 * a01;
        if (Math.abs(det) < 1e-12) break;
        const d0 = (a11 * g0 - a01 * g1) / det;
        const d1 = (-a01 * g0 + a00 * g1) / det;
        b0 += d0; b1 += d1;
        if (Math.hypot(d0, d1) < 1e-8) { converged = true; break; }
      }
      return { b0, b1, converged };
    };

    const propensityOf = (data: number[][], b0: number, b1: number) =>
      data.map((r) => 1 / (1 + Math.exp(-(b0 + b1 * r[1]!))));

    /** IPW average treatment effect on the treated. */
    const attOf = (data: number[][], e: number[]) => {
      let wSum1 = 0; let wSum0 = 0; let y1 = 0; let y0 = 0;
      for (let i = 0; i < data.length; i += 1) {
        const raw = e[i]!;
        if (!Number.isFinite(raw)) continue;
        const p = Math.min(1 - trim, Math.max(trim, raw));
        if (data[i]![0] === 1) { const w = 1 / p; wSum1 += w; y1 += w * data[i]![2]!; }
        else { const w = 1 / (1 - p); wSum0 += w; y0 += w * data[i]![2]!; }
      }
      if (wSum1 <= 0 || wSum0 <= 0) return NaN;
      return y1 / wSum1 - y0 / wSum0;
    };

    const model = fitPropensity(rows);
    const propensity = propensityOf(rows, model.b0, model.b1);
    const att = attOf(rows, propensity);

    const inBand = propensity.filter((e) => e > trim && e < 1 - trim).length;
    const overlap = inBand / propensity.length;

    const warnings: Array<[string, string]> = [];
    if (!model.converged) {
      warnings.push(['The propensity model did not converge within 100 IRLS iterations.', '倾向模型在 100 次 IRLS 迭代内未收敛。']);
    }
    if (overlap < 0.5) {
      warnings.push([
        `Only ${(overlap * 100).toFixed(0)}% of units have overlapping propensity — the causal estimate is fragile.`,
        `仅 ${(overlap * 100).toFixed(0)}% 的个体倾向得分重叠，因果估计较为脆弱。`,
      ]);
    }

    let ciLower = NaN;
    let ciUpper = NaN;
    let bootSe = NaN;
    let validReplicates = 0;
    if (replicates >= 20) {
      const boot = bootstrapRows(rows, (sample) => {
        const m = fitPropensity(sample);
        return attOf(sample, propensityOf(sample, m.b0, m.b1));
      }, { replicates, seed, confidenceLevel: confidence });
      ciLower = boot.ciLower;
      ciUpper = boot.ciUpper;
      bootSe = boot.stdError;
      validReplicates = boot.validReplicates;
      if (boot.failedReplicates > 0) {
        warnings.push([
          `${boot.failedReplicates} bootstrap replicate(s) produced no finite estimate and were excluded.`,
          `${boot.failedReplicates} 次 Bootstrap 重抽样未能给出有限估计，已被剔除。`,
        ]);
      }
      if (validReplicates > 0 && ciLower <= 0 && ciUpper >= 0) {
        warnings.push(['The ATT interval contains zero — no detectable effect at this confidence level.', 'ATT 置信区间包含零，在该置信水平下未检出效应。']);
      }
    }

    return {
      metrics: [
        { key: 'att', en: 'IPW ATT', zh: 'IPW 平均处理效应', value: att },
        { key: 'att_ci_low', en: `ATT lower ${(confidence * 100).toFixed(0)}%`, zh: `ATT 下限 ${(confidence * 100).toFixed(0)}%`, value: ciLower },
        { key: 'att_ci_high', en: `ATT upper ${(confidence * 100).toFixed(0)}%`, zh: `ATT 上限 ${(confidence * 100).toFixed(0)}%`, value: ciUpper },
        { key: 'att_se', en: 'Bootstrap SE', zh: 'Bootstrap 标准误', value: bootSe },
        { key: 'overlap', en: 'Propensity overlap', zh: '倾向得分重叠率', value: overlap },
        { key: 'propensity_slope', en: 'Propensity slope', zh: '倾向模型斜率', value: model.b1 },
        { key: 'n', en: 'Units', zh: '个体数', value: rows.length },
        { key: 'trimmed', en: 'Trim threshold', zh: '截断阈值', value: trim },
        { key: 'bootstrap_valid', en: 'Valid replicates', zh: '有效重抽样次数', value: validReplicates },
      ],
      table: {
        headerEn: ['Quantity', 'Value'],
        headerZh: ['量', '数值'],
        rows: [
          ['ATT', att.toFixed(4)],
          [`Lower ${(confidence * 100).toFixed(0)}%`, Number.isFinite(ciLower) ? ciLower.toFixed(4) : '—'],
          [`Upper ${(confidence * 100).toFixed(0)}%`, Number.isFinite(ciUpper) ? ciUpper.toFixed(4) : '—'],
          ['Bootstrap SE', Number.isFinite(bootSe) ? bootSe.toFixed(4) : '—'],
          ['Overlap', overlap.toFixed(3)],
        ],
      },
      series: [
        { key: 'prop', en: 'Propensity score', zh: '倾向得分', points: rows.map((r, i) => ({ x: r[1]!, y: propensity[i]! })), kind: 'scatter' },
      ],
      csv: {
        baseName: 'stats-causal',
        header: ['treated', 'covariate', 'outcome', 'propensity'],
        rows: rows.map((r, i) => [r[0]!, r[1]!, r[2]!, propensity[i] ?? '']),
      },
      ...(warnings.length ? { warnings } : {}),
    };
  },
});

// ── STATS-3 power & sample size ───────────────────────────────────────────
const powerSpec = defineSpec({
  id: 'example.stats-power', en: 'Power & Sample Size', zh: '统计功效与样本量',
  discipline: 'stats',
  desc: ['Power and required sample size for t, proportion, ANOVA and survival designs.',
    't 检验、比例检验、方差分析与生存设计的功效及所需样本量。'],
  notes: ['Normal approximation to non-central t: power = Φ(λ − z₁₋α/₂) + Φ(−λ − z₁₋α/₂), with λ = d√n for one sample and d√(n/2) for two samples. Survival uses the Schoenfeld events approximation; ANOVA uses the non-centrality λ = f²n.',
    '采用非中心 t 的正态近似：power = Φ(λ − z₁₋α/₂) + Φ(−λ − z₁₋α/₂)，单样本 λ = d√n，双样本 λ = d√(n/2)；生存分析使用 Schoenfeld 事件数近似，方差分析使用非中心参数 λ = f²n。'],
  benchmarks: ['normal-approximation-power', 'sample-size-bisection', 'schoenfeld-events'],
  columns: [
    { name: 'n', en: 'Planned n', zh: '计划样本量', role: 'x', required: true },
    { name: 'effect', en: 'Effect size', zh: '效应量', role: 'y', required: true },
  ],
  sample: [{ n: 30, effect: 0.5 }, { n: 60, effect: 0.5 }, { n: 100, effect: 0.3 }],
  generate: (seed) => synthetic(seed, 40, ['n', 'effect'], (rng) => [20 + Math.floor(rng() * 180), 0.2 + rng() * 0.8]),
  params: [
    {
      key: 'test', label: 'Design', labelI18n: { 'zh-CN': '设计类型', 'en-US': 'Design' },
      type: 'select', value: 'two-sample-t',
      options: [
        { value: 'two-sample-t', label: 'Two-sample t' },
        { value: 'one-sample-t', label: 'One-sample t' },
        { value: 'proportion', label: 'Proportion (Cohen h)' },
        { value: 'anova', label: 'ANOVA (Cohen f)' },
        { value: 'survival', label: 'Survival (log HR)' },
      ],
    },
    num('alpha', 'Significance α', '显著性水平 α', 0.05, 0.001, 0.2, 0.005),
    num('target', 'Target power', '目标功效', 0.8, 0.5, 0.99, 0.01),
  ],
  run(input) {
    const test = String(input.params.test ?? 'two-sample-t');
    const alpha = Number(input.params.alpha ?? 0.05);
    const target = Number(input.params.target ?? 0.8);
    const zc = normQuantile(1 - alpha / 2);
    const powerOf = (n: number, effect: number): number => {
      let lambda: number;
      if (test === 'one-sample-t') lambda = effect * Math.sqrt(n);
      else if (test === 'anova') lambda = effect * effect * n;
      else if (test === 'survival') lambda = Math.abs(effect) * Math.sqrt(Math.max(1, n * 0.5) * 0.25);
      else lambda = effect * Math.sqrt(n / 2);
      if (test === 'anova') return normCdf(Math.sqrt(lambda) - zc);
      return Math.max(0, Math.min(1, normCdf(lambda - zc) + normCdf(-lambda - zc)));
    };
    const ns = finite(column(input, 'n'));
    const effects = finite(column(input, 'effect'));
    const powers = ns.map((n, i) => powerOf(n, effects[i] ?? 0));
    const effect = effects[0] ?? 0.5;
    let lo = 2; let hi = 200000;
    for (let i = 0; i < 70; i += 1) {
      const mid = (lo + hi) / 2;
      if (powerOf(mid, effect) < target) lo = mid; else hi = mid;
    }
    const required = Math.ceil((lo + hi) / 2);
    const maxN = Math.max(100, ...ns);
    const curve = Array.from({ length: 60 }, (_, i) => {
      const n = 2 + (i / 59) * (maxN - 2);
      return { x: n, y: powerOf(n, effect) };
    });
    return {
      warnings: emptyInputWarning(input.rows.length),
      metrics: [
        { key: 'n_required', en: 'Required n', zh: '所需样本量', value: required },
        { key: 'mean_power', en: 'Mean power', zh: '平均功效', value: powers.reduce((s, v) => s + v, 0) / Math.max(1, powers.length) },
        { key: 'alpha', en: 'α', zh: 'α', value: alpha },
        { key: 'critical_z', en: 'Critical z', zh: '临界 z', value: zc },
      ],
      table: { headerEn: ['Design', 'Target power', 'Required n'], headerZh: ['设计', '目标功效', '所需样本量'], rows: [[test, target.toFixed(2), String(required)]] },
      series: [{ key: 'power', en: 'Power curve', zh: '功效曲线', points: curve, kind: 'line' }],
      csv: { baseName: 'stats-power', header: ['n', 'effect', 'power'], rows: ns.map((n, i) => [n, effects[i] ?? '', powers[i] ?? '']) },
    };
  },
});

// ── STATS-5 complex survey statistics ────────────────────────────────────
const survey = defineSpec({
  id: 'example.stats-survey', en: 'Complex Survey Statistics', zh: '复杂抽样统计',
  discipline: 'stats',
  desc: ['Design-weighted totals and Taylor-linearised variance for stratified cluster samples.',
    '分层整群抽样的设计加权总量与 Taylor 线性化方差。'],
  notes: ['The Hajek ratio estimator is Σwᵢyᵢ / Σwᵢ. Variance is computed from cluster residuals within strata, and the design effect compares it with the simple-random-sample variance s²/n.',
    '采用 Hájek 比率估计量 Σwᵢyᵢ / Σwᵢ；方差由层内整群残差计算，设计效应将其与简单随机抽样方差 s²/n 对比。'],
  benchmarks: ['hajek-ratio', 'taylor-linearisation', 'design-effect'],
  columns: [
    { name: 'strata', en: 'Stratum code', zh: '层代码', role: 'group', required: true },
    { name: 'cluster', en: 'Cluster code', zh: '整群代码', role: 'group', required: true },
    { name: 'weight', en: 'Design weight', zh: '设计权重', role: 'value', required: true },
    { name: 'value', en: 'Survey value', zh: '调查值', role: 'y', required: true },
  ],
  sample: [
    { strata: 1, cluster: 1, weight: 2, value: 4 }, { strata: 1, cluster: 1, weight: 2, value: 6 },
    { strata: 1, cluster: 2, weight: 2, value: 8 }, { strata: 2, cluster: 3, weight: 3, value: 5 },
    { strata: 2, cluster: 3, weight: 3, value: 7 }, { strata: 2, cluster: 4, weight: 3, value: 9 },
  ],
  generate: (seed) => synthetic(seed, 240, ['strata', 'cluster', 'weight', 'value'], (rng, i) => {
    const h = (i % 4) + 1;
    return [h, Math.floor(i / 12) + 1, 1 + h * 0.5, 10 + h * 2 + (rng() - 0.5) * 6];
  }),
  primaryMetric: 'weighted_mean',
  params: [
    {
      key: 'confidence', label: 'Confidence level', labelI18n: { 'zh-CN': '置信水平', 'en-US': 'Confidence level' },
      type: 'range', min: 0.5, max: 0.999, step: 0.005, value: 0.95,
    },
    {
      key: 'estimator', label: 'Estimator', labelI18n: { 'zh-CN': '估计量', 'en-US': 'Estimator' },
      type: 'select', value: 'hajek',
      options: [
        { value: 'hajek', label: 'Hájek ratio', labelI18n: { 'zh-CN': 'Hájek 比率', 'en-US': 'Hájek ratio' } },
        { value: 'weighted-mean', label: 'Weighted mean', labelI18n: { 'zh-CN': '加权均值', 'en-US': 'Weighted mean' } },
      ],
    },
  ],
  run(input) {
    const h = finite(column(input, 'strata'));
    const c = finite(column(input, 'cluster'));
    const w = finite(column(input, 'weight'));
    const y = finite(column(input, 'value'));
    const confidence = Math.min(0.999, Math.max(0.5, Number(input.params.confidence ?? 0.95)));
    const estimator = String(input.params.estimator ?? 'hajek') === 'weighted-mean' ? 'weighted-mean' : 'hajek';
    const wSum = w.reduce((s, v) => s + v, 0);
    const total = y.reduce((s, v, i) => s + v * (w[i] ?? 0), 0);
    const mean = total / Math.max(1e-12, wSum);
    const residual = y.map((v, i) => (v - mean) * (w[i] ?? 0));
    const strataCodes = [...new Set(h)];
    let variance = 0;
    for (const s of strataCodes) {
      const idx = h.map((v, i) => v === s ? i : -1).filter((i) => i >= 0);
      const clusters = [...new Set(idx.map((i) => c[i] ?? 0))];
      const sums = clusters.map((cl) => idx.filter((i) => (c[i] ?? 0) === cl).reduce((acc, i) => acc + (residual[i] ?? 0), 0));
      const grand = sums.reduce((a, b) => a + b, 0) / Math.max(1, sums.length);
      const m = Math.max(2, idx.length);
      const v = (m / (m - 1)) * sums.reduce((acc, s2) => acc + (s2 - grand) ** 2, 0) / Math.max(1, sums.length - 1);
      variance += v / (wSum * wSum);
    }
    const n = Math.max(1, y.length);
    const mu = y.reduce((a, b) => a + b, 0) / n;
    const srsVar = y.reduce((a, b) => a + (b - mu) ** 2, 0) / Math.max(1, n - 1) / n;
    const deff = srsVar > 0 ? variance / srsVar : NaN;
    // The Hájek ratio is the ratio estimator; the weighted mean is the
    // (unbiased for a known mean) alternative with a different variance.
    // Hajek: the ratio of weighted totals, sum(w*y)/sum(w).
    // Weighted mean: sum(w*y)/n — the unbiased alternative when the weights are
    // known and the unweighted denominator is the right one.
    const estimate = estimator === 'hajek' ? mean : total / Math.max(1, y.length);
    const se = Math.sqrt(Math.max(0, variance));
    const critical = normalCritical(1 - confidence);
    const nEff = Number.isFinite(deff) && deff > 0 ? n / deff : NaN;
    const clusterCount = new Set(c).size;
    const warnings: Array<[string, string]> = [];
    if (clusterCount < 30) {
      warnings.push([
        `Only ${clusterCount} cluster(s): a complex design needs many clusters for a reliable variance.`,
        `仅 ${clusterCount} 个整群：复杂抽样设计需要足够多的整群才能得到可靠方差。`,
      ]);
    }
    if (Number.isFinite(deff) && deff > 2) {
      warnings.push([
        `The design effect is ${deff.toFixed(2)} — clustering inflated the variance ${deff.toFixed(1)}× versus simple random sampling.`,
        `设计效应为 ${deff.toFixed(2)}，整群抽样使方差相对简单随机抽样放大了 ${deff.toFixed(1)} 倍。`,
      ]);
    }
    return {
      metrics: [
        { key: 'weighted_mean', en: 'Weighted mean', zh: '加权均值', value: mean },
        { key: 'estimate', en: estimator === 'hajek' ? 'Hajek estimate' : 'Weighted-mean estimate', zh: estimator === 'hajek' ? 'Hájek 估计' : '加权均值估计', value: estimate },
        { key: 'ci_low', en: `Lower ${(confidence * 100).toFixed(0)}%`, zh: `${(confidence * 100).toFixed(0)}% 置信下限`, value: estimate - critical * se },
        { key: 'ci_high', en: `Upper ${(confidence * 100).toFixed(0)}%`, zh: `${(confidence * 100).toFixed(0)}% 置信上限`, value: estimate + critical * se },
        { key: 'effective_n', en: 'Effective sample size', zh: '有效样本量', value: nEff },
        { key: 'clusters', en: 'Clusters', zh: '整群数', value: clusterCount },
        { key: 'estimated_total', en: 'Estimated total', zh: '总量估计', value: total },
        { key: 'se', en: 'Design SE', zh: '设计标准误', value: Math.sqrt(Math.max(0, variance)) },
        { key: 'deff', en: 'Design effect', zh: '设计效应', value: deff },
        { key: 'strata', en: 'Strata', zh: '层数', value: strataCodes.length },
      ],
      series: [{
        key: 'strata-means', en: 'Stratum means', zh: '各层均值',
        points: strataCodes.map((s) => {
          const idx = h.map((v, i) => v === s ? i : -1).filter((i) => i >= 0);
          const sw = idx.reduce((acc, i) => acc + (w[i] ?? 0), 0);
          return { x: s, y: idx.reduce((acc, i) => acc + (y[i] ?? 0) * (w[i] ?? 0), 0) / Math.max(1e-12, sw) };
        }), kind: 'bars',
      }],
      csv: { baseName: 'stats-survey', header: ['strata', 'cluster', 'weight', 'value', 'residual'], rows: y.map((v, i) => [h[i] ?? '', c[i] ?? '', w[i] ?? '', v, residual[i] ?? '']) },
      ...(warnings.length ? { warnings } : {}),
    };
  },
});

// ── STATS-6 spatial & network statistics ─────────────────────────────────
const spatialStats = defineSpec({
  id: 'example.stats-spatial', en: 'Spatial & Network Statistics', zh: '空间与网络统计',
  discipline: 'stats',
  desc: ["Moran's I with a seeded permutation null for spatial autocorrelation in point data.",
    '点数据空间自相关的 Moran’s I 与固定种子置换零分布。'],
  notes: ["The neighbourhood is the k nearest neighbours of each observation, row-standardised. Weights are inverse distances 1/dᵖ (or equal). Moran's I = (n/S₀)·Σᵢⱼwᵢⱼ(yᵢ−ȳ)(yⱼ−ȳ)/Σᵢ(yᵢ−ȳ)². The p-value comes from seeded label permutations, so it is exactly reproducible.",
    '邻域为每个观测的 k 个最近邻并做行标准化；权重取距离倒数 1/dᵖ（或等权重）。Moran’s I = (n/S₀)·Σᵢⱼwᵢⱼ(yᵢ−ȳ)(yⱼ−ȳ)/Σᵢ(yᵢ−ȳ)²。p 值来自固定种子的标签置换，完全可复现。'],
  benchmarks: ['morans-i', 'permutation-null', 'row-standardised-weights'],
  columns: [
    { name: 'x', en: 'Coordinate x', zh: '坐标 x', role: 'x', required: true },
    { name: 'y', en: 'Coordinate y', zh: '坐标 y', role: 'y', required: true },
    { name: 'value', en: 'Measured value', zh: '观测值', role: 'value', required: true },
  ],
  sample: [{ x: 0, y: 0, value: 1 }, { x: 1, y: 0, value: 2 }, { x: 0, y: 1, value: 4 }, { x: 1, y: 1, value: 8 }],
  generate: (seed) => synthetic(seed, 60, ['x', 'y', 'value'], (rng) => {
    const x = rng() * 10; const y = rng() * 10;
    return [x, y, 3 + 0.6 * x + 0.3 * y + (rng() - 0.5) * 2];
  }),
  primaryMetric: 'morans_i',
  params: [
    num('permutations', 'Permutations', '置换次数', 199, 49, 999, 50),
    {
      key: 'weightScheme', label: 'Spatial weights', labelI18n: { 'zh-CN': '空间权重', 'en-US': 'Spatial weights' },
      type: 'select', value: 'inverse-distance',
      options: [
        { value: 'inverse-distance', label: 'Inverse distance', labelI18n: { 'zh-CN': '距离倒数', 'en-US': 'Inverse distance' } },
        { value: 'knn', label: 'Equal weights', labelI18n: { 'zh-CN': '等权重', 'en-US': 'Equal weights' } },
      ],
    },
    num('power', 'Distance power p', '距离幂次 p', 1, 1, 4, 1),
    num('neighbours', 'Neighbours k', '近邻数 k', 5, 1, 20, 1),
  ],
  run(input) {
    const xs = finite(column(input, 'x'));
    const ys = finite(column(input, 'y'));
    const vals = finite(column(input, 'value'));
    const n = Math.min(xs.length, ys.length, vals.length);
    const v = vals.slice(0, n);
    const mu = v.reduce((a, b) => a + b, 0) / Math.max(1, n);
    const scheme = String(input.params.weightScheme ?? 'inverse-distance');
    const power = Math.min(4, Math.max(1, Number(input.params.power ?? 1)));
    const k = Math.min(Math.max(1, n - 1), Math.floor(Number(input.params.neighbours ?? 5)));
    // Distances between every pair of observations.
    const dist: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) {
        if (i === j) continue;
        dist[i]![j] = Math.hypot((xs[i] ?? 0) - (xs[j] ?? 0), (ys[i] ?? 0) - (ys[j] ?? 0));
      }
    }
    // The neighbourhood is the k nearest neighbours of every observation —
    // the usual spatial-statistics choice. Within that neighbourhood the
    // weights are either inverse distances (1/dᵖ) or equal.
    const W: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let i = 0; i < n; i += 1) {
      const order = [...Array(n).keys()]
        .filter((j) => j !== i)
        .sort((a, b) => dist[i]![a]! - dist[i]![b]!);
      for (const j of order.slice(0, k)) {
        const d = dist[i]![j]!;
        W[i]![j] = scheme === 'knn' ? 1 : (d > 1e-12 ? 1 / d ** power : 0);
      }
      const rowSum = W[i]!.reduce((a, b) => a + b, 0);
      if (rowSum > 0) W[i] = W[i]!.map((z) => z / rowSum);
    }
    const s0 = W.reduce((a, row) => a + row.reduce((b, z) => b + z, 0), 0);
    const moran = (labels: number[]): number => {
      let num2 = 0; let den = 0;
      for (let i = 0; i < n; i += 1) {
        den += (labels[i]! - mu) ** 2;
        for (let j = 0; j < n; j += 1) num2 += W[i]![j]! * (labels[i]! - mu) * (labels[j]! - mu);
      }
      return den > 0 ? (n / Math.max(1e-12, s0)) * (num2 / den) : NaN;
    };
    const observed = moran(v);
    let state = (input.seed >>> 0) || 1;
    const rnd = (): number => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
    const count = Math.max(20, Math.floor(Number(input.params.permutations ?? 199)));
    let extreme = 0; const nulls: number[] = [];
    for (let p = 0; p < count; p += 1) {
      const shuffled = [...v];
      for (let i = shuffled.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rnd() * (i + 1));
        const tmp = shuffled[i]!; shuffled[i] = shuffled[j]!; shuffled[j] = tmp;
      }
      const m = moran(shuffled);
      nulls.push(m);
      if (Number.isFinite(m) && Number.isFinite(observed) && Math.abs(m) >= Math.abs(observed)) extreme += 1;
    }
    const nullMean = nulls.reduce((a, b) => a + b, 0) / Math.max(1, nulls.length);
    const nullSd = Math.sqrt(nulls.reduce((a, b) => a + (b - nullMean) ** 2, 0) / Math.max(1, nulls.length - 1));
    const pValue = (extreme + 1) / (count + 1);
    const warnings: Array<[string, string]> = [];
    if (n < 10) {
      warnings.push([
        `Only ${n} observation(s): Moran's I has very little power on a small sample.`,
        `仅 ${n} 个观测值，Moran’s I 在小样本上几乎没有检验功效。`,
      ]);
    }
    if (pValue > 0.1 && Number.isFinite(observed)) {
      warnings.push([
        `The permutation p-value is ${pValue.toFixed(3)} — no significant spatial autocorrelation at this scheme.`,
        `置换 p 值为 ${pValue.toFixed(3)}，在该权重方案下没有显著的空间自相关。`,
      ]);
    }
    return {
      metrics: [
        { key: 'morans_i', en: "Moran's I", zh: 'Moran’s I', value: observed },
        { key: 'expected_i', en: 'Expected I', zh: '期望 I', value: -1 / Math.max(1, n - 1) },
        { key: 'z_score', en: 'Permutation z', zh: '置换 z 值', value: nullSd > 0 ? (observed - nullMean) / nullSd : NaN },
        { key: 'p_value', en: 'Permutation p', zh: '置换 p 值', value: pValue },
        { key: 'null_mean', en: 'Null mean', zh: '零分布均值', value: nullMean },
        { key: 'null_sd', en: 'Null SD', zh: '零分布标准差', value: nullSd },
        { key: 'weight_scheme', en: 'Weight scheme', zh: '权重方案', value: scheme },
      ],
      series: [
        { key: 'values', en: 'Value field', zh: '数值场', points: v.map((_, i) => ({ x: xs[i] ?? 0, y: ys[i] ?? 0 })), kind: 'scatter' },
        { key: 'null', en: 'Permutation null', zh: '置换零分布', points: nulls.map((z, i) => ({ x: i, y: z })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'stats-spatial', header: ['x', 'y', 'value'], rows: v.map((z, i) => [xs[i] ?? '', ys[i] ?? '', z]) },
      ...(warnings.length ? { warnings } : {}),
    };
  },
});

export const STATS_SPECS: ResearchSpec[] = [cleaning, regression, causal, powerSpec, survey, spatialStats];
