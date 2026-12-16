import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { manifestFor, sampleTable } from '../packages/plugins/src/builtin/shared/researchPlugin';

describe('example data schema audit', () => {
  it('reports header/contract mismatches between CSV samples and manifests', () => {
    const problems: string[] = [];
    for (const spec of ALL_RESEARCH_SPECS) {
      const filename = `research-${spec.id.replace(/^example\./, '')}.csv`;
      const text = readFileSync(resolve('examples/data', filename), 'utf8');
      const header = text.split('\n')[0]!.split(',').filter(Boolean);
      const manifest = manifestFor(spec);
      const schema = manifest.dataSchema!;
      const rowSchema = schema.rowSchema as { required?: string[] };
      const required = rowSchema.required ?? [];
      const missing = required.filter((c) => !header.includes(c));
      if (missing.length) problems.push(`${spec.id}: required [${missing.join(',')}] not in CSV header [${header.join(',')}]`);

      // The generate() header must also satisfy the declared contract.
      const table = sampleTable(spec, 42);
      const genMissing = required.filter((c) => !table.header.includes(c));
      if (genMissing.length) problems.push(`${spec.id}: generate header missing [${genMissing.join(',')}]`);

      // sampleRows keys should be a subset of declared columns.
      const declared = new Set(spec.columns.map((c) => c.name));
      const badSampleKeys = Object.keys(spec.sample[0] ?? {}).filter((k) => !declared.has(k));
      if (badSampleKeys.length) problems.push(`${spec.id}: sample keys not declared [${badSampleKeys.join(',')}]`);

      if (!text.trim().endsWith('') || text.split('\n').filter(Boolean).length < 4) {
        problems.push(`${spec.id}: too few CSV rows`);
      }
    }
    expect(problems, JSON.stringify(problems)).toEqual([]);
  });
});
