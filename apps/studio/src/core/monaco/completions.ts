// ==========================================================================
// Ergalics Studio — Monaco `studio.*` completion provider data
//
// Shared by the code-mode editor and the standalone code file editors so
// every Monaco surface offers the same studio DSL suggestions.
// ==========================================================================

import type * as MonacoNS from 'monaco-editor';
import { capabilityRegistry } from '@/core/capabilities/registry';
import { ensureSuiteCapabilities } from '@/core/capabilities/suites';

export const STUDIO_COMPLETIONS: Omit<MonacoNS.languages.CompletionItem, 'range'>[] = [
  { label: 'studio.load', kind: 3, insertText: 'studio.load("")', detail: 'load a data file' },
  { label: 'studio.random', kind: 3, insertText: 'studio.random(100)', detail: 'random numbers' },
  { label: 'studio.range', kind: 3, insertText: 'studio.range(0, 10)', detail: 'numeric range' },
  { label: 'studio.normalize', kind: 3, insertText: 'studio.normalize(df, "col")', detail: 'normalize a column' },
  { label: 'studio.sort', kind: 3, insertText: 'studio.sort(df, "col")', detail: 'sort a table' },
  { label: 'studio.select', kind: 3, insertText: 'studio.select(df, ["col"])', detail: 'pick columns' },
  { label: 'studio.addColumn', kind: 3, insertText: 'studio.addColumn(df, "name", values)', detail: 'append a column from values' },
  { label: 'studio.addConstantColumn', kind: 3, insertText: 'studio.addConstantColumn(df, "name", 1)', detail: 'append a constant column' },
  { label: 'studio.exampleData', kind: 3, insertText: 'studio.exampleData(200, 1)', detail: 'sine + noise sample data' },
  { label: 'studio.grid', kind: 3, insertText: 'studio.grid(20)', detail: 'size×size x/y grid' },
  { label: 'studio.filterRange', kind: 3, insertText: 'studio.filterRange(df, "x", 0, 1)', detail: 'inclusive numeric range filter' },
  { label: 'studio.topK', kind: 3, insertText: 'studio.topK(df, "x", 10, "largest")', detail: 'top K rows by column' },
  { label: 'studio.renameColumn', kind: 3, insertText: 'studio.renameColumn(df, "x", "z")', detail: 'rename a column' },
  { label: 'studio.filter', kind: 3, insertText: 'studio.filter(df, "col", ">", 5)', detail: 'filter rows' },
  { label: 'studio.summary', kind: 3, insertText: 'studio.summary(df, "col")', detail: 'column stats' },
  { label: 'studio.histogram', kind: 3, insertText: 'studio.histogram(df, "col", 10)', detail: 'column histogram' },
  { label: 'studio.plot', kind: 3, insertText: 'studio.plot("scatter", df)', detail: 'render a plot' },
  { label: 'studio.print', kind: 3, insertText: 'studio.print("hello")', detail: 'print to console' },
  { label: 'studio.notify', kind: 3, insertText: 'studio.notify("info", "done")', detail: 'host notification' },
  { label: 'studio.getParam', kind: 3, insertText: 'studio.getParam("key")', detail: 'read a project param' },
  { label: 'studio.setParam', kind: 3, insertText: 'studio.setParam("key", value)', detail: 'write a project param' },
];

/** Editor-facing capability completions with effect badges and Tab snippets.
 *  Static data verbs stay in STUDIO_COMPLETIONS; everything callable through
 *  `studio.invoke` comes from the shared capability table. */
export function studioCapabilityCompletions(): Omit<MonacoNS.languages.CompletionItem, 'range'>[] {
  ensureSuiteCapabilities();
  return capabilityRegistry.filterInvoke().map((d) => {
    const required = d.invoke.params.required ?? [];
    const args = required
      .map((key, index) => `${key}: \${${index + 1}:}`)
      .join(', ');
    return {
      label: `studio.invoke('${d.id}')`,
      kind: 3,
      insertText: `studio.invoke('${d.id}', { ${args} })`,
      // Monaco's CompletionItemInsertTextRule.InsertAsSnippet.
      insertTextRules: 4,
      detail: `[${d.invoke.effect}] ${d.invoke.description ?? d.name}`,
      documentation: d.invoke.params.required?.length
        ? `Required: ${d.invoke.params.required.join(', ')}`
        : 'No required parameters',
      sortText: `0_${d.id}`,
    };
  });
}

/** Levenshtein distance, used for tool-name "did you mean" hints. */
function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j]!;
      row[j] = Math.min(
        row[j]! + 1,
        row[j - 1]! + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prev = current;
    }
  }
  return row[b.length]!;
}

/** Closest capability ids for a misspelled `studio.*` call. */
export function didYouMeanStudio(input: string, limit = 3): string[] {
  ensureSuiteCapabilities();
  const ids = [
    ...STUDIO_COMPLETIONS.map((c) => String(c.label).replace(/^studio\./, '')),
    ...capabilityRegistry.filterInvoke().map((d) => d.id),
  ];
  return [...new Set(ids)]
    .map((id) => ({ id, distance: editDistance(input.toLowerCase(), id.toLowerCase()) }))
    .filter(({ id, distance }) => distance > 0 && distance <= Math.max(2, Math.floor(id.length / 3)))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, limit)
    .map(({ id }) => id);
}
