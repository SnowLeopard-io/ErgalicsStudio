import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore } from '@/stores/projectStore';
import { useExperimentStore } from '@/stores/experimentStore';
import { listDataFilesGrouped, resolveDataFile, DATA_EXTS_SERIES } from '@/core/dataFiles';
import { DataFilePickField } from '@/components/DataFilePickerModal';
import { parseDataText } from '@/blocks/fileData';
import { asFloat64, isNumericType } from '@/blocks/ops';
import { renderSVG, dataTableToHistogram } from '@ergalics/plugin-sdk/plot';
import { createDataTable } from '@ergalics/plugin-sdk/types';
import type { DataTable } from '@ergalics/plugin-sdk/types';
import type { PlotSpec } from '@ergalics/plugin-sdk/plot';
import type { SvgPlotPayload } from '@ergalics/plugin-sdk/plot';
import { sendSpecToFigure } from '../research/researchUi';
import { propagateError, type DistSpec } from '@/core/uncertainty/montecarlo';
import { takeLabHandoff } from '@/core/labHandoff';
import {
  bootstrapEngine,
  hasGpuEngine,
  type EngineChoice,
  type GpuStat,
} from '@/core/uncertainty/gpu-engine';
import { mcmcEngine, type McmcEngineResult } from '@/core/uncertainty/gpu-mcmc';
import { ToolShell } from '@/components/ToolShell';
import { ExportArtifacts } from '@/components/ExportArtifacts';

type StatKind = GpuStat;
type DistKind = 'normal' | 'uniform' | 'lognormal' | 'triangular';
const STAT_KINDS: StatKind[] = ['mean', 'median', 'variance', 'sd', 'correlation', 'ols-slope'];

/** Histogram + reusable PlotSpec so the chart can also be sent to Figure Studio. */
interface SampleChart {
  spec: PlotSpec;
  payload: SvgPlotPayload;
}

function fmt(v: number): string {
  return Number.isNaN(v) ? '—' : String(Number(v.toPrecision(6)));
}

/** Histogram SVG of a numeric sample, styled like the analysis previews.
 *  `xLabel` names the plotted quantity (statistic, draw value …) so the axis
 *  does not show a bare "x". */
function sampleHistogram(x: ArrayLike<number>, title: string, xLabel: string): SampleChart | null {
  const finite = Array.from(x).filter(Number.isFinite);
  if (finite.length < 2) return null;
  const table = createDataTable(
    'uncertainty-preview',
    [{ name: xLabel, type: 'f64', data: Float64Array.from(finite) }],
    { provenance: 'uncertainty' },
  );
  const spec = dataTableToHistogram(table, xLabel, { title, bins: 30 });
  return { spec, payload: { svg: true, markup: renderSVG(spec), title } };
}

function EnginePicker({
  value,
  onChange,
  gpuAvailable,
}: {
  value: EngineChoice;
  onChange: (v: EngineChoice) => void;
  gpuAvailable: boolean;
}) {
  const t = useT();
  const choices: Array<{ id: EngineChoice; label: string }> = [
    { id: 'auto', label: t('uncertainty.engine_auto') },
    { id: 'cpu', label: t('uncertainty.engine_cpu') },
    { id: 'gpu', label: t('uncertainty.engine_gpu') },
  ];
  return (
    <div className="engine-picker" role="radiogroup" aria-label={t('uncertainty.engine')}>
      {choices.map((c) => (
        <button
          key={c.id}
          type="button"
          role="radio"
          aria-checked={value === c.id}
          className={`engine-choice${value === c.id ? ' engine-choice-active' : ''}`}
          onClick={() => onChange(c.id)}
        >
          {c.label}
        </button>
      ))}
      {!gpuAvailable && <span className="analysis-note">{t('uncertainty.gpu_unavailable', { reason: 'WebGPU' })}</span>}
    </div>
  );
}

