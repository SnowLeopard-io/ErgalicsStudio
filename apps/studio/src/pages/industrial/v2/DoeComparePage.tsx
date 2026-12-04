// ==========================================================================
// Ergalics Studio — parametric (DOE) comparison page (V2 / R3.2).
//
// One page, three views:
//   * side-by-side field snapshots of two design points (+ their difference),
//   * response-curve families (metric vs parameter),
//   * a Pareto front over any two scan metrics.
// All the math lives in ./doeAnalytics; this file is UI glue only.
// ==========================================================================

import { useMemo, useState } from 'react';
import { Page, PageHead, NoStudy, SvgPlot } from '../shared';
import { useEngineeringStore } from '@/stores/engineeringStore';
import {
  differenceStatistics,
  extractCurveFamily,
  paretoFront,
  scanParetoInput,
  syntheticNodalField,
  type ObjectiveDirection,
  type ScanRowLike,
} from './doeAnalytics';
import { meshToSVG, scanMetricKeys, scanMetricSpec } from '@/core/engineering/export';
import type { EngineeringField } from '@/core/engineering/types';

type ViewMode = 'compare' | 'curves' | 'pareto';

const VIEWS: Array<{ id: ViewMode; label: string }> = [
  { id: 'compare', label: 'Field compare' },
  { id: 'curves', label: 'Response curves' },
  { id: 'pareto', label: 'Pareto front' },
];

/** Field contour for one scan row, projected onto the active mesh. */
function FieldFigureSvg(
  study: NonNullable<ReturnType<typeof useEngineeringStore.getState>['study']>,
  row: ScanRowLike,
): string {
  return meshToSVG(study, syntheticField(study, row), { title: row.name });
}

