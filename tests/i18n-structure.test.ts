// Structural i18n checks: the dictionary is typed, dynamic translations stay
// contained, and inline bilingual data contracts cannot lose one locale.
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';
import { dictionaries } from '@/i18n';

const ROOT = process.cwd();

function sourceFiles(...dirs: string[]): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.(ts|tsx)$/.test(entry.name)) out.push(file);
    }
  };
  dirs.forEach(walk);
  return out;
}

function parse(file: string): ts.SourceFile {
  const text = fs.readFileSync(file, 'utf8');
  return ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function propertyNames(node: ts.ObjectLiteralExpression, sf: ts.SourceFile): string[] {
  return node.properties
    .filter(ts.isPropertyAssignment)
    .map((prop) => {
      const name = prop.name;
      if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
      if (ts.isIdentifier(name)) return name.text;
      return name.getText(sf);
    });
}

describe('i18n structure', () => {
  it('keeps every inline I18n object bilingual', () => {
    const incomplete: string[] = [];
    const files = sourceFiles(
      path.join(ROOT, 'apps/studio/src'),
      path.join(ROOT, 'packages/plugin-sdk/src'),
      path.join(ROOT, 'packages/plugins/src'),
    );
    for (const file of files) {
      const sf = parse(file);
      const visit = (node: ts.Node): void => {
        if (ts.isObjectLiteralExpression(node)) {
          const props = propertyNames(node, sf);
          const hasZh = props.includes('zh-CN');
          const hasEn = props.includes('en-US');
          if (!hasZh && !hasEn) return;
          if (hasZh && hasEn) return;
          // `label: '中文', labelI18n: { 'en-US': 'English' }` is a supported
          // data contract: the plain field is the zh-CN source of truth.
          const parentProp = node.parent;
          const owner = ts.isPropertyAssignment(parentProp) ? parentProp.parent : undefined;
          const zhFallback =
            owner &&
            ts.isObjectLiteralExpression(owner) &&
            propertyNames(owner, sf).some((name) =>
              ['label', 'name', 'title', 'description', 'summary'].includes(name),
            );
          if (!(hasEn && zhFallback)) {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            incomplete.push(`${path.relative(ROOT, file)}:${line}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(incomplete).toEqual([]);
  });

  it('resolves every literal translation key used in source', () => {
    const unknown: string[] = [];
    const files = sourceFiles(path.join(ROOT, 'apps/studio/src'));
    for (const file of files) {
      const sf = parse(file);
      const visit = (node: ts.Node): void => {
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          ['t', 'tl', 'td', 'tdl'].includes(node.expression.text)
        ) {
          const first = node.arguments[0];
          if (first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) {
            const key = first.text;
            if (key.includes('.') && !(key in dictionaries['zh-CN']!)) {
              const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
              unknown.push(`${path.relative(ROOT, file)}:${line} ${key}`);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(unknown).toEqual([]);
  });

  it('has no inline language ternaries left with literal copy', () => {
    const leftovers: string[] = [];
    const allowed = new Set(["zh ? 'zh-CN' : 'en'", "zh ? 'zh' : 'en'"]);
    for (const file of sourceFiles(path.join(ROOT, 'apps/studio/src'))) {
      const sf = parse(file);
      const visit = (node: ts.Node): void => {
        if (
          ts.isConditionalExpression(node) &&
          ts.isIdentifier(node.condition) &&
          node.condition.text === 'zh'
        ) {
          const literalBranch =
            (ts.isStringLiteral(node.whenTrue) || ts.isNoSubstitutionTemplateLiteral(node.whenTrue) || ts.isTemplateExpression(node.whenTrue)) &&
            (ts.isStringLiteral(node.whenFalse) || ts.isNoSubstitutionTemplateLiteral(node.whenFalse) || ts.isTemplateExpression(node.whenFalse));
          if (literalBranch && !allowed.has(node.getText(sf))) {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            leftovers.push(`${path.relative(ROOT, file)}:${line}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(leftovers).toEqual([]);
  });
});
