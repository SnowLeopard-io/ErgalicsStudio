import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ALL_RESEARCH_SPECS } from '../../packages/plugins/src/builtin/registrySpecs';

const doc = readFileSync(
  fileURLToPath(new URL('../../apps/docs/guide/validation-matrix.md', import.meta.url)),
  'utf8',
);

describe('generated validation matrix sync', () => {
  it('lists every research spec with a PASS audit row', () => {
    const research = ALL_RESEARCH_SPECS.filter((s) => (s.tier ?? 'research') === 'research');
    for (const spec of research) {
      const row = doc.split('\n').find((line) => line.startsWith(`| \`${spec.id}\` |`));
      expect(row, `${spec.id}: missing from validation-matrix.md`).toBeDefined();
      expect(row, `${spec.id}: must pass invariants and perturbation`).toContain('| PASS |');
    }
  });
});
