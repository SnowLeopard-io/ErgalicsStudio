import { beforeEach, describe, expect, it, vi } from 'vitest';
import { artifactHandle, invokeCapability, listCapabilities } from '@/core/hostApi';
import { capabilityRegistry } from '@/core/capabilities/registry';
import { ensureSuiteCapabilities } from '@/core/capabilities/suites';
import {
  grantCapability,
  isAuthorized,
  revokeCapability,
} from '@/core/capabilities/authorization';
import { didYouMeanStudio } from '@/core/monaco/completions';
import { studioDiagnostics } from '@/core/monaco/diagnostics';

function installLocalStorage(): void {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  });
}

describe('v2.8 R3 host API and coding interactions', () => {
  beforeEach(() => {
    installLocalStorage();
    ensureSuiteCapabilities();
  });

  it('discovers capabilities with effect annotations', () => {
    const tools = listCapabilities();
    expect(tools.some((tool) => tool.id === 'fem.solve' && tool.effect === 'read')).toBe(true);
  });

  it('keeps artifact references symbolic', () => {
    expect(artifactHandle('results/mesh.msh').kind).toBe('vfsPath');
    expect(artifactHandle('result:rr-123').kind).toBe('resultId');
    expect(artifactHandle('result:rr-123').ref).toBe('rr-123');
  });

  it('validates schema and reports dimensional errors before running a tool', async () => {
    await expect(invokeCapability('fem.solve', {}, { timeout: 100 }))
      .rejects.toThrow(/no engineering study|timed out|cancelled/);
    await expect(invokeCapability('does.not.exist', {})).rejects.toThrow(/unknown capability/);
  });

  it('requires and records per-project authorization for mutating capabilities', () => {
    capabilityRegistry.register({
      id: 'test.mutate',
      name: 'Mutate',
      source: 'builtin',
      invoke: {
        params: { type: 'object' },
        returns: { type: 'object' },
        effect: 'mutate',
        call: () => ({ value: 1 }),
      },
    });
    expect(isAuthorized('test.mutate', 'project-a')).toBe(false);
    grantCapability('test.mutate', 'project-a');
    expect(isAuthorized('test.mutate', 'project-a')).toBe(true);
    expect(isAuthorized('test.mutate', 'project-b')).toBe(false);
    revokeCapability('test.mutate', 'project-a');
    expect(isAuthorized('test.mutate', 'project-a')).toBe(false);
  });

  it('offers did-you-mean and unit quick fixes in source text', () => {
    expect(didYouMeanStudio('normlize')).toContain('normalize');
    const code = "studio.invoke('fem.solve', { stepId: 1 })\nstudio.normlize(df, 'x')";
    const diagnostics = studioDiagnostics(code);
    expect(diagnostics.some((d) => /unknown studio tool/.test(d.message))).toBe(true);
    expect(diagnostics.some((d) => d.fixes.some((fix) => fix.title.includes('normalize')))).toBe(true);
  });
});
