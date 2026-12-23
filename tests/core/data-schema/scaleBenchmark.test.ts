// GAP-D4 / #16 — scale routing and ingestion performance regression gate.
import { describe, it, expect } from 'vitest';
import { assessScale, formatScaleLabel } from '../../../apps/studio/src/core/data-schema/scaleLimits';
import { summarizeDataQuality } from '../../../apps/studio/src/core/data-schema/dataQuality';
import type { TabularDataSchema, TabularRow } from '@ergalics/plugin-sdk/types';

describe('dataset scale routing', () => {
  it('routes deterministic tiers and respects a tighter schema ceiling', () => {
    expect(assessScale(1_000, 4).route).toBe('main');
    expect(assessScale(5_000, 4).route).toBe('worker');
    expect(assessScale(125_000, 4).route).toBe('worker-wasm');
    expect(assessScale(250_001, 4).route).toBe('downsample');
    expect(assessScale(300_000, 4, { schemaMaxRows: 50_000 })).toMatchObject({
      tier: 'over-limit',
      route: 'downsample',
      maxRecommendedRows: 50_000,
    });
    expect(assessScale(10_000, 250).warnings.some((w) => w.startsWith('Wide table'))).toBe(true);
    expect(formatScaleLabel(assessScale(1_234, 5))).toBe('1,234 × 5');
  });
});

describe('ingestion quality benchmark', () => {
  const schema: TabularDataSchema = {
    rowSchema: {
      type: 'object',
      properties: {
        a: { type: 'number' }, b: { type: 'number' },
        c: { type: 'number' }, d: { type: 'string' },
      },
    },
  };

  it('summarizes 50k rows in bounded time with deterministic diagnostics', () => {
    const rows: TabularRow[] = Array.from({ length: 50_000 }, (_, i) => ({
      a: i,
      b: i % 100 === 0 ? '' : i * 0.5,
      c: Number.isFinite(i) ? i / 1000 : 0,
      d: `g${i % 7}`,
    }));
    const t0 = performance.now();
    const first = summarizeDataQuality(rows, schema);
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(5_000);
    expect(first.rows).toBe(50_000);
    expect(first.columns).toBe(4);
    expect(first.missingCells).toBe(500);
    expect(summarizeDataQuality(rows, schema)).toEqual(first);
  });
});
