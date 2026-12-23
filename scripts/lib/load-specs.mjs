// Bundle TypeScript spec sources into a temporary ESM module so Node can
// import the single source of truth without a separate build step.
import { buildSync } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '../..');

/** @param {Array<[string, string]>} exports [exportName, repoRelativeTsPath] */
export async function withBuiltinSpecs(exports, fn) {
  const tmp = mkdtempSync(join(tmpdir(), 'ergalics-specs-'));
  const entry = join(tmp, 'entry.ts');
  const bundle = join(tmp, 'bundle.mjs');
  try {
    writeFileSync(
      entry,
      exports.map(([name, file]) => `export { ${name} } from ${JSON.stringify(join(root, file))};`).join('\n'),
      'utf8',
    );
    buildSync({
      entryPoints: [entry],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: bundle,
      logLevel: 'error',
    });
    return await fn(await import(pathToFileURL(bundle).href), root);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
