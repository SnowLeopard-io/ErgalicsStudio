// ==========================================================================
// FR-18 — Accessibility self-test (static scan, pure Node, no DOM env).
//
// This suite scans Studio's JSX call sites with heuristics instead of rendering:
//   1. Native controls and their @ergalics/ui counterparts must carry
//      an accessible name: aria-label / aria-labelledby / title, visible
//      text, or an i18n label ({t('…')}), or an id paired with a <label>
//      htmlFor in the same file.
//   2. Raw <svg> outside the icon library must follow the icons.tsx
//      convention: aria-hidden (decorative) or role="img" + label.
//   3. `outline: none` in stylesheets must have a replacement focus style
//      (box-shadow / border / outline) in the same rule, or rely on the
//      global :focus-visible ring in global.css.
//
// Threshold: WCAG 2.1 AA self-test pass rate ≥ 95% (REQUIREMENTS.md FR-18).
// The pass rate is reported on failure so CI logs show the real number.
// ==========================================================================

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');

function walk(dir: string, pattern: RegExp): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full, pattern));
    else if (pattern.test(name)) out.push(full);
  }
  return out;
}

/**
 * Extract every `<tagName ...>` opening tag (with its JSX children body) from
 * source text. Ignore comments and quoted text inside JSX expressions so
 * `>` or an apostrophe in a handler comment cannot swallow a control.
 */
function extractElements(src: string, tagName: string): { tag: string; body: string; index: number }[] {
  const results: { tag: string; body: string; index: number }[] = [];
  const re = new RegExp(`<${tagName}(?=[\\s/>])`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let i = m.index;
    let depth = 0;
    let quote = '';
    let end = -1;
    for (; i < src.length; i++) {
      const c = src[i];
      if (quote) {
        if (c === '\\') i++;
        else if (c === quote) quote = '';
        continue;
      }
      if (depth > 0 && c === '/' && src[i + 1] === '/') {
        const nextLine = src.indexOf('\n', i + 2);
        if (nextLine < 0) break;
        i = nextLine;
        continue;
      }
      if (depth > 0 && c === '/' && src[i + 1] === '*') {
        const close = src.indexOf('*/', i + 2);
        if (close < 0) break;
        i = close + 1;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
      if (c === '{' || c === '(' || c === '[') depth++;
      else if (c === '}' || c === ')' || c === ']') depth--;
      else if (c === '>' && depth === 0) { end = i; break; }
    }
    if (end < 0) continue;
    const tag = src.slice(m.index, end + 1);
    let body = '';
    if (!tag.endsWith('/>')) {
      // Matching close tag; same-name nesting (button-in-button) does not
      // occur in this codebase, so a plain indexOf is sufficient.
      const closeIdx = src.indexOf(`</${tagName}>`, end + 1);
      if (closeIdx >= 0) body = src.slice(end + 1, closeIdx);
    }
    results.push({ tag, body, index: m.index });
    re.lastIndex = end + 1;
  }
  return results;
}

/**
 * Drop tag-shaped spans from source text with a single forward scan.
 *
 * Deliberately not a regex replace: stitching removed text back together can
 * resurrect markup (`<scr<script>ipt>` → `<script>`), which CodeQL reports as
 * js/incomplete-multi-character-sanitization. Scanning once and never
 * re-interpreting what was skipped avoids that class entirely. This is a
 * label heuristic over trusted, in-repo JSX — not an HTML sanitizer.
 */
function stripTagLike(s: string): string {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) {
      out += s.slice(i);
      break;
    }
    // Only `<` followed by a name, `/`, `!` or `>` starts a tag; anything else
    // (e.g. a comparison in prose) is literal text.
    if (!/[A-Za-z/!>]/.test(s[lt + 1] ?? '')) {
      out += s.slice(i, lt + 1);
      i = lt + 1;
      continue;
    }
    out += s.slice(i, lt);
    let j = lt + 1;
    let quote = '';
    for (; j < s.length; j++) {
      const c = s[j] as string;
      if (quote) {
        if (c === '\\') j++;
        else if (c === quote) quote = '';
        continue;
      }
      if (c === '"' || c === "'" || c === '`') {
        quote = c;
        continue;
      }
      if (c === '>') break;
    }
    i = j + 1; // skip the whole tag; unmatched `<` drops the remainder
  }
  return out;
}

/** Strip JSX expressions and nested elements; leftover text = visible label. */
function visibleText(body: string): string {
  let s = body;
  // Remove balanced {...} expressions (one nesting level is enough for JSX).
  for (let pass = 0; pass < 3; pass++) {
    s = s.replace(/\{[^{}]*\}/g, '');
  }
  s = stripTagLike(s);
  return s.replace(/&nbsp;/g, ' ').trim();
}

/**
 * Children that render text via an i18n/formatting call or a lowercase
 * variable (`{t('x')}`, `{def.mode === … ? t(…) : t(…)}`, `{exportLabel(f)}`,
 * `{count}`). Capitalised JSX components are stripped as tags, so anything
 * left inside braces is treated as a text-producing expression.
 */
