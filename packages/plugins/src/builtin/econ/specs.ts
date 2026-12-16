/* Research-plugin specs for Economics & Finance. */
// All kernels are pure TypeScript; see shared/researchPlugin.ts for the shell.

import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { normalInv } from '@ergalics/sci-kernels/stats/special';
import { meanOf, sdOf, ols } from '../shared/chartStats';
import { fitLinearModel } from '../shared/inference';
import {
  column,
  finite,
  synthetic,
  type ResearchRunInput,
  type ResearchRunOutput,
  type ResearchSpec,
} from '../shared/researchPlugin';

const num = (
  key: string, en: string, zh: string, value: number, min: number, max: number, step: number,
): ParamDefinition => ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

// ── ECON-2: time-series econometrics ───────────────────────────────────────
function adfRegression(series: number[], lags: number) {
  const diff: number[] = [];
  const level: number[] = [];
  const lagged: number[][] = [];
  for (let t = 1; t < series.length; t += 1) {
    const dy = series[t]! - series[t - 1]!;
    const row: number[] = [series[t - 1]!];
    for (let l = 1; l <= lags; l += 1) row.push((series[t - l] ?? 0) - (series[t - l - 1] ?? 0));
    diff.push(dy); level.push(1); lagged.push(row);
  }
  const design = lagged.map((row) => [1, ...row]);
  const p = design[0]?.length ?? 0;
  const k = p;
  const n = diff.length;
  if (n <= k) return null;
  const xtx = Array.from({ length: p }, (_, a) => Array.from({ length: p }, (_, b) =>
    design.reduce((s, row) => s + row[a]! * row[b]!, 0)));
  const xty = Array.from({ length: p }, (_, a) => design.reduce((s, row, i) => s + row[a]! * diff[i]!, 0));
  // Gaussian elimination with partial pivoting.
  const m = xtx.map((row, i) => [...row, xty[i]!]);
  for (let c = 0; c < p; c += 1) {
    let pivot = c;
    for (let r = c + 1; r < p; r += 1) if (Math.abs(m[r]![c]!) > Math.abs(m[pivot]![c]!)) pivot = r;
    [m[c], m[pivot]] = [m[pivot]!, m[c]!];
    if (Math.abs(m[c]![c]!) < 1e-12) return null;
    for (let r = c + 1; r < p; r += 1) {
      const f = m[r]![c]! / m[c]![c]!;
      for (let j = c; j <= p; j += 1) m[r]![j] = m[r]![j]! - f * m[c]![j]!;
    }
  }
  const beta = new Array<number>(p).fill(0);
  for (let r = p - 1; r >= 0; r -= 1) {
    beta[r] = (m[r]![p]! - m[r]!.slice(r + 1, p).reduce((s, v, i) => s + v * beta[r + 1 + i]!, 0)) / m[r]![r]!;
  }
  const fitted = design.map((row) => row.reduce((s, v, j) => s + v * beta[j]!, 0));
  const resid = diff.map((v, i) => v - fitted[i]!);
  const ssr = resid.reduce((s, e) => s + e * e, 0);
  const sigma2 = ssr / (n - p);
  // Inverse of xtx via Gauss-Jordan for the DF t-statistic on the level term.
  const aug = xtx.map((row, i) => [...row.map((_, j) => (i === j ? 1 : 0)), ...row]);
  const wide = 2 * p;
  for (let c = 0; c < p; c += 1) {
    let pivot = c;
    for (let r = c + 1; r < p; r += 1) if (Math.abs(aug[r]![c]!) > Math.abs(aug[pivot]![c]!)) pivot = r;
    [aug[c], aug[pivot]] = [aug[pivot]!, aug[c]!];
    const d = aug[c]![c]!;
    for (let j = 0; j < wide; j += 1) aug[c]![j] = aug[c]![j]! / d;
    for (let r = 0; r < p; r += 1) {
      if (r === c) continue;
      const f = aug[r]![c]!;
      for (let j = 0; j < wide; j += 1) aug[r]![j] = aug[r]![j]! - f * aug[c]![j]!;
    }
  }
  const inv = aug.map((row) => row.slice(0, p));
  const se1 = Math.sqrt(Math.max(0, sigma2 * inv[1]![1]!));
  const t = se1 > 0 ? beta[1]! / se1 : NaN;
  return { t, rho: 1 + beta[1]!, ssr, n, k: p, residual: resid };
}

