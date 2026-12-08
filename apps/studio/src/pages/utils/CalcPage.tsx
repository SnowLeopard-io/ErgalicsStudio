// ==========================================================================
// Ergalics Studio — Formula Calculator (utility toolkit)
//
// A small recursive-descent expression evaluator (tokenizer + parser, no
// eval) with implicit multiplication, a deg/rad angle toggle and a library
// of CODATA physical constants insertable as chips.
// ==========================================================================

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useT } from '@/i18n';
import { ToolShell } from '@/components/ToolShell';
import { ClipboardIcon, TrashIcon } from '@/components/icons';
import { getCasService, type CasCallInput, type CasOperation, type CasOutcome } from '@/core/cas';
import { useProjectStore } from '@/stores/projectStore';
import katex from 'katex';
import 'katex/dist/katex.min.css';

// ---- tokenizer -------------------------------------------------------------

type TokKind = 'num' | 'id' | 'op' | 'lp' | 'rp' | 'comma';
interface Tok { kind: TokKind; text: string }

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src.charAt(i);
    if (/\s/.test(ch)) { i += 1; continue; }
    if (ch === '(' || ch === '[') { toks.push({ kind: 'lp', text: '(' }); i += 1; continue; }
    if (ch === ')' || ch === ']') { toks.push({ kind: 'rp', text: ')' }); i += 1; continue; }
    if (ch === ',') { toks.push({ kind: 'comma', text: ',' }); i += 1; continue; }
    if (/[0-9.]/.test(ch)) {
      const m = /^[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?/.exec(src.slice(i));
      if (!m) throw new Error('bad number');
      toks.push({ kind: 'num', text: m[0] });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      toks.push({ kind: 'id', text: m[0] });
      i += m[0].length;
      continue;
    }
    const canon = { '+': '+', '-': '-', '−': '-', '*': '*', '×': '*', '·': '*', '/': '/', '÷': '/', '^': '^', '%': '%' }[ch];
    if (!canon) throw new Error(`unexpected "${ch}"`);
    toks.push({ kind: 'op', text: canon });
    i += 1;
  }
  return toks;
}

// ---- constants -------------------------------------------------------------

interface SciConstant {
  sym: string;
  value: number;
  unit: string;
}

/** CODATA-2018 self-consistent set + common geophysical values. */
export const CONSTANTS: SciConstant[] = [
  { sym: 'pi', value: Math.PI, unit: '' },
  { sym: 'e', value: Math.E, unit: '' },
  { sym: 'c', value: 299792458, unit: 'm/s' },
  { sym: 'g', value: 9.80665, unit: 'm/s²' },
  { sym: 'h', value: 6.62607015e-34, unit: 'J·s' },
  { sym: 'hbar', value: 1.054571817e-34, unit: 'J·s' },
  { sym: 'NA', value: 6.02214076e23, unit: 'mol⁻¹' },
  { sym: 'kB', value: 1.380649e-23, unit: 'J/K' },
  { sym: 'R', value: 8.314462618, unit: 'J/(mol·K)' },
  { sym: 'F', value: 96485.33212, unit: 'C/mol' },
  { sym: 'qe', value: 1.602176634e-19, unit: 'C' },
  { sym: 'me', value: 9.1093837015e-31, unit: 'kg' },
  { sym: 'mp', value: 1.67262192369e-27, unit: 'kg' },
  { sym: 'mn', value: 1.67492749804e-27, unit: 'kg' },
  { sym: 'u', value: 1.6605390666e-27, unit: 'kg' },
  { sym: 'G', value: 6.6743e-11, unit: 'N·m²/kg²' },
  { sym: 'eps0', value: 8.8541878128e-12, unit: 'F/m' },
  { sym: 'mu0', value: 1.25663706212e-6, unit: 'N/A²' },
  { sym: 'sigma', value: 5.670374419e-8, unit: 'W/(m²·K⁴)' },
  { sym: 'atm', value: 101325, unit: 'Pa' },
];

