// ==========================================================================
// Ergalics Studio — parametric (DOE) comparison page ().
//
// One page, three views:
//   * side-by-side field snapshots of two design points (+ their difference),
//   * response-curve families (metric vs parameter),
//   * a Pareto front over any two scan metrics.
// All the math lives in ./doeAnalytics; this file is UI glue only.
// ==========================================================================

import { Button, Select } from '@ergalics/ui';
import { useMemo, useState } from 'react';
import { td, useT } from '@/i18n';
import { Page, PageHead, NoStudy, SvgPlot } from './shared';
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

const VIEWS: Array<{ id: ViewMode; labelKey: string }> = [
  { id: 'compare', labelKey: 'industrial.v2.doe.compare' },
  { id: 'curves', labelKey: 'industrial.v2.doe.curves' },
  { id: 'pareto', labelKey: 'industrial.v2.doe.pareto' },
];

/** Field contour for one scan row, projected onto the active mesh. */
function FieldFigureSvg(
  study: NonNullable<ReturnType<typeof useEngineeringStore.getState>['study']>,
  row: ScanRowLike,
): string {
  return meshToSVG(study, syntheticField(study, row), { title: row.name });
}

export function DoeComparePage() {
  const t = useT();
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
        <div className="ind-page ind-eng-page">
          <div className="ind-section">
            <div className="callout">{t('industrial.v2.doe.no_scan')}</div>
          </div>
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
      <div className="ind-page ind-eng-page">
        <PageHead toolId="doe-compare" />

        <div className="ind-eng-seg" role="tablist" aria-label={t('tool.doe-compare.title')}>
          {VIEWS.map((entry) => (
            <Button unstyled
              key={entry.id}
              role="tab"
              aria-selected={view === entry.id}
              onClick={() => setView(entry.id)}
            >
              {td(entry.labelKey)}
            </Button>
          ))}
        </div>

        {view === 'compare' && (
          <section className="ind-section">
            <div className="ind-eng-section-head">
              <div>
                <span className="ind-eng-eyebrow">01 / FIELD</span>
                <h3>{t('industrial.v2.doe.compare')}</h3>
              </div>
            </div>
            <div className="ind-eng-grid-2">
              <label className="ind-eng-field">
                <span>{t('industrial.v2.doe.point_a')}</span>
                <Select nativeArrow className="input-sm" value={left?.id ?? ''} onChange={(e) => setLeftId(e.target.value)}>
                  {scan.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                </Select>
              </label>
              <label className="ind-eng-field">
                <span>{t('industrial.v2.doe.point_b')}</span>
                <Select nativeArrow className="input-sm" value={right?.id ?? ''} onChange={(e) => setRightId(e.target.value)}>
                  {scan.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                </Select>
              </label>
            </div>
            <div className="ind-eng-grid-2">
              <div className="ind-eng-figure">
                {left && (
                  <div
                    // Projected locally from the active mesh, never a remote asset.
                    dangerouslySetInnerHTML={{ __html: FieldFigureSvg(study, left) }}
                  />
                )}
              </div>
              <div className="ind-eng-figure">
                {right && (
                  <div
                    dangerouslySetInnerHTML={{ __html: FieldFigureSvg(study, right) }}
                  />
                )}
              </div>
            </div>
            {diff && (
              <div className="ind-table-wrap">
                <table className="ind-table ind-table-compact">
                  <caption>{t('industrial.v2.doe.difference')}</caption>
                  <thead>
                    <tr>
                      <th>count</th><th>max</th><th>min</th><th>max |Δ|</th><th>L2</th><th>RMS</th><th>mean</th>
                    </tr>
                  </thead>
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
              </div>
            )}
          </section>
        )}

        {view === 'curves' && (
          <section className="ind-section">
            <div className="ind-eng-section-head">
              <div>
                <span className="ind-eng-eyebrow">02 / RESPONSE</span>
                <h3>{t('industrial.v2.doe.curves')}</h3>
              </div>
              <label className="ind-eng-field">
                <span>{t('industrial.v2.doe.metric')}</span>
                <Select nativeArrow className="input-sm" value={activeMetric} onChange={(e) => setMetricKey(e.target.value)}>
                  {metricKeys.map((key) => <option key={key} value={key}>{key}</option>)}
                </Select>
              </label>
            </div>
            <SvgPlot spec={scanMetricSpec(scan, activeMetric, { title: `${activeMetric} vs ${curveFamily.parameter || 'design point'}` })} />
          </section>
        )}

        {view === 'pareto' && (
          <section className="ind-section">
            <div className="ind-eng-section-head">
              <div>
                <span className="ind-eng-eyebrow">03 / OPTIMISATION</span>
                <h3>{t('industrial.v2.doe.pareto')}</h3>
              </div>
            </div>
            <div className="ind-eng-grid-2">
              <div className="ind-eng-field">
                <span>{t('industrial.v2.doe.objective_a')}</span>
                <div className="ind-eng-row">
                  <Select nativeArrow className="input-sm" value={objectiveA || metricKeys[0] || ''} onChange={(e) => setObjectiveA(e.target.value)}>
                    {metricKeys.map((key) => <option key={key} value={key}>{key}</option>)}
                  </Select>
                  <Select nativeArrow className="input-sm" value={directionA} onChange={(e) => setDirectionA(e.target.value as ObjectiveDirection)}>
                    <option value="min">{t('industrial.v2.doe.minimise')}</option>
                    <option value="max">{t('industrial.v2.doe.maximise')}</option>
                  </Select>
                </div>
              </div>
              <div className="ind-eng-field">
                <span>{t('industrial.v2.doe.objective_b')}</span>
                <div className="ind-eng-row">
                  <Select nativeArrow className="input-sm" value={objectiveB || metricKeys[1] || metricKeys[0] || ''} onChange={(e) => setObjectiveB(e.target.value)}>
                    {metricKeys.map((key) => <option key={key} value={key}>{key}</option>)}
                  </Select>
                  <Select nativeArrow className="input-sm" value={directionB} onChange={(e) => setDirectionB(e.target.value as ObjectiveDirection)}>
                    <option value="min">{t('industrial.v2.doe.minimise')}</option>
                    <option value="max">{t('industrial.v2.doe.maximise')}</option>
                  </Select>
                </div>
              </div>
            </div>
            {pareto ? (
              <>
                <SvgPlot spec={paretoSpec(pareto)} />
                <div className="ind-table-wrap">
                  <table className="ind-table ind-table-compact">
                    <caption>{t('industrial.v2.doe.pareto')} ({pareto.front.length} / {pareto.classified.length})</caption>
                    <thead>
                      <tr>
                        <th>id</th>
                        <th>{t('industrial.v2.doe.objective_a')} / B</th>
                        <th>status</th>
                        <th>{t('industrial.v2.doe.dominated_by')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pareto.classified.map((point) => (
                        <tr key={point.id}>
                          <td>{point.id}</td>
                          <td>{point.objectives.map((value) => value.toPrecision(6)).join(' / ')}</td>
                          <td>
                            <span className={`ind-eng-tag ${point.dominated ? 'is-warning' : 'is-success'}`}>
                              {point.dominated ? t('industrial.v2.doe.dominated') : t('industrial.v2.doe.front')}
                            </span>
                          </td>
                          <td>{point.dominatedBy.join(', ') || t('industrial.v2.none')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="callout">{t('industrial.v2.doe.pareto_hint')}</div>
            )}
          </section>
        )}
      </div>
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
