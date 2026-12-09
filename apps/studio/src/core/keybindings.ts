// ==========================================================================
// Ergalics Studio — keybinding chords (pure, R4.1)
// ==========================================================================

export const KEYBINDINGS_STORAGE_KEY = 'ergalics:keybindings';

export interface KeybindingMap {
  [commandId: string]: string;
}

/** Canonical default bindings, matching the shortcuts help dialog. */
export const DEFAULT_KEYBINDINGS: KeybindingMap = {
  save: 'Ctrl+S',
  palette: 'Ctrl+K',
  help: '?',
  shortcuts: 'Ctrl+/',
  terminal: 'Ctrl+`',
  run: 'Ctrl+Enter',
};

const MODIFIER_ORDER: Record<string, number> = { Ctrl: 0, Alt: 1, Shift: 2, Meta: 3 };

/** Normalize a browser KeyboardEvent into a display chord. Returns null for
 *  modifier-only presses, which must never be bound. */
export function chordFromEvent(event: {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}): string | null {
  const key = event.key;
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) return null;
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey && key.length > 1) parts.push('Shift');
  if (event.metaKey && !event.ctrlKey) parts.push('Meta');
  const display =
    key === ' ' ? 'Space'
    : key === '`' ? '`'
    : key.length === 1 ? key.toUpperCase()
    : key;
  parts.push(display);
  return parts.sort((a, b) => (MODIFIER_ORDER[a] ?? 9) - (MODIFIER_ORDER[b] ?? 9)).join('+');
}

/** Event → chord matching used by the global dispatcher. */
export function eventMatchesChord(
  event: { key: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean },
  chord: string,
): boolean {
  return chordFromEvent(event)?.toLowerCase() === chord.toLowerCase();
}

/** Commands that share a chord (case-insensitive). */
export function chordConflicts(bindings: KeybindingMap, chord: string, except?: string): string[] {
  const target = chord.toLowerCase();
  return Object.entries(bindings)
    .filter(([id, value]) => id !== except && value.toLowerCase() === target)
    .map(([id]) => id);
}

/** Validate imported maps: only string/string pairs are accepted. */
export function parseKeybindings(raw: unknown): KeybindingMap {
  if (typeof raw !== 'object' || raw === null) return {};
  const out: KeybindingMap = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string' && value.trim()) out[id] = value.trim();
  }
  return out;
}
