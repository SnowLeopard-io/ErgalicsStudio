// ==========================================================================
// Ergalics Studio — diff text utilities (pure)
//
// The Git adapter returns hunks (not full texts) to keep large repositories
// cheap. These helpers reconstruct editor-ready old/new text, map gutter
// markers to line numbers and materialize one hunk into either side of a
// diff — the basis for stage-hunk / revert-hunk actions.
// ==========================================================================

import type { DiffHunk, DiffResult, DiffLine } from '@/core/git/types';

export interface DiffTexts {
  oldText: string;
  newText: string;
}

/** Persisted configuration of an open diff tab. */
export interface DiffViewOptions {
  staged?: boolean;
  commitA?: string;
  commitB?: string;
}

/** Fill unchanged gaps between hunks with placeholder lines so line numbers
 *  in the reconstruction agree with the numbers reported by the adapter. */
function materializeSide(
  hunks: DiffHunk[],
  side: 'old' | 'new',
  totalLines: number,
): string {
  const startKey = side === 'old' ? 'oldStart' : 'newStart';
  const linesKey = side === 'old' ? 'oldLines' : 'newLines';
  const keep = (line: DiffLine) =>
    line.type === 'context' || (side === 'new' ? line.type === 'add' : line.type === 'del');
  const parts: string[] = [];
  let cursor = 1;
  for (const hunk of hunks) {
    const start = hunk[startKey];
    for (; cursor < start && cursor <= totalLines; cursor += 1) parts.push('');
    for (const line of hunk.lines) if (keep(line)) parts.push(line.content);
    cursor = start + hunk[linesKey];
  }
  for (; cursor <= totalLines; cursor += 1) parts.push('');
  return parts.join('\n');
}

/** Reconstruct both sides of a DiffResult for Monaco's diff editor. */
export function diffToTexts(diff: DiffResult): DiffTexts {
  const oldLines = Math.max(
    0,
    ...diff.hunks.map((h) => h.oldStart + h.oldLines - 1),
  );
  const newLines = Math.max(
    0,
    ...diff.hunks.map((h) => h.newStart + h.newLines - 1),
  );
  const oldText =
    oldLines === 0 ? '' : materializeSide(diff.hunks, 'old', oldLines);
  const newText =
    newLines === 0 ? '' : materializeSide(diff.hunks, 'new', newLines);
  return {
    oldText: oldText + (diff.hunks.some((h) => h.lines.some((l) => l.type === 'del' && l.content === '')) && !oldText.endsWith('\n') ? '\n' : ''),
    newText: newText + (diff.hunks.some((h) => h.lines.some((l) => l.type === 'add' && l.content === '')) && !newText.endsWith('\n') ? '\n' : ''),
  };
}

/** One gutter marker per changed line, keyed by the line on the requested side. */
export type ChangeKind = 'add' | 'mod' | 'del';

export interface GutterMarker {
  line: number;
  kind: ChangeKind;
}

export function diffGutterMarkers(hunks: DiffHunk[], side: 'old' | 'new'): GutterMarker[] {
  const markers: GutterMarker[] = [];
  for (const hunk of hunks) {
    const hasAdd = hunk.lines.some((l) => l.type === 'add');
    const hasDel = hunk.lines.some((l) => l.type === 'del');
    const replacement = hasAdd && hasDel;
    for (const line of hunk.lines) {
      if (side === 'new') {
        if (line.type === 'add') {
          markers.push({
            line: line.newLineNumber ?? hunk.newStart,
            kind: replacement ? 'mod' : 'add',
          });
        } else if (line.type === 'del' && !replacement) {
          markers.push({ line: line.newLineNumber ?? hunk.newStart, kind: 'del' });
        }
      } else if (line.type === 'del') {
        markers.push({
          line: line.oldLineNumber ?? hunk.oldStart,
          kind: replacement ? 'mod' : 'del',
        });
      } else if (line.type === 'add' && !replacement) {
        markers.push({ line: line.oldLineNumber ?? hunk.oldStart, kind: 'add' });
      }
    }
  }
  return markers.sort((a, b) => a.line - b.line);
}

/** Hunk containing `line` on the requested side, if any. */
export function hunkAtLine(
  hunks: DiffHunk[],
  line: number,
  side: 'old' | 'new',
): DiffHunk | undefined {
  return hunks.find((hunk) => {
    const start = side === 'old' ? hunk.oldStart : hunk.newStart;
    const count = side === 'old' ? hunk.oldLines : hunk.newLines;
    return line >= start && line < start + Math.max(count, 1);
  });
}

/** Next / previous changed line after `line` (wraps around). */
export function navigateChange(
  markers: GutterMarker[],
  line: number,
  direction: 1 | -1,
): number | undefined {
  if (markers.length === 0) return undefined;
  const lines = [...new Set(markers.map((m) => m.line))].sort((a, b) => a - b);
  if (direction === 1) return lines.find((l) => l > line) ?? lines[0];
  return [...lines].reverse().find((l) => l < line) ?? lines[lines.length - 1];
}

/**
 * Materialize one hunk into `baseText` for the requested side.
 * `old` yields the HEAD version of the hunk (used for revert / stage),
 * `new` yields the worktree version.
 */
export function materializeHunk(
  baseText: string,
  hunk: DiffHunk,
  target: 'old' | 'new',
): string {
  const lines = baseText.split('\n');
  const start = target === 'old' ? hunk.oldStart : hunk.newStart;
  const count = target === 'old' ? hunk.oldLines : hunk.newLines;
  const head = lines.slice(0, start - 1);
  const body: string[] = [];
  for (const line of hunk.lines) {
    if (line.type === 'context') body.push(line.content);
    else if (target === 'new' && line.type === 'add') body.push(line.content);
    else if (target === 'old' && line.type === 'del') body.push(line.content);
  }
  return [...head, ...body, ...lines.slice(start - 1 + count)].join('\n');
}