function rendersTextExpression(body: string): boolean {
  // Properties on an icon (for example size={iconSize}) aren't button text.
  for (const m of stripTagLike(body).matchAll(/\{([^{}]+)\}/g)) {
    const expr = (m[1] ?? '').trim();
    if (!expr) continue;
    if (/^</.test(expr)) continue; // pure element render
    if (/^(true|false|null|undefined|\d+)$/.test(expr)) continue;
    if (/^[A-Z]/.test(expr) && !/[.(]/.test(expr)) continue; // <Component/> without call
    return true;
  }
  return false;
}

// Check each use of a control in Studio. A shared implementation forwarding
// {...props} can't establish whether its callers supply an accessible name.
const CONTROL_KINDS = {
  a: 'a',
  button: 'button', Button: 'button', IconButton: 'button',
  input: 'input', Input: 'input', Checkbox: 'input', Radio: 'input', Slider: 'input',
  textarea: 'textarea', Textarea: 'textarea',
  select: 'select', Select: 'select',
  NumField: 'number',
} as const;
type ControlKind = (typeof CONTROL_KINDS)[keyof typeof CONTROL_KINDS];
const CONTROL_START = new RegExp(`<(?:${Object.keys(CONTROL_KINDS).join('|')})(?=[\\s/>])`);

/**
 * Row pattern used across the app (`field`, `settings-row`, `analysis-row`):
 * a `<label>` sibling or wrapper precedes the control inside the same
 * container. Textual approximation: `<label` appears shortly before the
 * element and no container boundary intervenes.
 */
function hasLabelSiblingBefore(src: string, elementIndex: number): boolean {
  const window = src.slice(Math.max(0, elementIndex - 260), elementIndex);
  // Any other interactive control in between breaks the pairing.
  const lastLabel = window.lastIndexOf('<label');
  if (lastLabel < 0) return false;
  return !CONTROL_START.test(window.slice(lastLabel));
}

function hasAccessibleName(
  tag: string,
  body: string,
  src: string,
  elementIndex: number,
  kind: ControlKind,
): boolean {
  if (/\s(?:aria-label|aria-labelledby|title)\s*=/.test(tag)) return true;
  // Studio's NumField forwards ariaLabel. The local industrial calculator
  // component with the same name wraps its input in a visible label.
  if (kind === 'number' && /\s(?:ariaLabel|label)\s*=/.test(tag)) return true;
  // Hidden file-input triggers (display:none, clicked programmatically from a
  // labelled <button>): the visible button carries the accessible name, so the
  // input itself is exempt by the standard upload-button pattern.
  if (kind === 'input' && /type="file"/.test(tag) && /display:\s*'none'/.test(tag)) return true;
  if (hasLabelSiblingBefore(src, elementIndex)) return true;
  const idMatch = tag.match(/\bid\s*=\s*(?:"([^"]+)"|\{["'`]([^"'`]+)["'`]\})/);
  if (idMatch && src.includes(`htmlFor="${idMatch[1] ?? idMatch[2]}"`)) return true;
  if (kind === 'select' && /<option/.test(body)) return true; // option text labels
  if ((kind === 'input' || kind === 'textarea') && /\splaceholder\s*=/.test(tag)) return true;
  if (visibleText(body).length > 0) return true;
  return rendersTextExpression(body);
}

function scanInteractive(src: string) {
  return Object.entries(CONTROL_KINDS).flatMap(([name, kind]) =>
    extractElements(src, name).map(({ tag, body, index }) => ({
      name, tag, index, named: hasAccessibleName(tag, body, src, index, kind),
    })),
  );
}

// ---------------------------------------------------------------------------
// Whitelist: known exceptions with reasons (keep short and justified).
// ---------------------------------------------------------------------------
const WHITELIST: { file: string; reason: string }[] = [
  {
    // Monaco / Blockly / third-party mount points: a11y is provided by the
    // embedded editor library, not by our JSX.
    file: 'components/editor/CodeEditor.tsx',
    reason: 'Monaco editor container divs; accessibility handled by Monaco',
  },
];

const TSX_FILES = [
  ...walk(join(ROOT, 'apps', 'studio', 'src', 'components'), /\.tsx$/),
  ...walk(join(ROOT, 'apps', 'studio', 'src', 'pages'), /\.tsx$/),
];

const STUDIO_STYLES = join(ROOT, 'apps', 'studio', 'src', 'styles');
const UI_STYLES = join(ROOT, 'packages', 'ui', 'src');
const CSS_FILES = [
  ...walk(STUDIO_STYLES, /\.css$/),
  ...walk(UI_STYLES, /\.css$/),
];

function whitelisted(relPath: string): boolean {
  return WHITELIST.some((w) => relPath.includes(w.file));
}

