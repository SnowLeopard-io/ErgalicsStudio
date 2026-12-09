// ==========================================================================
// Ergalics Studio — lightweight workspace symbol index (R3.2)
//
// Regex-level parsing is deliberate: it is fast enough for a workbench, needs
// no WASM payload and always resolves to an exact definition line. Python, R
// and JavaScript cover the three languages the code editor can host.
// ==========================================================================

export type SymbolKind = 'function' | 'class' | 'variable';

export interface WorkspaceSymbol {
  name: string;
  kind: SymbolKind;
  path: string;
  line: number;
  column: number;
  signature: string;
  docstring: string;
}

export interface SymbolHit {
  symbol: WorkspaceSymbol;
  /** Short preview of the definition line used by peek/hover. */
  preview: string;
}

const PY_DEF = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?:->\s*([^:]+))?\s*:/;
const PY_CLASS = /^\s*class\s+([A-Za-z_]\w*)\s*(?:\(([^)]*)\))?\s*:/;
const R_DEF = /^\s*([A-Za-z_.][\w.]*)\s*<-\s*function\s*\(([^)]*)\)/;
const JS_DEF = /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/;
const JS_ARROW = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/;
const JS_CLASS = /^\s*(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/;

/** Extract the first docstring/comment line following a definition. */
function readDoc(lines: string[], index: number, language: string): string {
  for (let i = index + 1; i < Math.min(lines.length, index + 6); i += 1) {
    const raw = lines[i]?.trim() ?? '';
    if (language === 'python') {
      const m = raw.match(/^(?:'''|""")(.+)$/);
      if (m) return m[1]!.replace(/(?:'''|""")$/, '').trim();
      if (/^(?:'''|""")/.test(raw)) return '';
    }
    if (language === 'r' || language === 'python') {
      const hash = raw.match(/^#\s*(.+)$/);
      if (hash) return hash[1]!.trim();
    }
    if (language === 'javascript') {
      const star = raw.match(/^\/\*\*?\s*(.+?)\s*\*\/$/);
      if (star) return star[1]!.trim();
      const slashes = raw.match(/^\/\/\s*(.+)$/);
      if (slashes) return slashes[1]!.trim();
      if (/^\/\*/.test(raw)) return raw.replace(/^\/\*+\s*/, '').replace(/\*\/$/, '').trim();
    }
  }
  return '';
}

/** Parse definitions from one file's text. */
export function parseSymbols(
  path: string,
  text: string,
  language: 'python' | 'r' | 'javascript',
): WorkspaceSymbol[] {
  const lines = text.split(/\r?\n/);
  const out: WorkspaceSymbol[] = [];
  const push = (
    name: string,
    kind: SymbolKind,
    line: number,
    column: number,
    signature: string,
  ) => {
    out.push({
      name,
      kind,
      path,
      line,
      column,
      signature,
      docstring: readDoc(lines, line - 1, language),
    });
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const py = line.match(PY_DEF);
    if (py) {
      push(py[1]!, 'function', i + 1, line.indexOf(py[1]!) + 1, `${py[1]}(${py[2]})${py[3] ? ` -> ${py[3]}` : ''}`);
      continue;
    }
    const pyClass = line.match(PY_CLASS);
    if (pyClass) {
      push(pyClass[1]!, 'class', i + 1, line.indexOf(pyClass[1]!) + 1, `class ${pyClass[1]}`);
      continue;
    }
    const r = line.match(R_DEF);
    if (r) {
      push(r[1]!, 'function', i + 1, line.indexOf(r[1]!) + 1, `${r[1]} <- function(${r[2]})`);
      continue;
    }
    const js = line.match(JS_DEF);
    if (js) {
      push(js[1]!, 'function', i + 1, line.indexOf(js[1]!) + 1, `${js[1]}(${js[2]})`);
      continue;
    }
    const arrow = line.match(JS_ARROW);
    if (arrow) {
      push(arrow[1]!, 'function', i + 1, line.indexOf(arrow[1]!) + 1, `${arrow[1]} = (…)`);
      continue;
    }
    const jsClass = line.match(JS_CLASS);
    if (jsClass) {
      push(jsClass[1]!, 'class', i + 1, line.indexOf(jsClass[1]!) + 1, `class ${jsClass[1]}`);
    }
  }
  return out;
}

/** Flat index with O(1) lookup by name; later definitions do not overwrite
 *  earlier ones so the first (usually canonical) definition wins. */
export interface SymbolIndex {
  byName: Map<string, WorkspaceSymbol[]>;
  symbols: WorkspaceSymbol[];
}

export function buildSymbolIndex(files: Record<string, { text: string; language: string }>): SymbolIndex {
  const byName = new Map<string, WorkspaceSymbol[]>();
  const symbols: WorkspaceSymbol[] = [];
  for (const [path, file] of Object.entries(files)) {
    if (file.language !== 'python' && file.language !== 'r' && file.language !== 'javascript') continue;
    for (const symbol of parseSymbols(path, file.text, file.language)) {
      symbols.push(symbol);
      const list = byName.get(symbol.name);
      if (list) list.push(symbol);
      else byName.set(symbol.name, [symbol]);
    }
  }
  return { byName, symbols };
}

/** Resolve a word under the cursor. Prefer definitions in the same file. */
export function findDefinition(
  index: SymbolIndex,
  word: string,
  currentPath?: string,
): WorkspaceSymbol | undefined {
  const candidates = index.byName.get(word);
  if (!candidates || candidates.length === 0) return undefined;
  return candidates.find((s) => s.path === currentPath) ?? candidates[0];
}

/**
 * Breadcrumb (VS Code style): the chain of symbols enclosing `line` in one
 * file, outer first. A symbol encloses the line when its definition is at or
 * above the line and the next symbol at the same or shallower column has not
 * been reached yet — indentation/column is the nesting proxy here, matching
 * the regex-level index (no full AST). Used by the editor breadcrumb so a
 * cursor inside `def devall()` reads `file.py › devall`.
 */
export function symbolPathAtLine(
  symbols: WorkspaceSymbol[],
  path: string,
  line: number,
): WorkspaceSymbol[] {
  const inFile = symbols
    .filter((s) => s.path === path && s.line <= line)
    .sort((a, b) => a.line - b.line || a.column - b.column);
  const stack: WorkspaceSymbol[] = [];
  for (const symbol of inFile) {
    while (stack.length > 0 && stack[stack.length - 1]!.column >= symbol.column) {
      stack.pop();
    }
    stack.push(symbol);
  }
  return stack;
}

/** Hover body: signature + first docstring line + source location. */
export function symbolHover(symbol: WorkspaceSymbol): string {
  const doc = symbol.docstring ? `\n\n${symbol.docstring}` : '';
  return `**${symbol.kind}** \`${symbol.signature}\`${doc}\n\n\`${symbol.path}:${symbol.line}\``;
}
