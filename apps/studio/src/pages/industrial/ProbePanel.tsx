// ==========================================================================
// Field probe panel (V2.4 R1.3) — point readout, path profile and point time
// history for engineering studies. Pure wrapper over core/engineering/
// fieldProbe + probeFigures; coordinates are typed rather than picked from a
// canvas, so the same panel works for 2-D and 3-D meshes without a renderer-
// specific unprojection.
// ==========================================================================

import { useEffect, useMemo, useState } from 'react';
import { useT } from '@/i18n';
import { probePoint, samplePackedHistory, samplePath, type ProbeSample } from '@/core/engineering/fieldProbe';
import { historyPlotSpec, profilePlotSpec } from '@/core/engineering/probeFigures';
import { fieldLabel, locationLabel } from './labels';
import { SvgPlot, useSendFigure } from './shared';
import type { EngineeringField, EngineeringMesh } from '@/core/engineering/types';

type Vec = [number, number, number];
type ProbePlot = ReturnType<typeof profilePlotSpec>;

function CoordRow({
  label, value, onChange,
}: {
  label: string;
  value: Vec;
  onChange: (v: Vec) => void;
}) {
  // Keep a text draft so "-" and "" stay editable; parsing happens only when
  // the field is committed (blur / Enter), never on every keystroke.
  const [x, y, z] = value;
  const [drafts, setDrafts] = useState<[string, string, string]>(() => [
    String(x), String(y), String(z),
  ]);
  useEffect(() => {
    setDrafts([String(x), String(y), String(z)]);
  }, [x, y, z]);

  const commit = (raw: string, axis: number) => {
    const parsed = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(parsed)) {
      setDrafts([String(value[0]), String(value[1]), String(value[2])]);
      return;
    }
    const next = [...value] as Vec;
    next[axis] = parsed;
    onChange(next);
  };

  return (
    <div className="ind-toolbar analysis-row">
      <span className="ind-hint">{label}</span>
      {(['x', 'y', 'z'] as const).map((axis, i) => (
        <label key={axis} className="ind-field">
          <span>{axis.toUpperCase()}</span>
          <input
            className="input input-sm"
            type="text"
            inputMode="decimal"
            value={drafts[i]}
            onChange={(e) => {
              const next = [...drafts] as [string, string, string];
              next[i] = e.target.value;
              setDrafts(next);
            }}
            onBlur={(e) => commit(e.target.value, i)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit(e.currentTarget.value, i);
            }}
          />
        </label>
      ))}
    </div>
  );
}

const isHistoryField = (field: EngineeringField): boolean => /history/i.test(field.name);

