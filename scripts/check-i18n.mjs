// Verify that every zh-CN dictionary key has an en-US counterpart and vice
// versa. Dictionaries are TS object literals (`export const xxxZh = { ... }`),
// so we parse them as text rather than importing (no build step needed in CI).
// Exits 1 on any drift so the CI verify job fails loudly.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DICTS = path.join(ROOT, 'apps', 'studio', 'src', 'i18n', 'dicts');

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (name.endsWith('.ts')) out.push(full);
  }
  return out;
}

// Extract each `export const <name> = { ... };` object and the flat keys inside.
// Dictionary values may span lines, but keys always start a line as `'key':`.
function extractBundles(src) {
  const bundles = [];
  const re = /export const (\w+)\s*=\s*\{([\s\S]*?)\n\}\s*(?:satisfies\s+\w+)?\s*;/g;
  let m;
  while ((m = re.exec(src))) {
    const name = m[1];
    const keys = new Set();
    const keyRe = /^\s{2}'((?:[^'\\]|\\.)+)':/gm;
    let k;
    while ((k = keyRe.exec(m[2]))) keys.add(k[1]);
    bundles.push({ name, keys });
  }
  return bundles;
}

const byLocale = { Zh: new Map(), En: new Map() };
const errors = [];

for (const file of walk(DICTS)) {
  const src = readFileSync(file, 'utf8');
  const rel = path.relative(ROOT, file).replaceAll('\\', '/');
  for (const { name, keys } of extractBundles(src)) {
    const locale = name.endsWith('Zh') ? 'Zh' : name.endsWith('En') ? 'En' : null;
    if (!locale) continue;
    const base = name.slice(0, -locale.length);
    const map = byLocale[locale];
    if (map.has(base)) errors.push(`duplicate bundle ${name} (also in ${map.get(base).file})`);
    else map.set(base, { keys, file: rel });
  }
}

function compare(base) {
  const zh = byLocale.Zh.get(base);
  const en = byLocale.En.get(base);
  if (!zh && !en) return;
  if (!zh) { errors.push(`en-only bundle ${base} (${en.file})`); return; }
  if (!en) { errors.push(`zh-only bundle ${base} (${zh.file})`); return; }
  const missingEn = [...zh.keys].filter((k) => !en.keys.has(k));
  const missingZh = [...en.keys].filter((k) => !zh.keys.has(k));
  if (missingEn.length) {
    errors.push(`${base}: ${missingEn.length} key(s) missing in EN (${en.file}): ${missingEn.join(', ')}`);
  }
  if (missingZh.length) {
    errors.push(`${base}: ${missingZh.length} key(s) missing in ZH (${zh.file}): ${missingZh.join(', ')}`);
  }
}

for (const base of new Set([...byLocale.Zh.keys(), ...byLocale.En.keys()])) compare(base);

if (errors.length) {
  console.error('check-i18n: zh/en dictionary drift detected:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

const totalKeys = [...byLocale.Zh.values()].reduce((n, b) => n + b.keys.size, 0);
const bundles = byLocale.Zh.size;
console.log(`check-i18n: OK (${bundles} bundles, ${totalKeys} keys, zh/en aligned)`);
