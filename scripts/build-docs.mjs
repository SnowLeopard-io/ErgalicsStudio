/**
 * Build the embedded VitePress site and copy it into apps/studio/dist/docs/.
 *
 * Run: node scripts/build-docs.mjs
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const docsDir = join(root, 'apps', 'docs');
const built = join(docsDir, '.vitepress', 'dist');
const target = join(root, 'apps', 'studio', 'dist', 'docs');
const turbo = fileURLToPath(import.meta.resolve('turbo'));

if (!existsSync(join(docsDir, 'package.json'))) {
  console.error('Docs workspace not found:', docsDir);
  process.exit(1);
}

console.log('> Building docs (vitepress)…');
execFileSync(process.execPath, [turbo, 'run', 'build', '--filter=@ergalics/docs'], {
  cwd: root,
  stdio: 'inherit',
  // Absolute base so in-app links resolve correctly. Overridable so the
  // public path matches where the docs are actually served:
  //   - merged GitHub Pages deploy (this repo)  -> "/<repo>/app/docs/"
  //     (set by .github/workflows/deploy.yml — always authoritative)
  //   - app/ embedding under the origin root    -> "/app/docs/" (default)
  // VitePress cannot use a relative base: deep pages emit "./assets" which
  // resolves against the page directory (e.g. guide/assets) instead of the
  // shared dist/assets, so unlike the website/studio it needs the offical
  // layout prefix up front. This default targets the layout created by
  // merge-deploy.mjs (pages-out/app/docs); CI supplies the repo-name prefix.
  env: { ...process.env, DOCS_BASE: process.env.DOCS_BASE ?? '/app/docs/' },
});

if (!existsSync(built)) {
  console.error('Docs build output not found:', built);
  process.exit(1);
}

// Replace any previous copy (e.g. the public/docs placeholder) with the
// freshly built site. Ignore deletion failures from sandboxed tooling.
try {
  rmSync(target, { recursive: true, force: true });
} catch {
  /* ignore — files will be overwritten below */
}
mkdirSync(target, { recursive: true });
cpSync(built, target, { recursive: true });

console.log('Docs site →', target);
