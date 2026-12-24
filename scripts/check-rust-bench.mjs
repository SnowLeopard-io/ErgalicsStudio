#!/usr/bin/env node
// ===========================================================================
// Check `cargo bench --bench numeric -- --output-format bencher` output
// against the loose regression ceilings in bench/baseline.rust.json.
// ===========================================================================

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const baseline = JSON.parse(readFileSync(join(root, 'bench', 'baseline.rust.json'), 'utf8'));

let input = '';
for await (const chunk of process.stdin) input += chunk;
const measured = new Map();
const pattern = /^test\s+(\S+)\s+\.\.\.\s+bench:\s+([\d,]+)\s+ns\/iter/mg;
for (const match of input.matchAll(pattern)) {
  measured.set(match[1], Number(match[2].replace(/,/g, '')) / 1e6);
}

let failed = 0;
for (const [metric, spec] of Object.entries(baseline.metrics)) {
  const name = metric.replace(/^rust\./, '').replace(/_ms$/, '');
  const ms = measured.get(name);
  if (ms === undefined) {
    console.error(`✗ ${name}: missing from cargo bench output`);
    failed += 1;
    continue;
  }
  const ok = ms <= spec.ci_max_ms;
  console.log(`${ok ? '✓' : '✗'} ${name}: ${ms.toFixed(3)} ms (budget ≤ ${spec.ci_max_ms} ms, baseline ${spec.value} ms)`);
  if (!ok) failed += 1;
}

if (measured.size === 0) {
  console.error('✗ no benchmark results parsed; check cargo bench flags');
  process.exit(1);
}
if (failed > 0) process.exit(1);
console.log('✓ Rust performance budget passed.');
