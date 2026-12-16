import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (relative: string): string =>
  readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');

const rootVersion = JSON.parse(read('package.json')).version as string;

const packageFiles = [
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

describe('release version artifacts', () => {
  it('keeps every workspace package on the root version', () => {
    for (const file of packageFiles) {
      expect(JSON.parse(read(file)).version, file).toBe(rootVersion);
    }
  });

  it('keeps deploy locks, Android and product docs on the root version', () => {
    expect(read('deploy/android/package-lock.json')).toContain(`"version": "${rootVersion}"`);
    expect(read('deploy/linux/package-lock.json')).toContain(`"version": "${rootVersion}"`);
    expect(read('deploy/windows/package-lock.json')).toContain(`"version": "${rootVersion}"`);
    expect(read('deploy/android/android/app/build.gradle')).toContain(`versionName "${rootVersion}"`);
    expect(read('apps/docs/product/Ergalics-Studio.html')).toContain(`版本 ${rootVersion}`);
  });

  it('regenerates citation metadata from the root version', () => {
    expect(read('CITATION.cff')).toContain(`version: "${rootVersion}"`);
  });
});