/**
 * Uncertainty suite (research tool): GPU/CPU bootstrap CIs, Monte-Carlo
 * sampling / error propagation, and multi-chain Bayesian MCMC with R-hat /
 * ESS diagnostics — one section per concern, sharing the data-file picker.
 */
export default function UncertaintyPage() {
  const t = useT();
  const notify = useAppStore((s) => s.notify);
  const project = useProjectStore((s) => s.project);
  const recordRun = useExperimentStore((s) => s.recordRun);
  // project?.data.files is an intentional invalidation trigger for the
  // registry-backed file list (listDataFilesGrouped reads store state directly).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fileGroups = useMemo(() => listDataFilesGrouped(DATA_EXTS_SERIES), [project?.data.files]);
  const gpuAvailable = useMemo(() => hasGpuEngine(), []);

  const [file, setFile] = useState('');
  const [table, setTable] = useState<DataTable | null>(null);
  const [parseError, setParseError] = useState('');
  /** Dataset staged by the quick-stats utility (no project file behind it). */
  const [fromHandoff, setFromHandoff] = useState(false);

  // ---- bootstrap state ----
  const [bsCol, setBsCol] = useState('');
  const [bsColX, setBsColX] = useState('');
  const [bsStat, setBsStat] = useState<StatKind>('mean');
  const [bsIters, setBsIters] = useState('2000');
  const [bsAlpha, setBsAlpha] = useState('0.05');
  const [bsSeed, setBsSeed] = useState('');
  const [bsResult, setBsResult] = useState('');
  const [bsChart, setBsChart] = useState<SampleChart | null>(null);
  const [bsProgress, setBsProgress] = useState<{ done: number; total: number } | null>(null);
  const bsAbort = useRef<AbortController | null>(null);
  /** Generation counter: lets a superseded bootstrap run discard its results. */
  const bsRunGen = useRef(0);
  /** Generation counter: lets a superseded async file load discard its result. */
  const loadGen = useRef(0);

  // ---- monte-carlo state ----
  const [dist, setDist] = useState<DistKind>('normal');
  const [p1, setP1] = useState('0');
  const [p2, setP2] = useState('1');
  const [p3, setP3] = useState('0');
  const [mcN, setMcN] = useState('10000');
  const [mcSeed, setMcSeed] = useState('');
  const [mcResult, setMcResult] = useState('');
  const [mcChart, setMcChart] = useState<SampleChart | null>(null);

  // ---- mcmc state ----
  const [engine, setEngine] = useState<EngineChoice>('auto');
  const [mcmcCol, setMcmcCol] = useState('');
  const [mcmcIters, setMcmcIters] = useState('10000');
  const [mcmcBurn, setMcmcBurn] = useState('5000');
  const [mcmcSeed, setMcmcSeed] = useState('');
  const [mcmcResult, setMcmcResult] = useState('');
  const [mcmcChart, setMcmcChart] = useState<SampleChart | null>(null);
  const [mcmcEngineResult, setMcmcEngineResult] = useState<McmcEngineResult | null>(null);
  const [mcmcProgress, setMcmcProgress] = useState<{ done: number; total: number } | null>(null);
  const [mcmcRunning, setMcmcRunning] = useState(false);
  const [recordEnabled, setRecordEnabled] = useState(false);
  const mcmcAbort = useRef<AbortController | null>(null);

  // Abort in-flight engines when the page is unmounted; otherwise the
  // progress callbacks call setState on an unmounted component and the
  // engine keeps burning CPU/GPU after navigation.
  useEffect(
    () => () => {
      bsAbort.current?.abort();
      mcmcAbort.current?.abort();
    },
    [],
  );

  const numericCols = useMemo(
    () => (table ? table.columns.filter((c) => isNumericType(c.type)).map((c) => c.name) : []),
    [table],
  );

  // Structural inputs (file/column/stat) must stay frozen while an engine
  // runs: the recorded run label/params read live state, so changing them
  // mid-run would log a result under the wrong data column.
  const busy = bsProgress !== null || mcmcRunning;

  const loadFile = async (name: string) => {
    setFile(name);
    setParseError('');
    setFromHandoff(false);
    // The derived results belong to the PREVIOUS file. Keeping them would
    // let the save action stamp the new file's name onto the old file's
    // numbers (the artifact claimed the wrong source).
    setBsResult('');
    setBsChart(null);
    setMcResult('');
    setMcChart(null);
    setMcmcResult('');
    setMcmcChart(null);
    setMcmcEngineResult(null);
    if (!name) {
      loadGen.current += 1;
      setTable(null);
      return;
    }
    // Only the newest selection may apply its parse — a slow resolve of an
    // earlier pick must not overwrite the table of the file now selected.
    const gen = ++loadGen.current;
    const text = await resolveDataFile(name);
    if (gen !== loadGen.current) return;
    if (text === undefined) {
      setTable(null);
      setParseError(t('analysis.no_data'));
      return;
    }
    try {
      const tbl = parseDataText(text, name);
      const nums = tbl.columns.filter((c) => isNumericType(c.type)).map((c) => c.name);
      if (nums.length === 0) {
        setTable(null);
        setParseError(t('analysis.numeric_only'));
        return;
      }
      setTable(tbl);
      setBsCol(nums[0] ?? '');
      setBsColX(nums[1] ?? nums[0] ?? '');
      setMcmcCol(nums[0] ?? '');
    } catch (err) {
      setTable(null);
      setParseError(err instanceof Error ? err.message : String(err));
    }
  };

  const seedOf = (raw: string): number | null => {
    if (!raw.trim()) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.floor(n) : null;
  };

  // One-shot handoff from the quick-stats utility: parse the staged CSV into
  // the same table state a picked file would produce (no project file needed).
  useEffect(() => {
    const staged = takeLabHandoff();
    if (!staged) return;
    // Ignore payloads addressed to another suite (e.g. staged for a page the
    // user navigated away from before it could mount).
    if (staged.target && staged.target !== 'uncertainty') return;
    try {
      const tbl = parseDataText(staged.csv, staged.name);
      const nums = tbl.columns.filter((c) => isNumericType(c.type)).map((c) => c.name);
      if (nums.length === 0) return;
      setFromHandoff(true);
      setTable(tbl);
      setBsCol(nums[0] ?? '');
      setBsColX(nums[1] ?? nums[0] ?? '');
      setMcmcCol(nums[0] ?? '');
    } catch {
      /* stale or malformed handoff — fall back to the empty picker */
    }
  }, []);

  const paired = bsStat === 'correlation' || bsStat === 'ols-slope';

  const runBootstrap = async () => {
    if (!table || !bsCol) return;
    // A new click supersedes any in-flight run: abort it and mark this
    // generation current so the stale run's completion path discards itself
    // (its finally would otherwise clear the live run's cancel handle and its
    // result could overwrite the fresh one).
    bsAbort.current?.abort();
    const gen = ++bsRunGen.current;
    try {
      const x = Array.from(asFloat64(table, bsCol));
      const sample = paired
        ? { x, y: Array.from(asFloat64(table, bsColX || bsCol)) }
        : x;
      const controller = new AbortController();
      bsAbort.current = controller;
      setBsProgress({ done: 0, total: Number(bsIters) || 2000 });
      setBsResult('');
      const r = await bootstrapEngine(sample, bsStat, {
        iters: Number(bsIters) || 2000,
        alpha: Number(bsAlpha) || 0.05,
        seed: seedOf(bsSeed),
        engine,
        signal: controller.signal,
        onProgress: (done, total) => setBsProgress({ done, total }),
      });
      if (gen !== bsRunGen.current) return;
      setBsResult(
        [
          `${t('uncertainty.estimate')} = ${fmt(r.estimate)}`,
          `ci95 = [${fmt(r.lower)}, ${fmt(r.upper)}]`,
          `se = ${fmt(r.se)}`,
          `iters = ${r.iters}`,
          `${t('uncertainty.used_engine')}: ${r.engine}${r.device ? ` (${r.device})` : ''}`,
          `${t('uncertainty.duration_ms')}: ${Math.round(r.durationMs)}`,
          r.fallbackReason ? `fallback: ${r.fallbackReason}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );
      setBsChart(sampleHistogram(r.replicates, `bootstrap ${bsStat}(${bsCol})`, `${bsStat}(${bsCol})`));
      if (recordEnabled && project) {
        await recordRun({
          source: 'uncertainty',
          label: `bootstrap ${bsStat}(${bsCol})`,
          params: { method: 'bootstrap', stat: bsStat, file, column: bsCol, iters: r.iters, alpha: r.alpha, engine: r.engine },
          metrics: { estimate: r.estimate, ciLow: r.lower, ciHigh: r.upper, se: r.se, durationMs: Math.round(r.durationMs) },
          durationMs: Math.round(r.durationMs),
          seed: seedOf(bsSeed),
        });
      }
    } catch (err) {
      // A superseded run's cancellation must not clobber the live run's state.
      if (gen !== bsRunGen.current) return;
      if ((err as Error)?.name === 'AbortError') {
        setBsResult(t('uncertainty.cancelled'));
      } else {
        setBsResult(err instanceof Error ? err.message : String(err));
      }
      setBsChart(null);
    } finally {
      if (gen === bsRunGen.current) {
        setBsProgress(null);
        bsAbort.current = null;
      }
    }
  };

  const cancelBootstrap = () => bsAbort.current?.abort();

  const runMonteCarlo = () => {
    try {
      const spec: DistSpec =
        dist === 'uniform'
          ? { kind: 'uniform', low: Number(p1), high: Number(p2) }
          : dist === 'lognormal'
            ? { kind: 'lognormal', logMean: Number(p1), logSd: Number(p2) }
            : dist === 'triangular'
              ? { kind: 'triangular', low: Number(p1), mode: Number(p2), high: Number(p3) }
              : { kind: 'normal', mean: Number(p1), sd: Number(p2) };
      const r = propagateError((xs) => xs[0]!, [spec], Number(mcN) || 10000, {
        seed: seedOf(mcSeed),
      });
      setMcResult(
        [
          `${t('uncertainty.draws')} = ${r.n}`,
          `mean = ${fmt(r.mean)}`,
          `std = ${fmt(r.std)}`,
          `median = ${fmt(r.median)}`,
          `ci95 = [${fmt(r.ci95[0]!)}, ${fmt(r.ci95[1]!)}]`,
        ].join('\n'),
      );
      setMcChart(sampleHistogram(r.samples, `MC draws (${dist})`, `${dist} draw`));
    } catch (err) {
      setMcResult(err instanceof Error ? err.message : String(err));
      setMcChart(null);
    }
  };

  const runMcmc = async () => {
    if (!table || !mcmcCol || mcmcRunning) return;
    const y = Array.from(asFloat64(table, mcmcCol));
    if (y.length < 2) {
      setMcmcResult(t('uncertainty.need_two'));
      return;
    }
    const n = y.length;
    const yBar = y.reduce((s, v) => s + v, 0) / n;
    let ss = 0;
    for (const v of y) ss += (v - yBar) * (v - yBar);
    const sd = Math.sqrt(ss / (n - 1));
    // Normal likelihood with flat priors on μ and log σ (constants dropped).
    const logPost = (theta: number[]): number => {
      const m = theta[0]!;
      const ls = theta[1]!;
      if (!Number.isFinite(m) || !Number.isFinite(ls)) return -Infinity;
      const inv = Math.exp(-2 * ls);
      if (!Number.isFinite(inv)) return -Infinity;
      let s2 = 0;
      for (const v of y) s2 += (v - m) * (v - m);
      return -n * ls - s2 * inv * 0.5;
    };
    const controller = new AbortController();
    mcmcAbort.current = controller;
    setMcmcRunning(true);
    setMcmcResult('');
    setMcmcEngineResult(null);
    setMcmcProgress({ done: 0, total: Number(mcmcIters) || 10000 });
    try {
      const seed = seedOf(mcmcSeed);
      const r = await mcmcEngine(logPost, [yBar, Math.log(Math.max(sd, 1e-12))], {
        engine,
        iters: Number(mcmcIters) || 10000,
        burnIn: Number(mcmcBurn) || 5000,
        seed,
        signal: controller.signal,
        onProgress: (done, total) => setMcmcProgress({ done, total }),
      });
      setMcmcEngineResult(r);
      const muDraws = Array.from(r.samples[0] ?? []);
      if (muDraws.length === 0) {
        setMcmcResult(t('uncertainty.cancelled'));
        setMcmcChart(null);
        return;
      }
      const sorted = [...muDraws].sort((a, b) => a - b);
      const meanMu = muDraws.reduce((s, v) => s + v, 0) / muDraws.length;
      setMcmcResult(
        [
          `mu = ${fmt(meanMu)}`,
          `mu_ci95 = [${fmt(sorted[Math.floor(0.025 * sorted.length)]!)}, ${
            fmt(sorted[Math.floor(0.975 * sorted.length)]!)
          }]`,
          `acceptance = ${(r.acceptanceRate.reduce((a, b) => a + b, 0) / r.acceptanceRate.length * 100).toFixed(1)}%`,
          `iters = ${r.iters} (burn-in ${r.burnIn})`,
          `${t('uncertainty.used_engine')}: ${r.engine}${r.device ? ` (${r.device})` : ''}`,
          `${t('uncertainty.duration_ms')}: ${Math.round(r.durationMs)}`,
          r.fallbackReason ? `fallback: ${r.fallbackReason}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );
      setMcmcChart(sampleHistogram(muDraws, `posterior μ (${mcmcCol})`, `μ (${mcmcCol})`));
      if (recordEnabled && project) {
        await recordRun({
          source: 'uncertainty',
          label: `mcmc μ(${mcmcCol})`,
          params: { method: 'mcmc', file, column: mcmcCol, iters: r.iters, burnIn: r.burnIn, engine: r.engine },
          metrics: {
            mean: meanMu,
            ciLow: sorted[Math.floor(0.025 * sorted.length)]!,
            ciHigh: sorted[Math.floor(0.975 * sorted.length)]!,
            rHatMu: r.diagnostics.rHat[0] ?? Number.NaN,
            essMu: r.diagnostics.ess[0] ?? 0,
            durationMs: Math.round(r.durationMs),
          },
          durationMs: Math.round(r.durationMs),
          seed,
        });
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setMcmcResult(t('uncertainty.cancelled'));
      } else {
        setMcmcResult(err instanceof Error ? err.message : String(err));
      }
      setMcmcChart(null);
    } finally {
      setMcmcRunning(false);
      setMcmcProgress(null);
      mcmcAbort.current = null;
    }
  };

  const cancelMcmc = () => mcmcAbort.current?.abort();

  /** Push a preview histogram into Figure Studio as a new panel. */
  const sendChart = (chart: SampleChart) => {
    if (sendSpecToFigure(t('uncertainty.title'), chart.spec, chart.payload.title)) {
      notify('success', t('figure.sent'));
    } else {
      notify('error', t('figure.send_failed'));
    }
  };

  return (
    <ToolShell toolId="uncertainty">
      <div className="analysis-body">
        {/* ---- Data source (shared) ---- */}
        <div className="analysis-row">
          <label className="analysis-label">{t('analysis.data_file')}</label>
          {fileGroups.project.length === 0 && fileGroups.examples.length === 0 ? (
            <span className="analysis-note">{t('analysis.no_data')}</span>
          ) : (
            <DataFilePickField value={file} disabled={busy} onChange={(name) => void loadFile(name)} />
          )}
          <label className="research-check">
            <input type="checkbox" checked={recordEnabled} onChange={(e) => setRecordEnabled(e.target.checked)} />
            {t('uncertainty.record_run')}
          </label>
        </div>
        {fromHandoff && table && <p className="analysis-note">{t('uncertainty.handoff_note')}</p>}
        {parseError && <p className="analysis-error">{parseError}</p>}

        {table && (
          <>
            <EnginePicker value={engine} onChange={setEngine} gpuAvailable={gpuAvailable} />

            {/* ---- Bootstrap ---- */}
            <h4 className="share-section-title">{t('uncertainty.bootstrap')}</h4>
            <div className="analysis-row">
              <select className="input" disabled={busy} value={bsCol} onChange={(e) => setBsCol(e.target.value)}>
                {numericCols.map((c) => (
                  <option key={c} value={c}>
                    {t('analysis.column')}: {c}
                  </option>
                ))}
              </select>
              {paired && (
                <select className="input" disabled={busy} value={bsColX} onChange={(e) => setBsColX(e.target.value)}>
                  {numericCols.filter((c) => c !== bsCol).map((c) => (
                    <option key={c} value={c}>
                      {t('uncertainty.pair_x')}: {c}
                    </option>
                  ))}
                </select>
              )}
              <select
                className="input"
                disabled={busy}
                value={bsStat}
                onChange={(e) => setBsStat(e.target.value as StatKind)}
              >
                {STAT_KINDS.map((s) => (
                  <option key={s} value={s}>
                    {t(`uncertainty.stat_${s.replace('-', '_')}`)}
                  </option>
                ))}
              </select>
              <input
                className="input"
                style={{ maxWidth: 100 }}
                title={t('uncertainty.iters')}
                value={bsIters}
                onChange={(e) => setBsIters(e.target.value)}
              />
              <input
                className="input"
                style={{ maxWidth: 70 }}
                title={t('uncertainty.alpha')}
                value={bsAlpha}
                onChange={(e) => setBsAlpha(e.target.value)}
              />
              <input
                className="input"
                style={{ maxWidth: 90 }}
                placeholder={t('uncertainty.seed')}
                value={bsSeed}
                onChange={(e) => setBsSeed(e.target.value)}
              />
              {bsProgress ? (
                <button type="button" className="btn btn-danger" onClick={cancelBootstrap}>
                  {t('uncertainty.cancel')}
                </button>
              ) : (
                <button type="button" className="btn btn-primary" onClick={() => void runBootstrap()}>
                  {t('analysis.run')}
                </button>
              )}
            </div>
            {bsProgress && (
              <p className="analysis-note">
                {t('uncertainty.progress', { done: bsProgress.done, total: bsProgress.total })}
              </p>
            )}
            {bsResult && (
              <>
                <pre className="analysis-output">{bsResult}</pre>
                <div className="analysis-actions">
                  <ExportArtifacts
                    artifacts={[
                      {
                        key: 'bootstrap-json',
                        label: t('export.json'),
                        filename: `${file.replace(/\.[^.]+$/, '') || 'data'}-bootstrap.json`,
                        mime: 'application/json',
                        dir: 'runs',
                        content: () =>
                          JSON.stringify(
                            { kind: 'bootstrap', savedAt: new Date().toISOString(), source: file, stat: bsStat, result: bsResult },
                            null,
                            2,
                          ),
                      },
                    ]}
                  />
                </div>
              </>
            )}
            {bsChart && (
              <div className="analysis-preview">
                <div className="analysis-svg" dangerouslySetInnerHTML={{ __html: bsChart.payload.markup }} />
                <div className="analysis-actions">
                  <button type="button" className="btn btn-sm" onClick={() => sendChart(bsChart)}>
                    {t('figure.send_to')}
                  </button>
                  <ExportArtifacts
                    artifacts={[
                      {
                        key: 'bootstrap-svg',
                        label: t('analysis.export_svg'),
                        filename: `${file.replace(/\.[^.]+$/, '') || 'data'}-bootstrap.svg`,
                        mime: 'image/svg+xml',
                        dir: 'figures',
                        content: () => bsChart.payload.markup,
                      },
                    ]}
                  />
                </div>
              </div>
            )}

            {/* ---- Monte-Carlo ---- */}
            <h4 className="share-section-title">{t('uncertainty.montecarlo')}</h4>
            <div className="analysis-row">
              <select
                className="input"
                value={dist}
                onChange={(e) => setDist(e.target.value as DistKind)}
              >
                <option value="normal">{t('uncertainty.dist_normal')}</option>
                <option value="uniform">{t('uncertainty.dist_uniform')}</option>
                <option value="lognormal">{t('uncertainty.dist_lognormal')}</option>
                <option value="triangular">{t('uncertainty.dist_triangular')}</option>
              </select>
              <input
                className="input"
                style={{ maxWidth: 90 }}
                title={dist === 'triangular' ? t('uncertainty.p_low') : t('uncertainty.p_a')}
                value={p1}
                onChange={(e) => setP1(e.target.value)}
              />
              <input
                className="input"
                style={{ maxWidth: 90 }}
                title={dist === 'triangular' ? t('uncertainty.p_mode') : t('uncertainty.p_b')}
                value={p2}
                onChange={(e) => setP2(e.target.value)}
              />
              {dist === 'triangular' && (
                <input
                  className="input"
                  style={{ maxWidth: 90 }}
                  title={t('uncertainty.p_high')}
                  value={p3}
                  onChange={(e) => setP3(e.target.value)}
                />
              )}
              <input
                className="input"
                style={{ maxWidth: 100 }}
                title={t('uncertainty.draws')}
                value={mcN}
                onChange={(e) => setMcN(e.target.value)}
              />
              <input
                className="input"
                style={{ maxWidth: 90 }}
                placeholder={t('uncertainty.seed')}
                value={mcSeed}
                onChange={(e) => setMcSeed(e.target.value)}
              />
              <button type="button" className="btn btn-primary" onClick={runMonteCarlo}>
                {t('analysis.run')}
              </button>
            </div>
            {mcResult && <pre className="analysis-output">{mcResult}</pre>}
            {mcChart && (
              <div className="analysis-preview">
                <div className="analysis-svg" dangerouslySetInnerHTML={{ __html: mcChart.payload.markup }} />
                <div className="analysis-actions">
                  <button type="button" className="btn btn-sm" onClick={() => sendChart(mcChart)}>
                    {t('figure.send_to')}
                  </button>
                  <ExportArtifacts
                    artifacts={[
                      {
                        key: 'mc-svg',
                        label: t('analysis.export_svg'),
                        filename: `${dist}-sample.svg`,
                        mime: 'image/svg+xml',
                        dir: 'figures',
                        content: () => mcChart.payload.markup,
                      },
                    ]}
                  />
                </div>
              </div>
            )}
            {mcResult && (
              <div className="analysis-actions">
                <ExportArtifacts
                  artifacts={[
                    {
                      key: 'mc-json',
                      label: t('export.json'),
                      filename: `monte-carlo-${dist}.json`,
                      mime: 'application/json',
                      dir: 'runs',
                      content: () =>
                        JSON.stringify(
                          {
                            kind: 'monte-carlo',
                            savedAt: new Date().toISOString(),
                            dist,
                            params: { p1, p2, p3, n: mcN, seed: mcSeed },
                            result: mcResult,
                          },
                          null,
                          2,
                        ),
                    },
                  ]}
                />
              </div>
            )}

            {/* ---- MCMC ---- */}
            <h4 className="share-section-title">{t('uncertainty.mcmc')}</h4>
            <div className="analysis-row">
              <select
                className="input"
                disabled={busy}
                value={mcmcCol}
                onChange={(e) => setMcmcCol(e.target.value)}
              >
                {numericCols.map((c) => (
                  <option key={c} value={c}>
                    {t('analysis.column')}: {c}
                  </option>
                ))}
              </select>
              <input
                className="input"
                style={{ maxWidth: 100 }}
                title={t('uncertainty.iters')}
                value={mcmcIters}
                onChange={(e) => setMcmcIters(e.target.value)}
              />
              <input
                className="input"
                style={{ maxWidth: 90 }}
                title={t('uncertainty.burn_in')}
                value={mcmcBurn}
                onChange={(e) => setMcmcBurn(e.target.value)}
              />
              <input
                className="input"
                style={{ maxWidth: 90 }}
                placeholder={t('uncertainty.seed')}
                value={mcmcSeed}
                onChange={(e) => setMcmcSeed(e.target.value)}
              />
              {mcmcRunning || mcmcProgress ? (
                <button type="button" className="btn btn-danger" onClick={cancelMcmc}>
                  {t('uncertainty.cancel')}
                </button>
              ) : (
                <button type="button" className="btn btn-primary" onClick={() => void runMcmc()}>
                  {t('analysis.run')}
                </button>
              )}
            </div>
            {mcmcProgress && (
              <p className="analysis-note">
                {t('uncertainty.progress', { done: mcmcProgress.done, total: mcmcProgress.total })}
              </p>
            )}
            {(mcmcResult || mcmcRunning) && (
              <pre className="analysis-output">
                {mcmcRunning && !mcmcResult ? t('uncertainty.running') : mcmcResult}
              </pre>
            )}
            {mcmcEngineResult && (
              <div className="analysis-actions">
                <ExportArtifacts
                  artifacts={[
                    {
                      key: 'mcmc-json',
                      label: t('export.json'),
                      filename: `${mcmcCol.replace(/[^\w.-]+/g, '-') || 'chain'}-mcmc.json`,
                      mime: 'application/json',
                      dir: 'runs',
                      content: () =>
                        JSON.stringify(
                          {
                            kind: 'mcmc',
                            savedAt: new Date().toISOString(),
                            source: file,
                            column: mcmcCol,
                            params: { iters: mcmcIters, burn: mcmcBurn, seed: mcmcSeed, engine },
                            diagnostics: mcmcEngineResult.diagnostics,
                            result: mcmcResult,
                          },
                          null,
                          2,
                        ),
                    },
                  ]}
                />
              </div>
            )}

            {mcmcEngineResult && (
              <div className={`mcmc-diag${mcmcEngineResult.diagnostics.converged ? '' : ' mcmc-diag-bad'}`}>
                <h4 className="share-section-title">{t('uncertainty.diagnostics')}</h4>
                <table className="sweep-table">
                  <thead>
                    <tr>
                      <th>param</th>
                      <th>{t('uncertainty.rhat')}</th>
                      <th>{t('uncertainty.ess')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mcmcEngineResult.diagnostics.rHat.map((rhat, i) => (
                      <tr key={i} className={rhat > 1.01 || !Number.isFinite(rhat) ? 'repro-drift-fail' : ''}>
                        <td>{i === 0 ? 'μ' : 'log σ'}</td>
                        <td>{fmt(rhat)}</td>
                        <td>{mcmcEngineResult.diagnostics.ess[i]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!mcmcEngineResult.diagnostics.converged && (
                  <p className="analysis-error">{t('uncertainty.rhat_bad')}</p>
                )}
              </div>
            )}

            {mcmcChart && (
              <div className="analysis-preview">
                <div
                  className="analysis-svg"
                  dangerouslySetInnerHTML={{ __html: mcmcChart.payload.markup }}
                />
                <div className="analysis-actions">
                  <button type="button" className="btn btn-sm" onClick={() => sendChart(mcmcChart)}>
                    {t('figure.send_to')}
                  </button>
                  <ExportArtifacts
                    artifacts={[
                      {
                        key: 'mcmc-svg',
                        label: t('analysis.export_svg'),
                        filename: `${mcmcCol.replace(/[^\w.-]+/g, '-') || 'chain'}-mcmc.svg`,
                        mime: 'image/svg+xml',
                        dir: 'figures',
                        content: () => mcmcChart.payload.markup,
                      },
                    ]}
                  />
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </ToolShell>
  );
}