describe('FR-18 a11y static scan', () => {
  it('scans a meaningful corpus of component/page files', () => {
    expect(TSX_FILES.length).toBeGreaterThan(20);
  });

  it.each([
    'a', 'button', 'input', 'textarea', 'select',
    'Button', 'IconButton', 'Input', 'Textarea', 'Select', 'Checkbox', 'Radio', 'Slider', 'NumField',
  ])('checks named and unnamed <%s> call sites', (tag) => {
    const prop = tag === 'NumField' ? 'ariaLabel' : 'aria-label';
    const controls = scanInteractive(`<${tag} ${prop}={t('label')} /><${tag} />`);
    expect(controls.map((c) => c.named)).toEqual([true, false]);
  });

  it('keeps labels local across native controls, wrappers and icon-only buttons', () => {
    const controls = scanInteractive(`
      <label>First <Input /></label><input />
      <label>Second <input /></label><Textarea />
      <Button onClick={() => run()}>{t('run')}</Button>
      <IconButton><CloseIcon size={iconSize} /></IconButton>
      <Select><option value="a">A</option></Select>
    `).sort((a, b) => a.index - b.index);
    expect(controls.map((c) => c.named)).toEqual([true, false, true, false, true, false, true]);
  });

  it('still scans JSX with comments inside handlers', () => {
    const controls = scanInteractive(`
      <Button onClick={(e) => {
        // Avoid the parent's handler.
        e.stopPropagation();
      }} />
      <Input onChange={() => { /* Leave the field's draft alone. */ }} />
    `);
    expect(controls.map((c) => c.named)).toEqual([false, false]);
  });

  it('interactive elements carry accessible names (≥95% pass rate)', () => {
    let checked = 0;
    let passed = 0;
    const failures: string[] = [];

    for (const file of TSX_FILES) {
      const src = readFileSync(file, 'utf8');
      const rel = relative(ROOT, file).replaceAll('\\', '/');
      if (whitelisted(rel)) continue;

      for (const { name, tag, index, named } of scanInteractive(src)) {
        checked++;
        if (named) {
          passed++;
        } else {
          const line = src.slice(0, index).split('\n').length;
          failures.push(`${rel}:${line} <${name}> ${tag.slice(0, 90).replace(/\s+/g, ' ')}`);
        }
      }
    }

    const rate = checked > 0 ? passed / checked : 1;
     
    console.log(`[a11y] interactive elements: ${passed}/${checked} passed (${(rate * 100).toFixed(1)}%)`);
    if (rate < 0.95) {
       
      console.log('[a11y] failures:\n' + failures.slice(0, 40).join('\n'));
    }
    expect(failures.slice(0, 40)).toEqual([]);
    expect(rate).toBeGreaterThanOrEqual(0.95);
  });

  it('raw <svg> outside icons.tsx follows the aria-hidden convention', () => {
    const failures: string[] = [];
    for (const file of TSX_FILES) {
      const rel = relative(ROOT, file).replaceAll('\\', '/');
      if (rel.endsWith('components/icons.tsx') || whitelisted(rel)) continue;
      const src = readFileSync(file, 'utf8');
      for (const el of extractElements(src, 'svg')) {
        const ok =
          /aria-hidden\s*=/.test(el.tag) ||
          (/role="img"/.test(el.tag) && /aria-label/.test(el.tag)) ||
          /\{\.\.\./.test(el.tag); // spreads props from the Svg() wrapper convention
        if (!ok) {
          const line = src.slice(0, el.index).split('\n').length;
          failures.push(`${rel}:${line} ${el.tag.slice(0, 80).replace(/\s+/g, ' ')}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('outline:none always has a replacement focus style', () => {
    const globalStyles = readFileSync(join(STUDIO_STYLES, 'global.css'), 'utf8');
    const tokens = readFileSync(join(UI_STYLES, 'tokens.css'), 'utf8');
    expect(tokens).toMatch(/--focus-ring\s*:\s*[^;]+var\(--color-accent\)/);
    const globalFocusFallback = /^:focus-visible\s*\{[^}]*box-shadow\s*:\s*var\(--focus-ring\)/m.test(globalStyles);
    const failures: string[] = [];
    for (const file of CSS_FILES) {
      const rel = relative(ROOT, file).replaceAll('\\', '/');
      const src = readFileSync(file, 'utf8');
      // Iterate rule blocks: `selector { decls }`.
      const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
      let m: RegExpExecArray | null;
      while ((m = ruleRe.exec(src))) {
        const selector = m[1] ?? '';
        const decls = m[2] ?? '';
        if (!/outline\s*:\s*(none|0)\b/.test(decls)) continue;
        const hasReplacement =
          /box-shadow\s*:/.test(decls) ||
          /border(-color|-width|-style)?\s*:/.test(decls) ||
          /outline\s*:(?!\s*(?:none|0)\b)/.test(decls);
        if (!hasReplacement && !globalFocusFallback) {
          failures.push(`${rel} rule "${selector.trim().slice(0, 60)}" removes outline without replacement`);
        }
      }
    }
    // With the global :focus-visible ring present, per-rule removals are safe;
    // still assert the fallback exists so the exemption cannot silently rot.
    expect(globalFocusFallback, 'global.css must define a :focus-visible box-shadow ring').toBe(true);
    expect(failures).toEqual([]);
  });
});
