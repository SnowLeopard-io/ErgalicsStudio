// ==========================================================================
// astro-transit — exoplanet transit light-curve fitting workbench
//
// Draws the raw light curve with the fitted trapezoid model overlaid plus a
// phase-folded panel with binned means. A simplified-BLS detector finds the
// period blind; Levenberg-Marquardt refines (P, T0, δ, T14, T23, baseline)
// with analytic Jacobians and covariance 1σ errors. Scientific outputs: the
// ephemeris P±σ, T0±σ, the depth δ±σ and the uniform-disc radius ratio √δ.
// ==========================================================================

import type { ContainerCapabilities, ParamDefinition, Plugin, PluginApi } from '@ergalics/plugin-sdk';
import {
  actionButton,
  actionFired,
  exportRowsCsv,
  notify,
} from '@ergalics/plugin-sdk/tools';
import { clearScienceOutputs, fmtMetric, setScienceOutputs, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import { pushPanelsToFigure, type Bilingual } from '@ergalics/plugin-sdk/bridges';
import { astroTransitManifest } from './manifest';
import { transitFigurePanels } from './figure';
import { drawTransitChart, TRANSIT_R2_WARNING } from './plot';
import {
  TRANSIT_BENCHMARK,
  detectPeriod,
  fitTransit,
  ingressDuration,
  parseTransitData,
  runTransitBenchmark,
  synthesizeTransitData,
  trapezoidFlux,
  type PeriodDetection,
  type TransitFitResult,
  type TransitPoint,
} from './kernel';

export { astroTransitManifest } from './manifest';

interface State {
  pMin: number;
  pMax: number;
  gridSteps: number;
  autoFit: boolean;
  deltaMax: number;
  t14Max: number;
  showFolded: boolean;
}

export class AstroTransitPlugin implements Plugin {
  readonly manifest = astroTransitManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private zh = false;
  private data: TransitPoint[] | null = null;
  private detection: PeriodDetection | null = null;
  private fit: TransitFitResult | null = null;
  private synthetic = false;
  private themeObserver?: MutationObserver;

  private state: State = {
    pMin: 0.5,
    pMax: 20,
    gridSteps: 1000,
    autoFit: true,
    deltaMax: 0.2,
    t14Max: 0.5,
    showFolded: true,
  };

  async init(api: PluginApi) {
    this.api = api;
    this.zh = api.locale === 'zh-CN';
    api.onLocaleChange((l) => {
      this.zh = l === 'zh-CN';
      this.draw();
    });
  }

  async destroy() {
    this.themeObserver?.disconnect();
    clearScienceOutputs(this.manifest.id);
    this.ctx = null;
  }

  async activate(context: { container: ContainerCapabilities }) {
    this.ctx = context.container;
    // Canvas pixels do not inherit a changed CSS palette. Only the active
    // plugin may redraw into the host's shared canvas.
    const root = context.container.canvas2d?.ownerDocument?.documentElement;
    if (root) {
      this.themeObserver?.disconnect();
      this.themeObserver = new MutationObserver(() => {
        if (this.api.isActive?.() !== false) this.draw();
      });
      this.themeObserver.observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-cs-theme'] });
    }
  }

  async deactivate() {
    this.themeObserver?.disconnect();
  }

  render(container: ContainerCapabilities) {
    this.ctx = container;
    this.draw();
  }

  getParams(): ParamDefinition[] {
    const s = this.state;
    return [
      {
        key: 'pMin',
        label: 'Period min (d)',
        labelI18n: { 'zh-CN': '周期下限 (d)', 'en-US': 'Period min (d)' },
        type: 'range',
        min: 0.2,
        max: 20,
        step: 0.1,
        value: s.pMin,
      },
      {
        key: 'pMax',
        label: 'Period max (d)',
        labelI18n: { 'zh-CN': '周期上限 (d)', 'en-US': 'Period max (d)' },
        type: 'range',
        min: 1,
        max: 50,
        step: 0.5,
        value: s.pMax,
      },
      {
        key: 'gridSteps',
        label: 'Grid steps',
        labelI18n: { 'zh-CN': '周期网格步数', 'en-US': 'Grid steps' },
        type: 'range',
        min: 200,
        max: 3000,
        step: 100,
        value: s.gridSteps,
        hint: this.zh ? '简化 BLS 粗搜网格密度（随后两级细化）' : 'Coarse BLS grid, refined twice',
      },
      {
        key: 'autoFit',
        label: 'Auto LM fit',
        labelI18n: { 'zh-CN': '检测后自动 LM 拟合', 'en-US': 'Auto LM fit after detection' },
        type: 'checkbox',
        value: s.autoFit,
      },
      {
        key: 'deltaMax',
        label: 'δ upper bound',
        labelI18n: { 'zh-CN': '深度 δ 上界', 'en-US': 'Max depth δ' },
        type: 'range',
        min: 0.02,
        max: 0.5,
        step: 0.01,
        value: s.deltaMax,
      },
      {
        key: 't14Max',
        label: 'Max T14 (d)',
        labelI18n: { 'zh-CN': 'T14 上界 (d)', 'en-US': 'Max T14 (d)' },
        type: 'range',
        min: 0.05,
        max: 2,
        step: 0.05,
        value: s.t14Max,
      },
      {
        key: 'showFolded',
        label: 'Phase-folded view',
        labelI18n: { 'zh-CN': '显示相位折叠图', 'en-US': 'Phase-folded view' },
        type: 'checkbox',
        value: s.showFolded,
      },
      actionButton('detect', 'Detect & Fit', '检测周期并拟合', 'primary'),
      actionButton('demo', 'Demo · synthetic curve', '演示 · 合成光变'),
      actionButton('benchmark', 'Run transit benchmark', '运行凌星基准验证'),
      actionButton('exportCsv', 'Export light curve CSV', '导出光变 CSV'),
      actionButton('exportResiduals', 'Export residual CSV', '导出残差 CSV'),
      actionButton('sendToFigure', 'Send to Figure Studio', '发送到 Figure Studio'),
    ];
  }

  updateParams(params: Record<string, unknown>) {
    const num = (k: 'pMin' | 'pMax' | 'gridSteps' | 'deltaMax' | 't14Max', cb: (n: number) => void): void => {
      const v = params[k];
      if (typeof v === 'number' && Number.isFinite(v) && v !== this.state[k]) {
        this.state[k] = v;
        cb(v);
        this.draw();
      }
    };
    num('pMin', (n) => {
      this.state.pMin = Math.max(0.2, n);
      if (this.state.pMin >= this.state.pMax) this.state.pMax = this.state.pMin + 0.5;
    });
    num('pMax', (n) => {
      this.state.pMax = Math.max(this.state.pMin + 0.5, n);
    });
    num('gridSteps', () => {
      this.state.gridSteps = Math.round(Math.min(3000, Math.max(200, params.gridSteps as number)));
    });
    num('deltaMax', () => {
      this.state.deltaMax = Math.min(0.5, Math.max(0.02, params.deltaMax as number));
    });
    num('t14Max', () => {
      this.state.t14Max = Math.min(2, Math.max(0.05, params.t14Max as number));
    });
    if (typeof params.autoFit === 'boolean' && params.autoFit !== this.state.autoFit) {
      this.state.autoFit = params.autoFit;
      this.draw();
    }
    if (typeof params.showFolded === 'boolean' && params.showFolded !== this.state.showFolded) {
      this.state.showFolded = params.showFolded;
      this.draw();
    }
    if (actionFired(params, 'detect')) this.detectAndFit();
    if (actionFired(params, 'demo')) this.loadDemo();
    if (actionFired(params, 'benchmark')) this.runBenchmark();
    if (actionFired(params, 'exportCsv')) this.exportCsv();
    if (actionFired(params, 'exportResiduals')) this.exportResiduals();
    if (actionFired(params, 'sendToFigure')) void this.sendToFigure();
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const low = file.name.toLowerCase();
    if (!low.endsWith('.csv') && !low.endsWith('.tsv') && !low.endsWith('.txt')) {
      notify(this.api, 'warning', 'Transit plugin accepts time,flux[,err] CSV/TSV/TXT.', '凌星插件接受 time,flux[,err] 的 CSV/TSV/TXT。');
      return;
    }
    const text = await file.text();
    const pts = parseTransitData(text);
    if (pts.length < 20) {
      notify(this.api, 'warning', 'Need ≥20 time,flux rows.', '至少需要 20 行 time,flux 数据。');
      return;
    }
    this.data = pts;
    this.synthetic = false;
    this.detection = null;
    this.fit = null;
    clearScienceOutputs(this.manifest.id);
    notify(
      this.api,
      'success',
      `Loaded ${pts.length} points — press "Detect & Fit".`,
      `已加载 ${pts.length} 个数据点——请点击「检测周期并拟合」。`,
    );
    this.draw();
  }

  /** Full pipeline: blind period detection, optional LM refinement, publish. */
  private detectAndFit() {
    if (!this.data || this.data.length < 20) {
      notify(this.api, 'warning', 'Load a light curve first (CSV/TSV/TXT) or run the demo.', '请先载入光变数据（CSV/TSV/TXT）或运行演示。');
      return;
    }
    const det = detectPeriod(this.data, { pMin: this.state.pMin, pMax: this.state.pMax, steps: this.state.gridSteps });
    if (!det) {
      clearScienceOutputs(this.manifest.id);
      this.detection = null;
      this.fit = null;
      notify(this.api, 'warning', 'No significant transit-like period found.', '未找到显著的凌星周期。');
      this.draw();
      return;
    }
    this.detection = det;
    this.fit = null;
    if (this.state.autoFit) {
      this.fit = fitTransit(
        this.data,
        {
          P: det.period,
          T0: det.epoch,
          delta: Math.max(det.depth, 1e-6),
          T14: Math.max(1.4 * det.width, 1e-3),
          T23: Math.max(0.6 * det.width, 0),
          baseline: 1,
        },
        { bounds: { deltaMax: this.state.deltaMax, t14Max: this.state.t14Max } },
      );
    }
    this.publishFit();
    const msg = this.fit
      ? this.zh
        ? `P=${fmtMetric(this.fit.params.P)} d，δ=${fmtMetric(this.fit.params.delta)}（R²=${fmtMetric(this.fit.r2)}）`
        : `P=${fmtMetric(this.fit.params.P)} d, δ=${fmtMetric(this.fit.params.delta)} (R²=${fmtMetric(this.fit.r2)})`
      : this.zh
        ? `检测周期 P=${fmtMetric(det.period)} d（未拟合）`
        : `detected period P=${fmtMetric(det.period)} d (not fitted)`;
    notify(this.api, 'success', msg, msg);
    this.draw();
  }

  private loadDemo() {
    this.synthetic = true;
    this.data = synthesizeTransitData(
      {
        P: 4.2,
        T0: 1.1,
        delta: 0.012,
        T14: 0.16,
        T23: 0.07,
        baseline: 1,
      },
      { n: 360, tMin: 0, tMax: 4 * 4.2, noise: 0.0012, seed: 20260928 },
    );
    this.detection = null;
    this.fit = null;
    clearScienceOutputs(this.manifest.id);
    this.detectAndFit();
  }

  /** Publish the fit's scientific outputs: ephemeris, depth, radius ratio. */
  private publishFit() {
    const fit = this.fit;
    const det = this.detection;
    if (!det) return;
    const source = this.synthetic
      ? (this.zh ? '合成光变演示' : 'synthetic light-curve demo')
      : (this.zh ? '导入数据' : 'imported data');
    const method = fit
      ? (this.zh ? 'LM 拟合 + 协方差 1σ' : 'LM fit + covariance 1σ')
      : (this.zh ? '仅箱型检测' : 'box detection only');
    const provenance = `${source} (${method})`;
    const metrics: ScienceMetric[] = [];
    if (fit) {
      const p = fit.params;
      const radiusRatio = Math.sqrt(Math.max(p.delta, 0));
      const radiusSigma = fit.sigma.delta > 0 ? fit.sigma.delta / (2 * radiusRatio || 1) : NaN;
      metrics.push(
        {
          key: 'period',
          label: 'P',
          value: `${fmtMetric(p.P)} ± ${fmtMetric(fit.sigma.P)}`,
          unit: 'd',
          severity: fit.converged ? 'ok' : 'warn',
          hint: `${provenance} · ${this.zh ? `迭代 ${fit.iterations} 次，χ²/dof=${fmtMetric(fit.chi2 / Math.max(1, fit.dof))}` : `${fit.iterations} LM iterations, χ²/dof=${fmtMetric(fit.chi2 / Math.max(1, fit.dof))}`}`,
        },
        {
          key: 'epoch',
          label: 'T0',
          value: `${fmtMetric(p.T0)} ± ${fmtMetric(fit.sigma.T0)}`,
          unit: 'd',
          severity: 'info',
          hint: provenance,
        },
        {
          key: 'depth',
          label: 'δ',
          value: `${fmtMetric(p.delta)} ± ${fmtMetric(fit.sigma.delta)}`,
          severity: 'info',
          hint: this.zh ? '凌星深度（基线流量归一化的分数）' : 'transit depth as a fraction of the baseline flux',
        },
        {
          key: 'radius-ratio',
          label: 'Rp/Rs = √δ',
          value: `${fmtMetric(radiusRatio)} ± ${fmtMetric(radiusSigma)}`,
          severity: 'info',
          hint: this.zh ? '均匀圆盘近似：δ = (Rp/Rs)²' : 'uniform-disc approximation: δ = (Rp/Rs)²',
        },
        {
          key: 't14',
          label: 'T14 / T23',
          value: `${fmtMetric(p.T14)} / ${fmtMetric(p.T23)}`,
          unit: 'd',
          severity: 'info',
          hint: this.zh
            ? `入/出射时长 τ=${fmtMetric(ingressDuration(p))} d（梯形恒等式 T23=T14−2τ）`
            : `ingress/egress duration τ=${fmtMetric(ingressDuration(p))} d (trapezoid identity T23=T14−2τ)`,
        },
        {
          key: 'r2', label: 'R²', value: fmtMetric(fit.r2),
          severity: fit.r2 >= TRANSIT_R2_WARNING ? 'ok' : 'warn',
          hint: fit.r2 >= TRANSIT_R2_WARNING ? provenance : this.zh
            ? `R² 未达到插件提示阈值 ${TRANSIT_R2_WARNING}，请结合残差和测量误差检查拟合。`
            : `R² does not meet the plugin threshold of ${TRANSIT_R2_WARNING}. Check residuals and measurement errors.`,
        },
      );
    } else {
      metrics.push(
        {
          key: 'period',
          label: 'P (box)',
          value: fmtMetric(det.period),
          unit: 'd',
          severity: 'warn',
          hint: this.zh ? '仅箱型检测；开启「自动 LM 拟合」以获得 1σ 误差' : 'box detection only; enable "Auto LM fit" for 1σ errors',
        },
        {
          key: 'depth',
          label: 'δ (box)',
          value: fmtMetric(det.depth),
          severity: 'info',
          hint: provenance,
        },
      );
    }
    metrics.push({
      key: 'detection-score',
      label: 'BLS score',
      value: fmtMetric(det.score),
      severity: 'info',
      hint: this.zh ? '箱型深度显著度（σ 单位）' : 'box depth significance in σ units',
    });
    setScienceOutputs(this.manifest.id, metrics);
  }

  private runBenchmark() {
    const bench = runTransitBenchmark();
    if (!bench) {
      notify(this.api, 'warning', 'Benchmark detection failed.', '基准场景检测失败。');
      return;
    }
    const metrics: ScienceMetric[] = [
      {
        key: 'bench-p-err',
        label: 'P recover err',
        value: `${fmtMetric(bench.relErrP * 100)}%`,
        unit: '%',
        severity: bench.relErrP < TRANSIT_BENCHMARK.maxRelErrP ? 'ok' : 'warn',
        hint: this.zh
          ? `基准：真值 P=${bench.trueP} d（固定种子合成梯形光变，盲测回收），阈值 <${TRANSIT_BENCHMARK.maxRelErrP * 100}%`
          : `benchmark: truth P=${bench.trueP} d (seeded synthetic trapezoid, blind recovery), threshold <${TRANSIT_BENCHMARK.maxRelErrP * 100}%`,
      },
      {
        key: 'bench-delta-err',
        label: 'δ recover err',
        value: `${fmtMetric(bench.relErrDelta * 100)}%`,
        unit: '%',
        severity: bench.relErrDelta < TRANSIT_BENCHMARK.maxRelErrDelta ? 'ok' : 'warn',
        hint: this.zh
          ? `基准：真值 δ=${bench.trueDelta}（噪声=深度 1%），阈值 <${TRANSIT_BENCHMARK.maxRelErrDelta * 100}%`
          : `benchmark: truth δ=${bench.trueDelta} (noise = 1% of depth), threshold <${TRANSIT_BENCHMARK.maxRelErrDelta * 100}%`,
      },
      {
        key: 'bench-t0-err',
        label: 'T0 abs err',
        value: fmtMetric(bench.absErrT0),
        unit: 'd',
        severity: 'info',
        hint: this.zh ? `拟合 T0=${fmtMetric(bench.fitT0)} d，真值 ${bench.trueT0} d` : `fitted T0=${fmtMetric(bench.fitT0)} d, truth ${bench.trueT0} d`,
      },
      {
        key: 'bench-identity',
        label: 'T23=T14−2τ',
        value: fmtMetric(bench.selfConsistency),
        severity: bench.selfConsistency < 1e-9 ? 'ok' : 'warn',
        hint: this.zh ? '梯形模型解析自洽（阈值 <1e-9）' : 'trapezoid analytic self-consistency (threshold <1e-9)',
      },
      {
        key: 'bench-r2',
        label: 'R² (bench)',
        value: fmtMetric(bench.r2),
        severity: 'info',
        hint: this.zh ? `基准拟合 RMSE=${fmtMetric(bench.rmse)}，BLS 显著度 ${fmtMetric(bench.detectionScore)}σ` : `benchmark RMSE=${fmtMetric(bench.rmse)}, BLS score ${fmtMetric(bench.detectionScore)}σ`,
      },
    ];
    setScienceOutputs(this.manifest.id, metrics);
    notify(
      this.api,
      bench.passed ? 'success' : 'warning',
      `Benchmark: P err ${(bench.relErrP * 100).toFixed(3)}%, δ err ${(bench.relErrDelta * 100).toFixed(2)}%${bench.passed ? ' — PASS' : ' — CHECK'}`,
      `基准验证：P 误差 ${(bench.relErrP * 100).toFixed(3)}%，δ 误差 ${(bench.relErrDelta * 100).toFixed(2)}%${bench.passed ? ' —— 通过' : ' —— 请检查'}`,
    );
  }

  private exportCsv() {
    if (!this.data) {
      notify(this.api, 'warning', 'No light curve loaded yet.', '尚未载入光变数据。');
      return;
    }
    const rows: Array<Array<number | string>> = this.data.map((d, i) => {
      const model = this.fit ? trapezoidFlux(d.t, this.fit.params) : '';
      return [Number(d.t.toFixed(6)), Number(d.f.toFixed(6)), d.err ?? '', model === '' ? '' : Number((model as number).toFixed(6)), i];
    });
    exportRowsCsv(this.api, 'transit-lightcurve', ['time', 'flux', 'err', 'model', 'index'], rows);
  }

  private exportResiduals() {
    if (!this.data || !this.fit) {
      notify(this.api, 'warning', 'Run a fit first.', '请先运行一次拟合。');
      return;
    }
    const rows: Array<Array<number | string>> = this.data.map((d) => {
      const model = trapezoidFlux(d.t, this.fit!.params);
      return [Number(d.t.toFixed(6)), Number(d.f.toFixed(6)), Number(model.toFixed(6)), Number((d.f - model).toFixed(6))];
    });
    exportRowsCsv(this.api, 'transit-fit-residuals', ['time', 'flux_observed', 'flux_model', 'residual'], rows);
  }

  private async sendToFigure(): Promise<void> {
    if (!this.data) {
      notify(this.api, 'warning', 'No light curve yet — load a dataset or run the demo first.', '暂无光变数据——请先载入数据或运行演示。');
      return;
    }
    const fit = this.fit;
    const det = this.detection;
    let zhCap: string;
    let enCap: string;
    if (fit) {
      const rr = Math.sqrt(Math.max(fit.params.delta, 0));
      zhCap = `凌星拟合：P=${fit.params.P.toFixed(4)}±${fit.sigma.P.toFixed(4)} d，δ=${fit.params.delta.toFixed(5)}±${fit.sigma.delta.toFixed(5)}，Rp/Rs=${rr.toFixed(4)}，R²=${fit.r2.toFixed(4)}。`;
      enCap = `Transit fit: P=${fit.params.P.toFixed(4)}±${fit.sigma.P.toFixed(4)} d, δ=${fit.params.delta.toFixed(5)}±${fit.sigma.delta.toFixed(5)}, Rp/Rs=${rr.toFixed(4)}, R²=${fit.r2.toFixed(4)}.`;
    } else if (det) {
      zhCap = `凌星检测（仅箱型）：P=${det.period.toFixed(4)} d，δ=${det.depth.toFixed(5)}，显著度 ${det.score.toFixed(1)}σ。`;
      enCap = `Transit detection (box only): P=${det.period.toFixed(4)} d, δ=${det.depth.toFixed(5)}, score ${det.score.toFixed(1)}σ.`;
    } else {
      zhCap = `原始光变曲线（${this.data.length} 个数据点）——尚未检测到显著周期。`;
      enCap = `Raw light curve (${this.data.length} points) — no significant period detected yet.`;
    }
    await pushPanelsToFigure(
      this.api,
      { zh: '凌星光变分析', en: 'Transit Light-Curve Analysis' },
      { zh: zhCap, en: enCap } satisfies Bilingual,
      transitFigurePanels({ data: this.data, detection: det, fit }),
    );
  }

  private draw() {
    const canvas = this.ctx?.canvas2d;
    if (!canvas) return;
    if (!this.data || this.data.length < 2) clearScienceOutputs(this.manifest.id);
    drawTransitChart(canvas, {
      data: this.data,
      detection: this.detection,
      fit: this.fit,
      showFolded: this.state.showFolded,
      zh: this.zh,
      synthetic: this.synthetic,
    });
  }
}

export default function createAstroTransitPlugin(): Plugin {
  return new AstroTransitPlugin();
}