const econTimeseries: ResearchSpec = {
  id: 'example.econ-timeseries', en: 'Econometric Time Series', zh: '时间序列计量',
  descEn: 'Augmented Dickey–Fuller unit-root test, Engle–Granger cointegration and volatility persistence.',
  descZh: 'ADF 单位根检验、Engle–Granger 协整与波动率持续性分析。',
  discipline: 'econ',
  notesEn: 'ADF regresses Δy on yₜ₋₁, a constant and lagged differences; the t-statistic is checked against MacKinnon critical values. Cointegration applies ADF to the OLS residual of y on x.',
  notesZh: 'ADF 将 Δy 对 yₜ₋₁、常数项与滞后差分回归，t 统计量与 MacKinnon 临界值比较；协整对 y 对 x 的 OLS 残差再做 ADF。',
  benchmarks: ['adf-unit-root', 'adf-stationary-rejection', 'cointegration-residual'],
  columns: [
    { name: 'y', en: 'y', zh: '因变量', role: 'y', required: true },
    { name: 'x', en: 'x', zh: '协整变量', role: 'value', required: true },
  ],
  sample: [
    { y: 1.0, x: 0.8 }, { y: 1.4, x: 1.1 }, { y: 1.3, x: 1.2 }, { y: 1.9, x: 1.6 },
    { y: 2.2, x: 1.9 }, { y: 2.0, x: 1.8 }, { y: 2.6, x: 2.2 }, { y: 2.9, x: 2.5 },
  ],
  generate: (seed) => synthetic(seed, 120, ['y', 'x'], (rng, i) => {
    const x = 0.5 * i * 0.1 + (rng() - 0.5) * 0.6;
    return [x + 0.3 + (rng() - 0.5) * 0.4, x];
  }),
  primaryMetric: 'adf_t',
  params: [
    num('lags', 'ADF lags', 'ADF 滞后阶数', 2, 0, 8, 1),
    num('hacLag', 'HAC bandwidth', 'HAC 带宽', 3, 0, 12, 1),
    num('confidence', 'Confidence level', '置信水平', 0.95, 0.5, 0.999, 0.005),
    {
      key: 'covariance', label: 'Standard errors', labelI18n: { 'zh-CN': '标准误估计', 'en-US': 'Standard errors' },
      type: 'select', value: 'hac',
      options: [
        { value: 'hac', label: 'HAC (Newey–West)' },
        { value: 'classical', label: 'Classical' },
        { value: 'hc1', label: 'HC1' },
        { value: 'hc3', label: 'HC3' },
      ],
    },
    {
      key: 'cointegration', label: 'Cointegration test', labelI18n: { 'zh-CN': '协整检验', 'en-US': 'Cointegration test' },
      type: 'checkbox', value: true,
    },
  ],
  run(input: ResearchRunInput): ResearchRunOutput {
    const y = finite(column(input, 'y'));
    const x = finite(column(input, 'x'));
    const lags = Number(input.params.lags ?? 2);
    const hacLag = Number(input.params.hacLag ?? 3);
    const confidence = Math.min(0.999, Math.max(0.5, Number(input.params.confidence ?? 0.95)));
    const covariance = String(input.params.covariance ?? 'hac') as 'classical' | 'hc1' | 'hc3' | 'hac';
    const testCointegration = input.params.cointegration !== false;
    const adf = adfRegression(y, lags);

    // The cointegration regression is a real linear model: coefficients with
    // standard errors, an interval and the usual diagnostics.
    const paired: number[] = [];
    const pairedX: number[] = [];
    for (let i = 0; i < Math.min(y.length, x.length); i += 1) {
      paired.push(y[i]!);
      pairedX.push(x[i]!);
    }
    const fit = paired.length >= 4
      ? fitLinearModel(paired, [pairedX], {
        confidenceLevel: confidence,
        covariance,
        hacLag,
        termNames: ['const', 'x'],
      })
      : null;
    const resid = fit ? fit.residuals : null;
    const cog = resid && testCointegration ? adfRegression(resid, lags) : null;

    const gammaVol = y.slice(1).map((v, i) => (v - y[i]!) ** 2);
    const warnings: Array<[string, string]> = [];
    if (fit) {
      for (const w of fit.warnings) warnings.push([w.en, w.zh]);
    }
    if (y.length < 30) {
      warnings.push([
        `Only ${y.length} observation(s): unit-root tests need a long series to have usable power.`,
        `仅 ${y.length} 个观测值，单位根检验需要更长的时间序列才有足够检验功效。`,
      ]);
    }
    if (adf && adf.t > -2.9) {
      warnings.push([
        'The ADF statistic does not reject a unit root at the 5% level — the series looks non-stationary.',
        'ADF 统计量在 5% 水平下不能拒绝单位根，序列看起来非平稳。',
      ]);
    }
    if (cog && cog.t > -2.9) {
      warnings.push([
        'The cointegration residual does not reject a unit root — the two series may not be cointegrated.',
        '协整残差不能拒绝单位根，两个序列可能不存在协整关系。',
      ]);
    }

    const metrics = [
      { key: 'adf_t', en: 'ADF t', zh: 'ADF t 值', value: adf?.t ?? NaN },
      { key: 'rho', en: 'ρ estimate', zh: 'ρ 估计', value: adf?.rho ?? NaN },
      { key: 'coint_t', en: 'Cointegration t', zh: '协整 t 值', value: cog?.t ?? NaN },
      { key: 'vol_persist', en: 'Volatility persistence', zh: '波动持续性', value: meanOf(gammaVol.slice(-20)) / Math.max(1e-12, meanOf(gammaVol)) },
      { key: 'n', en: 'Observations', zh: '样本量', value: y.length },
    ];
    if (fit) {
      const slope = fit.coefficients[1]!;
      const intercept = fit.coefficients[0]!;
      metrics.push(
        { key: 'slope', en: 'Cointegration slope', zh: '协整斜率', value: slope.estimate },
        { key: 'slope_se', en: 'Slope std. error', zh: '斜率标准误', value: slope.stdError },
        { key: 'slope_t', en: 'Slope t', zh: '斜率 t 值', value: slope.tStatistic },
        { key: 'slope_p', en: 'Slope p-value', zh: '斜率 p 值', value: slope.pValue },
        { key: 'slope_ci_low', en: `Slope lower ${(confidence * 100).toFixed(0)}%`, zh: `斜率下限 ${(confidence * 100).toFixed(0)}%`, value: slope.ciLower },
        { key: 'slope_ci_high', en: `Slope upper ${(confidence * 100).toFixed(0)}%`, zh: `斜率上限 ${(confidence * 100).toFixed(0)}%`, value: slope.ciUpper },
        { key: 'intercept', en: 'Intercept', zh: '截距', value: intercept.estimate },
        { key: 'r2', en: 'R²', zh: 'R²', value: fit.r2 },
        { key: 'adj_r2', en: 'Adjusted R²', zh: '调整 R²', value: fit.adjustedR2 },
        { key: 'durbin_watson', en: 'Durbin–Watson', zh: 'Durbin–Watson', value: fit.durbinWatson },
        { key: 'condition_number', en: 'Condition number', zh: '条件数', value: fit.conditionNumber },
      );
    }

    return {
      metrics,
      ...(fit ? {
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
      } : {}),
      series: [
        { key: 'y', en: 'y', zh: 'y', points: y.map((v, i) => ({ x: i, y: v })), kind: 'line' },
        { key: 'x', en: 'x', zh: 'x', points: x.map((v, i) => ({ x: i, y: v })), kind: 'line' },
        { key: 'resid', en: 'Cointegration residual', zh: '协整残差', points: (resid ?? []).map((v, i) => ({ x: i, y: v })), kind: 'line' },
      ],
      subtitle: [`ADF ${adf ? (adf.t < -2.9 ? 'stationary' : 'unit root not rejected') : 'insufficient'}`, adf ? (adf.t < -2.9 ? '平稳' : '不能拒绝单位根') : '样本不足'],
      csv: {
        baseName: 'econ-timeseries',
        header: ['t', 'y', 'x', 'coint_residual'],
        rows: y.map((v, i) => [i, v, x[i] ?? '', resid?.[i] ?? '']),
      },
      ...(warnings.length ? { warnings } : {}),
    };
  },
};

