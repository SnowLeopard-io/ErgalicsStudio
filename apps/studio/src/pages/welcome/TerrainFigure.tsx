import { memo } from 'react';
import { parseDelimited } from '@ergalics/plugin-sdk/tools';
import { useLocale, useT } from '@/i18n';
import { useTheme } from '@/theme';
import { getTemplate, pickLocale } from '@/core/templates';
import { terrainCsv } from '@/core/templates/data';

// Read the same seeded grid as the geoscience template, without creating a project.
const rows = parseDelimited(terrainCsv()).slice(1);
const size = Math.sqrt(rows.length);
const last = size - 1;
const spacing = Number(rows[1]![0]) - Number(rows[0]![0]);
const elevations = rows.map((row) => Number(row[2]));
const maximum = Math.max(...elevations);
const peakIndex = elevations.indexOf(maximum);
const minimum = Math.min(...elevations);

// Oblique projection. The base plane is below every sample, at 50 m.
function project(x: number, y: number, z = 50) {
  return [350 + (x - y) * 10.38, 211 + (x + y) * 4.88 - (z - 50) * 1.79] as const;
}

function point(x: number, y: number, z?: number) {
  const [u, v] = project(x, y, z);
  return `${u.toFixed(2)},${v.toFixed(2)}`;
}

const ticks = Array.from({ length: Math.ceil(last / 5) }, (_, i) => i * 5);
const [peakX, peakY] = project(peakIndex % size, Math.floor(peakIndex / size), maximum);
const mesh = elevations.map((z, index) => ({ x: index % size, y: Math.floor(index / size), z }));

interface Layer {
  faces: { points: string; level: number; shade: number }[];
  grid: string;
  contours: string;
}

// Draw by diagonal, back to front, so nearer facets cover both the surface
// and the 5 m contours on the far side of a ridge.
function buildTerrain() {
  const layers: Layer[] = Array.from({ length: 2 * last - 1 }, () => ({ faces: [], grid: '', contours: '' }));
  for (let y = 0; y < last; y++) {
    for (let x = 0; x < last; x++) {
      const i = y * size + x;
      const layer = layers[x + y]!;
      const corners = [mesh[i]!, mesh[i + 1]!, mesh[i + size + 1]!, mesh[i + size]!] as const;
      const [{ z: a }, { z: b }, { z: c }, { z: d }] = corners;
      const points = corners.map((p) => point(p.x, p.y, p.z)).join(' ');
      const level = ((a + b + c + d) / 4 - minimum) / (maximum - minimum);
      const shade = 0.97 + Math.min(0.22, Math.max(-0.3, (b - d) * 0.027));
      layer.faces.push({ points, level, shade });
      layer.grid += `M${points}Z`;

      const low = Math.min(a, b, c, d);
      const high = Math.max(a, b, c, d);
      for (let h = Math.ceil(low / 5) * 5; h < high; h += 5) {
        let start = true;
        corners.forEach((p, index) => {
          const q = corners[(index + 1) % 4]!;
          if ((p.z > h) === (q.z > h)) return;
          const ratio = (h - p.z) / (q.z - p.z);
          layer.contours += (start ? 'M' : 'L') + point(p.x + ratio * (q.x - p.x), p.y + ratio * (q.y - p.y), h);
          start = !start;
        });
      }
    }
  }
  let base = '';
  for (const i of [...ticks, last]) {
    base += `M${point(i, 0)}L${point(i, last)}M${point(0, i)}L${point(last, i)}`;
  }
  for (let i = 0; i <= last; i += 2) {
    base += `M${point(i, last)}L${point(i, last, elevations[last * size + i])}`;
    base += `M${point(last, i)}L${point(last, i, elevations[i * size + last])}`;
  }
  return { layers, base };
}

const surface = buildTerrain();
const elevationStops = {
  dark: [[23, 51, 66], [27, 105, 116], [77, 176, 159], [199, 228, 188]],
  light: [[25, 86, 106], [53, 141, 143], [132, 196, 167], [230, 231, 184]],
};

