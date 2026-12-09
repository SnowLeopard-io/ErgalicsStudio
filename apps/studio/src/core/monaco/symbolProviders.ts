// ==========================================================================
// Ergalics Studio — Monaco definition / hover providers (R3.2)
//
// One provider set is registered per language for the whole app. The index is
// swapped in when the workspace changes, so editor surfaces never stack
// duplicate providers on remount.
// ==========================================================================

import type * as MonacoNS from 'monaco-editor';
import { monaco } from './setup';
import { STUDIO_COMPLETIONS } from './completions';
import {
  findDefinition,
  symbolHover,
  type SymbolIndex,
} from '@/core/workbench/symbolIndex';

let currentIndex: SymbolIndex = { byName: new Map(), symbols: [] };
let registered = false;

export function setWorkspaceSymbolIndex(index: SymbolIndex): void {
  currentIndex = index;
}

/** Read-only view of the live index, used by the editor breadcrumb to resolve
 *  the symbol chain enclosing the cursor. */
export function getWorkspaceSymbolIndex(): SymbolIndex {
  return currentIndex;
}

/** Register once; safe to call from every editor mount. */
export function ensureSymbolProviders(): void {
  if (registered) return;
  registered = true;
  for (const language of ['python', 'r', 'javascript'] as const) {
    monaco.languages.registerDefinitionProvider(language, {
      provideDefinition: (model, position) => {
        const word = model.getWordAtPosition(position);
        if (!word) return null;
        const uri = model.uri.toString();
        const path = uri.includes('/') ? uri.split('/').pop() : uri;
        const symbol = findDefinition(currentIndex, word.word, path);
        if (!symbol || symbol.path === path) return null;
        return {
          uri: monaco.Uri.file(symbol.path),
          range: {
            startLineNumber: symbol.line,
            startColumn: symbol.column,
            endLineNumber: symbol.line,
            endColumn: symbol.column + symbol.name.length,
          },
        } as MonacoNS.languages.Location;
      },
    });

    monaco.languages.registerHoverProvider(language, {
      provideHover: (model, position) => {
        const word = model.getWordAtPosition(position);
        if (!word) return null;
        const api = STUDIO_COMPLETIONS.find((c) => String(c.label) === word.word);
        if (api) {
          return {
            range: {
              startLineNumber: position.lineNumber,
              startColumn: word.startColumn,
              endLineNumber: position.lineNumber,
              endColumn: word.endColumn,
            },
            contents: [
              { value: `**Tool API** \`${api.insertText ?? word.word}\`` },
              { value: String(api.detail ?? '') },
            ],
          };
        }
        const symbol = findDefinition(currentIndex, word.word);
        if (!symbol) return null;
        return {
          range: {
            startLineNumber: position.lineNumber,
            startColumn: word.startColumn,
            endLineNumber: position.lineNumber,
            endColumn: word.endColumn,
          },
          contents: [{ value: symbolHover(symbol) }],
        };
      },
    });
  }
}
