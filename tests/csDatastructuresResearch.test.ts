import { describe, expect, it } from 'vitest';
import {
  avlBalanceReport,
  buildHeap,
  heapInvariantReport,
  runInvariantDiagnostics,
  runTreeOps,
  type TreeOp,
} from '../packages/plugins/src/builtin/cs/datastructures/kernel';

describe('cs-datastructures · AVL balance invariant', () => {
  it('keeps |bf| ≤ 1 after adversarial insertion orders', () => {
    for (const n of [1, 7, 15, 63]) {
      const asc: TreeOp[] = Array.from({ length: n }, (_, i) => ({ op: 'insert' as const, value: i + 1 }));
      for (const ops of [asc, [...asc].reverse()]) {
        const report = avlBalanceReport(runTreeOps(ops, 'avl').at(-1)!.root);
        expect(report.passed, `n=${n}: bf=${report.maxAbsBalance}`).toBe(true);
        expect(report.maxAbsBalance).toBeLessThanOrEqual(1);
        expect(report.nodeCount).toBe(n);
      }
    }
  });

  it('flags an ascending raw BST as unbalanced (negative control)', () => {
    const ops: TreeOp[] = Array.from({ length: 15 }, (_, i) => ({ op: 'insert' as const, value: i + 1 }));
    const report = avlBalanceReport(runTreeOps(ops, 'bst').at(-1)!.root);
    expect(report.passed).toBe(false);
    expect(report.violations).toBeGreaterThan(0);
  });

  it('handles the empty tree', () => {
    expect(avlBalanceReport(null)).toEqual({ nodeCount: 0, maxAbsBalance: 0, violations: 0, passed: true });
  });
});

describe('cs-datastructures · heap invariant', () => {
  it('parent ≥ child at every node after heapify', () => {
    for (const values of [[], [5], [3, 9, 2, 1, 7, 5, 8, 4, 6], [1, 1, 1, 1]]) {
      const report = heapInvariantReport(buildHeap(values).array);
      expect(report.passed, report.detail).toBe(true);
      expect(report.length).toBe(values.length);
    }
  });

  it('detects a violated max-heap', () => {
    expect(heapInvariantReport([1, 9, 3]).passed).toBe(false);
  });
});

describe('cs-datastructures · invariant diagnostics', () => {
  it('all four sweeps pass and are seed-reproducible', () => {
    const rows = runInvariantDiagnostics();
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r.passed, `${r.id}: ${r.detail}`).toBe(true);
    expect(runInvariantDiagnostics(7)).toEqual(runInvariantDiagnostics(7));
  });
});
