// ==========================================================================
// Radar-chart preparation for the polar plot (spec 014)
//
// Normalisation (per axis / global / none), the missing-angle policies (zero /
// circular interpolation / drop the axis), the radial domain validation, a
// shape-distortion index and a fingerprint. Pure and deterministic.
// ==========================================================================

import { dataFingerprint } from '../../shared/chartResearch';

export type RadarNormalize = 'perAxis' | 'global' | 'none';
export type MissingAngle = 'zero' | 'interpolate' | 'drop';

export interface RadarSeries {
  name: string;
  values: number[];
}

export interface RadarInput {
  labels: string[];
  series: RadarSeries[];
}

export interface RadarOptions {
  normalize: RadarNormalize;
  missingAngle: MissingAngle;
  rMin: number;
  rMax: number;
  seed: number;
}

export interface RadarPrepared {
  labels: string[];
  series: RadarSeries[];
  /** Missing cells seen in the input. */
  missingCount: number;
  /** Axes removed by the drop policy. */
  droppedAxes: number;
  /** Cells filled by the zero / interpolate policy. */
  filled: number;
  /** Effective radial display domain. */
  rMin: number;
  rMax: number;
  invalidDomain: boolean;
  /** 1 − polygon area / regular n-gon area, averaged over the series. */
  distortionIndex: number;
}

/** Shoelace area of the polygon whose vertex i has radius values[i]. */
export function radarArea(values: readonly number[]): number {
  const n = values.length;
  if (n < 3) return 0;
  const step = (2 * Math.PI) / n;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const a = values[i]!;
    const b = values[(i + 1) % n]!;
    sum += a * b * Math.sin(step);
  }
  return Math.abs(sum) / 2;
}

/** 1 − area / regular n-gon area (0 for a filled circle, 1 for a point). */
export function shapeDistortion(values: readonly number[]): number {
  const n = values.length;
  if (n < 3) return Number.NaN;
  const regular = (n * Math.sin((2 * Math.PI) / n)) / 2;
  if (!(regular > 0)) return Number.NaN;
  return Math.max(0, Math.min(1, 1 - radarArea(values) / regular));
}

/** Fill one series' missing values circularly (nearest finite neighbours). */
function fillCircular(values: readonly number[]): { values: number[]; filled: number } {
  const n = values.length;
  const out = [...values];
  let filled = 0;
  const isFinite = (value: number | undefined): value is number => Number.isFinite(value);
  const finite = out.filter(isFinite).length;
  for (let i = 0; i < n; i += 1) {
    if (isFinite(out[i])) continue;
    filled += 1;
    if (finite === 0) {
      out[i] = 0;
      continue;
    }
    // Nearest finite neighbours in both cyclic directions; a gap at the seam
    // interpolates between the last and the first finite value.
    let leftDistance = n;
    let leftValue = 0;
    for (let d = 1; d < n; d += 1) {
      const j = (i - d + n) % n;
      if (isFinite(out[j])) {
        leftValue = out[j]!;
        leftDistance = d;
        break;
      }
    }
    let rightDistance = n;
    let rightValue = leftValue;
    for (let d = 1; d < n; d += 1) {
      const j = (i + d) % n;
      if (isFinite(out[j])) {
        rightValue = out[j]!;
        rightDistance = d;
        break;
      }
    }
    out[i] = leftValue + ((rightValue - leftValue) * leftDistance) / (leftDistance + rightDistance);
  }
  return { values: out, filled };
}

/** Apply the policies and normalise; the result is the plotted matrix. */
export function prepareRadar(input: RadarInput, options: RadarOptions): RadarPrepared {
  const labels = [...input.labels];
  let series = input.series.map((entry) => ({ name: entry.name, values: [...entry.values] }));
  const n = labels.length;
  let missingCount = 0;
  for (const entry of series) {
    for (let i = 0; i < n; i += 1) if (!Number.isFinite(entry.values[i]!)) missingCount += 1;
  }
  // Drop: remove any axis missing in at least one series.
  let keep: number[] = labels.map((_, i) => i);
  if (options.missingAngle === 'drop' && missingCount > 0) {
    keep = keep.filter((i) => series.every((entry) => Number.isFinite(entry.values[i]!)));
  }
  const droppedAxes = n - keep.length;
  // Normalise before filling so `zero` maps to the centre.
  const columnStats = keep.map((i) => {
    let min = Infinity;
    let max = -Infinity;
    for (const entry of series) {
      const value = entry.values[i];
      if (!Number.isFinite(value)) continue;
      if (value! < min) min = value!;
      if (value! > max) max = value!;
    }
    return { min, max };
  });
  let globalMin = Infinity;
  let globalMax = -Infinity;
  for (const stat of columnStats) {
    if (stat.min < globalMin) globalMin = stat.min;
    if (stat.max > globalMax) globalMax = stat.max;
  }
  series = series.map((entry) => {
    const raw = keep.map((i) => entry.values[i]!);
    const values = raw.map((value, k) => {
      if (!Number.isFinite(value) || options.normalize === 'none') return value;
      if (options.normalize === 'perAxis') {
        const stat = columnStats[k]!;
        const span = stat.max - stat.min;
        return span > 0 ? (value - stat.min) / span : 0;
      }
      const span = globalMax - globalMin;
      return span > 0 ? (value - globalMin) / span : 0;
    });
    return { name: entry.name, values };
  });
  let filled = 0;
  if (options.missingAngle === 'zero') {
    for (const entry of series) {
      for (let i = 0; i < entry.values.length; i += 1) {
        if (!Number.isFinite(entry.values[i]!)) {
          entry.values[i] = 0;
          filled += 1;
        }
      }
    }
  } else if (options.missingAngle === 'interpolate') {
    for (const entry of series) {
      const result = fillCircular(entry.values);
      entry.values = result.values;
      filled += result.filled;
    }
  }
  const invalidDomain = !(options.rMin < options.rMax);
  const rMin = invalidDomain ? 0 : options.rMin;
  const rMax = invalidDomain ? 1 : options.rMax;
  const keptLabels = keep.map((i) => labels[i]!);
  const distortions = series
    .map((entry) => shapeDistortion(entry.values))
    .filter((value) => Number.isFinite(value));
  const distortionIndex = distortions.length > 0
    ? distortions.reduce((a, b) => a + b, 0) / distortions.length
    : Number.NaN;
  return {
    labels: keptLabels,
    series,
    missingCount,
    droppedAxes,
    filled,
    rMin,
    rMax,
    invalidDomain,
    distortionIndex,
  };
}

/** Fingerprint of the prepared matrix (values rounded to 0.001). */
export function radarFingerprint(prepared: RadarPrepared): string {
  const text = prepared.series
    .map((entry) => `${entry.name}:${entry.values.map((value) => value.toFixed(3)).join(',')}`)
    .join(';');
  return dataFingerprint(`${prepared.labels.join('|')}|${text}`);
}
