import { memo } from 'react';
import { parseDelimited } from '@ergalics/plugin-sdk/tools';
import { lightcurveCsv } from '@/core/templates/data';
import { useT } from '@/i18n';
import { useTheme } from '@/theme';

const bands = ['G', 'R', 'I'] as const;
const detailDays = 40;
const left = 78;
const width = 590;

function photometry() {
  const samples = parseDelimited(lightcurveCsv()).slice(1);
  const start = Number(samples[0]![0]);
  const end = Math.ceil(Number(samples.at(-1)![0]) - start);
  const series = bands.map((band) => samples.filter(([, b]) => b === band).map(([date, , mag, err]) => ({
    day: Number(date) - start, mag: Number(mag), err: Number(err),
  })));
  return { start, end, series, count: samples.length };
}

const { start, end, series, count } = photometry();
export const lightCurveMeta = { count, bands: bands.join(' / ') };

// Magnitudes increase downwards. The overview and detail share the same
// magnitude range. In the detail, whiskers span the template's ±mag_err.
export const LightCurveFigure = memo(function LightCurveFigure() {
  const t = useT();
  const { resolved } = useTheme();
  const colors = resolved === 'light'
    ? ['#00786b', '#bb4424', '#624ab1']
    : ['#65ddc7', '#ffab73', '#bfabff'];
  const x = (day: number, span = detailDays) => left + width * day / span;
  const y = (mag: number) => 76 + (mag - 13.6) * 157;
  const overviewY = (mag: number) => 400 + (mag - 13.6) * 43;
  return (
    <svg viewBox="0 0 700 535" role="img" aria-label={t('welcome.lightcurve.description', { days: detailDays })}
      fontSize="15" fill="currentColor">
      <text x={left} y="46" fontSize="17" fontWeight="600">{t('welcome.lightcurve.magnitude')}</text>
      <text x="665" y="46" textAnchor="end">{t('welcome.lightcurve.errors')}</text>
      {[13.6, 14, 14.4, 14.8, 15.2].map((mag) => (
        <g key={mag}>
          <path d={`M${left} ${y(mag)}h${width}`} stroke="var(--color-border)" />
          <text x={left - 12} y={y(mag) + 5} textAnchor="end">{mag.toFixed(1)}</text>
        </g>
      ))}
      {[0, 5, 10, 15, 20, 25, 30, 35, 40].map((day) => (
        <g key={day}>
          <path d={`M${x(day)} 76V327`} stroke="var(--color-border)" strokeDasharray="3 5" />
          <text x={x(day)} y="352" textAnchor="middle">{day}</text>
        </g>
      ))}
      <rect x={left} y="400" width={x(detailDays, end) - left} height="69"
        fill="var(--color-accent-soft)" stroke="var(--color-accent)" />
      {series.map((samples, i) => {
        const visible = samples.filter(({ day }) => day <= detailDays);
        const marker = ['M-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0', 'M-3 -3h6v6h-6Z', 'M0 -4 4 0 0 4 -4 0Z'][i];
        return (
          <g key={bands[i]} fill={colors[i]} color={colors[i]}>
            <g transform={`translate(${290 + 61 * i},40)`}>
              <path d={marker} transform="scale(1.35)" />
              <text x="12" y="6" fontSize="17" fontWeight="600">{bands[i]}</text>
            </g>
            <polyline points={visible.map(p => [x(p.day), y(p.mag)]).join(' ')}
              fill="none" stroke="currentColor" strokeWidth="1.5" strokeOpacity=".72" />
            <path d={visible.map(p => `M${x(p.day)} ${y(p.mag - p.err)}V${y(p.mag + p.err)}`).join('')}
              stroke="currentColor" strokeWidth="1.4" />
            {visible.map(p => <path key={p.day} d={marker} transform={`translate(${x(p.day)},${y(p.mag)})`} />)}
            <polyline points={samples.map(p => [x(p.day, end), overviewY(p.mag)]).join(' ')}
              fill="none" stroke="currentColor" strokeWidth="1.6" />
          </g>
        );
      })}
      {[0, 20, 40, 60, 80, 100, 120, 140].map((day) => (
        <text key={day} x={x(day, end)} y="491" textAnchor="middle">{day}</text>
      ))}
      <text x="374" y="381" fontSize="16" textAnchor="middle">{t('welcome.lightcurve.time', { start })}</text>
    </svg>
  );
});
