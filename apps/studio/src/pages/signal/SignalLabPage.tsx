// ==========================================================================
// Ergalics Studio — Signal Lab (/signal, F3 / FR3.7–FR3.8)
//
// Data column → operation (FFT spectrum / Welch PSD / smoothing filter /
// ACF+PACF / additive decomposition) → result charts (pure SVG via the plot
// engine). Charts can be sent to Figure Studio and numeric outputs saved
// back as a new project CSV file (derived-from provenance in the file name).
// ==========================================================================

import { Button, Checkbox, Input, Select } from '@ergalics/ui';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { EmptyState } from '@/components/EmptyState';
import { ToolShell } from '@/components/ToolShell';
import { ResearchPageHead } from '@/pages/research/ResearchPageHead';
import { DataFilePickField } from '@/components/DataFilePickerModal';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore } from '@/stores/projectStore';
import { renderSVG } from '@ergalics/plugin-sdk/plot';
import type { PlotSpec } from '@ergalics/plugin-sdk/plot';
import {
  spectrum,
  welch,
  peakFrequency,
  savitzkyGolay,
  movingAverage,
  diff,
  acf,
  pacf,
  decomposeAdditive,
  suggestPeriod,
  inferSampleRate,
  parseSamplingRateMetadata,
  analysePeak,
  type PeakEstimate,
  WINDOW_KINDS,
  type WindowKind,
} from '@ergalics/sci-kernels/signal';
import {
  useFileCols,
  loadTable,
  sendSpecToFigure,
  fmt,
} from '../research/researchUi';
import { toCsv } from '@ergalics/plugin-sdk/tools';
import { parseDataText } from '@/blocks/fileData';
import { isNumericType } from '@/blocks/ops';
import { takeLabHandoff } from '@/core/labHandoff';

type Op = 'spectrum' | 'welch' | 'filter' | 'correlation' | 'decompose';
type FilterKind = 'sg' | 'ma' | 'diff';

interface ChartOut {
  key: string;
  title: string;
  spec: PlotSpec;
}

interface ResultOut {
  charts: ChartOut[];
  summary: string;
  /** Derived columns offered for "save as data file". */
  columns: { name: string; values: number[] }[];
}

const MAX_POINTS = 1200;
const COLORS = ['#0072B2', '#D55E00', '#009E73', '#CC79A7'];

function downsample(xs: ArrayLike<number>, ys: ArrayLike<number>): Array<{ x: number; y: number }> {
  const n = Math.min(xs.length, ys.length);
  if (n <= MAX_POINTS) {
    return Array.from({ length: n }, (_, i) => ({ x: xs[i]!, y: ys[i]! }));
  }
  const step = n / MAX_POINTS;
  return Array.from({ length: MAX_POINTS }, (_, i) => {
    const j = Math.min(n - 1, Math.floor(i * step));
    return { x: xs[j]!, y: ys[j]! };
  });
}

function lineSpec(
  title: string,
  xLabel: string,
  yLabel: string,
  seriesDefs: Array<{ name: string; color: string; xs: ArrayLike<number>; ys: ArrayLike<number>; dash?: number[]; kind?: 'line' | 'scatter' }>,
): PlotSpec {
  return {
    width: 620,
    height: 300,
    title,
    xLabel,
    yLabel,
    grid: true,
    legend: seriesDefs.length > 1,
    series: seriesDefs.map((s) => ({
      name: s.name,
      kind: s.kind ?? ('line' as const),
      color: s.color,
      dash: s.dash,
      points: downsample(s.xs, s.ys),
    })),
  };
}

/** Index of the largest sample, ignoring the DC bin. */
function argMaxIndex(values: ArrayLike<number>, from = 1): number {
  let best = Math.min(from, Math.max(0, values.length - 1));
  let bestV = -Infinity;
  for (let i = from; i < values.length; i += 1) {
    if (values[i]! > bestV) {
      bestV = values[i]!;
      best = i;
    }
  }
  return best;
}