// ---- parser ----------------------------------------------------------------

type AngleMode = 'deg' | 'rad';

// ULP (spacing to the adjacent double) of a finite non-zero value.
const ulp = (x: number): number => {
  if (!Number.isFinite(x) || x === 0) return 0;
  return Math.pow(2, Math.floor(Math.log2(Math.abs(x))) - 52);
};

// Trig of constants like pi carries the argument's own representation error
// into the result (sin(pi) -> 1.2246e-16). When the result is below the
// argument's ULP the input noise dominates and the value is indistinguishable
// from exact zero, so snap it. Genuinely small results (sin(1e-16) ~= 1e-16,
// far above ulp(1e-16) ~= 1e-32) are preserved.
const cleanTrig = (x: number, v: number): number => (Math.abs(v) < ulp(x) ? 0 : v);

function makeFnMap(mode: AngleMode): Record<string, (...args: number[]) => number> {
  const toRad = (v: number) => (mode === 'deg' ? (v * Math.PI) / 180 : v);
  const fromRad = (v: number) => (mode === 'deg' ? (v * 180) / Math.PI : v);
  const trig = (f: (x: number) => number) => (v: number) => {
    const x = toRad(v);
    return cleanTrig(x, f(x));
  };
  return {
    sin: trig(Math.sin),
    cos: trig(Math.cos),
    tan: trig(Math.tan),
    asin: (v) => fromRad(Math.asin(v)),
    acos: (v) => fromRad(Math.acos(v)),
    atan: (v) => fromRad(Math.atan(v)),
    sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
    sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs,
    ln: Math.log, log: Math.log10, log2: Math.log2,
    exp: Math.exp, floor: Math.floor, ceil: Math.ceil,
    round: Math.round, sign: Math.sign,
    min: (...a) => Math.min(...a), max: (...a) => Math.max(...a),
  };
}

class Parser {
  private pos = 0;

  constructor(
    private readonly toks: Tok[],
    private readonly fns: Record<string, (...args: number[]) => number>,
  ) {}

  static evaluate(src: string, mode: AngleMode): number {
    const toks = tokenize(src);
    const p = new Parser(toks, makeFnMap(mode));
    const v = p.expr();
    if (p.pos !== toks.length) throw new Error('trailing input');
    return v;
  }

  private peek(): Tok | undefined { return this.toks[this.pos]; }

  private expr(): number {
    let v = this.term();
    for (;;) {
      const t = this.peek();
      if (t?.kind === 'op' && (t.text === '+' || t.text === '-')) {
        this.pos += 1;
        const rhs = this.term();
        v = t.text === '+' ? v + rhs : v - rhs;
      } else return v;
    }
  }

  private term(): number {
    let v = this.unary();
    for (;;) {
      const t = this.peek();
      if (t?.kind === 'op' && (t.text === '*' || t.text === '/' || t.text === '%')) {
        this.pos += 1;
        const rhs = this.unary();
        if (t.text === '*') v *= rhs;
        else if (t.text === '/') v /= rhs;
        else v %= rhs;
      } else if (t && (t.kind === 'num' || t.kind === 'id' || t.kind === 'lp')) {
        // Implicit multiplication: 2pi, 3(4+5), (1+2)(3+4).
        v *= this.unary();
      } else return v;
    }
  }

  private unary(): number {
    const t = this.peek();
    if (t?.kind === 'op' && (t.text === '-' || t.text === '+')) {
      this.pos += 1;
      const v = this.unary();
      return t.text === '-' ? -v : v;
    }
    return this.power();
  }

  private power(): number {
    const base = this.atom();
    const t = this.peek();
    if (t?.kind === 'op' && t.text === '^') {
      this.pos += 1;
      return Math.pow(base, this.unary());
    }
    return base;
  }

