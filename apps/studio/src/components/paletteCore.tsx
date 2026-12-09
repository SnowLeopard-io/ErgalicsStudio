// ==========================================================================
// Ergalics Studio — command-center engine (shared by the top-bar command
// center dropdown and any future palette surface).
//
// Owns everything non-visual about the palette: command list construction,
// prefix syntax (> commands, @ files, : line), subsequence fuzzy scoring,
// recents and keybinding action registration. Rendering stays in the
// components so the same command set can surface anchored under the top-bar
// trigger.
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
import { openProjectFile } from '@/core/workspace/open-file';
import type { WorkbenchMode } from '@/types/editor';

export type CommandGroup = 'tools' | 'modes' | 'actions' | 'panel' | 'nav';

export interface PaletteCommand {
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

/** Raw VFS path behind the active canvas tab. Editor tabs use 'editor:path'
 *  and file previews use 'file:path'; anything else (tools, settings) is not
 *  a file and yields ''. Split panes must never receive a tab KEY — only a
 *  real path, or the VFS read fails and the pane renders blank. */
function activeFilePath(activeTab: string | null): string {
  if (!activeTab) return '';
  if (activeTab.startsWith('editor:')) return activeTab.slice('editor:'.length);
  if (activeTab.startsWith('file:')) return activeTab.slice('file:'.length);
  return '';
}

const GROUP_ORDER: CommandGroup[] = ['tools', 'modes', 'actions', 'panel', 'nav'];

/** Subsequence fuzzy match: every query char appears in order. Returns a
 *  score (lower = better) or null when the query is not a subsequence.
 *  The score may be negative (prefix/word-start bonuses), so callers must
 *  test against null rather than a >= 0 threshold. */
export function fuzzyScore(query: string, target: string): number | null {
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

/** Everything the command center needs to render and interact. */
export function usePaletteEngine() {
  const t = useT();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const open = useCommandPaletteStore((s) => s.open);
  const setOpen = useCommandPaletteStore((s) => s.setOpen);
  const editorFiles = useAppStore((s) => s.editorFiles);
  const activeTab = useAppStore((s) => s.activeTab);
  const paletteChord = useKeybindingsStore((s) => s.bindings.palette ?? 'Ctrl+K');
  // Query / composition / highlight live in the store: while the dropdown is
  // open the top-bar trigger itself becomes the query input, so the trigger
  // and the results panel share one state source.
  const query = useCommandPaletteStore((s) => s.query);
  const setQuery = useCommandPaletteStore((s) => s.setQuery);
  const composing = useCommandPaletteStore((s) => s.composing);
  const setComposing = useCommandPaletteStore((s) => s.setComposing);
  const active = useCommandPaletteStore((s) => s.active);
  const setActive = useCommandPaletteStore((s) => s.setActive);
  const [recents, setRecents] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('ergalics:palette-recents') ?? '[]') as string[];
    } catch {
      return [];
    }
  });
  const listRef = useRef<HTMLDivElement>(null);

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
          app.setSplitLayout({ enabled: true, direction: 'horizontal', paths: [activeFilePath(app.activeTab), app.splitLayout.paths[1] ?? ''] });
        },
      },
      {
        id: 'split-down',
        group: 'panel',
        label: t('split.down'),
        run: () => {
          const app = useAppStore.getState();
          app.setSplitLayout({ enabled: true, direction: 'vertical', paths: [activeFilePath(app.activeTab), app.splitLayout.paths[1] ?? ''] });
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

  return {
    open,
    setOpen,
    query,
    setQuery,
    composing,
    setComposing,
    active,
    setActive,
    results,
    grouped,
    groupLabel,
    runCommand,
    mode,
    listRef,
    paletteChord,
  };
}