export default function SignalLabPage() {
  const t = useT();
  const notify = useAppStore((s) => s.notify);
  const project = useProjectStore((s) => s.project);
  const addDataFile = useProjectStore((s) => s.addDataFile);

  const [file, setFile] = useState('');
  const [timeCol, setTimeCol] = useState('');
  const [valueCol, setValueCol] = useState('');
  const [op, setOp] = useState<Op>('spectrum');
  const [sampleRate, setSampleRate] = useState('');
  const [windowKind, setWindowKind] = useState<WindowKind>('hann');
  const [segLen, setSegLen] = useState('256');
  const [filterKind, setFilterKind] = useState<FilterKind>('sg');
  const [sgWindow, setSgWindow] = useState('11');
  const [sgPoly, setSgPoly] = useState('2');
  const [maWindow, setMaWindow] = useState('5');
  const [maCausal, setMaCausal] = useState(false);
  const [maxLag, setMaxLag] = useState('');
  const [period, setPeriod] = useState('0');
  const [error, setError] = useState('');
  const [result, setResult] = useState<ResultOut | null>(null);
  /** Generation counter: lets a superseded compute discard its results. */
  const computeGen = useRef(0);

  const cols = useFileCols(file);

  const numericOptions = cols.numericCols;

  // One-shot data handoff from the science output strip: preselect the staged
  // file, the last numeric column as the value series and (when present) the
  // first as the time axis — matching the conventional x,y CSV layout.
  useEffect(() => {
    const staged = takeLabHandoff();
    if (!staged) return;
    // Ignore payloads addressed to another suite (e.g. staged for a page the
    // user navigated away from before it could mount).
    if (staged.target && staged.target !== 'signal') return;
    try {
      const tbl = parseDataText(staged.csv, staged.name);
      const nums = tbl.columns.filter((c) => isNumericType(c.type)).map((c) => c.name);
      if (nums.length === 0) return;
      setFile(staged.name);
      setValueCol(nums[nums.length - 1]!);
      if (nums.length > 1) setTimeCol(nums[0]!);
    } catch {
      /* stale or malformed handoff — fall back to the empty picker */
    }
  }, []);

  const compute = async () => {
    setError('');
    setResult(null);
    if (!file || !valueCol) {
      setError(t('analysis.no_data'));
      return;
    }
    // A second click supersedes the first compute: only the newest generation
    // may touch state, or a slow run could overwrite a fresh one's results.
    const gen = ++computeGen.current;
    try {
      const { table, text } = await loadTable(file);
      if (gen !== computeGen.current) return;
      const xRaw = Array.from(
        (table.getColumn(valueCol) as Float64Array | undefined) ?? [],
      ) as number[];
      // Build the finite-sample mask on the ORIGINAL rows, then derive both
      // the value series and the time axis from the same index set. Filtering
      // values alone (the old code) left tVals at full length, so every
      // missing value shifted the time axis and mis-aligned filter/decompose
      // charts against the original curve.
      const keep: number[] = [];
      for (let i = 0; i < xRaw.length; i += 1) {
        if (Number.isFinite(xRaw[i])) keep.push(i);
      }
      const x = keep.map((i) => xRaw[i]!);
      if (x.length < 4) throw new Error('need at least 4 finite samples');
      const tRaw = timeCol ? table.getColumn(timeCol) : undefined;
      const tVals: number[] = tRaw
        ? keep.map((i) => Number((tRaw as ArrayLike<number>)[i]))
        : keep.slice();

      // A frequency axis is only in hertz once fs is known. Resolve it from
      // the field, then the file header, then the time column; refuse to plot
      // rather than mislabeling a 0–0.5 normalized axis as "Hz".
      let rate = 1;
      let freqAxis = t('signal.frequency');
      if (op === 'spectrum' || op === 'welch') {
        const typed = Number(sampleRate);
        if (Number.isFinite(typed) && typed > 0) {
          rate = typed;
        } else {
          const resolved = parseSamplingRateMetadata(text)
            ?? (timeCol ? inferSampleRate(tVals) : null);
          if (resolved === null) {
            setError(t('signal.need_rate'));
            return;
          }
          rate = resolved;
          setSampleRate(String(Math.round(resolved * 1000) / 1000));
        }
        if (!timeCol && rate === 1) freqAxis = t('signal.frequency_normalized');
      }

      // Peak uncertainty: the bin spacing is the hard floor; the half-power
      // width turns into a damping ratio for a lightly damped mode.
      const peakLine = (pk: PeakEstimate | null, raw: number, extra = ''): string => {
        const base = pk
          ? `${t('signal.peak_freq')}: ${fmt(pk.frequency)} Hz ± ${fmt(pk.uncertainty)} Hz · Δf = ${fmt(pk.resolution)} Hz`
            + (pk.bandwidth !== null ? ` · ${t('signal.bandwidth')} = ${fmt(pk.bandwidth)} Hz` : '')
            + (pk.damping !== null ? ` · ${t('signal.damping')} ≈ ${pk.damping.toFixed(3)}` : '')
          : `${t('signal.peak_freq')}: ${fmt(raw)} Hz`;
        return `${base} · fs = ${fmt(rate)} Hz${extra}`;
      };

      if (op === 'spectrum') {
        const r = spectrum(x, rate, windowKind);
        // peakFrequency already returns the dominant frequency in Hz — it must
        // not be indexed into the frequency array a second time.
        const pk = analysePeak(r.freqs, r.magnitude, { halfPower: 'amplitude' });
        const peak = pk?.frequency ?? peakFrequency(r);
        const peakY = pk?.height ?? r.magnitude[argMaxIndex(r.magnitude)]!;
        const spec = lineSpec(
          `${t('signal.op_spectrum')} — ${valueCol}`,
          freqAxis,
          t('signal.power'),
          [
            { name: '|X(f)|', color: COLORS[0]!, xs: r.freqs, ys: r.magnitude },
            {
              name: pk
                ? `${t('signal.peak_freq')} ${fmt(peak)} ± ${fmt(pk.uncertainty)} Hz`
                : `${t('signal.peak_freq')} ${fmt(peak)} Hz`,
              color: COLORS[1]!,
              kind: 'scatter',
              xs: [peak],
              ys: [peakY],
            },
          ],
        );
        setResult({
          charts: [{ key: 'spectrum', title: t('signal.op_spectrum'), spec }],
          summary: peakLine(pk, peak),
          columns: [
            { name: 'frequency_hz', values: Array.from(r.freqs) },
            { name: 'magnitude', values: Array.from(r.magnitude) },
            { name: 'power', values: Array.from(r.power) },
          ],
        });
        return;
      }

      if (op === 'welch') {
        const r = welch(x, rate, Math.max(4, Number(segLen) || 256), windowKind);
        const pk = analysePeak(r.freqs, r.psd, { halfPower: 'power' });
        const peakBin = argMaxIndex(r.psd);
        const peak = pk?.frequency ?? r.freqs[peakBin]!;
        const spec = lineSpec(
          `PSD (Welch) — ${valueCol}`,
          freqAxis,
          t('signal.power'),
          [
            { name: 'PSD', color: COLORS[0]!, xs: r.freqs, ys: r.psd },
            {
              name: pk
                ? `${t('signal.peak_freq')} ${fmt(peak)} ± ${fmt(pk.uncertainty)} Hz`
                : `${t('signal.peak_freq')} ${fmt(peak)} Hz`,
              color: COLORS[1]!,
              kind: 'scatter',
              xs: [peak],
              ys: [pk?.height ?? r.psd[peakBin]!],
            },
          ],
        );
        setResult({
          charts: [{ key: 'welch', title: 'Welch PSD', spec }],
          summary: peakLine(pk, peak, ` · nfft=${r.nfft}, segments=${r.segments}`),
          columns: [
            { name: 'frequency_hz', values: Array.from(r.freqs) },
            { name: 'psd', values: Array.from(r.psd) },
          ],
        });
        return;
      }

      if (op === 'filter') {
        let y: Float64Array;
        let label: string;
        if (filterKind === 'sg') {
          let win = Math.max(5, Math.min(51, Number(sgWindow) || 11));
          if (win % 2 === 0) win += 1;
          const poly = Math.min(4, Math.max(1, Number(sgPoly) || 2));
          y = savitzkyGolay(x, { window: win, poly: Math.min(poly, win - 1) });
          label = 'Savitzky–Golay';
        } else if (filterKind === 'ma') {
          y = movingAverage(x, Math.max(2, Number(maWindow) || 5), maCausal);
          label = maCausal ? 'MA (causal)' : 'MA (centred)';
        } else {
          y = diff(x);
          label = 'diff';
        }
        const outT = filterKind === 'diff' ? tVals.slice(1) : tVals;
        const spec = lineSpec(`${label} — ${valueCol}`, '', '', [
          { name: t('signal.original'), color: COLORS[1]!, xs: tVals, ys: x, dash: [4, 3] },
          { name: t('signal.filtered'), color: COLORS[0]!, xs: outT, ys: y },
        ]);
        setResult({
          charts: [{ key: 'filter', title: label, spec }],
          summary: `n=${y.length}`,
          columns: [{ name: `${valueCol}_${filterKind}`, values: Array.from(y) }],
        });
        return;
      }

      if (op === 'correlation') {
        const lag = Math.max(1, Number(maxLag) || Math.min(Math.floor(x.length / 4), 100));
        const a = acf(x, lag);
        const p = pacf(x, lag);
        const lags = Array.from({ length: a.length }, (_, i) => i);
        const spec = lineSpec(`ACF / PACF — ${valueCol}`, t('signal.lag'), '', [
          { name: t('signal.acf'), color: COLORS[0]!, xs: lags, ys: a },
          { name: t('signal.pacf'), color: COLORS[2]!, xs: lags, ys: p },
        ]);
        setResult({
          charts: [{ key: 'corr', title: 'ACF / PACF', spec }],
          summary: `maxLag=${lag}`,
          columns: [
            { name: 'lag', values: lags },
            { name: 'acf', values: Array.from(a) },
            { name: 'pacf', values: Array.from(p) },
          ],
        });
        return;
      }

      // decompose
      // The period field defaults to 0 = "detect it". Clamping to >= 2 first
      // would make that branch unreachable and every decomposition would run
      // with m = 2 instead of the detected period.
      const requested = Math.floor(Number(period));
      let m = Number.isFinite(requested) && requested >= 2 ? requested : 0;
      let autoPeriod = false;
      if (m === 0) {
        m = suggestPeriod(x) ?? Math.max(2, Math.floor(x.length / 4));
        autoPeriod = true;
      }
      const d = decomposeAdditive(x, m);
      const mk = (key: string, title: string, ys: Float64Array, color: string): ChartOut => ({
        key,
        title,
        spec: lineSpec(`${title} — ${valueCol}`, '', '', [
          { name: t('signal.original'), color: COLORS[1]!, xs: tVals, ys: x, dash: [4, 3] },
          { name: title, color, xs: tVals, ys },
        ]),
      });
      setResult({
        charts: [
          mk('trend', t('signal.trend'), d.trend, COLORS[0]!),
          mk('seasonal', t('signal.seasonal'), d.seasonal, COLORS[2]!),
          mk('residual', t('signal.residual'), d.residual, COLORS[3]!),
        ],
        summary:
          `${autoPeriod ? `${t('signal.suggested_period')}: m=${m}` : `m=${m}`}\n` +
          t('signal.resid_normality', {
            mean: fmt(d.residualSummary.mean),
            sd: fmt(d.residualSummary.sd),
            skew: fmt(d.residualSummary.skew),
            kurt: fmt(d.residualSummary.excessKurtosis),
          }),
        columns: [
          { name: 'trend', values: Array.from(d.trend) },
          { name: 'seasonal', values: Array.from(d.seasonal) },
          { name: 'residual', values: Array.from(d.residual) },
        ],
      });
    } catch (err) {
      // A superseded compute's failure must not clobber the live one's state.
      if (gen !== computeGen.current) return;
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const saveDerived = async () => {
    if (!result || !project) return;
    const n = result.columns[0]?.values.length ?? 0;
    const rows = Array.from({ length: n }, (_, i) =>
      result.columns.map((c) => c.values[i]),
    );
    const csv = toCsv(result.columns.map((c) => c.name), rows);
    const base = file.replace(/\.[^.]+$/, '') || 'signal';
    const blob = new File([csv], `${base}.${op}.csv`, { type: 'text/csv' });
    await addDataFile(blob);
    notify('success', t('signal.column_saved'));
  };

  const sendChart = (chart: ChartOut) => {
    if (sendSpecToFigure(t('signal.title'), chart.spec, `${file} — ${chart.title}`)) {
      notify('success', t('signal.figure_sent'));
    }
  };

  return (
    <ToolShell toolId="signal">
      <ResearchPageHead toolId="signal" />
      {project && (
        <div className="research-toolbar">
          <DataFilePickField
            value={file}
            onChange={(name) => {
              // Clear the previous file's derived result — otherwise "save
              // column" writes A's spectrum/filter output under B's file name.
              setFile(name);
              setTimeCol('');
              setValueCol('');
              setResult(null);
              setError('');
            }}
          />
          <Select nativeArrow value={valueCol} onChange={(e) => { setValueCol(e.target.value); setResult(null); }}>
            <option value="">{t('signal.value_axis')}</option>
            {numericOptions.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
          <Select nativeArrow value={timeCol} onChange={(e) => { setTimeCol(e.target.value); setResult(null); }}>
            <option value="">{t('signal.time_axis')}</option>
            {numericOptions.filter((c) => c !== valueCol).map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
          <Select nativeArrow value={op} onChange={(e) => { setOp(e.target.value as Op); setResult(null); setError(''); }}>
            <option value="spectrum">{t('signal.op_spectrum')}</option>
            <option value="welch">{t('signal.op_welch')}</option>
            <option value="filter">{t('signal.op_filter')}</option>
            <option value="correlation">{t('signal.op_correlation')}</option>
            <option value="decompose">{t('signal.op_decompose')}</option>
          </Select>

          {(op === 'spectrum' || op === 'welch') && (
            <>
              <label className="research-field">
                <span className="research-field-label">{t('signal.sampling_rate')}</span>
                <Input className="research-num" inputMode="decimal"
                  placeholder={t('signal.sampling_rate_auto')} value={sampleRate}
                  onChange={(e) => setSampleRate(e.target.value)} />
              </label>
              <Select nativeArrow value={windowKind} onChange={(e) => setWindowKind(e.target.value as WindowKind)}>
                {WINDOW_KINDS.map((w) => <option key={w} value={w}>{w}</option>)}
              </Select>
            </>
          )}
          {op === 'welch' && (
            <Input className="research-num" title={t('signal.segment')} value={segLen}
              onChange={(e) => setSegLen(e.target.value)} />
          )}
          {op === 'filter' && (
            <>
              <Select nativeArrow value={filterKind} onChange={(e) => setFilterKind(e.target.value as FilterKind)}>
                <option value="sg">{t('signal.filter_sg')}</option>
                <option value="ma">{t('signal.filter_ma')}</option>
                <option value="diff">{t('signal.filter_diff')}</option>
              </Select>
              {filterKind === 'sg' && (
                <>
                  <Input className="research-num" title={t('signal.sg_window')} value={sgWindow}
                    onChange={(e) => setSgWindow(e.target.value)} />
                  <Input className="research-num" title={t('signal.sg_poly')} value={sgPoly}
                    onChange={(e) => setSgPoly(e.target.value)} />
                </>
              )}
              {filterKind === 'ma' && (
                <>
                  <Input className="research-num" title={t('signal.ma_window')} value={maWindow}
                    onChange={(e) => setMaWindow(e.target.value)} />
                  <label className="research-check">
                    <Checkbox checked={maCausal} onChange={(e) => setMaCausal(e.target.checked)} />
                    {t('signal.ma_causal')}
                  </label>
                </>
              )}
            </>
          )}
          {op === 'correlation' && (
            <Input className="research-num" title={t('signal.max_lag')} placeholder={t('signal.max_lag')}
              value={maxLag} onChange={(e) => setMaxLag(e.target.value)} />
          )}
          {op === 'decompose' && (
            <Input className="research-num" title={t('signal.period')} value={period}
              onChange={(e) => setPeriod(e.target.value)} />
          )}

          <Button variant="primary" onClick={() => void compute()}>{t('signal.run')}</Button>
        </div>
      )}

      {error && <p className="analysis-error">{error}</p>}

      {project && !result && !error && <EmptyState title={t('signal.no_result')} />}

      {result && (
        <div className="research-results">
          {result.summary && <pre className="analysis-output research-summary">{result.summary}</pre>}
          <div className="research-charts">
            {result.charts.map((chart) => (
              <div key={chart.key} className="research-chart-card">
                <div className="analysis-svg" dangerouslySetInnerHTML={{ __html: renderSVG(chart.spec) }} />
                <Button size="sm" onClick={() => sendChart(chart)}>
                  {t('signal.to_figure')}
                </Button>
              </div>
            ))}
          </div>
          <Button onClick={() => void saveDerived()}>
            {t('signal.save_column')}
          </Button>
        </div>
      )}
    </ToolShell>
  );
}
