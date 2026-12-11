// ==========================================================================
// Field probe panel (V2.4 R1.3) — point readout + path profile on engineering
// studies. Pure wrapper over core/engineering/fieldProbe + probeFigures; the
// canvas stays untouched (coordinates are typed) so the probe works for both
// 2-D and 3-D meshes without a renderer-specific unprojection.
// ==========================================================================

import { useMemo, useState } from 'react';
import { useT } from '@/i18n';
import { probePoint, samplePath, type ProbeSample } from '@/core/engineering/fieldProbe';
import { profilePlotSpec } from '@/core/engineering/probeFigures';
import { fieldLabel, locationLabel } from './labels';
import { SvgPlot, useSendFigure } from './shared';
import type { EngineeringField, EngineeringMesh } from '@/core/engineering/types';

type Vec = [number, number, number];

function CoordRow({
  label, value, onChange,
}: {
  label: string;
  value: Vec;
  onChange: (v: Vec) => void;
}) {
  return (
    <div className="ind-toolbar analysis-row">
      <span className="ind-hint">{label}</span>
      {(['x', 'y', 'z'] as const).map((axis, i) => (
        <label key={axis} className="ind-field">
          <span>{axis.toUpperCase()}</span>
          <input
            className="input input-sm"
            type="number"
            step="any"
            value={value[i] === 0 ? '0' : value[i]}
            onChange={(e) => {
              const next = [...value] as Vec;
              next[i] = Number(e.target.value);
              onChange(next);
            }}
          />
        </label>
      ))}
    </div>
  );
}

export function ProbePanel({
  mesh,
  fields,
}: {
  mesh: EngineeringMesh;
  fields: readonly EngineeringField[];
}) {
  const t = useT();
  const sendFigure = useSendFigure();
  const [mode, setMode] = useState<'point' | 'path'>('point');
  const [point, setPoint] = useState<Vec>([0, 0, 0]);
  const [start, setStart] = useState<Vec>([0, 0, 0]);
  const [end, setEnd] = useState<Vec>([1, 0, 0]);
  const [sample, setSample] = useState<ProbeSample | null>(null);
  const [plotName, setPlotName] = useState('');

  const bounds = mesh.bounds;
  const spanZ = Math.abs((bounds[5] ?? 0) - (bounds[2] ?? 0));
  const is3d = spanZ > 1e-9;

  const profileSpec = useMemo(() => {
    if (mode !== 'path') return null;
    const profile = samplePath(mesh, fields, [start, end], { samplesPerSegment: 80 });
    if (profile.length === 0) return null;
    return profilePlotSpec(profile, {
      title: t('industrial.probe.profile_title'),
      ...(fields[0]?.unit ? { yLabel: fields.map((f) => `${f.name}${f.unit ? ` (${f.unit})` : ''}`).join(' / ') } : {}),
    });
  }, [mode, mesh, fields, start, end, t]);

  const runPoint = () => {
    setSample(probePoint(mesh, fields, point));
  };

  return (
    <div className="ind-card">
      <header className="ind-card-head">
        <strong>{t('industrial.probe.title')}</strong>
        <span className="ind-hint">{t('industrial.probe.hint')}</span>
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
      </div>

      {mode === 'point' ? (
        <>
          <CoordRow label={t('industrial.probe.location')} value={point} onChange={setPoint} />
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
                      <td>{locationLabel(t, fields.find((f) => f.name === v.name)?.location ?? 'node')}</td>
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
      ) : (
        <>
          <CoordRow label={t('industrial.probe.from')} value={start} onChange={setStart} />
          <CoordRow label={t('industrial.probe.to')} value={end} onChange={setEnd} />
          {!is3d && (
            <p className="ind-hint">{t('industrial.probe.plane_hint')}</p>
          )}
          {profileSpec && profileSpec.series.length > 0 ? (
            <>
              <div className="ind-card">
                <SvgPlot spec={profileSpec} />
              </div>
              <div className="ind-toolbar analysis-row">
                <input
                  className="input input-sm"
                  value={plotName}
                  placeholder={t('industrial.probe.figure_name')}
                  onChange={(e) => setPlotName(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => sendFigure(
                    plotName || t('industrial.probe.profile_title'),
                    profileSpec,
                  )}
                >
                  {t('industrial.send_figure')}
                </button>
              </div>
            </>
          ) : (
            <p className="ind-hint">{t('industrial.probe.no_profile')}</p>
          )}
        </>
      )}
    </div>
  );
}
