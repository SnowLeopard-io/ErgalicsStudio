// ==========================================================================
// Build the export/import graph consumed by the Settings → About easter egg.
//
// Static, deterministic and read-only: parse every source file with the
// TypeScript compiler API, collect exported functions (including exported
// arrow functions and named re-exports), then connect an exported function
// to every exported function whose body references an imported binding.
//
// The output is a compact array-based JSON so the browser can lazy-load it
// without pulling the TypeScript compiler into the bundle. Regenerate after
// large refactors with: node scripts/build-code-graph.mjs
// ==========================================================================

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = process.cwd();
const SOURCE_ROOTS = [
  'apps/studio/src',
  'apps/website/src',
  'packages/plugin-sdk/src',
  'packages/plugin-signing/src',
  'packages/plugins/src',
  'packages/sci-kernels/src',
  'packages/ui/src',
];
const OUTPUT = path.join(ROOT, 'apps/studio/src/data/code-graph.json');

function normalise(p) {
  return p.replaceAll('\\', '/');
}

function walk(dir, out) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(normalise(full));
  }
  return out;
}

// Workspace package name -> source directory, for @ergalics/* resolution.
const PACKAGES = new Map();
for (const dir of fs.readdirSync(path.join(ROOT, 'packages'))) {
  const manifest = path.join(ROOT, 'packages', dir, 'package.json');
  if (!fs.existsSync(manifest)) continue;
  const { name } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  if (name) PACKAGES.set(name, normalise(path.join(ROOT, 'packages', dir, 'src')));
}

const FILES = SOURCE_ROOTS.flatMap((root) => walk(path.join(ROOT, root), [])).sort();
const FILE_SET = new Set(FILES);

function tryVariants(base) {
  const candidates = [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')];
  for (const candidate of candidates) {
    const value = normalise(candidate);
    if (FILE_SET.has(value)) return value;
  }
  return null;
}

function resolveModule(specifier, fromFile) {
  if (specifier.startsWith('.')) {
    return tryVariants(path.resolve(path.dirname(fromFile), specifier));
  }
  if (specifier.startsWith('@/')) {
    return tryVariants(path.join(ROOT, 'apps/studio/src', specifier.slice(2)));
  }
  if (PACKAGES.has(specifier)) {
    return tryVariants(path.join(PACKAGES.get(specifier), 'index'));
  }
  for (const [name, src] of PACKAGES) {
    if (specifier.startsWith(`${name}/`)) {
      return tryVariants(path.join(src, specifier.slice(name.length + 1)));
    }
  }
  return null;
}

function isExported(node) {
  return Boolean(node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

function lineOf(source, node) {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

/** Exported functions + non-exported function bindings used for re-exports. */
function collectExports(source, file) {
  const exports = [];
  const locals = new Map();
  const reExports = [];
  source.forEachChild((node) => {
    if (ts.isFunctionDeclaration(node) && node.name) {
      const info = { start: node.getStart(source), end: node.getEnd(), line: lineOf(source, node) };
      locals.set(node.name.text, info);
      if (isExported(node)) {
        exports.push({ name: node.name.text, ...info });
        if (!exports.some((e) => e.name === 'default')) {
          exports.push({ name: 'default', ...info });
        }
      }
    }
    if (ts.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.initializer &&
          (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer))
        ) {
          const info = { start: node.getStart(source), end: node.getEnd(), line: lineOf(source, node) };
          locals.set(declaration.name.text, info);
          if (isExported(node)) exports.push({ name: declaration.name.text, ...info });
        }
      }
    }
    if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const element of node.exportClause.elements) {
        reExports.push({ exported: element.name.text, local: element.propertyName?.text ?? element.name.text });
      }
    }
  });
  for (const re of reExports) {
    const info = locals.get(re.local);
    if (info) exports.push({ name: re.exported, ...info });
  }
  // De-duplicate by exported name — the first declaration wins.
  return [...new Map(exports.map((e) => [e.name, e])).values()];
}

function collectImports(source, file) {
  const imports = [];
  source.forEachChild((node) => {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) return;
    const target = resolveModule(node.moduleSpecifier.text, file);
    if (!target || !node.importClause) return;
    const names = [];
    if (node.importClause.name) names.push({ imported: 'default', local: node.importClause.name.text });
    const bindings = node.importClause.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        names.push({ imported: element.propertyName?.text ?? element.name.text, local: element.name.text });
      }
    }
    if (names.length > 0) imports.push({ target, names });
  });
  return imports;
}

function packageOf(file) {
  const rel = normalise(path.relative(ROOT, file));
  if (rel.startsWith('apps/studio/')) return 'studio';
  if (rel.startsWith('apps/website/')) return 'website';
  const match = rel.match(/^packages\/([^/]+)\//);
  return match ? match[1] : 'other';
}

const parsed = FILES.map((file) => {
  const text = fs.readFileSync(file, 'utf8');
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  return { file, text, source, exports: collectExports(source, file), imports: collectImports(source, file) };
});

const packages = [...new Set(parsed.map((d) => packageOf(d.file)))].sort();
const packageIndex = new Map(packages.map((p, i) => [p, i]));
const nodes = [];
const exportsByFile = new Map();
const nodeIndex = new Map();

parsed.forEach((data, fileIndex) => {
  const pkg = packageIndex.get(packageOf(data.file));
  const list = data.exports.map((exp) => {
    const index = nodes.length;
    nodes.push([exp.name, fileIndex, pkg, exp.line]);
    nodeIndex.set(`${data.file}#${exp.name}`, index);
    return { ...exp, index };
  });
  exportsByFile.set(data.file, list);
});

const edges = new Set();
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
for (const data of parsed) {
  const ownExports = exportsByFile.get(data.file);
  if (ownExports.length === 0) continue;
  for (const imported of data.imports) {
    const targetExports = exportsByFile.get(imported.target);
    if (!targetExports) continue;
    for (const binding of imported.names) {
      const sourceNode = targetExports.find((e) => e.name === binding.imported);
      if (!sourceNode) continue;
      const pattern = new RegExp(`\\b${escapeRegExp(binding.local)}\\b`);
      for (const own of ownExports) {
        if (!pattern.test(data.text.slice(own.start, own.end))) continue;
        edges.add(`${sourceNode.index},${own.index}`);
      }
    }
  }
}

const payload = {
  version: 1,
  generatedAt: new Date().toISOString(),
  files: parsed.map((d) => normalise(path.relative(ROOT, d.file))),
  packages,
  // [name, fileIndex, packageIndex, line]
  nodes,
  // [sourceExportIndex, dependentExportIndex]
  edges: [...edges].map((edge) => edge.split(',').map(Number)),
};

fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
fs.writeFileSync(OUTPUT, JSON.stringify(payload));

const bytes = fs.statSync(OUTPUT).size;
console.log(
  `code graph: ${payload.files.length} files, ${nodes.length} exported functions, ` +
  `${payload.edges.length} import edges, ${(bytes / 1024).toFixed(0)} KB -> ${path.relative(ROOT, OUTPUT)}`,
);
