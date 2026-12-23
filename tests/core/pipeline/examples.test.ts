import { describe, it, expect } from 'vitest';
import { EXAMPLE_PIPELINE_REGISTRY } from '@/core/pipeline/examples';
import { validatePipeline, executePipeline } from '@/core/pipeline/engine';
import { PIPELINE_EXAMPLES } from '@/core/pipeline/modules';
import { inferSourcePort } from '@/core/pipeline/wiring';
import { SAMPLE_FIELD_TABLE, SAMPLE_XY_TABLE, tableToSourceArtifact } from '@/core/pipeline/sources';

describe('all curated pipeline examples', () => {
  for (const ex of PIPELINE_EXAMPLES) {
    it(`validates and executes ${ex.id}`, async () => {
      expect(validatePipeline(ex.spec, EXAMPLE_PIPELINE_REGISTRY).failures).toEqual([]);
      const port = inferSourcePort(ex.spec, EXAMPLE_PIPELINE_REGISTRY);
      const sources = port
        ? { [port.key]: tableToSourceArtifact(
            port.requiredRoles.includes('value') ? SAMPLE_FIELD_TABLE : SAMPLE_XY_TABLE,
            'sample',
          ) }
        : {};
      const result = await executePipeline(ex.spec, EXAMPLE_PIPELINE_REGISTRY, sources);
      expect(result.failures).toEqual([]);
      expect(result.ok).toBe(true);
      expect(Object.keys(result.outputs).length).toBeGreaterThan(0);
    });
  }
});