  private atom(): number {
    const t = this.peek();
    if (!t) throw new Error('unexpected end');
    if (t.kind === 'num') {
      this.pos += 1;
      return Number(t.text);
    }
    if (t.kind === 'lp') {
      this.pos += 1;
      const v = this.expr();
      if (this.peek()?.kind !== 'rp') throw new Error('missing )');
      this.pos += 1;
      return v;
    }
    if (t.kind === 'id') {
      this.pos += 1;
      const name = t.text;
      if (this.peek()?.kind === 'lp') {
        const fn = this.fns[name];
        if (!fn) throw new Error(`unknown function "${name}"`);
        this.pos += 1;
        const args: number[] = [];
        if (this.peek()?.kind !== 'rp') {
          args.push(this.expr());
          while (this.peek()?.kind === 'comma') {
            this.pos += 1;
            args.push(this.expr());
          }
        }
        if (this.peek()?.kind !== 'rp') throw new Error('missing )');
        this.pos += 1;
        return fn(...args);
      }
      const c = CONSTANTS.find((x) => x.sym === name);
      if (c) return c.value;
      throw new Error(`unknown symbol "${name}"`);
    }
    throw new Error(`unexpected "${t.text}"`);
  }
}

/** Instrument-style result formatting: 12 significant digits, trimmed. */
function fmtResult(v: number): string {
  if (!Number.isFinite(v)) return v > 0 ? '∞' : Number.isNaN(v) ? 'NaN' : '−∞';
  return String(Number(v.toPrecision(12)));
}

const FN_GROUPS: Array<{ labelKey: string; items: Array<{ label: string; insert: string }> }> = [
  {
    labelKey: 'calc.basic',
    items: [
      { label: '+', insert: '+' }, { label: '−', insert: '-' },
      { label: '×', insert: '*' }, { label: '÷', insert: '/' },
      { label: '^', insert: '^' }, { label: '(', insert: '(' },
      { label: ')', insert: ')' }, { label: 'π', insert: 'pi' },
    ],
  },
  {
    labelKey: 'calc.functions',
    items: ['sin', 'cos', 'tan', 'ln', 'log', 'sqrt', 'abs', 'exp'].map((name) => ({
      label: name,
      insert: `${name}(`,
    })),
  },
];

const SYMBOLIC_SAMPLES = ['x^2+3x-4=0', 'sin(x)/x', 'int(x^2, x)', 'limit(sin(x)/x, x, 0)'];

interface HistoryEntry {
  expr: string;
  result: string;
  kernel: 'numeric' | 'symbolic';
  latex?: string;
}

// History survives reloads and is scoped per project: the key carries the
// project id, so switching projects switches histories. Capped at 30 entries
// (the same cap the in-memory list enforces on every append).
const HISTORY_KEY = 'ergalics:calc-history';

function historyKeyFor(projectId: string | null): string {
  return projectId ? `${HISTORY_KEY}:${projectId}` : HISTORY_KEY;
}

function loadHistory(key: string): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as HistoryEntry[]) : null;
    return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
  } catch {
    return [];
  }
}

/** Insert at the caret instead of appending — repeated token taps stay sane. */
function insertAtCaret(
  text: string,
  current: string,
  setter: (next: string) => void,
  ref: RefObject<HTMLInputElement | null>,
): void {
  const el = ref.current;
  const start = el?.selectionStart ?? current.length;
  const end = el?.selectionEnd ?? current.length;
  setter(current.slice(0, start) + text + current.slice(end));
  requestAnimationFrame(() => {
    if (!el) return;
    el.focus();
    el.setSelectionRange(start + text.length, start + text.length);
  });
}

