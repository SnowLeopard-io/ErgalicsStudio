import { memo, useId, useMemo } from 'react';
import { heatFieldJson } from '@/core/templates/data';
import { useT } from '@/i18n';

const { rows: size, cell_size_m: spacing, T_K: values } = JSON.parse(heatFieldJson()) as {
  rows: number; cell_size_m: number; T_K: number[];
};
export const heatMeta = { size, spacingMm: spacing * 1000 };

const peak = Math.max(...values);
const index = values.indexOf(peak);
const pitch = 416 / size;
const peakX = (index % size) * pitch;
const peakY = -Math.floor(index / size) * pitch;
const ticks = Array.from({ length: Math.ceil(size / 5) }, (_, i) => i * 5);
const low = Math.floor(Math.min(...values) / 10) * 10;
const high = Math.ceil(peak / 10) * 10;
const scale = [[23, 47, 87], [30, 97, 136], [24, 146, 155], [91, 194, 169], [209, 222, 147], [255, 187, 81]];
const fraction = (kelvin: number) => (kelvin - low) / (high - low);

function color(kelvin: number) {
  const t = fraction(kelvin) * (scale.length - 1);
  const i = Math.min(Math.floor(t), scale.length - 2);
  const rgb = scale[i]!.map((a, j) => Math.round(a + (t - i) * (scale[i + 1]![j]! - a)));
  return `rgb(${rgb.join(',')})`;
}

function buildField() {
  // Group equal display colours into a single SVG path. Contours and the
  // peak marker still use the full sample precision at each cell centre.
  const cells = new Map<number, string>();
  let contours = '';
  values.forEach((value, i) => {
    const x = i % size;
    const y = Math.floor(i / size);
    const bin = Math.round(value * 2) / 2;
    cells.set(bin, (cells.get(bin) ?? '') + `M${x - 0.5} ${y - 0.5}h1v1h-1Z`);
    if (x === size - 1 || y === size - 1) return;

    // Linear interpolation on two triangles per square gives unambiguous
    // 10 K isotherms even when diagonally opposite corners are warmer.
    const diagonal = i + size + 1;
    for (const ids of [[i, i + 1, diagonal], [i, diagonal, i + size]]) {
      const temps = ids.map(k => values[k]!);
      for (let level = Math.ceil(Math.min(...temps) / 10) * 10; level < Math.max(...temps); level += 10) {
        let command = 'M';
        ids.forEach((a, edge) => {
          const b = ids[(edge + 1) % 3]!;
          const ta = values[a]!, tb = values[b]!;
          if ((ta > level) === (tb > level)) return;
          const f = (level - ta) / (tb - ta);
          const u = a % size + (b % size - a % size) * f;
          const v = Math.floor(a / size) + (Math.floor(b / size) - Math.floor(a / size)) * f;
          contours += `${command}${u.toFixed(3)} ${v.toFixed(3)}`;
          command = 'L';
        });
      }
    }
  });
  return { cells: Array.from(cells), contours };
}

export const HeatFigure = memo(function HeatFigure() {
  const t = useT();
  const id = useId();
  const { cells, contours } = useMemo(buildField, []);
  return (
    <svg viewBox="0 0 700 535" role="img" aria-label={t('welcome.heat.description', { peak: peak.toFixed(2) })}
      fill="currentColor" fontSize="15" textAnchor="middle">
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="1" y2="0">
          {scale.map((rgb, i) => <stop key={i} offset={i / (scale.length - 1)} stopColor={`rgb(${rgb.join(',')})`} />)}
        </linearGradient>
      </defs>
      <g transform="translate(114 451)">
        <g transform={`scale(${pitch} ${-pitch})`}>
          <g shapeRendering="crispEdges">
            {cells.map(([bin, d]) => <path key={bin} fill={color(bin)} d={d} />)}
          </g>
          <path d={contours} stroke="#132d41" strokeOpacity=".46" strokeWidth=".08" fill="none" strokeLinecap="round" />
        </g>
        {ticks.map(n => (
          <g key={n}>
            <path d={`M${n * pitch} 8v5M-8 ${-n * pitch}h-5`} stroke="currentColor" />
            <text x={n * pitch} y="33">{n * heatMeta.spacingMm}</text>
            <text x="-22" y={5 - n * pitch} textAnchor="end">{n * heatMeta.spacingMm}</text>
          </g>
        ))}
        <text x="201" y="64" fontSize="17">x (mm)</text>
        <text transform="translate(-67 -201) rotate(-90)" fontSize="17">y (mm)</text>
        <g transform={`translate(${peakX} ${peakY})`}>
          <path d="M0 0L52 -61H68" fill="none" stroke="#132d41" strokeWidth="1.6" />
          <circle r="6.5" fill="#132d41" stroke="white" strokeWidth="2" />
          <rect x="64" y="-78" width="102" height="34" rx="4" fill="#132d41" />
          <text x="115" y="-55" fill="white" fontWeight="600" fontSize="17">{peak.toFixed(2)} K</text>
        </g>
      </g>
      <text x="604" y="26" fontSize="16">{t('welcome.heat.temperature')}</text>
      <rect x="565" y="42" width="18" height="416" fill={`url(#${id})`} />
      {Array.from({ length: (high - low) / 10 + 1 }, (_, i) => high - i * 10).map(k => (
        <g key={k} transform={`translate(583 ${458 - 416 * fraction(k)})`}>
          <path d="M0 0h6" stroke="currentColor" />
          <text x="13" y="5" textAnchor="start">{k}</text>
        </g>
      ))}
    </svg>
  );
});
