// ==========================================================================
// Econometrics Workbench — plugin shell
//
// Two linked views: fitted vs residual scatter with a zero line, and the
// coefficient table with confidence intervals. A real CSV can replace the
// seeded sample without changing the estimation path.
// ==========================================================================

import type {
  ContainerCapabilities,
  ParamDefinition,
  Plugin,
  PluginApi,
  ValidatedDataPayload,
} from '@ergalics/plugin-sdk';
import {
  actionButton,
  actionFired,
  exportCanvasPng,
  exportRowsCsv,
  notify,
} from '@ergalics/plugin-sdk/tools';
import { clearScienceOutputs, fmtMetric, setScienceOutputs, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import { CS, drawHeader, drawLegend, plotBox, prepareCanvas } from '../../shared/cs-utils';
import { drawFrame } from '../../shared/stats-utils';
import { readSeed } from '../../shared/chartResearch';
import { econEconometricsManifest } from './manifest';
import {
  parseDataset,
  pValue,
  runEconometrics,
  sampleDataset,
  type EconConfig,
  type EconDataset,
  type FitResult,
  type ModelKind,
  type RobustKind,
} from './kernel';

export { econEconometricsManifest } from './manifest';

interface State {
  mode: 'residuals' | 'coefficients';
  model: ModelKind;
  robust: RobustKind;
  y: string;
  x1: string;
  x2: string;
  weight: string;
  endogenous: string;
  instrument: string;
  treated: string;
  post: string;
  alpha: number;
  seed: number;
  n: number;
}

export class EconometricsPlugin implements Plugin {
  readonly manifest = econEconometricsManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private zh = false;
  private dataset: EconDataset = sampleDataset();
  private result: FitResult | null = null;
  private state: State = {
    mode: 'residuals',
    model: 'ols',
    robust: 'hc1',
    y: 'wage',
    x1: 'education',
    x2: 'experience',
    weight: '',
    endogenous: 'education',
    instrument: 'ability',
    treated: 'treated',
    post: 'post',
    alpha: 0.05,
    seed: 42,
    n: 240,
  };

  async init(api: PluginApi) {
    this.api = api;
    this.zh = api.locale === 'zh-CN';
    api.onLocaleChange?.((l) => {
      this.zh = l === 'zh-CN';
      this.draw();
    });
  }

  async destroy() {
    clearScienceOutputs(this.manifest.id);
    this.ctx = null;
  }

  async activate(context: { container: ContainerCapabilities }) {
    this.ctx = context.container;
  }

  async deactivate() {}

  render(container: ContainerCapabilities) {
    this.ctx = container;
    if (!this.result) this.run();
    else this.draw();
  }

  async loadData(file: File) {
    const text = await this.api.readText(file);
    this.dataset = parseDataset(text);
    this.run();
  }

  async loadValidatedData(payload: ValidatedDataPayload) {
    const text = await this.api.readText(payload.file);
    await this.loadData(text as unknown as File);
  }

  private names(): string[] {
    return this.dataset.columns.map((c) => c.name);
  }

  private select(key: keyof State, label: string, zhLabel: string, includeNone = false): ParamDefinition {
    const options = [
      ...(includeNone ? [{ value: '', label: '—', labelI18n: { 'zh-CN': '无', 'en-US': 'none' } }] : []),
      ...this.names().map((name) => ({ value: name, label: name, labelI18n: { 'zh-CN': name, 'en-US': name } })),
    ];
    return {
      key,
      label,
      labelI18n: { 'zh-CN': zhLabel, 'en-US': label },
      type: 'select',
      value: String(this.state[key]),
      options,
    };
  }

  getParams(): ParamDefinition[] {
    const s = this.state;
    const option = (value: string, en: string, zh: string) => ({
      value,
      label: en,
      labelI18n: { 'zh-CN': zh, 'en-US': en },
    });
    return [
      actionButton('run', 'Recompute', '重新估计', 'primary'),
      {
        key: 'model',
        label: 'Model',
        labelI18n: { 'zh-CN': '估计方法', 'en-US': 'Model' },
        type: 'select',
        value: s.model,
        options: [
          option('ols', 'OLS', '普通最小二乘'),
          option('wls', 'WLS', '加权最小二乘'),
          option('tsls', '2SLS / IV', '两阶段最小二乘'),
          option('did', 'Difference-in-differences', '双重差分'),
        ],
      },
      {
        key: 'robust',
        label: 'Covariance',
        labelI18n: { 'zh-CN': '协方差估计', 'en-US': 'Covariance' },
        type: 'select',
        value: s.robust,
        options: [
          option('classical', 'Classical', '经典'),
          option('hc0', 'HC0', 'HC0'),
          option('hc1', 'HC1', 'HC1'),
          option('hc2', 'HC2', 'HC2'),
          option('hc3', 'HC3', 'HC3'),
        ],
      },
      this.select('y', 'Outcome y', '因变量 y'),
      this.select('x1', 'Regressor x1', '解释变量 x1'),
      this.select('x2', 'Regressor x2', '解释变量 x2', true),
      ...(s.model === 'wls' ? [this.select('weight', 'Weight column', '权重列', true)] : []),
      ...(s.model === 'tsls'
        ? [this.select('endogenous', 'Endogenous x', '内生变量'), this.select('instrument', 'Instrument z', '工具变量 z')]
        : []),
      ...(s.model === 'did'
        ? [this.select('treated', 'Treated (0/1)', '处理组 (0/1)'), this.select('post', 'Post (0/1)', '处理后 (0/1)')]
        : []),
      {
        key: 'alpha',
        label: 'Significance α',
        labelI18n: { 'zh-CN': '显著性水平 α', 'en-US': 'Significance α' },
        type: 'range',
        min: 0.01,
        max: 0.2,
        step: 0.01,
        value: s.alpha,
      },
      {
        key: 'n',
        label: 'Sample size (synthetic)',
        labelI18n: { 'zh-CN': '样本量（合成数据）', 'en-US': 'Sample size (synthetic)' },
        type: 'number',
        min: 20,
        max: 2000,
        step: 10,
        value: s.n,
      },
      {
        key: 'seed',
        label: 'Seed',
        labelI18n: { 'zh-CN': '随机种子', 'en-US': 'Seed' },
        type: 'number',
        min: 0,
        max: 4294967295,
        step: 1,
        value: s.seed,
      },
      {
        key: 'mode',
        label: 'View',
        labelI18n: { 'zh-CN': '视图', 'en-US': 'View' },
        type: 'select',
        value: s.mode,
        options: [
          option('residuals', 'Residuals', '残差诊断'),
          option('coefficients', 'Coefficients', '系数表'),
        ],
      },
      actionButton('exportCsv', 'Export coefficient CSV', '导出系数 CSV'),
      actionButton('exportPng', 'Export PNG', '导出 PNG'),
    ];
  }

  updateParams(params: Record<string, unknown>) {
    const s = this.state;
    if (actionFired(params, 'exportCsv')) { this.exportCsv(); return; }
    if (actionFired(params, 'exportPng')) { exportCanvasPng(this.api, this.ctx?.canvas2d, 'econometrics'); return; }
    if (actionFired(params, 'run')) { this.run(); return; }
    let dirty = false;
    for (const key of ['model', 'robust', 'y', 'x1', 'x2', 'weight', 'endogenous', 'instrument', 'treated', 'post'] as const) {
      const value = params[key];
      if (typeof value === 'string' && value !== s[key]) { (s[key] as string) = value; dirty = true; }
    }
    if (typeof params.alpha === 'number') { s.alpha = Math.min(0.2, Math.max(0.01, params.alpha)); dirty = true; }
    if (typeof params.seed === 'number') { s.seed = readSeed(params.seed, s.seed); dirty = true; }
    if (typeof params.n === 'number') {
      s.n = Math.min(2000, Math.max(20, Math.round(params.n)));
      dirty = true;
    }
    if (params.mode === 'residuals' || params.mode === 'coefficients') {
      s.mode = params.mode;
      this.draw();
      return;
    }
    if (dirty) {
      // Changing the synthetic sample size/seed must regenerate the sample;
      // a real import is never overwritten by a parameter update.
      if (this.dataset.source.startsWith('synthetic')) this.dataset = sampleDataset(s.seed, s.n);
      this.run();
    }
  }

  private config(): EconConfig {
    const s = this.state;
    const x = [s.x1, s.x2].filter(Boolean);
    return {
      model: s.model,
      y: s.y,
      x,
      weights: s.model === 'wls' && s.weight ? s.weight : undefined,
      endogenous: s.model === 'tsls' ? s.endogenous : undefined,
      instruments: s.model === 'tsls' && s.instrument ? [s.instrument] : undefined,
      robust: s.robust,
      alpha: s.alpha,
      ...(s.model === 'did' ? { treated: s.treated, post: s.post } : {}),
    } as EconConfig & { treated?: string; post?: string };
  }

  private run() {
    try {
      this.result = runEconometrics(this.dataset, this.config());
      this.publish(this.result);
    } catch (error) {
      this.result = null;
      clearScienceOutputs(this.manifest.id);
      notify(this.api, 'error',
        error instanceof Error ? error.message : String(error),
        error instanceof Error ? error.message : String(error));
    }
    this.draw();
  }

  private publish(r: FitResult) {
    const key = this.state.model === 'did' ? `${this.state.treated}×${this.state.post}` : this.state.x1;
    const row = r.rows.find((item) => item.term === key) ?? r.rows[1] ?? r.rows[0]!;
    const metrics: ScienceMetric[] = [
      { key: 'beta', label: this.zh ? `${row.term} 系数` : `${row.term} estimate`, value: fmtMetric(row.estimate), hint: this.zh ? '主效应估计' : 'main coefficient' },
      { key: 'ci', label: this.zh ? '95% CI' : 'CI', value: `${fmtMetric(row.low)} … ${fmtMetric(row.high)}` },
      { key: 'p', label: 'p', value: pValue(row.t, r.n - r.k) < 1e-4 ? '< 0.0001' : pValue(row.t, r.n - r.k).toFixed(4) },
      { key: 'r2', label: 'R²', value: fmtMetric(r.r2) },
      { key: 'rmse', label: 'RMSE', value: fmtMetric(r.rmse) },
      { key: 'n', label: 'n', value: String(r.n) },
      { key: 'cov', label: this.zh ? '协方差' : 'Covariance', value: this.state.robust },
    ];
    setScienceOutputs(this.manifest.id, metrics);
  }

  async compute() {
    if (!this.result) this.run();
    const r = this.result;
    return r
      ? { ok: true, output: { rows: r.rows, r2: r.r2, rmse: r.rmse, n: r.n }, metrics: { bytes: r.n * r.k * 8 } }
      : { ok: false, error: 'estimation failed' };
  }

  private exportCsv() {
    const r = this.result;
    if (!r) { notify(this.api, 'warning', 'Run an estimate first.', '请先完成估计。'); return; }
    exportRowsCsv(this.api, 'econometrics-coefficients',
      ['term', 'estimate', 'se', 't', 'ci_low', 'ci_high', 'p'],
      r.rows.map((row) => [row.term, row.estimate, row.se, row.t, row.low, row.high, pValue(row.t, r.n - r.k)]));
  }

  private draw() {
    const frame = prepareCanvas(this.ctx?.canvas2d);
    if (!frame) return;
    const { g, w, h } = frame;
    drawHeader(g, w,
      this.zh ? '计量经济学工作台' : 'Econometrics Workbench',
      `${this.state.model.toUpperCase()} · ${this.state.robust} · n=${this.result?.n ?? 0} · ${this.dataset.source}`,
      this.zh);
    if (!this.result) return;
    const box = plotBox(w, h);
    if (this.state.mode === 'coefficients') {
      this.drawCoefficients(g, w, h, box, this.result);
      return;
    }
    const f = this.result.fitted;
    const r = this.result.residuals;
    const lo = Math.min(...f, ...r);
    const hi = Math.max(...f, ...r);
    const pad = (hi - lo) * 0.08 || 1;
    const sx = (v: number) => box.x0 + ((v - lo - pad) / (hi - lo + 2 * pad)) * box.w;
    const sy = (v: number) => box.y1 - ((v - lo - pad) / (hi - lo + 2 * pad)) * box.h;
    drawFrame(g, box, this.zh, this.zh ? '拟合值' : 'fitted', this.zh ? '残差' : 'residual');
    const zero = sy(0);
    if (zero >= box.y0 && zero <= box.y1) {
      g.strokeStyle = CS.axis;
      g.setLineDash([4, 4]);
      g.beginPath(); g.moveTo(box.x0, zero); g.lineTo(box.x1, zero); g.stroke(); g.setLineDash([]);
    }
    g.fillStyle = 'rgba(120,200,255,0.72)';
    r.forEach((value, i) => {
      g.beginPath(); g.arc(sx(f[i] ?? 0), sy(value), 1.8, 0, Math.PI * 2); g.fill();
    });
    drawLegend(g, box.x0 + 6, box.y0 - 12, [
      { label: this.zh ? '残差' : 'residuals', color: CS.blue },
      { label: this.zh ? '零线' : 'zero', color: CS.axis, dash: true },
    ], this.zh);
    g.fillStyle = CS.faint;
    g.font = '10px Consolas, monospace';
    g.textAlign = 'right';
    g.fillText(this.result.warnings.join(' · ') || (this.zh ? '残差应围绕零线随机分布' : 'residuals should scatter around zero'), w - 28, h - 12);
  }

  private drawCoefficients(
    g: CanvasRenderingContext2D,
    w: number,
    h: number,
    box: ReturnType<typeof plotBox>,
    r: FitResult,
  ) {
    drawFrame(g, box, this.zh, '', '');
    const rows = r.rows.map((row) => [
      row.term,
      fmtMetric(row.estimate),
      fmtMetric(row.se),
      `${fmtMetric(row.low)} … ${fmtMetric(row.high)}`,
    ]);
    const cw = box.w / 4;
    g.font = this.zh ? '11px "Microsoft YaHei"' : '11px Consolas, monospace';
    g.fillStyle = CS.dim;
    g.textAlign = 'left';
    const header = [this.zh ? '项' : 'term', 'β', 'SE', this.zh ? '置信区间' : 'CI'];
    header.forEach((text, j) => g.fillText(text, box.x0 + 8 + j * cw, box.y0 + 16));
    rows.slice(0, Math.floor((box.h - 30) / 24)).forEach((row, i) => {
      const y = box.y0 + 42 + i * 24;
      g.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'transparent';
      g.fillRect(box.x0 + 4, y - 15, box.w - 8, 22);
      g.fillStyle = CS.text;
      row.forEach((text, j) => g.fillText(text, box.x0 + 8 + j * cw, y));
    });
    g.fillStyle = CS.faint;
    g.fillText(`R²=${fmtMetric(r.r2)}  adjR²=${fmtMetric(r.adjR2)}  cond=${fmtMetric(r.condition)}`, box.x0 + 8, h - 18);
    void w;
  }
}

export default EconometricsPlugin;
