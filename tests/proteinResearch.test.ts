import { describe, expect, it } from 'vitest';
import {
  centralityStats,
  hypergeometricPmf,
  hypergeometricTail,
  networkEnrichment,
  runProteinResearchBenchmarks,
  type WNode,
} from '../packages/plugins/src/builtin/bio/protein/analytics';

const nodes: WNode[] = Array.from({ length: 10 }, (_, i) => ({ id: `P${i}`, name: `P${i}` }));

describe('protein · research diagnostics', () => {
  it('passes topology and enrichment benchmarks on closed-form graphs', () => {
    const checks = runProteinResearchBenchmarks();
    expect(checks.length).toBe(9);
    for (const c of checks) expect(c.pass, `${c.key}: relErr=${c.relErr}`).toBe(true);
  });

  it('computes the hypergeometric distribution exactly', () => {
    expect(hypergeometricPmf(3, 4, 10, 5)).toBeCloseTo(60 / 252, 12);
    expect(hypergeometricTail(3, 4, 10, 5)).toBeCloseTo(66 / 252, 12);
    expect(hypergeometricTail(0, 4, 10, 5)).toBe(1);
    expect(hypergeometricPmf(-1, 4, 10, 5)).toBe(0);
    expect(Number.isNaN(hypergeometricPmf(2, 12, 10, 5))).toBe(true);
  });

  it('restricts enrichment to nodes present in the network', () => {
    const selected = ['P0', 'P1', 'P2', 'P4', 'GHOST'];
    const term = ['P0', 'P1', 'P3', 'GHOST'];
    const r = networkEnrichment(nodes, selected, term);
    expect(r.population).toBe(10);
    expect(r.selected).toBe(4);
    expect(r.term).toBe(3);
    expect(r.overlap).toBe(2);
    expect(r.expected).toBeCloseTo(1.2, 12);
    expect(r.pValue).toBeCloseTo(hypergeometricTail(2, 3, 10, 4), 12);
  });

  it('computes Brandes betweenness and closeness on a star', () => {
    const edges = [1, 2, 3, 4].map((b) => ({ a: 0, b, weight: 1 }));
    const c = centralityStats(5, edges);
    expect(c.betweenness[0]).toBeCloseTo(1, 12);
    expect(Math.max(...c.betweenness.slice(1))).toBe(0);
    expect(c.closeness[0]).toBeCloseTo(1, 12);
    expect(c.closeness[1]).toBeCloseTo(4 / 7, 12);
    expect(c.degree[0]).toBe(1);
    expect(centralityStats(0, []).degree).toEqual([]);
  });
});