export function ProbePanel({
  mesh,
  fields,
  finalTime,
  pickedPoint,
}: {
  mesh: EngineeringMesh;
  fields: readonly EngineeringField[];
  /** Physical time of the last transient frame, when reported by the solver. */
  finalTime?: number;
  /** Latest canvas pick; a fresh array each click re-drives the readout. */
  pickedPoint?: readonly [number, number, number] | null;
}) {
  const t = useT();
  const sendFigure = useSendFigure();
  const [mode, setMode] = useState<'point' | 'path' | 'history'>('point');
  const [point, setPoint] = useState<Vec>([0, 0, 0]);
  const [start, setStart] = useState<Vec>([0, 0, 0]);
  const [end, setEnd] = useState<Vec>([1, 0, 0]);
  const [sample, setSample] = useState<ProbeSample | null>(null);
  const [profileSpec, setProfileSpec] = useState<ProbePlot | null>(null);
  const [historySpec, setHistorySpec] = useState<ProbePlot | null>(null);
  const [plotName, setPlotName] = useState('');

  useEffect(() => {
    if (!pickedPoint) return;
    setPoint([pickedPoint[0], pickedPoint[1], pickedPoint[2]]);
    setSample(null);
    setHistorySpec(null);
  }, [pickedPoint]);

  // Packed history fields encode time in `components`, not vector components:
  // they must not leak into the spatial probe or profile series.
  const plainFields = useMemo(() => fields.filter((f) => !isHistoryField(f)), [fields]);
  const historyField = fields.find(isHistoryField);

  const bounds = mesh.bounds;
  const spanZ = Math.abs((bounds[5] ?? 0) - (bounds[2] ?? 0));
  const is3d = spanZ > 1e-9;

  const runPoint = () => setSample(probePoint(mesh, plainFields, point));

  const runProfile = () => {
    const profile = samplePath(mesh, plainFields, [start, end], { samplesPerSegment: 80 });
    if (profile.length === 0) {
      setProfileSpec(null);
      return;
    }
    setProfileSpec(profilePlotSpec(profile, {
      title: t('industrial.probe.profile_title'),
      ...(plainFields[0]?.unit
        ? { yLabel: plainFields.map((f) => `${f.name}${f.unit ? ` (${f.unit})` : ''}`).join(' / ') }
        : {}),
    }));
  };

  const runHistory = () => {
    if (!historyField) return;
    const history = samplePackedHistory(mesh, historyField, point, {
      ...(finalTime !== undefined ? { finalTime } : {}),
    });
    setHistorySpec(history.length === 0
      ? null
      : historyPlotSpec(history, { title: t('industrial.probe.history_title') }));
  };

  const renderPlot = (spec: ProbePlot, fallback: string) => (
    <>
      <div className="ind-card">
        <SvgPlot spec={spec} />
      </div>
      <div className="ind-toolbar analysis-row">
        <input
          className="input input-sm"
          value={plotName}
          placeholder={t('industrial.probe.figure_name')}
          onChange={(e) => setPlotName(e.target.value)}
        />
        <button type="button" className="btn btn-sm" onClick={() => sendFigure(plotName || fallback, spec)}>
          {t('industrial.send_figure')}
        </button>
      </div>
    </>
  );

  return (
    <div className="ind-card">
      <header className="ind-card-head">
        <strong>{t('industrial.probe.title')}</strong>
        <span className="ind-hint">
          {t('industrial.probe.hint')} · {t('industrial.probe.click_hint')}
        </span>
      </header>
      <div className="ind-toolbar analysis-row">
        <button
          type="button"
          className={`btn btn-sm${mode === 'point' ? ' btn-primary' : ''}`}
          onClick={() => setMode('point')}
        >
          {t('industrial.probe.point')}
        </button>
        <button
          type="button"
          className={`btn btn-sm${mode === 'path' ? ' btn-primary' : ''}`}
          onClick={() => setMode('path')}
        >
          {t('industrial.probe.path')}
        </button>
        <button
          type="button"
          className={`btn btn-sm${mode === 'history' ? ' btn-primary' : ''}`}
          onClick={() => setMode('history')}
        >
          {t('industrial.probe.history')}
        </button>
      </div>

      {mode === 'point' && (
        <>
          <CoordRow
            label={t('industrial.probe.location')}
            value={point}
            onChange={(v) => { setPoint(v); setSample(null); }}
          />
          <div className="ind-toolbar analysis-row">
            <button type="button" className="btn btn-sm btn-primary" onClick={runPoint}>
              {t('industrial.probe.run')}
            </button>
            {sample && (
              <span className="ind-hint">
                {t('industrial.probe.element')} #{sample.elementIndex}
                {sample.distance > 1e-9
                  ? ` · ${t('industrial.probe.offset')} ${sample.distance.toPrecision(3)}`
                  : ''}
              </span>
            )}
          </div>
          {sample && sample.values.length > 0 ? (
            <div className="ind-table-wrap">
              <table className="sweep-table">
                <thead>
                  <tr>
                    <th>{t('industrial.probe.field')}</th>
                    <th>{t('industrial.probe.location')}</th>
                    <th>{t('industrial.probe.value')}</th>
                    <th>{t('industrial.probe.magnitude')}</th>
                  </tr>
                </thead>
                <tbody>
                  {sample.values.map((v) => (
                    <tr key={v.name}>
                      <td>{fieldLabel(t, v.name)}</td>
                      <td>{locationLabel(t, plainFields.find((f) => f.name === v.name)?.location ?? 'node')}</td>
                      <td className="mono">
                        {v.components.map((c) => c.toPrecision(6)).join(', ')}
                        {v.unit ? ` ${v.unit}` : ''}
                      </td>
                      <td className="mono">{v.magnitude.toPrecision(6)}{v.unit ? ` ${v.unit}` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            sample && <p className="ind-hint">{t('industrial.probe.no_fields')}</p>
          )}
        </>
      )}

      {mode === 'path' && (
        <>
          <CoordRow
            label={t('industrial.probe.from')}
            value={start}
            onChange={(v) => { setStart(v); setProfileSpec(null); }}
          />
          <CoordRow
            label={t('industrial.probe.to')}
            value={end}
            onChange={(v) => { setEnd(v); setProfileSpec(null); }}
          />
          {!is3d && <p className="ind-hint">{t('industrial.probe.plane_hint')}</p>}
          <div className="ind-toolbar analysis-row">
            <button type="button" className="btn btn-sm btn-primary" onClick={runProfile}>
              {t('industrial.probe.read')}
            </button>
          </div>
          {profileSpec && profileSpec.series.length > 0
            ? renderPlot(profileSpec, t('industrial.probe.profile_title'))
            : <p className="ind-hint">{t('industrial.probe.no_profile')}</p>}
        </>
      )}

      {mode === 'history' && (
        <>
          <CoordRow
            label={t('industrial.probe.location')}
            value={point}
            onChange={(v) => { setPoint(v); setHistorySpec(null); }}
          />
          <div className="ind-toolbar analysis-row">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!historyField}
              onClick={runHistory}
            >
              {t('industrial.probe.read')}
            </button>
          </div>
          {historySpec && historySpec.series.length > 0
            ? renderPlot(historySpec, t('industrial.probe.history_title'))
            : <p className="ind-hint">{t('industrial.probe.no_history')}</p>}
        </>
      )}
    </div>
  );
}
