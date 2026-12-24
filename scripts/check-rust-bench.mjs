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
// Criterion's BencherReport uses `print!` for the `test <name> ... ` prefix and
// `println!` for `bench: ...`. When stdout is a pipe, line buffering can split
// the pair across two lines; normalize CRLF/ANSI and accept both layouts.
const esc = String.fromCharCode(27);
const ansi = new RegExp(`${esc}\\[[0-9;]*m`, 'g');
const normalized = input.replace(ansi, '').replace(/\r\n?/g, '\n');
const measured = new Map();
const unitToMs = { ns: 1e-6, us: 1e-3, 'µs': 1e-3, ms: 1, s: 1e3 };
const value = '([\\d,]+(?:\\.\\d+)?)';
const unit = '(ns|us|µs|ms|s)';
const sameLine = new RegExp(
  `^test\\s+(\\S+)\\s+\\.\\.\\.\\s+bench:\\s+${value}\\s*${unit}\\/iter`,
  'gm',
);
// Criterion may print baseline-load diagnostics between `test <name> ... `
// and `bench: ...`, so the name prefix must not require end-of-line.
const nameLine = /^test\s+(\S+)\s+\.\.\./gm;

function record(name, raw, u) {
  const ms = Number(raw.replace(/,/g, '')) * unitToMs[u];
  if (Number.isFinite(ms)) measured.set(name, ms);
}

for (const match of normalized.matchAll(sameLine)) {
  record(match[1], match[2], match[3]);
}
// Only fall back to the split layout for names not already captured above;
// bound the search to the segment before the next `test ` line.
const nameMatches = [...normalized.matchAll(nameLine)];
for (let i = 0; i < nameMatches.length; i += 1) {
  const match = nameMatches[i];
  if (measured.has(match[1])) continue;
  const end = i + 1 < nameMatches.length ? nameMatches[i + 1].index : normalized.length;
  const segment = normalized.slice(match.index + match[0].length, end);
  const next = segment.match(new RegExp(`^bench:\\s+${value}\\s*${unit}\\/iter`, 'm'));
  if (next) record(match[1], next[1], next[2]);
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

function reportDiagnostic(label) {
  const lines = normalized.split('\n').filter((l) => /bench:|^test\s/i.test(l)).slice(0, 12);
  if (!lines.length) return;
  console.error(`  ${label}:\n` + lines.map((l) => `    ${l}`).join('\n'));
  console.error(`::error title=Rust benchmark output::${lines.join(' | ').slice(0, 1200)}`);
}

if (measured.size === 0) {
  console.error('✗ no benchmark results parsed; check cargo bench flags');
  reportDiagnostic('raw lines');
  process.exit(1);
}
if (failed > 0) {
  reportDiagnostic('parsed lines');
  process.exit(1);
}
console.log('✓ Rust performance budget passed.');
