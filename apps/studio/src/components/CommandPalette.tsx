// ==========================================================================
// Ergalics Studio — command center (top-bar search → single dropdown)
//
// VS Code style command center: a persistent search-looking trigger in the
// top bar. Activating it (click or the palette chord) opens ONE anchored
// dropdown below; while open the trigger itself morphs into the query input,
// so there is exactly one input row and the panel carries only results. The
// old centered modal overlay is gone: the floating window and the dropdown
// were merged into this single floating menu.
// ==========================================================================

import { Button, Input } from '@ergalics/ui';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { useCommandPaletteStore } from '@/stores/commandPaletteStore';
import { useKeybindingsStore } from '@/stores/keybindingsStore';
import { chordFromEvent } from '@/core/keybindings';
import { usePaletteEngine, type PaletteCommand } from './paletteCore';

const SEARCH_ICON = (
  <span className="palette-search-icon" aria-hidden="true">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.35-4.35" />
    </svg>
  </span>
);

/** Top-bar trigger. Closed: a search-looking button. Open: the query input
 *  itself (the panel below shows only results — no duplicated input row). */
export function CommandCenterTrigger() {
  const t = useT();
  const open = useCommandPaletteStore((s) => s.open);
  const setOpen = useCommandPaletteStore((s) => s.setOpen);
  const query = useCommandPaletteStore((s) => s.query);
  const setQuery = useCommandPaletteStore((s) => s.setQuery);
  const setComposing = useCommandPaletteStore((s) => s.setComposing);
  const paletteChord = useKeybindingsStore((s) => s.bindings.palette ?? 'Ctrl+K');
  const inputRef = useRef<HTMLInputElement>(null);

  // Focus the input once the trigger morphs into it.
  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  return (
    <div className={`cc-trigger${open ? ' is-open' : ''}`} aria-expanded={open} aria-haspopup="dialog">
      {SEARCH_ICON}
      {open ? (
        <Input unstyled
          ref={inputRef}
          className="cc-input"
          value={query}
          placeholder={`${t('keybind.palette_prefix_cmd')} >  ${t('keybind.palette_prefix_file')} @  ${t('keybind.palette_prefix_line')} :`}
          aria-label={t('ux.palette.title')}
          onChange={(e) => {
            setQuery(e.target.value);
            useCommandPaletteStore.getState().setActive(0);
          }}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={(e) => {
            setComposing(false);
            setQuery(e.currentTarget.value);
            useCommandPaletteStore.getState().setActive(0);
          }}
        />
      ) : (
        <Button unstyled
          className="cc-face"
          aria-label={t('ux.cc.open')}
          onClick={() => setOpen(true)}
        >
          <span className="cc-placeholder">{t('ux.cc.placeholder')}</span>
        </Button>
      )}
      <kbd className="palette-kbd">{paletteChord.replace(/\+/g, ' ')}</kbd>
    </div>
  );
}

interface PanelPos {
  left: number;
  top: number;
  width: number;
}

/** The single floating dropdown — results only (the input lives in the
 *  trigger). Mounted once (App level) so the palette chord works on every
 *  route; anchors below the top-bar trigger when present, otherwise falls
 *  back to a centered placement (welcome page). */
export function CommandCenterPanel() {
  const t = useT();
  const engine = usePaletteEngine();
  const { open, setOpen } = engine;
  const [pos, setPos] = useState<PanelPos | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const measure = () => {
    const trigger = document.querySelector('.cc-trigger');
    if (!trigger) {
      setPos(null);
      return;
    }
    const r = trigger.getBoundingClientRect();
    const width = Math.max(r.width, 480);
    const maxLeft = window.innerWidth - width - 8;
    const left = Math.min(Math.max(r.left, 8), Math.max(maxLeft, 8));
    setPos({ left, top: r.bottom + 6, width });
  };

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open]);

  // Global toggle: the palette chord from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const chord = chordFromEvent(e);
      if (!chord) return;
      // Rebinding replaces the native chord: the old Ctrl+K must stop working.
      if (chord.toLowerCase() === (useKeybindingsStore.getState().bindings.palette ?? 'Ctrl+K').toLowerCase()) {
        e.preventDefault();
        useCommandPaletteStore.getState().toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The query input lives in the trigger (another DOM subtree), so arrow /
  // enter navigation is wired here at window level while the dropdown is
  // open. Escape closes at capture level (before the AI panel's own Esc
  // handler runs).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // IME candidate navigation passes through untouched.
      if (e.isComposing || e.key === 'Process') return;
      if (e.key === 'Escape' && !e.isComposing) {
        e.stopPropagation();
        setOpen(false);
        return;
      }
      const count = engine.results.length;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        // Wrap around so keyboard users never hit a dead end at the last row.
        engine.setActive((a) => (count === 0 ? 0 : (a + 1) % count));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        engine.setActive((a) => (count === 0 ? 0 : (a - 1 + count) % count));
      } else if (e.key === 'Home') {
        e.preventDefault();
        engine.setActive(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        engine.setActive(Math.max(0, count - 1));
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        engine.setActive((a) => (count === 0 ? 0 : Math.min(a + 5, count - 1)));
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        engine.setActive((a) => (count === 0 ? 0 : Math.max(a - 5, 0)));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const cmd = engine.results[useCommandPaletteStore.getState().active];
        if (cmd) engine.runCommand(cmd);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, engine, setOpen]);

  // Click-away: outside the panel and the trigger.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target)) return;
      if (document.querySelector('.cc-trigger')?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open, setOpen]);

  if (!open) return null;

  const { results, grouped, groupLabel, runCommand, setActive, mode } = engine;

  const itemExtras = (cmd: PaletteCommand, index: number) => ({
    onPointerMove: () => setActive(index),
    onClick: () => runCommand(cmd),
    onContextMenu: (e: React.MouseEvent) => {
      if (mode !== 'command') return;
      e.preventDefault();
      useKeybindingsStore.getState().requestCapture(cmd.commandId ?? cmd.id, cmd.label);
      setOpen(false);
    },
  });

  return (
    <div
      ref={panelRef}
      className={`cc-panel${pos ? '' : ' cc-panel-centered'}`}
      style={pos ? { left: pos.left, top: pos.top, width: pos.width } : undefined}
      role="dialog"
      aria-modal="false"
      aria-label={t('ux.palette.title')}
    >
      <div className="palette-results" ref={engine.listRef}>
        {results.length === 0 && <div className="palette-empty">{t('ux.palette.empty')}</div>}
        {grouped.map((g) => (
          <div key={g.group} className="palette-group">
            <div className="palette-group-label">{groupLabel(g.group)}</div>
            {g.items.map((cmd) => {
              const index = results.indexOf(cmd);
              return (
                <Button unstyled
                  key={cmd.id}
                  className={`palette-item${index === engine.active ? ' is-active' : ''}`}
                  data-active={index === engine.active}
                  {...itemExtras(cmd, index)}
                >
                  <span className="palette-item-label">{cmd.label}</span>
                  {mode === 'command' && (
                    <span className="palette-item-context" title={t('keybind.binding')}
                      onClick={(e) => {
                        e.stopPropagation();
                        useKeybindingsStore.getState().requestCapture(cmd.commandId ?? cmd.id, cmd.label);
                        setOpen(false);
                      }}
                    >
                      ⌘
                    </span>
                  )}
                  {cmd.hint && <span className="palette-item-hint">{cmd.hint}</span>}
                </Button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
