// Single-command version bump for every tracked release artifact.
//
// Usage:
//   node scripts/bump-version.mjs 2.5.0
//   node scripts/bump-version.mjs --check      # verify every artifact agrees
//
// CHANGELOG entries are editorial and are intentionally left alone: a bump
// updates machine-consumed metadata only. CITATION.cff is regenerated from
// the root package.json via gen-citation-cff.mjs.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkgFiles = [
  'package.json',
  'apps/studio/package.json',
  'packages/plugin-sdk/package.json',
  'packages/plugin-signing/package.json',
  'packages/plugins/package.json',
  'packages/sci-kernels/package.json',
  'packages/ui/package.json',
  'deploy/android/package.json',
  'deploy/linux/package.json',
  'deploy/windows/package.json',
];
const lockFiles = [
  'deploy/android/package-lock.json',
  'deploy/linux/package-lock.json',
  'deploy/windows/package-lock.json',
];
const textFiles = [
  'deploy/android/android/app/build.gradle',
  'apps/docs/product/Ergalics-Studio.html',
];

const rootPkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const current = rootPkg.version;
const check = process.argv[2] === '--check';
const next = check ? current : process.argv[2];

if (!next || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(next)) {
  console.error('Usage: node scripts/bump-version.mjs <semver> | --check');
  process.exit(1);
}

let mismatches = 0;
for (const rel of pkgFiles) {
  const file = new URL(`../${rel}`, import.meta.url);
  const json = JSON.parse(readFileSync(file, 'utf8'));
  if (json.version !== current) {
    console.error(`${rel}: expected ${current}, found ${json.version}`);
    mismatches++;
    continue;
  }
  if (!check) {
    json.version = next;
    writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
  }
}
for (const rel of lockFiles) {
  const file = new URL(`../${rel}`, import.meta.url);
  const text = readFileSync(file, 'utf8');
  const occurrences = text.split(`"version": "${current}"`).length - 1;
  if (occurrences === 0) {
    console.error(`${rel}: no ${current} version entries`);
    mismatches++;
  }
  if (!check) writeFileSync(file, text.replaceAll(`"version": "${current}"`, `"version": "${next}"`));
}
for (const rel of textFiles) {
  const file = new URL(`../${rel}`, import.meta.url);
  const text = readFileSync(file, 'utf8');
  if (!text.includes(current)) {
    console.error(`${rel}: no ${current} reference`);
    mismatches++;
    continue;
  }
  if (!check) {
    const updated = rel.endsWith('.gradle')
      ? text.replaceAll(`versionName "${current}"`, `versionName "${next}"`)
      : text.replaceAll(`版本 ${current}`, `版本 ${next}`);
    writeFileSync(file, updated);
  }
}

if (mismatches > 0) {
  console.error(`${mismatches} version artifact(s) are out of sync.`);
  process.exit(1);
}
if (!check) execFileSync(process.execPath, ['scripts/gen-citation-cff.mjs'], { cwd: root, stdio: 'inherit' });
console.log(check ? `All version artifacts agree on ${current}.` : `Bumped ${current} → ${next}.`);
