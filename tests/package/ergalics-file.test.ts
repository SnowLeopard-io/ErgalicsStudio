import { describe, expect, it } from 'vitest';
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import { createEmptyProject } from '@/types/project';
import { MemoryVfs } from '@/core/vfs';
import { createResultRecord } from '@/core/result/record';
import { createAuditSigningKey } from '@/core/result/auditSignature';
import { planFromPrompt } from '@/core/ai/plan';
import { createCell } from '@/core/notebook/notebook';
import {
  buildErgalicsFile,
  readErgalicsFile,
  verifyErgalicsFile,
} from '@/core/package/ergalicsFile';
import { replayFingerprint, replaySnapshot } from '@/core/package/replay';
import {
  decodeShareLink,
  encodeShareLink,
  shareLinkFits,
  SHARE_FRAGMENT_BUDGET,
} from '@/core/package/shareLink';

function makeProject() {
  const project = createEmptyProject('Exchange Study');
  project.state.results = [createResultRecord({ pluginId: 'agent.run_code', params: { step: 1 }, seed: 7 })];
  const cell = createCell('code', 'print(1)', 'python');
  cell.outputs = [{ kind: 'stdout', text: '1\n' }];
  project.state.notebook = { cells: [cell] };
  return project;
}

async function build() {
  return buildErgalicsFile(makeProject(), {
    vfs: new MemoryVfs(),
    integrity: true,
    auditKey: createAuditSigningKey('ab'.repeat(32)),
    agentPlan: planFromPrompt('扫材料模量 50–210 GPa'),
    plugins: [{ id: 'example.fem-lab', version: '1.0', enabled: true }],
    annotations: [{
      id: 'a1',
      target: { kind: 'cell', id: 'c1' },
      author: 'reviewer',
      text: 'Check the seed',
      createdAt: '2026-01-01T00:00:00.000Z',
    }],
    review: true,
  });
}

describe('.ergalics single-file exchange', () => {
  it('round-trips and verifies a portable archive', async () => {
    const bytes = await build();
    const read = readErgalicsFile(bytes);
    expect(read.issue).toBeUndefined();
    expect(read.manifest?.format).toBe('ergalics/1');
    expect(read.manifest?.review).toBe(true);
    expect(read.manifest?.plugins).toHaveLength(1);
    expect(read.manifest?.notebook).toHaveLength(1);
    expect(read.manifest?.replay).toHaveLength(1);

    const verified = verifyErgalicsFile(bytes);
    expect(verified.issues).toEqual([]);
    expect(verified.verified).toContain('notebook.json');
    expect(verified.verified).toContain('agent-plan.json');
    expect(verified.verified).toContain('audit-chain.json');
  });

  it('detects a tampered portable member', async () => {
    const entries = unzipSync(await build());
    const notebook = JSON.parse(strFromU8(entries['notebook.json']!));
    notebook[0].source = 'print(999)';
    entries['notebook.json'] = strToU8(JSON.stringify(notebook));
    const verified = verifyErgalicsFile(zipSync(entries, { level: 6 }));
    expect(verified.ok).toBe(false);
    expect(verified.issues).toContain('content mismatch: notebook.json');
  });

  it('replays a snapshot and rejects a fingerprint mismatch', async () => {
    const manifest = readErgalicsFile(await build()).manifest!;
    const good = await replaySnapshot(manifest.replay, (step) => ({
      ok: true,
      fingerprint: step.fingerprint,
    }));
    expect(good.ok).toBe(true);
    expect(good.steps[0]?.ok).toBe(true);

    const bad = await replaySnapshot(manifest.replay, () => ({
      ok: true,
      fingerprint: 'deadbeef',
    }));
    expect(bad.ok).toBe(false);
    expect(bad.mismatches).toBe(1);
    expect(bad.steps[0]?.error).toBe('fingerprint mismatch');
  });

  it('uses one fingerprint format for author snapshots and reviewer replays', async () => {
    const manifest = readErgalicsFile(await build()).manifest!;
    const authorOutputs = [{ kind: 'stdout', text: '1\n' }];
    // A reviewer-side kernel run reports the same observable text.
    const reviewerOutputs = [{ kind: 'stdout', text: '1\n' }];
    expect(replayFingerprint(reviewerOutputs)).toBe(replayFingerprint(authorOutputs));
    expect(manifest.replay[0]?.fingerprint).toBe(replayFingerprint(authorOutputs));
  });

  it('encodes and decodes a URL-shareable archive', async () => {
    const bytes = await build();
    const url = encodeShareLink(bytes, 'https://example.test/open');
    expect(decodeShareLink(url)).toEqual(bytes);
    expect(decodeShareLink('https://example.test/#other=1')).toBeNull();
    expect(shareLinkFits(url)).toBe(true);
    expect(shareLinkFits('x'.repeat(SHARE_FRAGMENT_BUDGET + 1))).toBe(false);

    const small = encodeShareLink(strToU8('{}'), 'https://example.test/open');
    expect(decodeShareLink(small)).toEqual(strToU8('{}'));
  });
});
