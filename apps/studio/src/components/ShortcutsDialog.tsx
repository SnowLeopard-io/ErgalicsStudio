// ==========================================================================
// Ergalics Studio — keyboard shortcuts help (? / Ctrl+/, command palette)
//
// Central, always-fresh list of every shortcut the app binds. The rows are
// declared once in this file so the help can never drift from the bindings
// (add a new key → add its row here). Triggers mirror CommandPalette's
// overlay handling: `?` is ignored while typing in a field so it stays
// harmless inside inputs.
// ==========================================================================

import { useEffect, useState } from 'react';
import { useT } from '@/i18n';
import { Modal } from './Modal';
import { useShortcutsStore } from '@/stores/shortcutsStore';
import { useCommandPaletteStore } from '@/stores/commandPaletteStore';
import { useKeybindingsStore } from '@/stores/keybindingsStore';

interface ShortcutRow {
  keys: string[];
  labelKey: string;
  /** Binding id read from the persisted keybinding map (R4.1). */
  commandId?: string;
  /** Optional i18n key overriding a literal key cap (for gesture words like
   *  "wheel" that must follow the UI locale). */
  keysKey?: string;
}

interface ShortcutGroup {
  groupKey: string;
  rows: ShortcutRow[];
}

const GROUPS: ShortcutGroup[] = [
  {
    groupKey: 'ux.shortcuts.group.global',
    rows: [
      { keys: ['Ctrl', 'S'], labelKey: 'ux.shortcuts.save', commandId: 'save' },
      { keys: ['Ctrl', 'K'], labelKey: 'ux.shortcuts.palette', commandId: 'palette' },
      { keys: ['?'], labelKey: 'ux.shortcuts.help' },
      { keys: ['Esc'], labelKey: 'ux.shortcuts.esc' },
    ],
  },
  {
    groupKey: 'ux.shortcuts.group.workbench',
    rows: [
      { keys: ['wheel'], keysKey: 'ux.shortcuts.key_wheel', labelKey: 'ux.shortcuts.zoom' },
      { keys: ['dblclick'], keysKey: 'ux.shortcuts.key_dclick', labelKey: 'ux.shortcuts.reset_view' },
      { keys: ['Ctrl', 'Enter'], labelKey: 'ux.shortcuts.run_sql' },
    ],
  },
  {
    groupKey: 'ux.shortcuts.group.palette',
    rows: [
      { keys: ['↑', '↓'], labelKey: 'ux.shortcuts.palette_nav' },
      { keys: ['Enter'], labelKey: 'ux.shortcuts.palette_go' },
      { keys: ['Esc'], labelKey: 'ux.shortcuts.palette_close' },
    ],
  },
  {
    groupKey: 'ux.shortcuts.group.block',
    rows: [{ keys: ['Delete', 'Backspace'], labelKey: 'ux.shortcuts.block_delete' }],
  },
];

/** True while the event target is a text-editing surface — `?` must not
 *  hijack typing inside inputs, textareas or contenteditable hosts. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
  return target.hasAttribute('contenteditable');
}

export function ShortcutsDialog() {
  const t = useT();
  const open = useShortcutsStore((s) => s.open);
  const setOpen = useShortcutsStore((s) => s.setOpen);
  const bindings = useKeybindingsStore((s) => s.bindings);
  const actions = useKeybindingsStore((s) => s.actions);
  const [editing, setEditing] = useState(false);

  // `?` (shift+/ in most layouts) opens from anywhere, except while typing.
  // Ctrl+/ is the no-ambiguity alias (no shift-dependent layout issues).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const binding = useKeybindingsStore.getState().bindings;
      const isHelpChord = binding.shortcuts === 'Ctrl+/';
      if (isHelpChord && (e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        // The palette overlay stacks above modals (2600 > 2000), so opening
        // the help from inside the palette would render it underneath —
        // close the palette first.
        useCommandPaletteStore.getState().setOpen(false);
        useShortcutsStore.getState().toggle();
        return;
      }
      if (binding.help === '?' && e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTyping(e.target)) {
        useShortcutsStore.getState().toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <Modal
      open={open}
      title={t('ux.shortcuts.title')}
      onClose={() => setOpen(false)}
      width={520}
    >
      <div className="shortcuts-list">
        {GROUPS.map((group) => (
          <section key={group.groupKey} className="shortcuts-group">
            <h3 className="shortcuts-group-label">{t(group.groupKey)}</h3>
            <ul className="shortcuts-rows">
              {group.rows.map((row) => {
                const keys = row.commandId && bindings[row.commandId]
                  ? bindings[row.commandId]!.split('+')
                  : row.keys;
                return (
                  <li key={row.labelKey} className="shortcuts-row">
                    <span className="shortcuts-desc">{t(row.labelKey)}</span>
                    <span className="shortcuts-keys">
                      {keys.map((k, i) => (
                        <span key={`${k}-${i}`}>
                          {i > 0 && <span className="shortcuts-plus">+</span>}
                          <kbd className="shortcuts-kbd">{row.keysKey ? t(row.keysKey) : k}</kbd>
                        </span>
                      ))}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        <div className="v27-keybind-tools">
          <button type="button" className="btn btn-sm" onClick={() => setEditing((v) => !v)}>
            {t('keybind.binding')}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              const json = useKeybindingsStore.getState().exportBindings();
              void navigator.clipboard?.writeText(json).catch(() => undefined);
            }}
          >
            {t('keybind.export')}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              const input = document.createElement('input');
              input.type = 'file';
              input.accept = 'application/json';
              input.onchange = () => {
                const file = input.files?.[0];
                if (!file) return;
                void file.text().then((text) => {
                  try {
                    useKeybindingsStore.getState().importBindings(JSON.parse(text));
                  } catch {
                    /* malformed JSON is ignored */
                  }
                });
              };
              input.click();
            }}
          >
            {t('keybind.import')}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => useKeybindingsStore.getState().resetBindings()}
          >
            {t('keybind.reset')}
          </button>
        </div>
        {editing && (
          <div className="v27-keybind-list">
            {Object.entries(actions).map(([id, action]) => (
              <div key={id} className="v27-keybind-row">
                <label>{action.label}</label>
                <span className="v27-keybind-keys">
                  {(bindings[id] ?? '').split('+').map((k) => (
                    <kbd key={k} className="v27-keybind-kbd">{k}</kbd>
                  ))}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => useKeybindingsStore.getState().requestCapture(id, action.label)}
                >
                  {t('keybind.binding')}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