// ── ECON-3: portfolio & asset pricing ──────────────────────────────────────
function portfolioFrontier(mu: number[], sigma: number[], rho: number, steps: number) {
  const n = mu.length;
  const cov = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) =>
    (i === j ? sigma[i]! ** 2 : rho * sigma[i]! * sigma[j]!)));
  const points: Array<{ risk: number; ret: number; w: number[] }> = [];
  for (let s = 0; s <= steps; s += 1) {
    const wA = s / steps;
    const w = [wA, 1 - wA];
    let variance = 0;
    for (let i = 0; i < n; i += 1) for (let j = 0; j < n; j += 1) variance += w[i]! * w[j]! * cov[i]![j]!;
    points.push({ risk: Math.sqrt(Math.max(0, variance)), ret: wA * mu[0]! + (1 - wA) * mu[1]!, w });
  }
  return points;
}

const econFinance: ResearchSpec = {
  id: 'example.econ-finance', en: 'Financial Analysis', zh: '金融分析',
  descEn: 'Two-asset efficient frontier, CAPM beta, parametric VaR, maximum drawdown and bond duration/convexity.',
  descZh: '双资产有效前沿、CAPM Beta、参数法 VaR、最大回撤与债券久期/凸性。',
  discipline: 'econ',
  notesEn: 'The frontier is traced by convex combinations of two assets. Parametric VaR at α uses μ−zₐσ over one period; duration is the Macaulay mean maturity weighted by discounted cash flows.',
  notesZh: '有效前沿由两资产凸组合描出；参数法 VaR 采用 μ−zₐσ；久期为按贴现现金流加权的 Macaulay 平均期限。',
  benchmarks: ['frontier-two-asset', 'capm-beta-ols', 'var-normal', 'bond-duration'],
  columns: [
    { name: 'asset_a', en: 'Asset A return', zh: '资产 A 收益', role: 'y', required: true },
    { name: 'asset_b', en: 'Asset B return', zh: '资产 B 收益', role: 'value', required: true },
    { name: 'market', en: 'Market return', zh: '市场收益', role: 'value' },
  ],
  sample: [
    { asset_a: 0.012, asset_b: 0.004, market: 0.008 }, { asset_a: -0.008, asset_b: 0.003, market: -0.002 },
    { asset_a: 0.021, asset_b: 0.007, market: 0.011 }, { asset_a: -0.014, asset_b: -0.002, market: -0.009 },
  ],
  generate: (seed) => synthetic(seed, 180, ['asset_a', 'asset_b', 'market'], (rng) => {
    const m = (rng() - 0.5) * 0.04;
    // Asset A: high expected return with high volatility; B: defensive asset.
    // A genuine risk/return trade-off makes the risk-aversion λ select a
    // different point on the frontier instead of always picking one corner.
    return [0.0022 + 1.2 * m + (rng() - 0.5) * 0.012, 0.0001 + 0.25 * m + (rng() - 0.5) * 0.003, m];
  }),
  params: [
    num('riskAversion', 'Risk aversion λ', '风险厌恶 λ', 3, 0.1, 12, 0.1),
    num('alpha', 'VaR level α', 'VaR 水平 α', 0.05, 0.01, 0.2, 0.01),
  ],
  run(input: ResearchRunInput): ResearchRunOutput {
    const a = finite(column(input, 'asset_a'));
    const b = finite(column(input, 'asset_b'));
    const market = finite(column(input, 'market'));
    const lambda = Number(input.params.riskAversion ?? 3);
    const alpha = Number(input.params.alpha ?? 0.05);
    const mu = [meanOf(a) * 252, meanOf(b) * 252];
    const sigma = [sdOf(a) * Math.sqrt(252), sdOf(b) * Math.sqrt(252)];
    const frontier = portfolioFrontier(mu, sigma, 0.3, 40);
    const utility = (p: { ret: number; risk: number }) => p.ret - lambda * p.risk;
    const best = frontier.reduce((p, c) => (utility(c) > utility(p) ? c : p), frontier[0]!);
    const capm = market.length === a.length ? ols(market, a) : null;
    const z = normalInv(1 - Math.min(0.49, Math.max(0.01, alpha)));
    const var95 = -(meanOf(a) - z * sdOf(a));
    let peak = -Infinity; let maxDd = 0; let equity = 1;
    a.forEach((r) => { equity *= 1 + r; peak = Math.max(peak, equity); maxDd = Math.min(maxDd, equity / peak - 1); });
    const face = 100; const coupon = 4; const ytm = 0.05; const years = 5;
    const cash = Array.from({ length: years }, (_, i) => i === years - 1 ? coupon + face : coupon);
    const pv = cash.map((c, i) => c / (1 + ytm) ** (i + 1));
    const price = pv.reduce((s, v) => s + v, 0);
    const duration = pv.reduce((s, v, i) => s + (i + 1) * v, 0) / price;
    const convexity = pv.reduce((s, v, i) => s + (i + 1) * (i + 2) * v, 0) / (price * (1 + ytm) ** 2);
    return {
      metrics: [
        { key: 'mu_a', en: 'Annual return A', zh: 'A 年化收益', value: mu[0]! },
        { key: 'sigma_a', en: 'Annual vol A', zh: 'A 年化波动', value: sigma[0]! },
        { key: 'opt_weight_a', en: 'Optimal weight A', zh: 'A 最优权重', value: best.w[0]! },
        { key: 'utility', en: 'Utility at optimum', zh: '最优点效用', value: utility(best) },
        { key: 'capm_beta', en: 'CAPM beta', zh: 'CAPM Beta', value: capm?.slope ?? NaN },
        { key: 'var', en: `VaR ${((1 - alpha) * 100).toFixed(0)}%`, zh: `VaR ${((1 - alpha) * 100).toFixed(0)}%`, value: var95 },
        { key: 'max_drawdown', en: 'Max drawdown', zh: '最大回撤', value: maxDd },
        { key: 'duration', en: 'Macaulay duration', zh: 'Macaulay 久期', value: duration },
        { key: 'convexity', en: 'Convexity', zh: '凸性', value: convexity },
      ],
      series: [
        { key: 'frontier', en: 'Efficient frontier', zh: '有效前沿', points: frontier.map((p) => ({ x: p.risk, y: p.ret })), kind: 'line' },
        { key: 'optimal', en: 'Optimal portfolio', zh: '最优组合', points: [{ x: best.risk, y: best.ret }], kind: 'scatter', color: '#ffd166' },
      ],
      csv: { baseName: 'econ-finance-frontier', header: ['risk', 'return', 'weight_a'], rows: frontier.map((p) => [p.risk, p.ret, p.w[0]!]) },
    };
  },
};

