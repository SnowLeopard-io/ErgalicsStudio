// Regenerates the research example datasets under examples/data/.
//
//   node scripts/make-research-examples.mjs            # every plugin
//   node scripts/make-research-examples.mjs med-omics  # one plugin
//
// The files are produced from each spec's own `generate()` function, so a
// change to a spec's columns or generator is reflected in the data the user
// can load. The output is deterministic: the same seed always produces
// byte-identical files.
//
// The specs are TypeScript, so they are bundled with esbuild before they
// run under plain node.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'examples', 'data');

/** The seed the bundled example data uses. */
const SEED = 42;

const entry = `
export { ALL_RESEARCH_SPECS } from '${join(root, 'packages/plugins/src/builtin/registrySpecs.ts').replace(/\\/g, '/')}';
export { sampleTable } from '${join(root, 'packages/plugins/src/builtin/shared/researchPlugin.ts').replace(/\\/g, '/')}';
`;

async function loadSpecs() {
  const entryFile = join(root, 'node_modules', '.cache', 'research-examples-entry.ts');
  mkdirSync(dirname(entryFile), { recursive: true });
  writeFileSync(entryFile, entry, 'utf8');
  const outfile = join(root, 'node_modules', '.cache', 'research-examples-entry.mjs');
  await build({
    entryPoints: [entryFile],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    logLevel: 'error',
    // The plugin SDK pulls in three.js for the 3-D plugins; the research
    // specs do not use it, so it is kept out of the bundle.
    external: ['three', 'jspdf'],
  });
  return import(`file://${outfile.replace(/\\/g, '/')}`);
}

function toCsv(header, rows) {
  const lines = [header.join(',')];
  for (const row of rows) {
    lines.push(row.map((cell) => {
      if (typeof cell !== 'number') return String(cell ?? '');
      return Number.isFinite(cell) ? String(cell) : '';
    }).join(','));
  }
  return `${lines.join('\n')}\n`;
}

async function main() {
  const only = process.argv.slice(2);
  const { ALL_RESEARCH_SPECS, sampleTable } = await loadSpecs();
  mkdirSync(outDir, { recursive: true });

  let written = 0;
  let changed = 0;
  for (const spec of ALL_RESEARCH_SPECS) {
    const id = spec.id.replace(/^example\./, '');
    if (only.length && !only.includes(id)) continue;
    const table = sampleTable(spec, SEED);
    const file = join(outDir, `research-${id}.csv`);
    const csv = toCsv(table.header, table.rows);
    let previous = null;
    try {
      previous = readFileSync(file, 'utf8');
    } catch {
      previous = null;
    }
    if (previous !== csv) {
      writeFileSync(file, csv, 'utf8');
      changed += 1;
    }
    written += 1;
  }
  console.log(`research examples: ${written} checked, ${changed} rewritten (seed ${SEED})`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
