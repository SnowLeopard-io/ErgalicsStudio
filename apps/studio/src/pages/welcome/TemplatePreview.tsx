import { memo } from 'react';
import { parseDelimited } from '@ergalics/plugin-sdk/tools';
import { normalInv } from '@ergalics/sci-kernels/stats/special';
import { kaplanMeier } from '@ergalics/sci-kernels/stats/survival';
import {
  doseResponseCsv, enzymeCsv, freefallCsv, heatFieldJson, kineticsCsv, lightcurveCsv,
  microbiomeCsv, returnsCsv, spectrumCsv, survivalCsv, terrainCsv, vibrationCsv,
} from '@/core/templates/data';

// These thumbnails are only mounted in the open browser. Use the fixed
// template samples, leaving the project store and computation history alone.
function read(source: () => string) {
  return parseDelimited(source()).slice(1);
}

type Pair = [number, number];

function Plot({ points, line, tones }: { points: Pair[]; line?: boolean; tones?: string[] }) {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const left = Math.min(...xs);
  const bottom = Math.min(...ys);
  const width = Math.max(...xs) - left || 1;
  const height = Math.max(...ys) - bottom || 1;
  const scaled = points.map(([x, y]) => [10 + (x - left) * 116 / width, 74 - (y - bottom) * 62 / height]);
  return (
    <>
      <path d="M5 8v71h126M5 16h126M5 36h126M5 56h126" stroke="var(--color-border)" fill="none" />
      {line && <polyline fill="none" stroke="currentColor" strokeWidth="1.7" points={scaled.join(' ')} />}
      {(!line || points.length < 32) && scaled.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={points.length > 100 ? 1.35 : 2.1} fill={tones?.[i] ?? 'currentColor'} />
      ))}
    </>
  );
}

function Surface({ heat }: { heat: boolean }) {
  const values: number[] = heat
    ? JSON.parse(heatFieldJson()).T_K
    : read(terrainCsv).map((row) => Number(row[2]));
  const n = Math.sqrt(values.length);
  const min = Math.min(...values);
  const range = Math.max(...values) - min;
  const faces = [];
  const level = (x: number, y: number) => (values[x + y * n]! - min) / range;
  const project = (x: number, y: number) => [69 + 62 * (x - y) / n, 40 + 24 * (x + y) / n - 36 * level(x, y)];
  for (let y = 0; y < n - 1; y += 2) {
    for (let x = 0; x < n - 1; x += 2) {
      const right = Math.min(n - 1, x + 2);
      const below = Math.min(n - 1, y + 2);
      const points = [project(x, y), project(x, below), project(right, below), project(right, y)];
      const top = heat ? '#ffac52' : '#b6efd1';
      const fill = `color-mix(in srgb, ${top} ${level(x, y) * 100}%, #13546c)`;
      faces.push(<polygon key={x + y * n} points={points.join(' ')} fill={fill} stroke={fill} strokeWidth=".75" />);
    }
  }
  return <>{faces}</>;
}

function chart(id: string) {
  switch (id) {
    case 'geo-hdf5':
    case 'eng-heat':
      return <Surface heat={id === 'eng-heat'} />;
    case 'physics-error':
      return <Plot points={read(freefallCsv).map(([, h, t]) => [Number(t), Number(h)])} />;
    case 'astro-fits': {
      const rows = read(spectrumCsv).filter(([wl]) => Number(wl) >= 4800 && Number(wl) <= 5050);
      return <Plot line points={rows.map(([wl, flux]) => [Number(wl), Number(flux)])} />;
    }
    case 'eng-signal':
      return <Plot line points={read(vibrationCsv).slice(0, 195).map(([t, a]) => [Number(t), Number(a)])} />;
    case 'chem-kinetics':
      return <Plot line points={read(kineticsCsv).map(([t, , c]) => [Number(t), Number(c)])} />;
    case 'math-qq': {
      const sorted = read(returnsCsv).map(([, y]) => Number(y)).sort((a, b) => a - b);
      return <Plot points={sorted.map((y, i) => [normalInv((i + 0.5) / sorted.length), y])} />;
    }
    case 'med-bayes': {
      const rows = read(survivalCsv);
      const { curve } = kaplanMeier(rows.map(([, t]) => Number(t)), rows.map(([, , e]) => e === '1'));
      const points: Pair[] = [[0, 1]];
      for (const p of curve) points.push([p.time, points.at(-1)![1]], [p.time, p.survival]);
      return <Plot line points={points} />;
    }
    case 'bio-stats': {
      const rows = read(enzymeCsv);
      const tones = rows.map(([, group]) => group === 'control' ? '#589cda' : '#dc844b');
      return <Plot tones={tones} points={rows.map(([, group, activity], i) => [
        (group === 'control' ? 0 : 1) + 0.14 * Math.cos(i * 11), Number(activity),
      ])} />;
    }
    case 'med-dose':
      return <Plot points={read(doseResponseCsv).map(([d, y]) => [Math.log10(Number(d)), Number(y)])} />;
    case 'astro-sql':
      return <Plot line points={read(lightcurveCsv).filter(([, band]) => band === 'G').map(([t, , y]) => [Number(t), -Number(y)])} />;
    case 'bio-sankey': {
      const rows = read(microbiomeCsv);
      return rows.map(([, , value], i) => (
        <rect key={i} x="5" y={5 + 76 * i / rows.length} height={55 / rows.length} width={Number(value) * 0.65} fill="currentColor" />
      ));
    }
    default:
      return null;
  }
}

export default memo(function TemplatePreview({ id }: { id: string }) {
  return <svg viewBox="0 0 138 88" aria-hidden="true">{chart(id)}</svg>;
});
