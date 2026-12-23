import { describe, it, expect } from 'vitest';
import { assessScale, formatScaleLabel, DEFAULT_MAX_RECOMMENDED_ROWS } from '@/core/data-schema/scaleLimits';

describe('data-schema scale limits and execution routing', () => {
  it('routes small tables to the main thread', () => {
    const a = assessScale(120, 8);
    expect(a.tier).toBe('small');
    expect(a.route).toBe('main');
    expect(a.warnings).toEqual([]);
    expect(formatScaleLabel(a)).toBe('120 × 8');
  });

  it('routes moderate tables to a Worker', () => {
    const a = assessScale(8_000, 10);
    expect(a.tier).toBe('moderate');
    expect(a.route).toBe('worker');
  });

  it('warns on large and over-limit tables and respects schema ceilings', () => {
    const large = assessScale(150_000, 12);
    expect(large.tier).toBe('large');
    expect(large.route).toBe('worker-wasm');
    expect(large.warnings.length).toBeGreaterThan(0);

    const over = assessScale(DEFAULT_MAX_RECOMMENDED_ROWS + 1, 5);
    expect(over.tier).toBe('over-limit');
    expect(over.route).toBe('downsample');
    expect(over.warnings[0]).toContain('downsample');

    const tight = assessScale(2_000, 3, { schemaMaxRows: 1_000 });
    expect(tight.tier).toBe('over-limit');
    expect(tight.maxRecommendedRows).toBe(1_000);
  });

  it('warns on wide tables without blocking them', () => {
    const a = assessScale(50, 250);
    expect(a.tier).toBe('small');
    expect(a.warnings.some((w) => w.includes('Wide table'))).toBe(true);
  });
});
