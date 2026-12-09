// ==========================================================================
// Ergalics Studio — global command palette (Ctrl+K)
//
// Fuzzy-searchable launcher over every research tool, work mode and common
// action, available on any route. Navigation/actions are plain closures so
// the palette stays a dumb list renderer; the registry is RESEARCH_TOOLS +
// a small fixed action table (labels resolved through i18n).
// ==========================================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useT } from '@/i18n';
import { RESEARCH_TOOLS, openToolEmbedded } from '@/pages/research/toolRegistry';
import { useCommandPaletteStore } from '@/stores/commandPaletteStore';
import { useAppStore } from '@/stores/appStore';
import { useModeConvert } from '@/stores/useModeConvert';
import { useProjectStore } from '@/stores/projectStore';
import { useTourStore } from '@/stores/tourStore';
import { useAiPanelStore } from '@/stores/aiPanelStore';
import { useShortcutsStore } from '@/stores/shortcutsStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useKeybindingsStore } from '@/stores/keybindingsStore';
import { chordFromEvent } from '@/core/keybindings';
import { openProjectFile } from '@/core/workspace/open-file';
import type { WorkbenchMode } from '@/types/editor';

type CommandGroup = 'tools' | 'modes' | 'actions' | 'panel' | 'nav';

interface PaletteCommand {
  id: string;
  group: CommandGroup;
  /** Overrides `id` for keybinding registration (stable across prefixes). */
  commandId?: string;
  label: string;
  /** Extra searchable tokens (route ids, mode keys, english hints). */
  keywords?: string;
  /** Right-aligned hint (e.g. keyboard shortcut). */
  hint?: string;
  run: () => void;
}

const MODES: WorkbenchMode[] = ['standard', 'flow', 'block', 'code'];

/** Subsequence fuzzy match: every query char appears in order. Returns a
 *  score (lower = better) or null when the query is not a subsequence.
 *  The score may be negative (prefix/word-start bonuses), so callers must
 *  test against null rather than a >= 0 threshold. */
function fuzzyScore(query: string, target: string): number | null {
  if (!query) return 0;
  const q = query.toLowerCase();
  const s = target.toLowerCase();
  let qi = 0;
  let score = 0;
  let last = -1;
  for (let si = 0; si < s.length && qi < q.length; si += 1) {
    if (s[si] === q[qi]) {
      // Prefer consecutive matches (small gap penalty) and word starts.
      score += si - last - 1 + (si === 0 || s[si - 1] === ' ' ? -2 : 0);
      last = si;
      qi += 1;
    }
  }
  return qi === q.length ? score : null;
}

const GROUP_ORDER: CommandGroup[] = ['tools', 'modes', 'actions', 'panel', 'nav'];

