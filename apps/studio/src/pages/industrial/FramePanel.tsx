// ==========================================================================
// Transient frame preview (V2.4 R2.1) — range/stride selection and a scrub
// track over the frame sequence decoded from solver history fields.
// ==========================================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { buildFrameSequence, selectFrameRange } from '@/core/engineering/frameSequence';
import {
  encodeAnimation,
  exportSize,
  type ExportResolution,
  type FramePixels,
} from '@/core/animation/videoExport';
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
  const [format, setFormat] = useState<'mp4' | 'gif'>('mp4');
  const [fps, setFps] = useState(30);
  const [resolution, setResolution] = useState<ExportResolution>('native');
  const [bitrate, setBitrate] = useState(4_000_000);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState('');
  const [snapshotToken, setSnapshotToken] = useState(0);
  const [captureIndex, setCaptureIndex] = useState(-1);
  const captureRef = useRef<{
    indices: number[]; frames: FramePixels[]; resolution: ExportResolution;
    fps: number; format: 'mp4' | 'gif'; bitrate: number;
  } | null>(null);

  // A frame change asks the 3-D viewport to restore that frame's camera.
  useEffect(() => {
    setCameraRequest((token) => token + 1);
  }, [activeFrame.index]);

  const handleCameraChange = (state: CadCameraState) => {
    setCameras((previous) => ({ ...previous, [activeFrame.index]: state }));
  };

  // Move to the next frame, let the renderer redraw, then request a snapshot.
  useEffect(() => {
    if (captureIndex < 0) return;
    setActiveWanted(captureIndex);
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setSnapshotToken((token) => token + 1));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [captureIndex]);

  const finishExport = async (captured: FramePixels[]) => {
    const job = captureRef.current;
    if (!job) return;
    try {
      setProgress(t('industrial.frames.encoding', { done: captured.length, total: job.indices.length }));
      const blob = await encodeAnimation(captured, {
        format: job.format,
        fps: job.fps,
        bitrate: job.bitrate,
      });
      const extension = job.format === 'mp4' ? 'mp4' : 'gif';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `frames.${extension}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setProgress(t('industrial.frames.export_done'));
    } catch (error) {
      setProgress(`${t('industrial.frames.export_error')}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      captureRef.current = null;
      setExporting(false);
      setCaptureIndex(-1);
    }
  };

  const handleSnapshot = (url: string) => {
    const job = captureRef.current;
    if (!job) return;
    void (async () => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const size = exportSize(image.naturalWidth, image.naturalHeight, job.resolution);
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2-D context unavailable');
      ctx.drawImage(image, 0, 0, size.width, size.height);
      const pixels = ctx.getImageData(0, 0, size.width, size.height);
      const captured = [...job.frames, {
        width: size.width, height: size.height, data: pixels.data,
      }];
      job.frames = captured;
      const done = captured.length;
      setProgress(t('industrial.frames.capturing', { done, total: job.indices.length }));
      if (done < job.indices.length) setCaptureIndex(done);
      else await finishExport(captured);
    })().catch((error: unknown) => {
      setProgress(`${t('industrial.frames.export_error')}: ${error instanceof Error ? error.message : String(error)}`);
      captureRef.current = null;
      setExporting(false);
      setCaptureIndex(-1);
    });
  };

  const startExport = () => {
    if (selected.length === 0) return;
    captureRef.current = {
      indices: selected.map((frame) => frame.index),
      frames: [], resolution, fps, format, bitrate,
    };
    setExporting(true);
    setProgress(t('industrial.frames.capturing', { done: 0, total: selected.length }));
    setCaptureIndex(0);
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

      <div className="ind-toolbar analysis-row">
        <label className="ind-field">
          <span>{t('industrial.frames.format')}</span>
          <select
            className="input input-sm"
            value={format}
            onChange={(e) => setFormat(e.target.value as 'mp4' | 'gif')}
          >
            <option value="mp4">MP4 (H.264)</option>
            <option value="gif">GIF</option>
          </select>
        </label>
        <label className="ind-field">
          <span>{t('industrial.frames.fps')}</span>
          <select
            className="input input-sm"
            value={fps}
            onChange={(e) => setFps(Number(e.target.value))}
          >
            {[15, 30, 60].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="ind-field">
          <span>{t('industrial.frames.resolution')}</span>
          <select
            className="input input-sm"
            value={resolution}
            onChange={(e) => setResolution(e.target.value as ExportResolution)}
          >
            <option value="native">{t('industrial.frames.native')}</option>
            <option value="1080p">1080P</option>
            <option value="2160p">2160P</option>
          </select>
        </label>
        {format === 'mp4' && (
          <label className="ind-field">
            <span>{t('industrial.frames.bitrate')}</span>
            <input
              className="input input-sm"
              type="number"
              min={100000}
              step={100000}
              value={bitrate}
              onChange={(e) => setBitrate(Math.max(100000, Number(e.target.value) || 100000))}
            />
          </label>
        )}
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={exporting}
          onClick={startExport}
        >
          {t('industrial.frames.export')}
        </button>
        {progress && <span className="ind-hint">{progress}</span>}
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
              snapshotRequest={snapshotToken}
              onSnapshotReady={handleSnapshot}
            />
          ) : (
            <MeshCanvas
              mesh={mesh}
              field={activeField}
              height={340}
              snapshotRequest={snapshotToken}
              onSnapshotReady={handleSnapshot}
            />
          )}
        </>
      )}
    </div>
  );
}
