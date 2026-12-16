import { describe, expect, it } from 'vitest';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { sampleTable } from '../packages/plugins/src/builtin/shared/researchPlugin';

describe('data audit', () => {
  it('list specs without generate and small sample sizes', () => {
    const noGen: string[] = [];
    const small: string[] = [];
    for (const s of ALL_RESEARCH_SPECS) {
      if (!s.generate) noGen.push(`${s.id}(sample=${s.sample.length})`);
      const t = sampleTable(s, 42);
      if (t.rows.length < 20) small.push(`${s.id}(rows=${t.rows.length})`);
    }
    expect(noGen).toEqual([]);
    expect(small).toEqual([]);
  });
});