export default function CalcPage() {
  const t = useT();
  const projectId = useProjectStore((s) => s.project?.id ?? null);
  const historyKey = historyKeyFor(projectId);
  const [expr, setExpr] = useState('');
  const [mode, setMode] = useState<AngleMode>('deg');
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [kernel, setKernel] = useState<'numeric' | 'symbolic'>('numeric');
  const [symExpr, setSymExpr] = useState('x^2+3x-4=0');
  const [symOp, setSymOp] = useState<CasOperation>('solve');
  const [symResult, setSymResult] = useState<CasOutcome | null>(null);
  const [symBusy, setSymBusy] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory(historyKey));
  const [sideTab, setSideTab] = useState<'history' | 'constants'>('constants');
  const [constantQuery, setConstantQuery] = useState('');
  const [copied, setCopied] = useState(false);
  const exprRef = useRef<HTMLInputElement | null>(null);
  const symRef = useRef<HTMLInputElement | null>(null);

  // Persist per project; on project switch, reload instead of writing the
  // previous project's entries into the new key.
  const loadedKeyRef = useRef(historyKey);
  useEffect(() => {
    if (loadedKeyRef.current !== historyKey) {
      loadedKeyRef.current = historyKey;
      setHistory(loadHistory(historyKey));
    }
  }, [historyKey]);

  useEffect(() => {
    if (loadedKeyRef.current !== historyKey) return; // transient write across a switch
    try {
      localStorage.setItem(historyKey, JSON.stringify(history.slice(0, 30)));
    } catch {
      /* storage full or unavailable — history just stays in-memory */
    }
  }, [history, historyKey]);

  const evaluate = (source = expr, angleMode = mode) => {
    const trimmed = source.trim();
    if (!trimmed) return;
    try {
      const v = Parser.evaluate(trimmed, angleMode);
      const text = fmtResult(v);
      setResult(text);
      setError('');
      setHistory((h) => [{ expr: trimmed, result: text, kernel: 'numeric' as const }, ...h].slice(0, 30));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setResult(null);
    }
  };

  const evaluateSymbolic = async () => {
    setSymBusy(true);
    setSymResult(null);
    try {
      const input: CasCallInput = { op: symOp, expression: symExpr };
      const out = await getCasService().run(input);
      setSymResult(out);
      const text = out.ok
        ? [out.expression, ...(out.solutions ?? [])].filter(Boolean).join(', ')
        : out.error ?? t('cas.error');
      setHistory((h) => [{ expr: symExpr, result: text, kernel: 'symbolic' as const, latex: out.latex }, ...h].slice(0, 30));
    } catch (err) {
      setSymResult({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        warnings: [],
        durationMs: 0,
      });
    } finally {
      setSymBusy(false);
    }
  };

  const rows = useMemo(
    () => CONSTANTS.map((c) => ({ ...c, display: String(Number(c.value.toPrecision(6))) })),
    [],
  );
  const filteredRows = useMemo(() => {
    const q = constantQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((c) => `${c.sym} ${c.display} ${c.unit}`.toLowerCase().includes(q));
  }, [rows, constantQuery]);

  const latexHtml = useMemo(() => {
    if (!symResult?.latex) return '';
    try {
      return katex.renderToString(symResult.latex, {
        displayMode: true,
        throwOnError: false,
        output: 'html',
        strict: 'ignore',
      });
    } catch {
      return '';
    }
  }, [symResult?.latex]);

  const copyText = kernel === 'numeric'
    ? (result ?? '')
    : [symResult?.expression, symResult?.latex && `LaTeX: ${symResult.latex}`]
      .filter(Boolean).join('\n');
  const copy = async () => {
    if (!copyText) return;
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard permission denied — the text remains selectable on screen.
    }
  };

  const recall = (entry: HistoryEntry) => {
    setKernel(entry.kernel);
    if (entry.kernel === 'numeric') {
      setExpr(entry.expr);
      setResult(entry.result);
      setError('');
    } else {
      setSymExpr(entry.expr);
      setSymResult({
        ok: true,
        expression: entry.result,
        latex: entry.latex ?? '',
        warnings: [],
        durationMs: 0,
      });
    }
  };

  return (
    <ToolShell toolId="calc">
      <div className="util-page calc-page">
        <div className="calc-toolbar">
          <div className="seg" role="radiogroup" aria-label={t('cas.op')}>
            <button type="button" role="radio" aria-checked={kernel === 'numeric'} className={`seg-btn${kernel === 'numeric' ? ' seg-btn-on' : ''}`} onClick={() => setKernel('numeric')}>{t('cas.mode.numeric')}</button>
            <button type="button" role="radio" aria-checked={kernel === 'symbolic'} className={`seg-btn${kernel === 'symbolic' ? ' seg-btn-on' : ''}`} onClick={() => setKernel('symbolic')}>{t('cas.mode.symbolic')}</button>
          </div>
          {kernel === 'numeric' && (
            <div className="seg" role="radiogroup" aria-label="angle">
              <button type="button" role="radio" aria-checked={mode === 'deg'} className={`seg-btn${mode === 'deg' ? ' seg-btn-on' : ''}`} onClick={() => setMode('deg')}>{t('calc.deg')}</button>
              <button type="button" role="radio" aria-checked={mode === 'rad'} className={`seg-btn${mode === 'rad' ? ' seg-btn-on' : ''}`} onClick={() => setMode('rad')}>{t('calc.rad')}</button>
            </div>
          )}
          {history.length > 0 && (
            <button type="button" className="btn btn-sm btn-ghost calc-clear" onClick={() => setHistory([])} title={t('calc.clear_history')}>
              <TrashIcon size={13} /> {t('calc.clear_history')}
            </button>
          )}
        </div>

        <div className="calc-grid">
          <section className="calc-panel">
            <div className="calc-input-row">
              {kernel === 'symbolic' && (
                <select className="input calc-op-select" value={symOp} onChange={(e) => setSymOp(e.target.value as CasOperation)} aria-label={t('cas.op')}>
                  {(['simplify', 'expand', 'factor', 'diff', 'integrate', 'solve', 'series', 'limit'] as CasOperation[]).map((op) => (
                    <option key={op} value={op}>{t(`cas.op.${op}`)}</option>
                  ))}
                </select>
              )}
              <input
                ref={kernel === 'numeric' ? exprRef : symRef}
                className="input util-mono calc-expression"
                type="text"
                value={kernel === 'numeric' ? expr : symExpr}
                placeholder={kernel === 'numeric' ? t('calc.empty') : t('cas.hint')}
                spellCheck={false}
                data-touch-keypad="formula"
                onChange={(e) => kernel === 'numeric' ? setExpr(e.target.value) : setSymExpr(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                  if (kernel === 'numeric') evaluate(); else void evaluateSymbolic();
                }}
                aria-label={t('calc.formula')}
              />
              <button
                type="button"
                className="btn btn-primary calc-run"
                disabled={symBusy}
                onClick={() => kernel === 'numeric' ? evaluate() : void evaluateSymbolic()}
              >
                {symBusy ? '…' : kernel === 'numeric' ? '=' : t('cas.run')}
              </button>
            </div>

            {kernel === 'numeric' ? (
              <>
                <div className="calc-chip-groups">
                  {FN_GROUPS.map((group) => (
                    <div className="calc-chip-group" key={group.labelKey}>
                      <span className="calc-chip-label">{t(group.labelKey)}</span>
                      <div className="util-chiprow">
                        {group.items.map((item) => (
                          <button
                            key={item.label}
                            type="button"
                            className="util-chip"
                            onClick={() => insertAtCaret(item.insert, expr, setExpr, exprRef)}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="util-note">{t('calc.hint')}</p>
              </>
            ) : (
              <div className="calc-chip-group">
                <span className="calc-chip-label">{t('calc.samples')}</span>
                <div className="util-chiprow">
                  {SYMBOLIC_SAMPLES.map((sample) => (
                    <button key={sample} type="button" className="util-chip" onClick={() => setSymExpr(sample)}>
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="calc-output">
              <div className="calc-output-head">
                <span className="util-card-title">{kernel === 'numeric' ? t('calc.result') : t('cas.result')}</span>
                {copyText && (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => void copy()}>
                    <ClipboardIcon size={13} /> {copied ? t('calc.copied') : t('calc.copy')}
                  </button>
                )}
              </div>
              {kernel === 'numeric' ? (
                error
                  ? <p className="util-error">{t('calc.error')} — {error}</p>
                  : result !== null
                    ? <div className="calc-value">{result}</div>
                    : <div className="calc-placeholder">{t('calc.empty')}</div>
              ) : symResult ? (
                <div className="calc-symbolic-result">
                  {symResult.expression && <div className="calc-value">{symResult.expression}</div>}
                  {latexHtml && <div className="calc-katex" dangerouslySetInnerHTML={{ __html: latexHtml }} />}
                  {symResult.solutions && symResult.solutions.length > 0 && (
                    <div className="calc-solutions">
                      <span className="util-card-title">{t('calc.solutions')}</span>
                      {symResult.solutions.map((s, i) => <span key={i} className="util-mono">{s}</span>)}
                    </div>
                  )}
                  {symResult.degraded && <p className="util-note">{t('calc.degraded')}</p>}
                  {symResult.error && <p className="util-error">{symResult.error}</p>}
                  {symResult.warnings.map((w, i) => <p key={i} className="util-note">{w}</p>)}
                  {symResult.samples && symResult.samples.length > 0 && (
                    <details className="calc-samples">
                      <summary>{t('calc.samples')} ({symResult.samples.length})</summary>
                      <div className="calc-samples-grid">
                        {symResult.samples.slice(0, 10).map((s) => (
                          <span key={s.x} className="util-mono">{fmtResult(s.x)} → {fmtResult(s.y)}</span>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              ) : (
                <div className="calc-placeholder">{t('cas.hint')}</div>
              )}
            </div>
          </section>

          <aside className="calc-panel calc-side">
            <div className="seg" role="tablist">
              <button type="button" role="tab" aria-selected={sideTab === 'history'} className={`seg-btn${sideTab === 'history' ? ' seg-btn-on' : ''}`} onClick={() => setSideTab('history')}>{t('calc.history')}</button>
              <button type="button" role="tab" aria-selected={sideTab === 'constants'} className={`seg-btn${sideTab === 'constants' ? ' seg-btn-on' : ''}`} onClick={() => setSideTab('constants')}>{t('calc.constants')}</button>
            </div>
            {sideTab === 'history' ? (
              history.length === 0
                ? <p className="util-note calc-empty-note">{t('calc.no_history')}</p>
                : <div className="calc-side-scroll">
                    {history.map((h, i) => (
                      <button key={`${i}-${h.expr}`} type="button" className="calc-side-row" onClick={() => recall(h)}>
                        <span className="util-mono calc-side-expr">{h.expr}</span>
                        <span className="util-mono calc-side-value">= {h.result}</span>
                        {h.latex && <span className="util-dim">{t('calc.latex')}</span>}
                      </button>
                    ))}
                  </div>
            ) : (
              <>
                <input
                  className="input calc-search"
                  value={constantQuery}
                  placeholder={t('calc.search_constants')}
                  aria-label={t('calc.search_constants')}
                  onChange={(e) => setConstantQuery(e.target.value)}
                />
                {filteredRows.length === 0
                  ? <p className="util-note calc-empty-note">{t('calc.no_constants')}</p>
                  : <div className="calc-side-scroll">
                      {filteredRows.map((c) => (
                        <button
                          key={c.sym}
                          type="button"
                          className="calc-side-row"
                          onClick={() => kernel === 'numeric'
                            ? insertAtCaret(c.sym, expr, setExpr, exprRef)
                            : insertAtCaret(c.sym, symExpr, setSymExpr, symRef)}
                        >
                          <span className="util-mono calc-const-sym">{c.sym}</span>
                          <span className="util-mono">{c.display}</span>
                          <span className="util-mono calc-const-unit">{c.unit}</span>
                        </button>
                      ))}
                    </div>}
              </>
            )}
          </aside>
        </div>
      </div>
    </ToolShell>
  );
}
