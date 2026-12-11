// ==========================================================================
// Engineering frame sequence (V2.4 R2.1, pure TS)
// ==========================================================================
//
// The heat solver stores a transient run as one packed field whose component
// count is the frame count. This layer turns that compact representation into
// an explicit frame sequence the animation UI can scrub, range-select and
// later export. It deliberately owns no renderer or camera logic: the host
// attaches a `camera` snapshot to each frame when capturing a view.
// ==========================================================================

import type { EngineeringField } from './types';

/** One renderable/exportable snapshot of a transient study. */
export interface EngineeringFrame {
  /** Zero-based frame index in the original transient sequence. */
  index: number;
  /** Physical time of this frame. */
  time: number;
  /** Fields valid at this frame (history entries replaced by their snapshot). */
  fields: EngineeringField[];
  /** Renderer-specific view state, filled in by the capturing host. */
  camera?: unknown;
}

export interface FrameOptions {
  /** Uniform physical time step. Overrides `finalTime`. */
  dt?: number;
  /** Physical time of the last frame, used when `dt` is absent. */
  finalTime?: number;
}

function baseName(name: string): string {
  return name.replace(/history$/i, '').trim() || 'field';
}

function isHistoryField(field: EngineeringField): boolean {
  return /history$/i.test(field.name) && field.components >= 2;
}

function stridedValues(field: EngineeringField, frame: number, frames: number): Float64Array {
  const entryCount = Math.floor(field.values.length / frames);
  const values = new Float64Array(entryCount);
  for (let i = 0; i < entryCount; i += 1) values[i] = field.values[i * frames + frame]!;
  return values;
}

/**
 * Expand a result's fields into per-frame field sets. A packed history field
 * named e.g. `temperatureHistory` becomes a scalar `temperature` field in
 * each frame; unrelated static fields (mesh-bound attributes, velocity, ...)
 * are carried into every frame. Studies without history produce one frame.
 */
export function buildFrameSequence(
  fields: readonly EngineeringField[],
  options: FrameOptions = {},
): EngineeringFrame[] {
  const histories = fields.filter(isHistoryField);
  const frameCount = histories.length === 0
    ? 1
    : Math.max(...histories.map((field) => field.components));
  const dt = options.dt
    ?? (frameCount > 1 && options.finalTime !== undefined ? options.finalTime / (frameCount - 1) : 1);
  const singleTime = fields.find((field) => field.time !== undefined)?.time ?? 0;
  const historyNames = new Set(histories.map((field) => baseName(field.name)));
  const staticFields = fields.filter(
    (field) => !isHistoryField(field) && !historyNames.has(field.name),
  );

  const frames: EngineeringFrame[] = [];
  for (let index = 0; index < frameCount; index += 1) {
    const expanded = histories
      .filter((field) => field.values.length >= index + 1 && field.components >= frameCount)
      .map((field) => ({
        name: baseName(field.name),
        location: field.location,
        components: 1,
        values: stridedValues(field, index, field.components),
        time: index * dt,
        ...(field.unit ? { unit: field.unit } : {}),
      }));
    frames.push({
      index,
      time: histories.length === 0 ? singleTime : index * dt,
      fields: [...staticFields, ...expanded],
    });
  }
  return frames;
}

export interface FrameRangeOptions {
  /** Inclusive first frame index (default 0). */
  start?: number;
  /** Inclusive last frame index (default last frame). */
  end?: number;
  /** Select every n-th frame in the interval (default 1). */
  stride?: number;
}

/** Pick an inclusive subrange at a fixed stride without copying frame fields. */
export function selectFrameRange(
  frames: readonly EngineeringFrame[],
  options: FrameRangeOptions = {},
): EngineeringFrame[] {
  if (frames.length === 0) return [];
  const last = frames.length - 1;
  const start = Math.min(last, Math.max(0, Math.floor(options.start ?? 0)));
  const end = Math.min(last, Math.max(start, Math.floor(options.end ?? last)));
  const stride = Math.max(1, Math.floor(options.stride ?? 1));
  const out: EngineeringFrame[] = [];
  for (let i = start; i <= end; i += stride) out.push(frames[i]!);
  return out;
}