export function CommandPalette() {
  const t = useT();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const open = useCommandPaletteStore((s) => s.open);
  const setOpen = useCommandPaletteStore((s) => s.setOpen);
  const editorFiles = useAppStore((s) => s.editorFiles);
  const activeTab = useAppStore((s) => s.activeTab);
  const paletteChord = useKeybindingsStore((s) => s.bindings.palette ?? 'Ctrl+K');
  const [query, setQuery] = useState('');
  const [composing, setComposing] = useState(false);
  const [active, setActive] = useState(0);
  const [recents, setRecents] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('ergalics:palette-recents') ?? '[]') as string[];
    } catch {
      return [];
    }
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Global toggle: Ctrl/Cmd+K from anywhere; Esc closes.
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

  // Focus + reset on open.
  useEffect(() => {
    if (open) {
      setQuery('');
      setComposing(false);
      setActive(0);
      // Defer so the input exists after the conditional render.
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  // Esc handled at the overlay (so the palette can close before the AI panel's
  // own Esc handler runs — overlay mounts above it).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // Escape during an IME composition only cancels the candidate window.
      if (e.key === 'Escape' && !e.isComposing) {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, setOpen]);

  const baseCommands = useMemo<PaletteCommand[]>(() => {
    const list: PaletteCommand[] = [];
    for (const tool of RESEARCH_TOOLS) {
      list.push({
        id: `tool:${tool.id}`,
        group: 'tools',
        label: t(tool.titleKey),
        keywords: tool.id,
        // Suites embed into the workbench central canvas; from other pages
        // the helper first routes to /workbench.
        run: () => openToolEmbedded(navigate, tool.id, pathname),
      });
    }
    for (const mode of MODES) {
      list.push({
        id: `mode:${mode}`,
        group: 'modes',
        label: t(`workbench.mode.${mode}`),
        keywords: mode,
        hint: 'Mode',
        run: () => useModeConvert.getState().requestMode(mode),
      });
    }
    list.push(
      {
        id: 'save',
        group: 'actions',
        label: t('common.save'),
        hint: 'Ctrl+S',
        run: () => {
          void useProjectStore.getState().save();
        },
      },
      {
        id: 'settings',
        group: 'actions',
        label: t('workbench.tools.settings'),
        run: () => navigate('/settings'),
      },
      ...(['editorMinimap', 'editorStickyScroll', 'editorBracketColorization'] as const).map(
        (key) => ({
          id: `display:${key}`,
          group: 'actions' as const,
          label: t(key === 'editorMinimap' ? 'editor.minimap' : key === 'editorStickyScroll' ? 'editor.sticky_scroll' : 'editor.pair_colorization'),
          keywords: key,
          run: () => {
            const s = useSettingsStore.getState();
            s.setEditorDisplay(key, !s[key]);
          },
        }),
      ),
      {
        id: 'tour',
        group: 'actions',
        label: t('workbench.tour.title'),
        run: () => useTourStore.getState().start(),
      },
      {
        id: 'shortcuts',
        group: 'actions',
        label: t('ux.shortcuts.title'),
        keywords: 'shortcuts keyboard keys help 快捷键',
        hint: '?',
        run: () => useShortcutsStore.getState().toggle(),
      },
      {
        id: 'ai',
        group: 'actions',
        label: t('ai.toggle'),
        run: () => useAiPanelStore.getState().toggle(),
      },
      {
        id: 'sidebar',
        group: 'panel',
        label: t('workbench.menu.toggle_sidebar'),
        run: () => useAppStore.getState().toggleSidebar(),
      },
      {
        id: 'right',
        group: 'panel',
        label: t('workbench.menu.toggle_right'),
        run: () => useAppStore.getState().toggleRightPanel(),
      },
      {
        id: 'split-right',
        group: 'panel',
        label: t('split.right'),
        run: () => {
          const app = useAppStore.getState();
          const current = app.activeTab?.startsWith('editor:')
            ? app.activeTab.slice('editor:'.length)
            : '';
          app.setSplitLayout({ enabled: true, direction: 'horizontal', paths: [current, app.splitLayout.paths[1] ?? ''] });
        },
      },
      {
        id: 'split-down',
        group: 'panel',
        label: t('split.down'),
        run: () => {
          const app = useAppStore.getState();
          const current = app.activeTab?.startsWith('editor:')
            ? app.activeTab.slice('editor:'.length)
            : '';
          app.setSplitLayout({ enabled: true, direction: 'vertical', paths: [current, app.splitLayout.paths[1] ?? ''] });
        },
      },
      {
        id: 'workbench',
        group: 'nav',
        label: t('ux.nav.workbench'),
        keywords: 'workbench studio',
        run: () => navigate('/workbench'),
      },
      {
        id: 'welcome',
        group: 'nav',
        label: t('ux.nav.welcome'),
        keywords: 'home start',
        run: () => navigate('/'),
      },
    );
    return list;
  }, [t, navigate, pathname]);

  // R4.3 prefix syntax: `>` commands, `@` files, `:` line numbers.
  const { mode, term } = useMemo(() => {
    const raw = query.trimStart();
    if (raw.startsWith('@')) return { mode: 'file' as const, term: raw.slice(1).trim() };
    if (raw.startsWith(':')) return { mode: 'line' as const, term: raw.slice(1).trim() };
    if (raw.startsWith('>')) return { mode: 'command' as const, term: raw.slice(1).trim() };
    return { mode: 'command' as const, term: raw };
  }, [query]);

  const commands = useMemo<PaletteCommand[]>(() => {
    if (mode === 'file') {
      return Object.values(editorFiles).map((file) => ({
        id: `file:${file.path}`,
        group: 'nav' as const,
        label: file.name,
        keywords: file.path,
        hint: file.path,
        run: () => {
          void openProjectFile(file.path).catch(() => undefined);
        },
      }));
    }
    if (mode === 'line') {
      const line = Number.parseInt(term, 10);
      if (!Number.isFinite(line) || line < 1) return [];
      const path = activeTab?.startsWith('editor:') ? activeTab.slice('editor:'.length) : '';
      if (!path) return [];
      return [{
        id: `line:${line}`,
        group: 'nav' as const,
        label: `${t('keybind.palette_prefix_line')} ${line}`,
        keywords: String(line),
        run: () => useAppStore.getState().setRevealTarget(path, line),
      }];
    }
    return baseCommands;
  }, [mode, term, editorFiles, activeTab, baseCommands, t]);

  // Register the current command set for custom-chord dispatch and binding.
  useEffect(() => {
    const store = useKeybindingsStore.getState();
    for (const cmd of commands) {
      store.registerAction(cmd.commandId ?? cmd.id, { label: cmd.label, run: cmd.run });
    }
  }, [commands]);

  const results = useMemo(() => {
    // While an IME composition is in flight the query is still uncommitted
    // pinyin, which matches nothing; keep the full list steady instead of
    // flashing "no results" and filter once the characters are chosen.
    const search = composing ? '' : term;
    const scored = commands
      .map((c) => ({
        c,
        score: fuzzyScore(search, `${c.label} ${c.keywords ?? ''}`),
        recent: recents.indexOf(c.commandId ?? c.id),
      }))
      .filter((x): x is { c: PaletteCommand; score: number | null; recent: number } => x.score !== null)
      .sort((a, b) => {
        if (!search && a.recent !== b.recent) {
          return (a.recent < 0 ? 999 : a.recent) - (b.recent < 0 ? 999 : b.recent);
        }
        return (a.score ?? 0) - (b.score ?? 0) || a.c.label.localeCompare(b.c.label);
      });
    return scored.map((x) => x.c);
  }, [commands, term, composing, recents]);

  // Keep the highlighted row in view when navigating with the keyboard.
  useEffect(() => {
    const el = listRef.current?.querySelector('[data-active="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const runCommand = (cmd: PaletteCommand) => {
    const id = cmd.commandId ?? cmd.id;
    if (mode === 'command' && !id.startsWith('tool:')) {
      setRecents((prev) => {
        const next = [id, ...prev.filter((x) => x !== id)].slice(0, 12);
        try {
          localStorage.setItem('ergalics:palette-recents', JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
    }
    setOpen(false);
    cmd.run();
  };

  if (!open) return null;

  const grouped = GROUP_ORDER.map((g) => ({
    group: g,
    items: results.filter((c) => c.group === g),
  })).filter((g) => g.items.length > 0);

  const groupLabel = (g: CommandGroup): string =>
    g === 'tools'
      ? t('ux.palette.groups.tools')
      : g === 'modes'
        ? t('ux.palette.groups.modes')
        : g === 'actions'
          ? t('ux.palette.groups.actions')
          : g === 'panel'
            ? t('ux.palette.group.panel')
            : t('ux.palette.group.nav');

  return (
    <div
      className="palette-overlay"
      role="presentation"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="palette" role="dialog" aria-modal="false" aria-label={t('ux.palette.title')}>
        <div className="palette-input-row">
          <span className="palette-search-icon" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="M21 21l-4.35-4.35" />
            </svg>
          </span>
          <input
            ref={inputRef}
            className="palette-input"
            value={query}
            placeholder={`${t('keybind.palette_prefix_cmd')} >  ${t('keybind.palette_prefix_file')} @  ${t('keybind.palette_prefix_line')} :`}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={(e) => {
              setComposing(false);
              setQuery(e.currentTarget.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              // Arrow keys and Enter belong to the IME candidate window while
              // composing; hijacking them makes Chinese input unusable.
              if (e.nativeEvent.isComposing || e.key === 'Process') return;
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, results.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const cmd = results[active];
                if (cmd) runCommand(cmd);
              }
            }}
          />
          <kbd className="palette-kbd">{paletteChord.replace(/\+/g, ' ')}</kbd>
        </div>

        <div className="palette-results" ref={listRef}>
          {results.length === 0 && <div className="palette-empty">{t('ux.palette.empty')}</div>}
          {grouped.map((g) => (
            <div key={g.group} className="palette-group">
              <div className="palette-group-label">{groupLabel(g.group)}</div>
              {g.items.map((cmd) => {
                const index = results.indexOf(cmd);
                return (
                  <button
                    key={cmd.id}
                    type="button"
                    className={`palette-item${index === active ? ' is-active' : ''}`}
                    data-active={index === active}
                    onPointerMove={() => setActive(index)}
                    onClick={() => runCommand(cmd)}
                    onContextMenu={(e) => {
                      if (mode !== 'command') return;
                      e.preventDefault();
                      useKeybindingsStore.getState().requestCapture(cmd.commandId ?? cmd.id, cmd.label);
                      setOpen(false);
                    }}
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
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
