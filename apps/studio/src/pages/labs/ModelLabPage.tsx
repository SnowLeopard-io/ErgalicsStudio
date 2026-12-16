// ==========================================================================
// Ergalics Studio — Model Lab page (F4 / FR4.1–FR4.7)
//
// Target + predictor columns → OLS / logistic / ridge (K-fold CV) /
// univariate polynomial. Coefficient table (se/t/p/CI), model summaries,
// confusion matrix for logistic fits, and the 2×2 diagnostic quartet for
// least-squares fits (sent to Figure Studio as one multi-panel sheet).
// Fits can be recorded in experiment history (source 'model').
// ==========================================================================

import { Button, Checkbox, Input, Select } from '@ergalics/ui';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { useExperimentStore } from '@/stores/experimentStore';
import { renderSVG } from '@ergalics/plugin-sdk/plot';
import type { PlotSpec } from '@ergalics/plugin-sdk/plot';
import { ols, type OlsResult } from '@/core/model/ols';
import { logisticFit, type LogisticResult } from '@/core/model/logistic';
import { ridgeCV, type RidgeResult } from '@/core/model/ridge';
import { polyFit, type PolyResult } from '@/core/model/poly';
import {
  fitNonlinearModel,
  NONLINEAR_MODELS,
  type NonlinearFitResult,
  type NonlinearModelKind,
} from '@/core/model/nonlinear';
import { diagnosticSeries, type DiagnosticSeries } from '@/core/model/diagnostics';
import { extent, std } from '@ergalics/sci-kernels/stats';
import type { NarrativeInput } from '@ergalics/sci-kernels/stats/narrative';
import {
  useFileCols,
  loadTable,
  sendSpecToFigure,
  fmt,
} from '../research/researchUi';
import { DataFilePickField } from '@/components/DataFilePickerModal';
import { parseDataText } from '@/blocks/fileData';
import { isNumericType } from '@/blocks/ops';
import { takeArtifactHandoff } from '@/core/labHandoff';
import { ToolShell } from '@/components/ToolShell';
import { ResearchPageHead } from '@/pages/research/ResearchPageHead';
import { ExportArtifacts } from '@/components/ExportArtifacts';
import { NarrativePanel } from '@/components/NarrativePanel';

type ModelKind = 'ols' | 'logistic' | 'ridge' | 'poly' | 'nonlinear';

const LARGE_N = 200_000;

interface FitOutcome {
  kind: ModelKind;
  coefficients: Array<{ name: string; coef: number; se?: number; stat?: number; p?: number; lo?: number; hi?: number }>;
  lines: string[];
  ols?: OlsResult;
  logistic?: LogisticResult;
  ridge?: RidgeResult;
  nonlinear?: NonlinearFitResult;
  diagnosticSpecs: PlotSpec[];
  metrics: Record<string, number>;
  sampled: boolean;
}

const PALETTE = ['#0072B2', '#D55E00', '#009E73', '#CC79A7'];

function scatterSpec(title: string, xLabel: string, yLabel: string, xs: number[], ys: number[]): PlotSpec {
  const n = xs.length;
  const step = Math.max(1, Math.floor(n / 900));
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < n; i += step) pts.push({ x: xs[i]!, y: ys[i]! });
  return {
    width: 330,
    height: 250,
    title,
    xLabel,
    yLabel,
    grid: true,
    series: [{ name: title, kind: 'scatter', color: PALETTE[0]!, points: pts }],
  };
}

function quartetSpecs(d: DiagnosticSeries): PlotSpec[] {
  return [
    scatterSpec('residuals vs fitted', 'fitted', 'residual', d.fitted, d.residuals),
    scatterSpec('normal Q-Q', 'theoretical', 'sample', d.qqTheoretical, d.qqSample),
    scatterSpec('scale-location', 'fitted', '√|std resid|', d.fitted, d.scaleLocation),
    scatterSpec("leverage vs Cook's D", 'leverage', "Cook's D", d.leverage, d.cooksD),
  ];
}

/**
 * Convert an OLS fit into an FR-02 regression narrative: global F test plus
 * the first predictor's standardized coefficient (β = b·sd_x/sd_y).
 */
