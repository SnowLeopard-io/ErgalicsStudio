import { describe, expect, it } from 'vitest';
import { BUILTIN_PLUGINS } from '../packages/plugins/src/builtin';
import { resolvePluginDataSchemas } from '../apps/studio/src/core/data-schema/presets';

describe('resolved tabular schema templates', () => {
  it('provide enough importable rows for every builtin plugin', () => {
    const problems: string[] = [];
    for (const entry of BUILTIN_PLUGINS) {
      const schemas = resolvePluginDataSchemas(entry.manifest);
      for (const s of schemas) {
        if (s.kind !== 'tabular') continue;
        const min = s.minRows ?? 0;
        if ((s.sampleRows?.length ?? 0) < min) {
          problems.push(`${entry.manifest.id}: rows=${s.sampleRows?.length ?? 0} min=${min}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
