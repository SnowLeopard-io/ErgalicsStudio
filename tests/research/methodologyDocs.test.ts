import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ALL_RESEARCH_SPECS } from '../../packages/plugins/src/builtin/registrySpecs';

const methodology = readFileSync(
  fileURLToPath(new URL('../../apps/docs/guide/methodology.md', import.meta.url)),
  'utf8',
);
const workflows = readFileSync(
  fileURLToPath(new URL('../../apps/docs/guide/workflows.md', import.meta.url)),
  'utf8',
);

describe('GAP-D6 — generated bilingual methodology docs', () => {
  it('documents every declarative spec with assumptions, variables and benchmarks', () => {
    for (const spec of ALL_RESEARCH_SPECS) {
      expect(methodology, `${spec.id} heading`).toContain(`\`${spec.id}\``);
      expect(methodology, `${spec.id} assumptions`).toContain(spec.notesEn);
      expect(methodology, `${spec.id} Chinese assumptions`).toContain(spec.notesZh);
      for (const col of spec.columns) {
        expect(methodology, `${spec.id}:${col.name}`).toContain(`\`${col.name}\``);
      }
    }
    expect(methodology).toContain('# 方法学卡片');
    expect(methodology).toContain('Methodology Cards');
  });

  it('workflow examples reference only real specs and cover all seven core disciplines', () => {
    expect(workflows).not.toContain('UNKNOWN SPEC');
    const ids = [...workflows.matchAll(/`example\.[a-z0-9-]+`/g)].map((m) => m[0].slice(1, -1));
    const known = new Set(ALL_RESEARCH_SPECS.map((s) => s.id));
    expect(ids.length).toBeGreaterThan(15);
    for (const id of ids) expect(known.has(id), `unknown workflow plugin ${id}`).toBe(true);
    for (const discipline of ['化学', '经济', '心理', '天文', '医学', '生物', '材料']) {
      expect(workflows).toContain(discipline);
    }
  });
});
