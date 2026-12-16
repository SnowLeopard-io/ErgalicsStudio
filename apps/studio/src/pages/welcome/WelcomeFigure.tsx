import { memo, useRef, useState, type KeyboardEvent } from 'react';
import { Button, IconButton } from '@ergalics/ui';
import { ChevronLeftIcon, ChevronRightIcon } from '@/components/icons';
import { getTemplate, pickLocale } from '@/core/templates';
import { td, useLocale, useT } from '@/i18n';
import { TerrainFigure, terrainMeta } from './TerrainFigure';
import { LightCurveFigure, lightCurveMeta } from './LightCurveFigure';
import { HeatFigure, heatMeta } from './HeatFigure';
import { SignalFigure, signalMeta } from './SignalFigure';

const storageKey = 'ergalics:welcome-figure';
type Translate = ReturnType<typeof useT>;
const figures = [
  {
    id: 'terrain', template: 'geo-hdf5', Chart: TerrainFigure,
    icon: 'm2 20 6-16 6 11 4-8 4 13ZM5 12l3 2 3-4',
    details: (t: Translate) => [
      t('welcome.terrain.grid', { n: terrainMeta.size }),
      t('welcome.terrain.spacing', { step: terrainMeta.spacing }),
    ],
  },
  {
    id: 'lightcurve', template: 'astro-sql', Chart: LightCurveFigure,
    icon: 'M2 10q5-12 10 0t10 0M2 16q5-12 10 0t10 0',
    details: (t: Translate) => [
      lightCurveMeta.bands, t('welcome.lightcurve.samples', { n: lightCurveMeta.count }),
    ],
  },
  {
    id: 'heat', template: 'eng-heat', Chart: HeatFigure,
    icon: 'M3 13C3 7 14 1 18 4S22 19 14 21 3 18 3 13ZM8 13c0-3 6-7 8-4s0 8-4 8q-4 0-4-4Z',
    details: (t: Translate) => [
      t('welcome.heat.grid', { n: heatMeta.size }),
      t('welcome.heat.spacing', { step: heatMeta.spacingMm }),
    ],
  },
  {
    id: 'signal', template: 'eng-signal', Chart: SignalFigure,
    icon: 'M1 12h4l3-9 4 18 4-15 3 6h4',
    details: (t: Translate) => [
      t('welcome.signal.samples', { n: signalMeta.count }),
      t('welcome.signal.rate', { hz: signalMeta.sampleRate }),
    ],
  },
];

function initialFigure() {
  try {
    const saved = localStorage.getItem(storageKey);
    return Math.max(0, figures.findIndex(f => f.id === saved));
  } catch {
    return 0;
  }
}

export const WelcomeFigure = memo(function WelcomeFigure() {
  const t = useT();
  const { locale } = useLocale();
  const [index, setIndex] = useState(initialFigure);
  const gesture = useRef<{ x: number; y: number } | null>(null);
  const { Chart, id, template, details } = figures[index]!;
  const source = getTemplate(template);
  if (!source) return null;

  function select(next: number) {
    const position = (next + figures.length) % figures.length;
    setIndex(position);
    try {
      localStorage.setItem(storageKey, figures[position]!.id);
    } catch {
      // Browsers with storage disabled can still switch the current view.
    }
    return position;
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const targets: Record<string, number> = {
      ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: figures.length - 1,
    };
    const next = targets[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const position = select(next);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[aria-pressed]')[position]?.focus();
  }

  return (
    <figure className="welcome-figure" data-figure={id}>
      <div className="figure-controls" role="group" aria-label={t('welcome.figure.choose')} onKeyDown={navigate}>
        {figures.map((figure, i) => (
          <Button unstyled key={figure.id} className="figure-choice"
            aria-pressed={index === i} tabIndex={index === i ? 0 : -1} onClick={() => select(i)}>
            <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor"
              strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none">
              <path d={figure.icon} />
            </svg>
            {td(`welcome.figure.${figure.id}`)}
          </Button>
        ))}
        <div className="figure-arrows">
          <IconButton aria-label={t('welcome.figure.prev')} title={t('welcome.figure.prev')} onClick={() => select(index - 1)}>
            <ChevronLeftIcon size={17} />
          </IconButton>
          <IconButton aria-label={t('welcome.figure.next')} title={t('welcome.figure.next')} onClick={() => select(index + 1)}>
            <ChevronRightIcon size={17} />
          </IconButton>
        </div>
      </div>
      <div className="figure-plot"
        onTouchStart={({ touches }) => {
          gesture.current = touches.length === 1 ? { x: touches[0]!.clientX, y: touches[0]!.clientY } : null;
        }}
        onTouchCancel={() => { gesture.current = null; }}
        onTouchEnd={({ changedTouches }) => {
          const start = gesture.current;
          gesture.current = null;
          if (!start) return;
          const dx = changedTouches[0]!.clientX - start.x;
          const dy = changedTouches[0]!.clientY - start.y;
          if (Math.abs(dx) > Math.max(44, Math.abs(dy) * 1.5)) select(index + (dx < 0 ? 1 : -1));
        }}
      >
        <Chart />
      </div>
      <figcaption aria-live="polite" aria-atomic="true">
        <div className="figure-meta">
          <span>{td(`tpl.subject.${source.subject}`)}</span>
          {details(t).map(text => <span key={text}>{text}</span>)}
        </div>
        <h2>{td(`welcome.${id}.question`)}</h2>
        <p>{t('welcome.figure.source', { title: pickLocale(source.title, locale) })}</p>
      </figcaption>
    </figure>
  );
});
