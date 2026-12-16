// ==========================================================================
// Ergalics Studio — Periodic Table (utility toolkit)
//
// Standard 18-column table with the lanthanide/actinide strip, category
// colouring, search by symbol / name / atomic number, and a detail panel
// for the selected element. Pure static dataset, no project data involved.
// ==========================================================================

import { Button, Input } from '@ergalics/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { td, useLocale, useT } from '@/i18n';
import { ToolShell } from '@/components/ToolShell';
import { PageHead } from '@/pages/research/ResearchPageHead';
import { CATEGORY_ORDER, ELEMENTS, F_BLOCK_MARKERS, periodOf, type ElementCategory, type ElementRow } from './periodic-data';

const CAT_TILE_CLASS: Record<ElementCategory, string> = {
  alkali: 'pt-alkali',
  alkaline: 'pt-alkaline',
  transition: 'pt-transition',
  post: 'pt-post',
  metalloid: 'pt-metalloid',
  nonmetal: 'pt-nonmetal',
  halogen: 'pt-halogen',
  noble: 'pt-noble',
  lanthanide: 'pt-lanthanide',
  actinide: 'pt-actinide',
};

export default function PeriodicTablePage() {
  const t = useT();
  const { locale } = useLocale();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<ElementRow | null>(null);
  const [anchor, setAnchor] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef<number | null>(null);

  // Floating detail card: anchored to the clicked tile, above it when there
  // is room (rows 3+), otherwise below. Clamped horizontally to the grid.
  const openAt = (e: ElementRow, el: HTMLElement) => {
    // Clicking the active tile again plays the exit animation, then unmounts.
    if (selected?.z === e.z) {
      closePop();
      return;
    }
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setClosing(false);
    // Anchor to the tile's viewport position and render the card with
    // position: fixed outside the scrollable grid — a fixed element never
    // contributes scrollable overflow, so the pop-in scale bounce cannot
    // stretch the table or flash scrollbars, at any viewport edge.
    const rect = el.getBoundingClientRect();
    const popW = 248;
    const margin = 8;
    const left = Math.min(
      Math.max(rect.left + rect.width / 2, margin + popW / 2),
      window.innerWidth - margin - popW / 2,
    );
    // Flip downward near the viewport top so the card stays fully on screen.
    const below = rect.top < 200;
    const top = below ? rect.bottom + 6 : rect.top - 6;
    setSelected(e);
    setAnchor({ left, top, below });
  };

  const closePop = () => {
    if (closeTimer.current !== null) return;
    setClosing(true);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setSelected(null);
      setAnchor(null);
      setClosing(false);
    }, 180);
  };

  // Tool tabs are keep-alive: switching away only sets display:none on the
  // pane, which a body-level portal escapes. Watch the page root and tear
  // the card down instantly whenever the page stops being visible.
  const pageRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = pageRef.current;
    if (!root) return;
    const io = new IntersectionObserver((entries) => {
      if (!entries[0]?.isIntersecting && closeTimer.current === null) {
        setSelected(null);
        setAnchor(null);
        setClosing(false);
      }
    });
    io.observe(root);
    return () => io.disconnect();
  }, []);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    return new Set(
      ELEMENTS
        .filter((e) =>
          e.sym.toLowerCase() === q
          || e.en.toLowerCase().startsWith(q)
          || e.zh.includes(query.trim())
          || String(e.z) === q)
        .map((e) => e.z),
    );
  }, [query]);

  const name = (e: ElementRow) => (locale === 'zh-CN' ? e.zh : e.en);
  const catLabel = (c: ElementCategory) => td(`pt.cat.${c}`);

  const cell = (e: ElementRow) => {
    const dimmed = matches && !matches.has(e.z);
    const active = selected?.z === e.z;
    return (
      <Button unstyled
        key={e.z}
        className={`pt-tile ${CAT_TILE_CLASS[e.cat]}${dimmed ? ' pt-dim' : ''}${active ? ' pt-active' : ''}`}
        style={{ gridRow: e.row, gridColumn: e.col }}
        onClick={(ev) => openAt(e, ev.currentTarget)}
        title={`${e.z} · ${name(e)}`}
      >
        <span className="pt-z">{e.z}</span>
        <span className="pt-sym">{e.sym}</span>
        <span className="pt-name">{e.zh}</span>
        <span className="pt-mass">{e.mass}</span>
      </Button>
    );
  };

  return (
    <ToolShell toolId="periodic-table">
      <div className="util-page" ref={pageRef}>
        <PageHead toolId="periodic-table" />
        <div className="util-card">
          <div className="util-row">
            <Input
              className="util-grow"
              type="text"
              value={query}
              placeholder={t('pt.search')}
              spellCheck={false}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={t('pt.search')}
            />
            {selected && (
              <Button size="sm" variant="ghost" onClick={closePop}>
                {t('pt.clear')}
              </Button>
            )}
          </div>

          <div className="pt-grid-wrap">
            <div className="pt-grid">
              {ELEMENTS.filter((e) => e.row <= 7).map(cell)}
              {F_BLOCK_MARKERS.map((m) => (
                <div key={m.from} className="pt-fmarker" style={{ gridRow: m.row, gridColumn: m.col }}>
                  {m.from}–{m.to}
                </div>
              ))}
              <div className="pt-gap" style={{ gridRow: 8, gridColumn: '1 / 19' }} />
              {ELEMENTS.filter((e) => e.row >= 9).map(cell)}
            </div>
          </div>

          {selected && anchor && createPortal(
            <div
              key={selected.z}
              className={`pt-pop ${CAT_TILE_CLASS[selected.cat]}${anchor.below ? ' pt-pop-below' : ''}${closing ? ' pt-pop-closing' : ''}`}
              style={{ left: anchor.left, top: anchor.top }}
            >
              <div className="pt-detail-head">
                <span className="pt-detail-sym">{selected.sym}</span>
                <div>
                  <div className="pt-detail-name">{name(selected)}</div>
                  <div className="pt-detail-cat">{catLabel(selected.cat)}</div>
                </div>
              </div>
              <div className="pt-pop-rows">
                <div><span>{t('pt.z')}</span><span className="util-mono">{selected.z}</span></div>
                <div><span>{t('pt.mass')}</span><span className="util-mono">{selected.mass} u</span></div>
                <div>
                  <span>{t('pt.family')}</span>
                  <span className="util-mono">
                    {t('pt.period_n', { n: periodOf(selected) })}
                    {' · '}
                    {t('pt.group_n', { n: selected.col })}
                  </span>
                </div>
              </div>
            </div>,
            document.body,
          )}

          <div className="pt-legend">
            {CATEGORY_ORDER.map((c) => (
              <span key={c} className="pt-legend-item">
                <span className={`pt-swatch ${CAT_TILE_CLASS[c]}`} /> {catLabel(c)}
              </span>
            ))}
          </div>

          {matches && matches.size === 0 && <p className="util-error">{t('pt.no_match')}</p>}
        </div>
      </div>
    </ToolShell>
  );
}
