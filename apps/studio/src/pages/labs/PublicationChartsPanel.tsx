// ==========================================================================
// Publication chart family UI (V2.4 R3.1) — CSV in, vector PlotSpec out.
// Every generated chart uses the shared SVG renderer and can be sent straight
// to Figure Studio or exported as SVG/PDF.
// ==========================================================================

import { Button, Select, Textarea } from '@ergalics/ui';
import { useMemo, useState } from 'react';
import { td, useT } from '@/i18n';
import { buildPDF, downloadBytes, renderSVG } from '@ergalics/plugin-sdk/plot';
import { encodeAnimation, type FramePixels } from '@/core/animation/videoExport';
import type { PlotSpec } from '@ergalics/plugin-sdk/plot';
import {
  boxPlotSpec, densityContourPlotSpec, dualAxisPlotSpec, errorBarPlotSpec,
  qqPlotSpec, regressionPlotSpec, violinPlotSpec, type GroupSample,
} from '@/core/analysis/publicationCharts';
import { sendSpecToFigure } from '../research/researchUi';

type ChartType = 'box' | 'violin' | 'qq' | 'error' | 'regression' | 'density' | 'dual';

function parseTable(text: string): string[][] {
  return text.split(/\r?\n/).map((line) => line.split(',').map((cell) => cell.trim())).filter((row) => row.some(Boolean));
}

function groupsOf(rows: string[][]): GroupSample[] {
  const data = rows[0]?.some((cell) => /[a-zA-Z]/.test(cell)) ? rows.slice(1) : rows;
  const byName = new Map<string, number[]>();
  for (const row of data) {
    const value = Number(row[1]);
    if (!Number.isFinite(value)) continue;
    const name = row[0] || 'group';
    byName.set(name, [...(byName.get(name) ?? []), value]);
  }
  return [...byName].map(([name, values]) => ({ name, values }));
}

function numeric(rows: string[][], column: number): number[] {
  const data = rows[0]?.some((cell) => Number.isNaN(Number(cell))) ? rows.slice(1) : rows;
  return data.map((row) => Number(row[column])).filter(Number.isFinite);
}

export function PublicationChartsPanel() {
  const t = useT();
  // Start empty: an example chart rendered on arrival makes a freshly loaded
  // template look like its dataset was already analysed. The user pastes their
  // own CSV (or the suite's selected data) to produce a chart.
  const [text, setText] = useState('');
  const [type, setType] = useState<ChartType>('box');
  const [animating, setAnimating] = useState(false);

  const spec = useMemo<PlotSpec | null>(() => {
    const rows = parseTable(text);
    if (rows.length < 2) return null;
    switch (type) {
      case 'box': return boxPlotSpec(groupsOf(rows));
      case 'violin': return violinPlotSpec(groupsOf(rows));
      case 'qq': return qqPlotSpec(numeric(rows, 1));
      case 'error':
        return errorBarPlotSpec(groupsOf(rows).map((group) => {
          const mean = group.values.reduce((sum, v) => sum + v, 0) / (group.values.length || 1);
          const sd = Math.sqrt(group.values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / Math.max(1, group.values.length - 1));
          return { name: group.name, mean, error: sd };
        }));
      case 'regression': {
        const x = numeric(rows, 1);
        const y = numeric(rows, 2);
        return regressionPlotSpec(x.map((value, i) => ({ x: value, y: y[i] ?? Number.NaN })));
      }
      case 'density': {
        const x = numeric(rows, 1);
        const y = numeric(rows, 2);
        return densityContourPlotSpec(x.map((value, i) => ({ x: value, y: y[i] ?? Number.NaN })));
      }
      case 'dual':
        return dualAxisPlotSpec(numeric(rows, 1), numeric(rows, 2), numeric(rows, 3));
      default: return null;
    }
  }, [text, type]);

  const markup = useMemo(() => (spec ? renderSVG(spec) : ''), [spec]);
  const name = `${type}-chart`;

  const exportCurveGrowth = async () => {
    if (!spec) return;
    setAnimating(true);
    try {
      const steps = 24;
      const frames: FramePixels[] = [];
      for (let step = 1; step <= steps; step += 1) {
        const partial: PlotSpec = {
          ...spec,
          series: spec.series.map((series) => ({
            ...series,
            ...(series.points
              ? { points: series.points.slice(0, Math.ceil(series.points.length * step / steps)) }
              : {}),
          })),
        };
        const image = new Image();
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderSVG(partial))}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = spec.width;
        canvas.height = spec.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2-D context unavailable');
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
        frames.push({ width: canvas.width, height: canvas.height, data: pixels.data });
      }
      const blob = await encodeAnimation(frames, { fps: 12, format: 'mp4' });
      const extension = blob.type === 'video/mp4' ? 'mp4' : 'gif';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${name}-growth.${extension}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setAnimating(false);
    }
  };

  return (
    <section className="analysis-section">
      <h4 className="share-section-title">
        {t('analysis.pubcharts.title')}
      </h4>
      <div className="analysis-actions">
        <label className="research-field">
          <span>{t('analysis.pubcharts.chart')}</span>
          <Select nativeArrow className="input-sm" value={type} onChange={(e) => setType(e.target.value as ChartType)}>
            {(['box', 'violin', 'qq', 'error', 'regression', 'density', 'dual'] as const).map((kind) => (
              <option key={kind} value={kind}>{td(`analysis.pubcharts.${kind}`)}</option>
            ))}
          </Select>
        </label>
      </div>
      <Textarea
        rows={5}
        aria-label={t('analysis.pubcharts.input')}
        placeholder={t('analysis.pubcharts.input')}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {markup && (
        <>
          <div className="chart-preview" dangerouslySetInnerHTML={{ __html: markup }} />
          <div className="analysis-actions">
            <Button size="sm" variant="primary" onClick={() => sendSpecToFigure(t('analysis.pubcharts.title'), spec!)}>
              {t('analysis.pubcharts.send')}
            </Button>
            <Button
              size="sm"
              onClick={() => downloadBytes(new TextEncoder().encode(markup), `${name}.svg`, 'image/svg+xml')}
            >
              {t('analysis.pubcharts.svg')}
            </Button>
            <Button
              size="sm"
              onClick={() => void buildPDF(markup).then((bytes) => downloadBytes(bytes, `${name}.pdf`, 'application/pdf'))}
            >
              {t('analysis.pubcharts.pdf')}
            </Button>
            <Button
              size="sm"
              disabled={animating}
              onClick={() => void exportCurveGrowth()}
            >
              {t('analysis.pubcharts.animate')}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
