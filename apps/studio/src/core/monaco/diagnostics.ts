// ==========================================================================
// Editor-side diagnostics for `studio.*` calls (v2.8 R3.2)
//
// Pure text analysis shared by Monaco markers and quick fixes. Schema and
// unit problems are reported where they are written, not as a runtime toast.
// ==========================================================================

import { capabilityRegistry } from '@/core/capabilities/registry';
import { ensureSuiteCapabilities } from '@/core/capabilities/suites';
import { checkUnit } from '@/core/units/check';
import { conversionFactor } from '@/core/units/quantity';
import { STUDIO_COMPLETIONS, didYouMeanStudio } from './completions';

export interface StudioQuickFix {
  title: string;
  text: string;
}

export interface StudioDiagnostic {
  line: number;
  column: number;
  length: number;
  message: string;
  fixes: StudioQuickFix[];
}

const STATIC_NAMES = new Set(
  STUDIO_COMPLETIONS.map((item) => String(item.label).replace(/^studio\./, '')),
);

function positionAt(code: string, offset: number): { line: number; column: number } {
  const before = code.slice(0, offset);
  const line = before.split('\n').length;
  const column = offset - (before.lastIndexOf('\n') + 1) + 1;
  return { line, column };
}

/** Unknown `studio.foo` calls get a "did you mean" fix. */
function toolNameDiagnostics(code: string): StudioDiagnostic[] {
  const found: StudioDiagnostic[] = [];
  const pattern = /studio\.([A-Za-z_]\w*)/g;
  for (const match of code.matchAll(pattern)) {
    const name = match[1]!;
    if (name === 'invoke' || name === 'listTools' || name === 'artifact' || STATIC_NAMES.has(name)) continue;
    const offset = match.index! + 'studio.'.length;
    const suggestions = didYouMeanStudio(name, 1);
    found.push({
      ...positionAt(code, offset),
      length: name.length,
      message: `unknown studio tool "${name}"${suggestions.length ? ` — did you mean ${suggestions[0]}?` : ''}`,
      fixes: suggestions.map((suggestion) => ({
        title: `Use studio.${suggestion}`,
        text: suggestion,
      })),
    });
  }
  return found;
}

/** Dimensioned parameters that receive a bare number or a wrong unit get an
 *  inline conversion fix instead of failing at runtime. */
function unitDiagnostics(code: string): StudioDiagnostic[] {
  ensureSuiteCapabilities();
  const found: StudioDiagnostic[] = [];
  const invoke = /studio\.invoke\(\s*['"]([\w.]+)['"]\s*,\s*\{([\s\S]*?)\}\s*\)/g;
  for (const match of code.matchAll(invoke)) {
    const id = match[1]!;
    const descriptor = capabilityRegistry.get(id);
    const properties = descriptor?.invoke?.params.properties ?? {};
    const argsText = match[2]!;
    const argsOffset = match.index! + match[0].indexOf(argsText);
    for (const [key, schema] of Object.entries(properties)) {
      if (!schema.unit) continue;
      const arg = new RegExp(`\\b${key}\\s*:\\s*(\\{[^}]*\\}|-?\\d+(?:\\.\\d+)?)`).exec(argsText);
      if (!arg) continue;
      const literal = arg[1]!;
      const object = /^\{\s*value\s*:\s*(-?[\d.]+)\s*,\s*unit\s*:\s*['"]([^'"]+)['"]\s*\}$/.exec(literal);
      const value = object ? Number(object[1]) : Number(literal);
      const actualUnit = object?.[2] ?? '';
      const check = checkUnit({
        value: object ? { value, unit: actualUnit } : value,
        expected: schema.unit,
        label: key,
      });
      if (check.ok) continue;
      let fix: StudioQuickFix | undefined;
      if (actualUnit) {
        try {
          const factor = conversionFactor(actualUnit, schema.unit);
          fix = {
            title: `Convert ${actualUnit} → ${schema.unit} (×${factor})`,
            text: `{ value: ${value * factor}, unit: "${schema.unit}" }`,
          };
        } catch {
          /* incompatible dimensions: no automatic fix */
        }
      } else {
        fix = {
          title: `Interpret as ${schema.unit}`,
          text: `{ value: ${value}, unit: "${schema.unit}" }`,
        };
      }
      const offset = argsOffset + arg.index! + arg[0].indexOf(literal);
      found.push({
        ...positionAt(code, offset),
        length: literal.length,
        message: check.error ?? `invalid unit for ${key}`,
        fixes: fix ? [fix] : [],
      });
    }
  }
  return found;
}

/** All diagnostics, ordered by source position. */
export function studioDiagnostics(code: string): StudioDiagnostic[] {
  return [...toolNameDiagnostics(code), ...unitDiagnostics(code)]
    .sort((a, b) => a.line - b.line || a.column - b.column);
}
