import { memo, useMemo } from 'react';
import { parseDelimited } from '@ergalics/plugin-sdk/tools';
import { spectrum } from '@ergalics/sci-kernels/signal/fft';
import { vibrationCsv } from '@/core/templates/data';
import { useT } from '@/i18n';
import { useTheme } from '@/theme';

const rows = parseDelimited(vibrationCsv()).slice(1);
// Template timestamps are rounded to five decimals. Use the whole record
// to recover the integer sample rate instead of inverting one rounded step.
const span = Number(rows.at(-1)![0]) - Number(rows[0]![0]);
export const signalMeta = { count: rows.length, sampleRate: Math.round((rows.length - 1) / span) };
const duration = signalMeta.count / signalMeta.sampleRate;
const maxHz = 200;
const width = 590;
const height = 160;
const accelerationY = (g: number) => height / 2 - g * 32;
const amplitudeY = (g: number) => 16 - Math.log10(Math.max(1e-4, g)) * 36;

function buildTraces() {
  const samples = rows.map(([, g]) => Number(g));
  const trace = rows.map(([time], i) =>
    `${(Number(time) * width / duration).toFixed(2)},${accelerationY(samples[i]!).toFixed(2)}`,
  ).join(' ');
  const { freqs, magnitude } = spectrum(samples, signalMeta.sampleRate, 'hann');
  const step = freqs[1]!;
  const bins = Array.from(freqs.slice(0, Math.floor(maxHz / step) + 1), (hz, i) => ({
    hz, x: hz * width / maxHz, y: amplitudeY(magnitude[i]!),
  }));
  // Select local maxima, since a single line can straddle adjacent bins.
  const peaks = bins.filter(({ y }, i) => i > 0 && i < bins.length - 1 &&
    y < bins[i - 1]!.y && y < bins[i + 1]!.y)
    .sort((a, b) => a.y - b.y).slice(0, 2).sort((a, b) => a.hz - b.hz);
  const envelope = bins.map(({ x, y }) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  return { trace, bins, envelope, peaks, step };
}

function Axes({ frequency = false }: { frequency?: boolean }) {
  const t = useT();
  const labels = frequency ? ['1', '10', '10', '10', '10'] : ['2', '1', '0', '−1', '−2'];
  return (
    <g>
      <text y="-24" textAnchor="start" fontSize="17" fill="var(--color-text-primary)" fontWeight="600">
        {t(frequency ? 'welcome.signal.amplitude' : 'welcome.signal.acceleration')}
      </text>
      {labels.map((label, i) => {
        const y = frequency ? amplitudeY(10 ** -i) : accelerationY(2 - i);
        return (
          <g key={i} transform={`translate(0 ${y})`}>
            <path d={`M0 0H${width}`} stroke={label === '0' ? 'var(--color-border-strong)' : 'var(--color-border)'} />
            <text x="-12" y="5" textAnchor="end">
              {label}{frequency && i > 0 && <tspan dy="-5" fontSize="12">−{i}</tspan>}
            </text>
          </g>
        );
      })}
      {[0, 1, 2, 3, 4, 5].map(i => (
        <g key={i} transform={`translate(${width * i / 5} 0)`}>
          <path d={`M0 0V${height}`} stroke="var(--color-border)" />
          <text y={height + 22}>{frequency ? i * maxHz / 5 : (i * duration / 5).toFixed(1)}</text>
        </g>
      ))}
      <text x={width / 2} y={height + 48} fontSize="16">
        {t(frequency ? 'welcome.signal.frequency' : 'welcome.signal.time')}
      </text>
    </g>
  );
}

export const SignalFigure = memo(function SignalFigure() {
  const t = useT();
  const { resolved } = useTheme();
  const { trace, bins, envelope, peaks, step } = useMemo(buildTraces, []);
  const blue = resolved === 'light' ? '#18659b' : '#7ebcf4';
  return (
    <svg
      viewBox="0 0 700 535" role="img"
      aria-label={t('welcome.signal.description', { first: peaks[0]!.hz, second: peaks[1]!.hz })}
      fill="currentColor" textAnchor="middle" fontSize="15"
    >
      <g transform="translate(66 48)">
        <Axes />
        <polygon points={`0,80 ${trace} ${width},80`} fill="var(--color-accent-soft)" />
        <polyline points={trace} fill="none" stroke="var(--color-accent)" strokeLinejoin="round" strokeWidth="1.9" />
      </g>
      <g transform="translate(66 308)">
        <Axes frequency />
        <text x={width} y="-24" textAnchor="end">{t('welcome.signal.window')} · Δf = {step} Hz</text>
        <g fill={blue}>
          <polygon points={`0,${height} ${envelope} ${width},${height}`} opacity=".12" />
          <polyline points={envelope} fill="none" stroke={blue} strokeWidth="1.65" />
          {bins.map(({ x, y, hz }) => <circle key={hz} cx={x} cy={y} r="2.25" />)}
        </g>
        {peaks.map(({ x, y, hz }) => (
          <g key={hz} transform={`translate(${x} ${y})`} fill="var(--color-warning)">
            <path d="M0 0l14 -14h17" stroke="var(--color-warning)" fill="none" />
            <circle r="4.8" stroke="var(--color-bg-primary)" strokeWidth="1.5" />
            <text x="38" y="-9" textAnchor="start" fontWeight="600" fontSize="17">{hz} Hz</text>
          </g>
        ))}
      </g>
    </svg>
  );
});
