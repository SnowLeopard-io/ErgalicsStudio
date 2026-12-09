import { describe, expect, it } from 'vitest';
import {
  chordConflicts,
  chordFromEvent,
  DEFAULT_KEYBINDINGS,
  eventMatchesChord,
  parseKeybindings,
} from '@/core/keybindings';

const event = (key: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }> = {}) => ({
  key,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

describe('keybindings', () => {
  it('normalizes chords and rejects modifier-only events', () => {
    expect(chordFromEvent(event('k', { ctrlKey: true }))).toBe('Ctrl+K');
    expect(chordFromEvent(event(' ', { ctrlKey: true }))).toBe('Ctrl+Space');
    expect(chordFromEvent(event('Control', { ctrlKey: true }))).toBeNull();
  });

  it('matches events against a chord with case-insensitive keys', () => {
    expect(eventMatchesChord(event('k', { ctrlKey: true }), DEFAULT_KEYBINDINGS.palette!)).toBe(true);
    expect(eventMatchesChord(event('k'), DEFAULT_KEYBINDINGS.palette!)).toBe(false);
  });

  it('detects conflicts and excludes the rebound command', () => {
    expect(chordConflicts(DEFAULT_KEYBINDINGS, 'Ctrl+K')).toEqual(['palette']);
    expect(chordConflicts(DEFAULT_KEYBINDINGS, 'Ctrl+K', 'palette')).toEqual([]);
    expect(chordConflicts(DEFAULT_KEYBINDINGS, 'F9')).toEqual([]);
  });

  it('sanitizes imported JSON', () => {
    expect(parseKeybindings({ save: 'Ctrl+S', bad: 3, empty: '  ' })).toEqual({ save: 'Ctrl+S' });
    expect(parseKeybindings(null)).toEqual({});
  });
});