// ── ECON-4: microeconomics & games ─────────────────────────────────────────
const econMicro: ResearchSpec = {
  id: 'example.econ-micro', en: 'Microeconomics & Games', zh: '微观经济与博弈',
  descEn: 'Supply–demand comparative statics, first-price auction bidding and alternating-offers bargaining.',
  descZh: '供需比较静态、一价拍卖报价与轮流出价讨价还价。',
  discipline: 'econ', tier: 'quasi-research',
  notesEn: 'Linear demand q=a−bp and supply q=c+dp solve for p*, q*. First-price symmetric equilibrium bid for n risk-neutral bidders with U[0,v] is (n−1)/n·v. Alternating offers converge to the Rubinstein split 1/(1+δ₂) for patient parties.',
  notesZh: '线性需求 q=a−bp 与供给 q=c+dp 解出均衡 p*,q*；n 个风险中性竞拍者 U[0,v] 的一价对称均衡报价为 (n−1)/n·v；轮流出价在耐心极限下收敛到 Rubinstein 分配 1/(1+δ₂)。',
  benchmarks: ['supply-demand-equilibrium', 'auction-nash-bid', 'rubinstein-limit'],
  columns: [
    { name: 'price', en: 'Price', zh: '价格', role: 'x', required: true },
    { name: 'demand', en: 'Quantity demanded', zh: '需求量', role: 'y', required: true },
    { name: 'supply', en: 'Quantity supplied', zh: '供给量', role: 'value', required: true },
  ],
  sample: [
    { price: 2, demand: 18, supply: 2 }, { price: 4, demand: 14, supply: 6 },
    { price: 6, demand: 10, supply: 10 }, { price: 8, demand: 6, supply: 14 },
  ],
  generate: (seed) => synthetic(seed, 60, ['price', 'demand', 'supply'], (rng, i) => {
    const p = 1 + i * 0.15;
    return [p, 20 - 2 * p + (rng() - 0.5) * 1.6, 2 * p + (rng() - 0.5) * 1.2];
  }),
  params: [
    num('bidders', 'Auction bidders n', '竞拍人数 n', 4, 2, 12, 1),
    num('deltaA', 'Bidder A patience δ', 'A 耐心度 δ', 0.9, 0.1, 0.99, 0.01),
  ],
  run(input): ResearchRunOutput {
    const price = finite(column(input, 'price'));
    const demand = finite(column(input, 'demand'));
    const supply = finite(column(input, 'supply'));
    const dFit = ols(price, demand);
    const sFit = ols(price, supply);
    // q = a - b p  and  q = c + d p  →  p* = (a - c) / (b + d)
    const a = dFit ? dFit.intercept : 20; const b = dFit ? -dFit.slope : 2;
    const c = sFit ? sFit.intercept : 0; const d = sFit ? sFit.slope : 2;
    const pStar = (a - c) / (b + d);
    const qStar = a - b * pStar;
    const n = Number(input.params.bidders ?? 4);
    const bid = ((n - 1) / n) * 10;
    const delta = Number(input.params.deltaA ?? 0.9);
    const shareA = 1 / (1 + delta); // Rubinstein limit with equal δ
    const grid = Array.from({ length: 30 }, (_, i) => 1 + i * 0.35);
    return {
      metrics: [
        { key: 'p_star', en: 'Equilibrium price', zh: '均衡价格', value: pStar },
        { key: 'q_star', en: 'Equilibrium quantity', zh: '均衡数量', value: qStar },
        { key: 'auction_bid', en: 'First-price bid', zh: '一价报价', value: bid },
        { key: 'bargain_share', en: 'A bargaining share', zh: 'A 分配份额', value: shareA },
      ],
      series: [
        { key: 'demand', en: 'Demand', zh: '需求', points: grid.map((p) => ({ x: p, y: a - b * p })), kind: 'line' },
        { key: 'supply', en: 'Supply', zh: '供给', points: grid.map((p) => ({ x: p, y: c + d * p })), kind: 'line' },
        { key: 'eq', en: 'Equilibrium', zh: '均衡点', points: [{ x: pStar, y: qStar }], kind: 'scatter', color: '#ffd166' },
      ],
      csv: { baseName: 'econ-micro-schedule', header: ['price', 'demand', 'supply'], rows: grid.map((p) => [p, a - b * p, c + d * p]) },
    };
  },
};

