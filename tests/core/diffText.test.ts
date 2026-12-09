import { describe, expect, it } from 'vitest';
import type { DiffHunk, DiffResult } from '@/core/git/types';
import {
  diffGutterMarkers,
  diffToTexts,
  hunkAtLine,
  materializeHunk,
  navigateChange,
} from '@/core/workbench/diffText';

const hunks: DiffHunk[] = [
  {
    oldStart: 2,
    oldLines: 2,
    newStart: 2,
    newLines: 2,
    lines: [
      { type: 'context', content: 'b', oldLineNumber: 2, newLineNumber: 2 },
      { type: 'del', content: 'old', oldLineNumber: 3 },
      { type: 'add', content: 'new', newLineNumber: 3 },
    ],
  },
];

const diff: DiffResult = {
  filePath: 'a.py',
  isBinary: false,
  additions: 1,
  deletions: 1,
  hunks,
};

describe('diffToTexts', () => {
  it('reconstructs old and new side with aligned line numbers', () => {
    const { oldText, newText } = diffToTexts(diff);
    expect(oldText.split('\n')).toEqual(['', 'b', 'old']);
    expect(newText.split('\n')).toEqual(['', 'b', 'new']);
  });
});

describe('gutter helpers', () => {
  it('marks changed lines and marks replacements as modified', () => {
    expect(diffGutterMarkers(hunks, 'new')).toEqual([{ line: 3, kind: 'mod' }]);
  });

  it('finds the hunk at a changed line and navigates between changes', () => {
    expect(hunkAtLine(hunks, 3, 'new')).toBe(hunks[0]);
    expect(hunkAtLine(hunks, 9, 'new')).toBeUndefined();
    const markers = [
      { line: 2, kind: 'add' as const },
      { line: 7, kind: 'mod' as const },
    ];
    expect(navigateChange(markers, 2, 1)).toBe(7);
    expect(navigateChange(markers, 9, 1)).toBe(2);
    expect(navigateChange(markers, 9, -1)).toBe(7);
  });
});

describe('materializeHunk', () => {
  it('restores the old version of one hunk', () => {
    const worktree = 'a\nb\nnew\nd';
    expect(materializeHunk(worktree, hunks[0]!, 'old')).toBe('a\nb\nold\nd');
  });

  it('applies the new version of one hunk to the old text', () => {
    const head = 'a\nb\nold\nd';
    expect(materializeHunk(head, hunks[0]!, 'new')).toBe('a\nb\nnew\nd');
  });
});
