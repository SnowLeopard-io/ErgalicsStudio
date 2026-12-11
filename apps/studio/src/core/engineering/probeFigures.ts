// ==========================================================================
// Engineering probe → Figure Studio plot adapters (V2.4 R1.3, pure TS)
// ==========================================================================
//
// Turn the field-probe samples (path profile / point history) into PlotSpec
// objects the shared SVG renderer and Figure Studio already understand. Each
// field component becomes its own line series; axis units come from the field,
// so a profile of a velocity field is labelled in m/s automatically.
// ==========================================================================

import type { PlotSeries, PlotSpec } from '@ergalics/plugin-sdk/plot';
import type { HistoryPoint, ProbeValue, ProfilePoint } from './fieldProbe';

interface SeriesMeta {
  name: string;
  unit?: string;
  components: number;
}

/** Build one line series per field component from sampled values. */
function buildSeries(
  samples: readonly { values: ProbeValue[] }[],
  xOf: (index: number) => number,
  fields: readonly SeriesMeta[],
): PlotSeries[] {
  const colors = ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9'];
  const series: PlotSeries[] = [];
  let colorIndex = 0;
  for (const field of fields) {
    for (let c = 0; c < field.components; c += 1) {
      const points: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < samples.length; i += 1) {
        const value = samples[i]!.values.find((v) => v.name === field.name);
        const y = value?.components[c];
        if (y === undefined || !Number.isFinite(y)) continue;
        points.push({ x: xOf(i), y });
      }
      if (points.length === 0) continue;
      const componentLabel = field.components > 1 ? ` [${c}]` : '';
      series.push({
        name: `${field.name}${componentLabel}`,
        kind: 'line',
        color: colors[colorIndex % colors.length]!,
        points,
      });
      colorIndex += 1;
    }
  }
  return series;
}

function metaOf(samples: readonly { values: ProbeValue[] }[]): SeriesMeta[] {
  if (samples.length === 0) return [];
  return samples[0]!.values.map((v) => ({
    name: v.name,
    ...(v.unit ? { unit: v.unit } : {}),
    components: v.components.length,
  }));
}

export interface ProbePlotOptions {
  title?: string;
  /** Override the y-axis label; defaults to field names/units. */
  yLabel?: string;
  width?: number;
  height?: number;
}

function yAxisLabel(fields: readonly SeriesMeta[], override?: string): string | undefined {
  if (override) return override;
  if (fields.length === 0) return undefined;
  const withUnits = fields.map((f) => (f.unit ? `${f.name} (${f.unit})` : f.name));
  return withUnits.join(' / ');
}

/** Distance-vs-value profile → PlotSpec (x = arc length along the path). */
export function profilePlotSpec(
  profile: readonly ProfilePoint[],
  options: ProbePlotOptions = {},
): PlotSpec {
  const fields = metaOf(profile);
  return {
    width: options.width ?? 720,
    height: options.height ?? 400,
    ...(options.title ? { title: options.title } : {}),
    xLabel: 'distance',
    ...(yAxisLabel(fields, options.yLabel) ? { yLabel: yAxisLabel(fields, options.yLabel)! } : {}),
    grid: true,
    series: buildSeries(profile, (i) => profile[i]!.distance, fields),
  };
}

/** Time series at a fixed point → PlotSpec (x = physical time). */
export function historyPlotSpec(
  history: readonly HistoryPoint[],
  options: ProbePlotOptions = {},
): PlotSpec {
  const fields = metaOf(history);
  return {
    width: options.width ?? 720,
    height: options.height ?? 400,
    ...(options.title ? { title: options.title } : {}),
    xLabel: 'time',
    ...(yAxisLabel(fields, options.yLabel) ? { yLabel: yAxisLabel(fields, options.yLabel)! } : {}),
    grid: true,
    series: buildSeries(history, (i) => history[i]!.time, fields),
  };
}