// ── ECON-5: input–output & growth accounting ───────────────────────────────
const econIO: ResearchSpec = {
  id: 'example.econ-io', en: 'Input–Output & Growth', zh: '投入产出与增长核算',
  descEn: 'Leontief inverse, output multipliers and Solow residual growth decomposition.',
  descZh: 'Leontief 逆矩阵、产出乘数与 Solow 残差增长分解。',
  discipline: 'econ',
  notesEn: 'For technical coefficients aᵢⱼ = zᵢⱼ/xⱼ, the Leontief inverse is (I−A)⁻¹ and total output is (I−A)⁻¹f. The Solow residual is ΔY/Y − α ΔK/K − (1−α) ΔL/L.',
  notesZh: '技术系数 aᵢⱼ=zᵢⱼ/xⱼ 时，Leontief 逆为 (I−A)⁻¹，总产出为 (I−A)⁻¹f；Solow 残差为 ΔY/Y−αΔK/K−(1−α)ΔL/L。',
  benchmarks: ['leontief-inverse', 'output-multiplier', 'solow-residual'],
  columns: [
    { name: 'year', en: 'Year', zh: '年份', role: 'x', required: true },
    { name: 'output', en: 'Output Y', zh: '产出 Y', role: 'y', required: true },
    { name: 'capital', en: 'Capital K', zh: '资本 K', role: 'value', required: true },
    { name: 'labor', en: 'Labor L', zh: '劳动 L', role: 'value', required: true },
  ],
  sample: [
    { year: 1, output: 100, capital: 200, labor: 50 }, { year: 2, output: 104, capital: 207, labor: 51 },
    { year: 3, output: 109, capital: 215, labor: 52 }, { year: 4, output: 114, capital: 224, labor: 53 },
  ],
  generate: (seed) => synthetic(seed, 20, ['year', 'output', 'capital', 'labor'], (rng, i) => {
    const k = 200 * 1.035 ** i * (1 + (rng() - 0.5) * 0.01);
    const l = 50 * 1.01 ** i;
    return [i + 1, 1.02 * k ** 0.35 * l ** 0.65 * (1 + (rng() - 0.5) * 0.01), k, l];
  }),
  params: [num('capitalShare', 'Capital share α', '资本份额 α', 0.35, 0.05, 0.8, 0.01)],
  run(input): ResearchRunOutput {
    const year = finite(column(input, 'year'));
    const y = finite(column(input, 'output'));
    const k = finite(column(input, 'capital'));
    const l = finite(column(input, 'labor'));
    const alpha = Number(input.params.capitalShare ?? 0.35);
    const tfp = y.map((v, i) => i === 0 ? NaN : (v / y[i - 1]!) / ((k[i]! / k[i - 1]!) ** alpha * (l[i]! / l[i - 1]!) ** (1 - alpha)));
    // 2×2 illustrative IO table: A = [[0.2,0.25],[0.3,0.1]], final demand f = [100,80].
    const A = [[0.2, 0.25], [0.3, 0.1]];
    const I = [[1 - A[0]![0]!, -A[0]![1]!], [-A[1]![0]!, 1 - A[1]![1]!]];
    const det = I[0]![0]! * I[1]![1]! - I[0]![1]! * I[1]![0]!;
    const inv = [[I[1]![1]! / det, -I[0]![1]! / det], [-I[1]![0]! / det, I[0]![0]! / det]];
    const f = [100, 80];
    const x = inv.map((row) => row[0]! * f[0]! + row[1]! * f[1]!);
    const growth = y.length > 1 ? (y[y.length - 1]! / y[0]!) ** (1 / (y.length - 1)) - 1 : NaN;
    return {
      metrics: [
        { key: 'leontief_11', en: 'Leontief inverse (1,1)', zh: 'Leontief 逆 (1,1)', value: inv[0]![0]! },
        { key: 'output_1', en: 'Sector 1 output', zh: '部门 1 产出', value: x[0]! },
        { key: 'multiplier_1', en: 'Output multiplier 1', zh: '产出乘数 1', value: (x[0]! + x[1]!) / f[0]! },
        { key: 'tfp_growth', en: 'Mean TFP growth', zh: '平均 TFP 增长', value: meanOf(finite(tfp)) - 1 },
        { key: 'output_growth', en: 'Output growth', zh: '产出增长', value: growth },
      ],
      series: [
        { key: 'output', en: 'Output', zh: '产出', points: y.map((v, i) => ({ x: year[i] ?? i, y: v })), kind: 'line' },
        { key: 'tfp', en: 'Solow residual', zh: 'Solow 残差', points: tfp.map((v, i) => ({ x: year[i] ?? i, y: v })), kind: 'line' },
      ],
      csv: { baseName: 'econ-io-growth', header: ['year', 'output', 'capital', 'labor', 'tfp'], rows: year.map((v, i) => [v, y[i] ?? '', k[i] ?? '', l[i] ?? '', tfp[i] ?? '']) },
    };
  },
};

export const ECON_SPECS: ResearchSpec[] = [econTimeseries, econFinance, econMicro, econIO];
