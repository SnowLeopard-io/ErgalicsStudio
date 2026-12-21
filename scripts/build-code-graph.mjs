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
  // Barrel files forward every export with `export * from './x'`. These must
  // be recorded so a later pass can lift the underlying functions into the
  // barrel — otherwise every import through a package root (e.g.
  // @ergalics/plugin-sdk) resolves to an index with no exports, cutting all
  // cross-package edges and leaving most functions orphaned.
  const starExports = [];
  source.forEachChild((node) => {
    if (ts.isFunctionDeclaration(node) && node.name) {
      const info = { start: node.getStart(source), end: node.getEnd(), line: lineOf(source, node) };
      locals.set(node.name.text, info);
      if (isExported(node)) {
        const isDefault = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
        // Only a real `export default function` is a `default` export.
        // Adding a default alias for every named export fabricated ~680
        // orphan nodes that no import could ever target.
        exports.push({ name: isDefault ? 'default' : node.name.text, ...info });
      }
    }
    if (ts.isFunctionDeclaration(node) && !node.name && isExported(node)) {
      // `export default function () {}` — anonymous default function.
      const info = { start: node.getStart(source), end: node.getEnd(), line: lineOf(source, node) };
      exports.push({ name: 'default', ...info });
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
          if (isExported(node)) {
            const isDefault = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
            exports.push({ name: isDefault ? 'default' : declaration.name.text, ...info });
          }
        }
      }
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const target = resolveModule(node.moduleSpecifier.text, file);
      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const element of node.exportClause.elements) {
          reExports.push({ exported: element.name.text, local: element.propertyName?.text ?? element.name.text });
        }
      } else if (!node.exportClause) {
        // `export * from './x'` — namespace re-exports (`export * as ns`)
        // keep their own clause and are intentionally skipped here.
        if (target) starExports.push(target);
      }
    }
  });
  for (const re of reExports) {
    const info = locals.get(re.local);
    if (info) exports.push({ name: re.exported, ...info });
  }
  return {
    exports: [...new Map(exports.map((e) => [e.name, e])).values()],
    starExports,
  };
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
  const collected = collectExports(source, file);
  return {
    file, text, source,
    exports: collected.exports,
    starExports: collected.starExports,
    imports: collectImports(source, file),
  };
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

// Lift `export *` transitively so barrel files expose the functions they
// forward. Without this, an import from a package root finds no node and the
// edge is dropped — the main reason ~61% of functions looked orphaned.
// A barrel's lifted exports reuse the underlying node index (same function).
const byFile = new Map(parsed.map((d) => [d.file, d]));
function liftStar(file, seen = new Set()) {
  if (seen.has(file)) return [];
  seen.add(file);
  const data = byFile.get(file);
  if (!data) return [];
  const lifted = [];
  for (const target of data.starExports) {
    // The target's own exports plus anything it re-forwards.
    const targetExports = exportsByFile.get(target) ?? [];
    for (const exp of targetExports) lifted.push(exp);
    // Recurse into nested barrels; their lifted exports are already stored
    // on exportsByFile after their own lift, so nothing extra is needed here.
    lifted.push(...liftStar(target, seen));
  }
  return lifted;
}
for (const data of parsed) {
  if (data.starExports.length === 0) continue;
  const lifted = liftStar(data.file);
  const own = exportsByFile.get(data.file) ?? [];
  const byName = new Map(own.map((e) => [e.name, e]));
  // A name explicitly re-exported by the barrel wins over a star lift.
  for (const exp of lifted) if (!byName.has(exp.name)) byName.set(exp.name, exp);
  exportsByFile.set(data.file, [...byName.values()]);
}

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

  // Same-file calls: an exported helper invoked by another exported function
  // in the same module is a real dependency. Cross-file imports above cannot
  // see these, which left most utility functions stranded. Use the file's own
  // exports (not star-lifted ones) so start/end offsets stay valid.
  const ownDecls = data.exports;
  for (const callee of ownDecls) {
    if (callee.name === 'default') continue;
    const pattern = new RegExp(`\\b${escapeRegExp(callee.name)}\\b`);
    for (const caller of ownDecls) {
      if (caller === callee) continue;
      const body = data.text.slice(caller.start, caller.end);
      // Strip the declaration header so the callee's own definition line
      // does not count as a call.
      if (!pattern.test(body)) continue;
      edges.add(`${callee.index},${caller.index}`);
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
