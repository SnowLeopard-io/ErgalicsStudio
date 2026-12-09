// ==========================================================================
// Ergalics Studio — workspace search & replace (pure, injectable filesystem)
//
// Replacement is deliberately split into a PLAN and an APPLY phase:
//   * planReplace  — scans the given files, computes the exact replacement
//     text per match and reports dirty-editor conflicts before anything is
//     written. The UI shows this plan as a preview ("Replace all (N)").
//   * applyReplace — writes every planned file, returning one undo snapshot
//     that restores ALL files in a single call.
//
// Regex replacement follows JS `String.replace` semantics, so `$1` capture
// groups and `$$`/`$&` work as expected. `preserveCase` mirrors the case of
// the matched literal onto the replacement (VS Code's "AB"/"Ab"/"ab" rule).
//
// Kept free of React/store imports so it can be unit-tested with a fake Vfs.
// ==========================================================================

import { buildSearchRegex } from './workspaceSearch';
import type { SearchOptions } from './workspaceSearch';

export interface ReplaceOptions extends SearchOptions {
  /** `$1` capture groups are supported in regex mode (and literal mode via
   *  the whole matched text as `$&`). */
  preserveCase?: boolean;
}

export interface Replacement {
  /** 1-based match position in the original text. */
  start: number;
  end: number;
  before: string;
  after: string;
}

export interface FileReplacePlan {
  path: string;
  original: string;
  replacement: string;
  count: number;
}

export interface ReplacePlan {
  files: FileReplacePlan[];
  total: number;
  /** Paths whose query matches but which have an unsaved editor buffer. */
  conflicts: string[];
  invalidRegex: boolean;
}

export interface ReplaceResult {
  written: string[];
  /** Pass this to `undoReplace` to restore every file in one step. */
  undo: ReplaceSnapshot;
}

export interface ReplaceSnapshot {
  entries: Array<{ path: string; content: string }>;
}

/** Mirror the case of `sample` onto `text` (VS Code preserve-case rule). */
function matchCase(sample: string, text: string): string {
  if (!sample) return text;
  const isUpper = (c: string) => c === c.toUpperCase() && c !== c.toLowerCase();
  const isLower = (c: string) => c === c.toLowerCase() && c !== c.toUpperCase();
  const upperCount = [...sample].filter(isUpper).length;
  const lowerCount = [...sample].filter(isLower).length;
  // All-caps source ("ABC") → all-caps replacement; title-case ("Ab") →
  // title-case; otherwise ("ab" / mixed) → lower-case replacement.
  if (upperCount > 0 && lowerCount === 0) return text.toUpperCase();
  if (isUpper(sample[0]!) && lowerCount > 0 && !isUpper(sample[1] ?? '')) {
    return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
  }
  return text.toLowerCase();
}

/**
 * Expand `$1`/`$&` references in `template` using the regex match. When
 * `replacement` is a plain literal (regex mode off), `$` is escaped so the
 * user's text is inserted verbatim.
 */
export function expandReplacement(
  match: RegExpExecArray,
  replacement: string,
  options: ReplaceOptions = {},
): string {
  // Literal mode: the replacement text is inserted verbatim, so `$` must NOT
  // be interpreted as a capture reference.
  const effective = options.regex
    ? replacement.replace(/\$(\$|&|`|'|\d{1,2})/g, (_token, key: string) => {
        if (key === '$') return '$';
        if (key === '&') return match[0];
        if (key === '`') return match.input.slice(0, match.index);
        if (key === "'") return match.input.slice(match.index + match[0].length);
        return match[Number(key)] ?? '';
      })
    : replacement;
  return options.preserveCase ? matchCase(match[0], effective) : effective;
}

/** Compute every replacement for one file's text. */
export function planTextReplace(
  text: string,
  query: string,
  replacement: string,
  options: ReplaceOptions = {},
): { text: string; replacements: Replacement[] } {
  if (!query) return { text, replacements: [] };
  const re = buildSearchRegex(query, options);
  if (!re) return { text, replacements: [] };
  const replacements: Replacement[] = [];
  let out = '';
  let cursor = 0;
  re.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const start = match.index;
    out += text.slice(cursor, start);
    const after = expandReplacement(match, replacement, options);
    out += after;
    replacements.push({ start, end: start + match[0].length, before: match[0], after });
    cursor = start + match[0].length;
    if (match[0].length === 0) {
      re.lastIndex += 1;
      if (re.lastIndex > text.length) break;
    }
  }
  out += text.slice(cursor);
  return { text: out, replacements };
}

/** Replace only the nth (0-based) match in one file's text. */
export function replaceNthInText(
  text: string,
  query: string,
  replacement: string,
  nth: number,
  options: ReplaceOptions = {},
): { text: string; replaced: boolean } {
  const planned = planTextReplace(text, query, replacement, options);
  if (!planned.replacements[nth]) return { text, replaced: false };
  // `planTextReplace` produces the full text; rebuild using only the target
  // replacement by splicing the remaining matches back.
  let out = '';
  let cursor = 0;
  for (let i = 0; i < planned.replacements.length; i += 1) {
    const rep = planned.replacements[i]!;
    out += text.slice(cursor, rep.start);
    out += i === nth ? rep.after : rep.before;
    cursor = rep.end;
  }
  out += text.slice(cursor);
  return { text: out, replaced: true };
}

/**
 * Build a replace plan over the supplied file texts. `dirtyPaths` are
 * flagged as conflicts: writing them would clobber unsaved editor buffers.
 */
export function planReplace(
  files: Record<string, string>,
  query: string,
  replacement: string,
  options: ReplaceOptions = {},
  dirtyPaths: ReadonlySet<string> = new Set(),
): ReplacePlan {
  if (!query) return { files: [], total: 0, conflicts: [], invalidRegex: false };
  const probe = buildSearchRegex(query, options);
  if (!probe) return { files: [], total: 0, conflicts: [], invalidRegex: true };
  const plans: FileReplacePlan[] = [];
  const conflicts: string[] = [];
  let total = 0;
  for (const [path, text] of Object.entries(files)) {
    const planned = planTextReplace(text, query, replacement, options);
    if (planned.replacements.length === 0) continue;
    total += planned.replacements.length;
    if (dirtyPaths.has(path)) conflicts.push(path);
    plans.push({
      path,
      original: text,
      replacement: planned.text,
      count: planned.replacements.length,
    });
  }
  return { files: plans, total, conflicts, invalidRegex: false };
}

/** Apply a plan through an injected writer, returning a single undo snapshot. */
export async function applyReplace(
  plan: ReplacePlan,
  write: (path: string, text: string) => Promise<void>,
): Promise<ReplaceResult> {
  if (plan.invalidRegex || plan.conflicts.length > 0) {
    throw new Error('cannot apply a replace plan with invalid regex or dirty-buffer conflicts');
  }
  const written: string[] = [];
  const snapshot: ReplaceSnapshot = { entries: [] };
  for (const file of plan.files) {
    await write(file.path, file.replacement);
    written.push(file.path);
    snapshot.entries.push({ path: file.path, content: file.original });
  }
  return { written, undo: snapshot };
}

/** Restore every file in a snapshot (one undo step for the whole batch). */
export async function undoReplace(
  snapshot: ReplaceSnapshot,
  write: (path: string, text: string) => Promise<void>,
): Promise<string[]> {
  const restored: string[] = [];
  for (const entry of snapshot.entries) {
    await write(entry.path, entry.content);
    restored.push(entry.path);
  }
  return restored;
}
