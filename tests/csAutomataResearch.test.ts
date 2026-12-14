import { describe, expect, it } from 'vitest';
import {
  acceptanceEquivalence,
  buildAutomata,
  invalidPatternRejected,
  minimisationDiagnostics,
  acceptsNfa,
} from '../packages/plugins/src/builtin/cs/automata/kernel';

describe('cs-automata · engine equivalence', () => {
  it('NFA, subset DFA and minimised DFA agree on the full cross-product', () => {
    const rows = acceptanceEquivalence();
    expect(rows.length).toBeGreaterThan(80);
    const failed = rows.filter((r) => !r.passed);
    expect(failed, failed.slice(0, 5).map((r) => `${r.pattern}/${r.input}: ${r.dfa}/${r.nfa}/${r.minimised}`).join('; ')).toHaveLength(0);
  });

  it('is deterministic', () => {
    expect(acceptanceEquivalence()).toEqual(acceptanceEquivalence());
  });
});

describe('cs-automata · minimisation diagnostics', () => {
  it('never increases state count and preserves the language', () => {
    const rows = minimisationDiagnostics();
    for (const r of rows) expect(r.passed, r.detail).toBe(true);
  });

  it('the classic (a|b)*abb minimises to exactly 4 states', () => {
    const row = minimisationDiagnostics().find((r) => r.pattern === '(a|b)*abb')!;
    expect(row.minStates).toBe(4);
  });
});

describe('cs-automata · negative controls', () => {
  it('independent NFA simulator rejects an input outside the language', () => {
    const built = buildAutomata('(a|b)*abb');
    expect(acceptsNfa(built.nfa, 'ababb')).toBe(true);
    expect(acceptsNfa(built.nfa, 'aba')).toBe(false);
  });

  it('rejects malformed patterns with RegexError', () => {
    // a** and a| are accepted by this permissive subset (equivalent to a* / empty).
    const flags = invalidPatternRejected(['a(', '(a', '[', ')', '*a', 'abc)']);
    expect(flags.every(Boolean)).toBe(true);
  });
});