function color(level: number, shade: number, palette: number[][]) {
  const position = level * (palette.length - 1);
  const stop = Math.min(palette.length - 2, Math.floor(position));
  const channels = palette[stop]!.map((value, i) => {
    const interpolated = value + (palette[stop + 1]![i]! - value) * (position - stop);
    return Math.min(255, Math.round(interpolated * shade));
  });
  return `rgb(${channels.join(',')})`;
}

const TerrainSurface = memo(function TerrainSurface() {
  const { resolved } = useTheme();
  return (
    <g>
      <path d={surface.base} stroke="var(--color-border-hover)" strokeWidth="0.9" fill="none" />
      <path
        d={`M${point(last, last)}L${point(last, last, elevations.at(-1))}`}
        stroke="currentColor" strokeDasharray="3 4" strokeWidth="0.8"
      />
      {surface.layers.map(({ faces, grid, contours }, depth) => (
        <g key={depth}>
          {faces.map(({ points, level, shade }) => {
            const fill = color(level, shade, elevationStops[resolved]);
            return <polygon key={points} points={points} fill={fill} stroke={fill} strokeWidth="1.1" />;
          })}
          <path d={grid} stroke="#08343c" strokeWidth="0.65" opacity="0.36" fill="none" />
          <path d={contours} stroke="#fff6cf" strokeWidth="0.86" opacity="0.72" fill="none" strokeLinecap="round" />
        </g>
      ))}
    </g>
  );
});

export const TerrainFigure = memo(function TerrainFigure() {
  const t = useT();
  const { locale } = useLocale();
  const template = getTemplate('geo-hdf5');
  if (!template) return null;
  return (
    <figure className="welcome-terrain">
      <svg
        viewBox="0 0 700 535" role="img" aria-label={t('welcome.terrain.description', { peak: maximum })}
        fill="currentColor" textAnchor="middle" fontSize="14"
      >
        <TerrainSurface />
        {ticks.map((tick) => {
          const [x, y] = project(tick, last);
          return (
            <g key={tick}>
              <text x={x - 6} y={y + 23}>{tick * spacing}</text>
              <text x={700 - x + 6} y={y + 23}>{tick * spacing}</text>
            </g>
          );
        })}
        <text fontSize="16" transform="translate(173 480) rotate(25)">x (m)</text>
        <text fontSize="16" transform="translate(532 480) rotate(-25)">y (m)</text>
        <path d={`M${point(0, last)}L${point(0, last, 160)}`} stroke="currentColor" />
        {[60, 80, 100, 120, 140, 160].map((height) => (
          <g transform={`translate(${point(0, last, height)})`} key={height}>
            <path d="M-5 0H0" stroke="currentColor" />
            <text textAnchor="end" x="-10" y="4">{height}</text>
          </g>
        ))}
        <text x="46" y="139">{t('welcome.terrain.elevation')}</text>
        <g transform={`translate(${peakX} ${peakY})`} className="terrain-peak">
          <path d="M0 0L23 -33H73" stroke="currentColor" fill="none" />
          <circle r="5" stroke="var(--color-bg-primary)" strokeWidth="1.5" />
          <text x="83" y="-28" textAnchor="start" fontSize="16" fontWeight="600">{maximum} m</text>
        </g>
      </svg>
      <figcaption>
        <div className="terrain-meta">
          <span>
            <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
              <path d="m2 21 6-18 6 12 4-9 4 15ZM5 12l3 2 3-4m4 3 3 2 2-2" />
            </svg>
            {t('tpl.subject.geoscience')}
          </span>
          <span>{t('welcome.terrain.grid', { n: size })}</span>
          <span>{t('welcome.terrain.spacing', { step: spacing })}</span>
        </div>
        <h2>{t('welcome.terrain.question')}</h2>
        <p>{t('welcome.terrain.source', { title: pickLocale(template.title, locale) })}</p>
      </figcaption>
    </figure>
  );
});
