// ==========================================================================
// Transient frame preview (V2.4 R2.1) — range/stride selection and a scrub
// track over the frame sequence decoded from solver history fields.
// ==========================================================================

import { useEffect, useMemo, useState } from 'react';
import { useT } from '@/i18n';
import { buildFrameSequence, selectFrameRange } from '@/core/engineering/frameSequence';
import { fieldLabel } from './labels';
import { CadViewport, type CadCameraState } from './CadViewport';
import { MeshCanvas } from './viewers';
import type { EngineeringField, EngineeringMesh } from '@/core/engineering/types';

export function FramePanel({
  mesh,
  fields,
  finalTime,
}: {
  mesh: EngineeringMesh;
  fields: readonly EngineeringField[];
  finalTime?: number;
}) {
  const t = useT();
  const frames = useMemo(
    () => buildFrameSequence(fields, { ...(finalTime !== undefined ? { finalTime } : {}) }),
    [fields, finalTime],
  );
  const [startInput, setStartInput] = useState(0);
  const [endInput, setEndInput] = useState<number | null>(null);
  const [strideInput, setStrideInput] = useState(1);
  const [activeWanted, setActiveWanted] = useState(0);

  const last = Math.max(0, frames.length - 1);
  const start = Math.max(0, Math.min(last, Math.floor(startInput) || 0));
  const end = Math.max(start, Math.min(last, Math.floor(endInput ?? last) || last));
  const stride = Math.max(1, Math.floor(strideInput) || 1);
  const selected = useMemo(
    () => selectFrameRange(frames, { start, end, stride }),
    [frames, start, end, stride],
  );

  const activeIndex = selected.length > 0 ? Math.min(activeWanted, selected.length - 1) : 0;
  const activeFrame = selected[activeIndex] ?? frames[0] ?? { index: 0, time: 0, fields: [] };
  const activeField = activeFrame.fields.find((f) => f.location === 'node') ?? activeFrame.fields[0] ?? null;
  const is3d = mesh.elements.some((element) => element.type === 'tet4');
  const [cameras, setCameras] = useState<Record<number, CadCameraState>>({});
  const [cameraRequest, setCameraRequest] = useState(0);
  const savedCamera = cameras[activeFrame.index] ?? null;

  // A frame change asks the 3-D viewport to restore that frame's camera.
  useEffect(() => {
    setCameraRequest((token) => token + 1);
  }, [activeFrame.index]);

  const handleCameraChange = (state: CadCameraState) => {
    setCameras((previous) => ({ ...previous, [activeFrame.index]: state }));
  };

  if (frames.length < 2 || selected.length === 0) return null;

  return (
    <div className="ind-card">
      <header className="ind-card-head">
        <strong>{t('industrial.frames.title')}</strong>
        <span className="ind-hint">
          {t('industrial.frames.count', { total: frames.length, shown: selected.length })}
        </span>
      </header>
      <div className="ind-toolbar analysis-row">
        <label className="ind-field">
          <span>{t('industrial.frames.start')}</span>
          <input
            className="input input-sm"
            type="number"
            min={0}
            max={last}
            value={start}
            onChange={(e) => setStartInput(Number(e.target.value))}
          />
        </label>
        <label className="ind-field">
          <span>{t('industrial.frames.end')}</span>
          <input
            className="input input-sm"
            type="number"
            min={0}
            max={last}
            value={end}
            onChange={(e) => setEndInput(Number(e.target.value))}
          />
        </label>
        <label className="ind-field">
          <span>{t('industrial.frames.stride')}</span>
          <input
            className="input input-sm"
            type="number"
            min={1}
            value={stride}
            onChange={(e) => setStrideInput(Number(e.target.value))}
          />
        </label>
        <span className="ind-hint">{t('industrial.frames.hint')}</span>
      </div>

      <div className="ind-frame-track" role="group" aria-label={t('industrial.frames.title')}>
        {selected.map((frame, index) => (
          <button
            key={frame.index}
            type="button"
            className={`btn btn-sm${index === activeIndex ? ' btn-primary' : ''}`}
            aria-pressed={index === activeIndex}
            onClick={() => setActiveWanted(index)}
          >
            #{frame.index}
            <small>{frame.time.toFixed(3)}</small>
          </button>
        ))}
      </div>

      {activeField && (
        <>
          <p className="ind-hint">
            {t('industrial.frames.active')}: {fieldLabel(t, activeField.name)} ·
            {' '}{t('industrial.frames.time')} {activeFrame.time.toFixed(3)}
          </p>
          {is3d ? (
            <CadViewport
              mesh={mesh}
              field={activeField}
              wireframe
              height={340}
              showIso={false}
              cameraState={savedCamera}
              cameraRequest={cameraRequest}
              onCameraChange={handleCameraChange}
            />
          ) : (
            <MeshCanvas mesh={mesh} field={activeField} height={340} />
          )}
        </>
      )}
    </div>
  );
}
