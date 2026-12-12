// ==========================================================================
// FR-01 — Template guided-tour overlay
//
// Docked beside the active tool after a template loads. Closeable, with
// prev/next stepping and a progress indicator. Step text comes from the
// catalog's embedded bilingual payload (not global i18n); chrome strings
// use `tpl.*` keys and follow the current locale.
// ==========================================================================

import { Button, IconButton } from '@ergalics/ui';
import { useNavigate } from 'react-router-dom';
import { useLocale, useT } from '@/i18n';
import { getTemplate, pickLocale } from '@/core/templates';
import { useTemplateTourStore } from '@/stores/templateTourStore';
import { BookIcon, CloseIcon, ArrowLeftIcon, ArrowRightIcon } from '@/components/icons';
import '@/styles/analysis-guide.css';

function FreeFallGuide() {
  const t = useT();
  return (
    <>
      <dl className="template-tour-fields">
        <div><dt>{t('analysis.chart_type')}</dt><dd>{t('analysis.kind_scatter')}</dd></div>
        <div><dt>{t('analysis.x_column')} (t)</dt><dd><code>time_s</code></dd></div>
        <div><dt>{t('analysis.y_column')} (h)</dt><dd><code>height_m</code></dd></div>
      </dl>
      <p>{t('tpl.tour.gravity.plot')}</p>
      <figure className="template-tour-apparatus">
        <svg viewBox="0 0 264 124" role="img" aria-label={`g = 2h/t² · ${t('tpl.tour.gravity.model')}`}>
          <path d="M8 8v109M2 117h100M89 8v100M83 8h12m-12 100h12" fill="none" stroke="currentColor" />
          {[0, 1, 2, 3, 4, 5, 6].map((n) => (
            <path key={n} d={`M8 ${8 + n * 18}h12`} stroke="currentColor" opacity=".55" />
          ))}
          {/* Equal time intervals from rest, so displacement scales with t². */}
          {[0, 1, 2, 3, 4].map((n) => (
            <circle key={n} cx="51" cy={8 + 100 * (n / 4) ** 2} r="4" fill="var(--color-accent)" opacity={0.3 + n * 0.175} />
          ))}
          <text x="100" y="64" fontSize="16">h</text>
          <text x="148" y="52" fontSize="28">g</text>
          <text x="172" y="52" fontSize="23">=</text>
          <path d="M195 44h40" stroke="currentColor" />
          <text x="215" y="37" textAnchor="middle" fontSize="22">2h</text>
          <text x="215" y="66" textAnchor="middle" fontSize="22">t²</text>
          <text className="template-tour-assumption" x="190" y="94" textAnchor="middle">{t('tpl.tour.gravity.model')}</text>
        </svg>
        <figcaption>{t('tpl.tour.gravity.caption')}</figcaption>
      </figure>
    </>
  );
}

export function TemplateTourOverlay() {
  const t = useT();
  const { locale } = useLocale();
  const navigate = useNavigate();
  const open = useTemplateTourStore((s) => s.open);
  const templateId = useTemplateTourStore((s) => s.templateId);
  const step = useTemplateTourStore((s) => s.step);
  const next = useTemplateTourStore((s) => s.next);
  const prev = useTemplateTourStore((s) => s.prev);
  const close = useTemplateTourStore((s) => s.close);

  if (!open || !templateId) return null;
  const tpl = getTemplate(templateId);
  if (!tpl) return null;

  const total = tpl.steps.length;
  const current = tpl.steps[Math.min(step, total - 1)]!;
  const isLast = step >= total - 1;
  // The catalog numbers tasks after its introduction. Show the single,
  // introduction-inclusive position in the progress indicator instead.
  const title = pickLocale(current.title, locale).replace(/^(?:第\s*\d+\s*步|Step \d+)\s*·\s*/, '');

  return (
    <aside className="template-tour" role="dialog" aria-label={t('tpl.tour.title')}>
      <header className="template-tour-head">
        <BookIcon size={18} />
        <span className="template-tour-brand">{pickLocale(tpl.title, locale)}</span>
        <IconButton
          aria-label={t('tpl.tour.close')}
          title={t('tpl.tour.close')}
          onClick={close}
        >
          <CloseIcon size={16} />
        </IconButton>
      </header>
      <div className="template-tour-dots" aria-hidden="true">
        {tpl.steps.map((s, i) => (
          <span key={s.title.en} className={`template-tour-dot${i <= step ? ' is-active' : ''}`} />
        ))}
      </div>
      <span className="template-tour-progress" aria-live="polite">
        {t('tpl.tour.progress', { n: step + 1, total })}
      </span>
      <div key={step} className="template-tour-body">
        <h3 className="template-tour-step-title">{title}</h3>
        <p>{pickLocale(current.body, locale)}</p>
        {tpl.id === 'physics-error' && step === 1 && <FreeFallGuide />}
        {current.toolRoute && (
          <Button
            variant="ghost" className="template-tour-goto"
            onClick={() => {
              navigate(current.toolRoute!);
            }}
          >
            {t('tpl.tour.open_step')} <ArrowRightIcon size={12} />
          </Button>
        )}
      </div>
      <footer className="template-tour-foot">
        <span className="template-tour-actions">
          <Button
            onClick={prev}
            disabled={step === 0}
          >
            <ArrowLeftIcon size={12} /> {t('tpl.tour.prev')}
          </Button>
          {isLast ? (
            <Button variant="primary" onClick={close}>
              {t('tpl.tour.done')}
            </Button>
          ) : (
            <Button variant="primary" onClick={next}>
              {t('tpl.tour.next')} <ArrowRightIcon size={12} />
            </Button>
          )}
        </span>
      </footer>
    </aside>
  );
}
