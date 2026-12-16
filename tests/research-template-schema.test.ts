import { describe, expect, it } from 'vitest';
import { BUILTIN_PLUGINS } from '../packages/plugins/src/builtin';

describe('template audit', () => {
  it('manifest sample rows satisfy minRows and required columns', () => {
    const problems: string[] = [];
    for (const entry of BUILTIN_PLUGINS) {
      const s = entry.manifest.dataSchema;
      if (!s || s.kind !== 'tabular') continue;
      const rows = s.sampleRows ?? [];
      if (rows.length < (s.minRows ?? 0)) {
        problems.push(`${entry.manifest.id}: rows=${rows.length} min=${s.minRows}`);
      }
      const required = (s.rowSchema?.required ?? []) as string[];
      for (const col of required) {
        if (!rows.every((r) => r[col] !== undefined && r[col] !== null && r[col] !== '')) {
          problems.push(`${entry.manifest.id}: missing required ${col}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