export function DoeComparePage() {
  const study = useEngineeringStore((s) => s.study);
  const scan = useEngineeringStore((s) => s.scan);
  const [view, setView] = useState<ViewMode>('compare');
  const [leftId, setLeftId] = useState<string>('');
  const [rightId, setRightId] = useState<string>('');
  const [metricKey, setMetricKey] = useState<string>('');
  const [objectiveA, setObjectiveA] = useState<string>('');
  const [objectiveB, setObjectiveB] = useState<string>('');
  const [directionA, setDirectionA] = useState<ObjectiveDirection>('min');
  const [directionB, setDirectionB] = useState<ObjectiveDirection>('min');

  const metricKeys = useMemo(() => scanMetricKeys(scan), [scan]);
  const rowsById = useMemo(() => new Map(scan.map((row) => [row.id, row])), [scan]);
  const left = rowsById.get(leftId) ?? scan[0] ?? null;
  const right = rowsById.get(rightId) ?? scan[1] ?? scan[0] ?? null;
  const activeMetric = metricKey || metricKeys[0] || '';

  const curveFamily = useMemo(
    () => extractCurveFamily(scan, activeMetric ? { metrics: [activeMetric] } : {}),
    [scan, activeMetric],
  );

  const pareto = useMemo(() => {
    const objectives = [
      { metric: objectiveA || metricKeys[0] || '', direction: directionA },
      { metric: objectiveB || metricKeys[1] || metricKeys[0] || '', direction: directionB },
    ].filter((objective) => objective.metric);
    if (objectives.length < 2) return null;
    return paretoFront(scanParetoInput(scan, objectives), objectives.map((o) => o.direction));
  }, [scan, objectiveA, objectiveB, directionA, directionB, metricKeys]);

  if (!study) {
    return (
      <Page toolId="doe-compare">
        <PageHead toolId="doe-compare" />
        <NoStudy toolId="doe-compare" />
      </Page>
    );
  }

  if (scan.length === 0) {
    return (
      <Page toolId="doe-compare">
        <PageHead toolId="doe-compare" />
        <div className="ind-empty">
          <p className="muted">No design-scan rows yet. Run the design-scan tool first, then come back here to compare.</p>
        </div>
      </Page>
    );
  }

  const diff = left && right ? differenceStatistics(
    syntheticNodalField(left, study.mesh.nodes.map((n) => n.x), study.mesh.nodes.map((n) => n.y)),
    syntheticNodalField(right, study.mesh.nodes.map((n) => n.x), study.mesh.nodes.map((n) => n.y)),
  ) : null;

  return (
    <Page toolId="doe-compare">
      <PageHead toolId="doe-compare" />
      <div className="ind-toolbar analysis-row" role="tablist">
        {VIEWS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={view === entry.id}
            className={`btn btn-sm${view === entry.id ? ' btn-primary' : ''}`}
            onClick={() => setView(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {view === 'compare' && (
        <section className="ind-section">
          <div className="ind-grid-2">
            <div>
              <h3>Design point A</h3>
              <select className="input input-sm" value={left?.id ?? ''} onChange={(e) => setLeftId(e.target.value)}>
                {scan.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select>
            </div>
            <div>
              <h3>Design point B</h3>
              <select className="input input-sm" value={right?.id ?? ''} onChange={(e) => setRightId(e.target.value)}>
                {scan.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select>
            </div>
          </div>
          <div className="ind-grid-2">
            <div className="analysis-svg ind-chart">
              {left && (
                <div
                  // Projected locally from the active mesh, never a remote asset.
                  dangerouslySetInnerHTML={{ __html: FieldFigureSvg(study, left) }}
                />
              )}
            </div>
            <div className="analysis-svg ind-chart">
              {right && (
                <div
                  dangerouslySetInnerHTML={{ __html: FieldFigureSvg(study, right) }}
                />
              )}
            </div>
          </div>
          {diff && (
            <table className="ind-table">
              <caption>A − B difference statistics</caption>
              <thead><tr><th>count</th><th>max</th><th>min</th><th>max |Δ|</th><th>L2</th><th>RMS</th><th>mean</th></tr></thead>
              <tbody>
                <tr>
                  <td>{diff.count}</td>
                  <td>{diff.max.toPrecision(6)}</td>
                  <td>{diff.min.toPrecision(6)}</td>
                  <td>{diff.maxAbs.toPrecision(6)}</td>
                  <td>{diff.l2.toPrecision(6)}</td>
                  <td>{diff.rms.toPrecision(6)}</td>
                  <td>{diff.mean.toPrecision(6)}</td>
                </tr>
              </tbody>
            </table>
          )}
        </section>
      )}

      {view === 'curves' && (
        <section className="ind-section">
          <label className="ind-field">
            <span>Metric</span>
            <select className="input input-sm" value={activeMetric} onChange={(e) => setMetricKey(e.target.value)}>
              {metricKeys.map((key) => <option key={key} value={key}>{key}</option>)}
            </select>
          </label>
          <SvgPlot spec={scanMetricSpec(scan, activeMetric, { title: `${activeMetric} vs ${curveFamily.parameter || 'design point'}` })} />
        </section>
      )}

      {view === 'pareto' && (
        <section className="ind-section">
          <div className="ind-grid-2">
            <label className="ind-field">
              <span>Objective A</span>
              <select className="input input-sm" value={objectiveA || metricKeys[0] || ''} onChange={(e) => setObjectiveA(e.target.value)}>
                {metricKeys.map((key) => <option key={key} value={key}>{key}</option>)}
              </select>
              <select className="input input-sm" value={directionA} onChange={(e) => setDirectionA(e.target.value as ObjectiveDirection)}>
                <option value="min">minimise</option>
                <option value="max">maximise</option>
              </select>
            </label>
            <label className="ind-field">
              <span>Objective B</span>
              <select className="input input-sm" value={objectiveB || metricKeys[1] || metricKeys[0] || ''} onChange={(e) => setObjectiveB(e.target.value)}>
                {metricKeys.map((key) => <option key={key} value={key}>{key}</option>)}
              </select>
              <select className="input input-sm" value={directionB} onChange={(e) => setDirectionB(e.target.value as ObjectiveDirection)}>
                <option value="min">minimise</option>
                <option value="max">maximise</option>
              </select>
            </label>
          </div>
          {pareto ? (
            <>
              <SvgPlot spec={paretoSpec(pareto)} />
              <table className="ind-table">
                <caption>Pareto front ({pareto.front.length} of {pareto.classified.length} points)</caption>
                <thead><tr><th>id</th><th>objectives</th><th>status</th><th>dominated by</th></tr></thead>
                <tbody>
                  {pareto.classified.map((point) => (
                    <tr key={point.id}>
                      <td>{point.id}</td>
                      <td>{point.objectives.map((value) => value.toPrecision(6)).join(' / ')}</td>
                      <td>{point.dominated ? 'dominated' : 'front'}</td>
                      <td>{point.dominatedBy.join(', ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <p className="muted">Pick two metrics to build the Pareto front.</p>
          )}
        </section>
      )}
    </Page>
  );
}

function syntheticField(
  study: NonNullable<ReturnType<typeof useEngineeringStore.getState>['study']>,
  row: ScanRowLike,
): EngineeringField {
  return {
    name: `synthetic:${row.id}`,
    location: 'node',
    components: 1,
    values: syntheticNodalField(
      row,
      study.mesh.nodes.map((node) => node.x),
      study.mesh.nodes.map((node) => node.y),
    ),
  };
}

function paretoSpec(
  pareto: ReturnType<typeof paretoFront<unknown>>,
): Parameters<typeof SvgPlot>[0]['spec'] {
  const points = pareto.classified.map((point) => ({
    x: point.objectives[0] ?? 0,
    y: point.objectives[1] ?? 0,
  }));
  const front = pareto.front.map((point) => ({
    x: point.objectives[0] ?? 0,
    y: point.objectives[1] ?? 0,
  }));
  return {
    width: 640,
    height: 360,
    title: 'Pareto front',
    xLabel: 'objective A',
    yLabel: 'objective B',
    grid: true,
    series: [
      { name: 'classified', kind: 'scatter', color: '#6b7280', points },
      { name: 'front', kind: 'line', color: '#2563eb', points: front },
    ],
  };
}

export default DoeComparePage;