function olsNarrative(r: OlsResult, y: number[], X: number[][]): NarrativeInput | null {
  if (!Number.isFinite(r.f)) return null;
  const k = r.p - 1;
  const sy = std(y);
  const first = r.coefficients[1];
  const sx = X[0] ? std(Array.from(X[0])) : 0;
  return {
    kind: 'regression',
    f: r.f,
    df: [k, r.df],
    pValue: r.fP,
    r2: r.r2,
    predictor:
      first && sy > 0 && sx > 0
        ? { name: first.name, beta: (first.coef * sx) / sy, t: first.t, df: r.df, pValue: first.p }
        : undefined,
  };
}

/** Fixed-seed reservoir-ish sampling for the FR4.7 big-data guard. */
function sampleRows(n: number, cap: number, seed = 20240501): number[] {
  if (n <= cap) return Array.from({ length: n }, (_, i) => i);
  let s = seed >>> 0;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const idx = Array.from({ length: cap }, (_, i) => i);
  for (let i = cap; i < n; i += 1) {
    const j = Math.floor(rand() * (i + 1));
    if (j < cap) idx[j] = i;
  }
  return idx.sort((a, b) => a - b);
}

export default function ModelLabPage() {
  const t = useT();
  const notify = useAppStore((s) => s.notify);
  const recordRun = useExperimentStore((s) => s.recordRun);

  const [file, setFile] = useState('');
  const [target, setTarget] = useState('');
  const [predictors, setPredictors] = useState<string[]>([]);
  const [kind, setKind] = useState<ModelKind>('ols');
  const [nlModel, setNlModel] = useState<NonlinearModelKind>('michaelis-menten');
  const [degree, setDegree] = useState('2');
  const [folds, setFolds] = useState('5');
  const [threshold, setThreshold] = useState('0.5');
  const [error, setError] = useState('');
  /** Rows dropped from the last fit because a cell was missing (NaN). */
  const [droppedRows, setDroppedRows] = useState(0);
  const [outcome, setOutcome] = useState<FitOutcome | null>(null);
  const [narrativeInput, setNarrativeInput] = useState<NarrativeInput | null>(null);
  /** Generation counter: lets a superseded fit discard its results. */
  const fitGen = useRef(0);

  const cols = useFileCols(file).numericCols;

  // One-shot data handoff from the science output strip. When the producer
  // published a research artifact, its column ROLES decide which column is
  // the response and which are the predictors; without roles we fall back to
  // the conventional x,y CSV layout (last numeric column = target).
  useEffect(() => {
    const staged = takeArtifactHandoff('model-lab');
    if (!staged) return;
    try {
      const tbl = parseDataText(staged.csv, staged.name);
      const nums = tbl.columns.filter((c) => isNumericType(c.type)).map((c) => c.name);
      if (nums.length === 0) return;
      setFile(staged.name);
      const byRole = (names: string[], roles: string[]) =>
        names.find((n) => roles.includes(staged.roles[n] ?? ''));
      const response = byRole(nums, ['y', 'response', 'value']);
      const predictor = byRole(nums, ['x', 'predictor', 'time']);
      setTarget(response ?? nums[nums.length - 1]!);
      const chosen = predictor ?? nums.find((n) => n !== (response ?? nums[nums.length - 1]!));
      if (chosen) setPredictors([chosen]);
    } catch {
      /* stale or malformed handoff - fall back to the empty picker */
    }
  }, []);

  const selectFile = (name: string) => {
    setFile(name);
    setTarget('');
    setPredictors([]);
    setOutcome(null);
    setError('');
    setDroppedRows(0);
  };

  const togglePredictor = (name: string) => {
    // A fit on the previous predictor set must not stay on screen: Record
    // reads the live form state, so a stale outcome would be logged under the
    // new predictors.
    setOutcome(null);
    setPredictors((arr) =>
      kind === 'poly' || kind === 'nonlinear'
        ? [name]
        : arr.includes(name)
          ? arr.filter((c) => c !== name)
          : [...arr, name],
    );
  };

  const singlePredictor = kind === 'poly' || kind === 'nonlinear';

  const fit = async () => {
    setError('');
    setOutcome(null);
    setDroppedRows(0);
    setNarrativeInput(null);
    if (!file || !target) {
      setError(t('model.need_two'));
      return;
    }
    if (kind !== 'poly' && kind !== 'nonlinear' && predictors.length === 0) {
      setError(t('model.need_two'));
      return;
    }
    if (singlePredictor && predictors.length !== 1) {
      setError(t('model.need_two'));
      return;
    }
    // A second click supersedes the first fit: only the newest generation may
    // touch state, or a slow fit could overwrite a fresh one's results.
    const gen = ++fitGen.current;
    try {
      const { table } = await loadTable(file);
      if (gen !== fitGen.current) return;
      const fullY = Array.from((table.getColumn(target) as Float64Array | undefined) ?? []) as number[];
      const fullXs = predictors.map((c) =>
        Array.from((table.getColumn(c) as Float64Array | undefined) ?? []) as number[],
      );
      // The parser turns an empty cell into NaN. A single NaN row poisons the
      // whole fit (the QR factorisation propagates it), and the page then
      // showed an all-NaN regression as if it had worked — every coefficient
      // blank, t = 0, p = 1 — and even recorded it in the run history.
      // Drop the rows that are not fully finite, like the Signal Lab does.
      const keep: number[] = [];
      for (let i = 0; i < fullY.length; i += 1) {
        if (!Number.isFinite(fullY[i]!)) continue;
        if (!fullXs.every((col) => Number.isFinite(col[i]!))) continue;
        keep.push(i);
      }
      const dropped = fullY.length - keep.length;
      setDroppedRows(dropped);
      if (keep.length < 3) {
        setError(t('model.not_enough_finite', { count: keep.length }));
        return;
      }
      const idx =
        keep.length > LARGE_N
          ? sampleRows(keep.length, LARGE_N).map((i) => keep[i]!)
          : keep;
      const sampled = idx.length !== fullY.length;
      const y = idx.map((i) => fullY[i]!);
      const X = fullXs.map((col) => idx.map((i) => col[i]!));

      if (kind === 'logistic' && y.some((v) => v !== 0 && v !== 1)) {
        setError(t('model.need_two'));
        return;
      }

      if (kind === 'ols') {
        const rows = X[0]!.map((_, i) => X.map((col) => col[i]!));
        const r = ols(y, rows, predictors);
        setNarrativeInput(olsNarrative(r, y, X));
        setOutcome({
          kind,
          coefficients: r.coefficients.map((c) => ({
            name: c.name, coef: c.coef, se: c.se, stat: c.t, p: c.p, lo: c.ciLow, hi: c.ciHigh,
          })),
          lines: [
            `${t('model.n_obs')}: ${r.n}`,
            `${t('model.r2')}: ${fmt(r.r2, 5)}  ${t('model.adj_r2')}: ${fmt(r.adjR2, 5)}`,
            `F = ${fmt(r.f, 5)} (p = ${fmt(r.fP, 4)})  σ = ${fmt(r.sigma, 5)}`,
          ],
          ols: r,
          diagnosticSpecs: quartetSpecs(diagnosticSeries(r)),
          metrics: { r2: r.r2, adjR2: r.adjR2, f: r.f, sigma: r.sigma, coefficients: r.coefficients.length },
          sampled,
        });
        return;
      }

      if (kind === 'logistic') {
        const rows = X[0]!.map((_, i) => X.map((col) => col[i]!));
        const r = logisticFit(y, rows, { names: predictors });
        const cm = r.confusionAt(Number(threshold) || 0.5);
        setOutcome({
          kind,
          coefficients: r.coefficients.map((c) => ({
            name: c.name, coef: c.coef, se: c.se, stat: c.z, p: c.p, lo: c.ciLow, hi: c.ciHigh,
          })),
          lines: [
            `${t('model.n_obs')}: ${y.length}  iter: ${r.iterations}  converged: ${r.converged}`,
            `${t('model.pseudo_r2')}: ${fmt(r.pseudoR2, 5)}`,
            `${t('model.accuracy')} @ ${threshold}: ${fmt(cm.accuracy, 5)}`,
            `TP ${cm.tp}  FP ${cm.fp}  FN ${cm.fn}  TN ${cm.tn}`,
          ],
          logistic: r,
          diagnosticSpecs: [],
          metrics: { pseudoR2: r.pseudoR2, accuracy: cm.accuracy, iterations: r.iterations },
          sampled,
        });
        return;
      }

      if (kind === 'ridge') {
        const rows = X[0]!.map((_, i) => X.map((col) => col[i]!));
        const r = ridgeCV(y, rows, { folds: Math.max(2, Math.floor(Number(folds)) || 5), seed: 42 });
        const resid = y.map((v, i) => v - r.fitted[i]!);
        const sse = resid.reduce((a, b) => a + b * b, 0);
        const rmse = Math.sqrt(sse / y.length);
        const names = [t('model.intercept'), ...predictors];
        setOutcome({
          kind,
          coefficients: r.beta.map((b, i) => ({ name: names[i] ?? `β${i}`, coef: b })),
          lines: [
            `${t('model.n_obs')}: ${y.length}  K=${Number(folds) || 5}`,
            `${t('model.lambda')}: ${fmt(r.lambda, 6)}  ${t('model.rmse')}: ${fmt(rmse, 5)}`,
          ],
          ridge: r,
          diagnosticSpecs: [scatterSpec('residuals vs fitted', 'fitted', 'residual', r.fitted, resid)],
          metrics: { lambda: r.lambda, rmse, coefficients: r.beta.length },
          sampled,
        });
        return;
      }

      // nonlinear least squares (single predictor)
      if (kind === 'nonlinear') {
        const r: NonlinearFitResult = fitNonlinearModel(nlModel, X[0]!, y);
        const spec = NONLINEAR_MODELS[nlModel];
        const pairs = X[0]!.map((v, i) => ({ x: v, y: r.fitted[i]! })).sort((a, b) => a.x - b.x);
        const dataSpec: PlotSpec = {
          width: 330,
          height: 250,
          title: spec.name,
          grid: true,
          legend: true,
          series: [
            {
              name: target,
              kind: 'scatter',
              color: PALETTE[1]!,
              points: scatterSpec('', '', '', X[0]!, y).series[0]!.points,
            },
            { name: spec.name, kind: 'line', color: PALETTE[0]!, points: pairs },
          ],
        };
        setOutcome({
          kind,
          coefficients: r.coefficients.map((c) => ({
            name: c.name,
            coef: c.estimate,
            se: c.se,
            stat: c.t,
            p: c.p,
            lo: c.ciLow,
            hi: c.ciHigh,
          })),
          lines: [
            `${t('model.n_obs')}: ${r.n}  ${t('model.iterations')}: ${r.iterations}  ${t('model.converged')}: ${r.converged ? '✓' : '✗'}  ${r.message}`,
            `${t('model.r2')}: ${fmt(r.rSquared, 5)}  ${t('model.adj_r2')}: ${fmt(r.adjRSquared, 5)}  ${t('model.rmse')}: ${fmt(r.rmse, 5)}`,
            `AIC: ${fmt(r.aic, 5)}  BIC: ${fmt(r.bic, 5)}  σ²: ${fmt(r.dof > 0 ? r.sse / r.dof : NaN, 5)}`,
            `${spec.formula}`,
          ],
          nonlinear: r,
          diagnosticSpecs: [
            dataSpec,
            scatterSpec('residuals vs fitted', 'fitted', 'residual', r.fitted, r.residuals),
          ],
          metrics: {
            r2: r.rSquared,
            adjR2: r.adjRSquared,
            aic: r.aic,
            bic: r.bic,
            rmse: r.rmse,
            iterations: r.iterations,
          },
          sampled,
        });
        return;
      }

      // poly
      const deg = Math.min(6, Math.max(1, Math.floor(Number(degree)) || 2));
      const r: PolyResult = polyFit(X[0]!, y, deg);
      const q = diagnosticSeries(r.ols);
      // Reduce instead of Math.min(...X): spreading a large sample exceeds
      // the call-stack limit and crashed the fit on big files.
      const [xMin, xMax] = extent(X[0]!);
      const curve = Array.from({ length: 120 }, (_, i) => {
        const x = xMin + ((xMax - xMin) * i) / 119;
        return { x, y: r.predict(x) };
      });
      const dataSpec: PlotSpec = {
        width: 330,
        height: 250,
        title: `poly degree ${deg}`,
        grid: true,
        legend: true,
        series: [
          { name: target, kind: 'scatter', color: PALETTE[1]!, points: scatterSpec('', '', '', X[0]!, y).series[0]!.points },
          { name: 'fit', kind: 'line', color: PALETTE[0]!, points: curve },
        ],
      };
      setOutcome({
        kind,
        coefficients: r.ols.coefficients.map((c, i) => ({
          name: `(x−c)^${i}`, coef: c.coef, se: c.se, stat: c.t, p: c.p, lo: c.ciLow, hi: c.ciHigh,
        })),
        lines: [
          `${t('model.n_obs')}: ${r.ols.n}  degree=${r.degree}  centre=${fmt(r.centre, 5)}`,
          `${t('model.r2')}: ${fmt(r.ols.r2, 5)}  ${t('model.adj_r2')}: ${fmt(r.ols.adjR2, 5)}`,
        ],
        ols: r.ols,
        diagnosticSpecs: [dataSpec, ...quartetSpecs(q)],
        metrics: { r2: r.ols.r2, adjR2: r.ols.adjR2, degree: r.degree },
        sampled,
      });
    } catch (err) {
      // A superseded fit's failure must not clobber the live one's state.
      if (gen !== fitGen.current) return;
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const sendDiagnostics = () => {
    if (!outcome || outcome.diagnosticSpecs.length === 0) return;
    let ok = true;
    outcome.diagnosticSpecs.forEach((spec, i) => {
      if (!sendSpecToFigure(t('model.title'), spec, i === 0 ? `${file} — ${kind} model diagnostics` : undefined)) {
        ok = false;
      }
    });
    notify(ok ? 'success' : 'error', ok ? t('model.figure_sent') : t('figure.export_failed', { reason: 'no project' }));
  };

  const record = async () => {
    if (!outcome) return;
    // Never archive a fit whose numbers are not finite — the history would
    // carry NaN metrics that look like real values later.
    const metrics = Object.fromEntries(
      Object.entries(outcome.metrics).filter(([, v]) => typeof v !== 'number' || Number.isFinite(v)),
    );
    await recordRun({
      source: 'model',
      label: `${kind} on ${file}: ${target} ~ ${predictors.join('+') || '1'}`,
      params: { kind, file, target, predictors, degree: Number(degree), folds: Number(folds) },
      metrics,
      durationMs: 0,
    });
    notify('success', t('model.recorded'));
  };

  return (
    <ToolShell toolId="model-lab">
      <div className="analysis-body research-workspace">
        <ResearchPageHead toolId="model-lab" />
        <div className="analysis-row">
          <DataFilePickField value={file} onChange={(name) => selectFile(name)} />
          <Select nativeArrow value={kind} onChange={(e) => {
            setKind(e.target.value as ModelKind);
            setPredictors([]);
            setOutcome(null);
            setError('');
          }}>
            <option value="ols">{t('model.kind_ols')}</option>
            <option value="logistic">{t('model.kind_logistic')}</option>
            <option value="ridge">{t('model.kind_ridge')}</option>
            <option value="poly">{t('model.kind_poly')}</option>
            <option value="nonlinear">{t('model.kind_nonlinear')}</option>
          </Select>
          {kind === 'poly' && (
            <Input className="research-num" title={t('model.degree')} value={degree}
              onChange={(e) => { setDegree(e.target.value); setOutcome(null); }} />
          )}
          {kind === 'nonlinear' && (
            <Select
              nativeArrow
              title={t('model.nonlinear_model')}
              value={nlModel}
              onChange={(e) => {
                setNlModel(e.target.value as NonlinearModelKind);
                setOutcome(null);
              }}
            >
              {(Object.keys(NONLINEAR_MODELS) as NonlinearModelKind[]).map((id) => (
                <option key={id} value={id}>{NONLINEAR_MODELS[id].name}</option>
              ))}
            </Select>
          )}
          {kind === 'ridge' && (
            <Input className="research-num" title={t('model.folds')} value={folds}
              onChange={(e) => { setFolds(e.target.value); setOutcome(null); }} />
          )}
          {kind === 'logistic' && (
            <Input className="research-num" title={t('model.threshold')} value={threshold}
              onChange={(e) => { setThreshold(e.target.value); setOutcome(null); }} />
          )}
          <Button variant="primary" onClick={() => void fit()}>{t('model.fit')}</Button>
        </div>

        {file && (
          <div className="analysis-row model-cols">
            <Select nativeArrow value={target} onChange={(e) => { setTarget(e.target.value); setOutcome(null); }}>
              <option value="">{t('model.target')}</option>
              {cols.filter((c) => singlePredictor || !predictors.includes(c)).map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
            <div className="model-predictors" title={t('model.predictors')}>
              {cols.filter((c) => c !== target).map((c) => (
                <label key={c} className="research-check">
                  <Checkbox
                    checked={predictors.includes(c)}
                    disabled={singlePredictor && predictors.length > 0 && !predictors.includes(c)}
                    onChange={() => togglePredictor(c)}
                  />
                  {c}
                </label>
              ))}
            </div>
          </div>
        )}

        {error && <p className="analysis-error">{error}</p>}
        {droppedRows > 0 && outcome && (
          <p className="analysis-note">{t('model.dropped_rows', { count: droppedRows })}</p>
        )}
        {outcome?.sampled && <p className="analysis-note">{t('model.sample_warn', { n: LARGE_N })}</p>}

        {outcome && (
          <>
            <pre className="analysis-output">{outcome.lines.join('\n')}</pre>
            <div className="sweep-actions">
              <ExportArtifacts
                artifacts={[
                  {
                    key: 'fit-json',
                    label: t('export.json'),
                    filename: `${(file || 'model').replace(/\.[^.]+$/, '')}-${outcome.kind}-fit.json`,
                    mime: 'application/json',
                    dir: 'runs',
                    content: () =>
                      JSON.stringify(
                        {
                          kind: 'model-fit',
                          savedAt: new Date().toISOString(),
                          source: file,
                          model: outcome.kind,
                          summaryLines: outcome.lines,
                          coefficients: outcome.coefficients,
                        },
                        null,
                        2,
                      ),
                  },
                ]}
              />
            </div>
            <div className="sweep-table-wrap">
              <table className="sweep-table">
                <thead>
                  <tr>
                    <th>{t('model.term')}</th>
                    <th>{t('model.estimate')}</th>
                    {outcome.coefficients[0]?.se !== undefined && <th>{t('model.se')}</th>}
                    {outcome.coefficients[0]?.stat !== undefined && <th>{t('model.tvalue')}</th>}
                    {outcome.coefficients[0]?.p !== undefined && <th>{t('model.pvalue')}</th>}
                    {outcome.coefficients[0]?.lo !== undefined && <th colSpan={2}>{t('model.ci95')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {outcome.coefficients.map((c) => (
                    <tr key={c.name}>
                      <td>{c.name}</td>
                      <td>{fmt(c.coef, 6)}</td>
                      {c.se !== undefined && <td>{fmt(c.se, 5)}</td>}
                      {c.stat !== undefined && <td>{fmt(c.stat, 4)}</td>}
                      {c.p !== undefined && <td>{fmt(c.p, 4)}</td>}
                      {c.lo !== undefined && <td>{fmt(c.lo, 4)}</td>}
                      {c.hi !== undefined && <td>{fmt(c.hi, 4)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {outcome.diagnosticSpecs.length > 0 && (
              <>
                <h4 className="share-section-title">{t('model.diagnostics')}</h4>
                <div className="research-charts">
                  {outcome.diagnosticSpecs.map((spec, i) => (
                    <div key={i} className="research-chart-card">
                      <div className="analysis-svg" dangerouslySetInnerHTML={{ __html: renderSVG(spec) }} />
                    </div>
                  ))}
                </div>
              </>
            )}

            <div className="sweep-actions">
              <Button onClick={sendDiagnostics} disabled={outcome.diagnosticSpecs.length === 0}>
                {t('model.to_figure')}
              </Button>
              <Button variant="primary" onClick={() => void record()}>
                {t('model.record_fit')}
              </Button>
            </div>
            <NarrativePanel input={narrativeInput} />
          </>
        )}
      </div>
    </ToolShell>
  );
}
