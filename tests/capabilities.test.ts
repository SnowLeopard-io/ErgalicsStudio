import { describe, it, expect } from 'vitest';
import { CapabilityRegistry, capabilityRegistry } from '@/core/capabilities/registry';
import { pluginCapability, capabilitySummary } from '@/core/capabilities/pluginBridge';
import { ensureBuiltinCapabilities, SUITE_CAPABILITIES } from '@/core/capabilities/builtins';
import { ToolRegistry } from '@/core/ai/tools/registry';
import { textResult } from '@/core/ai/tools/types';

describe('v2.8 R1.1 unified capability registry', () => {
  it('publishes independent ui / invoke / handoff views over one table', () => {
    const registry = new CapabilityRegistry();
    registry.registerAll([
      {
        id: 'fem.solve',
        name: 'FEM Solve',
        source: 'suite',
        icon: 'solver',
        invoke: {
          params: { type: 'object', required: ['model'] },
          returns: { type: 'object' },
          effect: 'read',
        },
        handoff: { accepts: ['mesh'], emits: ['result'] },
      },
      {
        id: 'figure.studio',
        name: 'Figure Studio',
        source: 'builtin',
        handoff: { accepts: ['figure', 'result'] },
      },
    ]);

    expect(registry.filterUi()).toHaveLength(0);
    expect(registry.filterInvoke().map((d) => d.id)).toEqual(['fem.solve']);
    expect(registry.targetsFor('mesh').map((d) => d.id)).toEqual(['fem.solve']);
    expect(registry.targetsFor('figure').map((d) => d.id)).toEqual(['figure.studio']);
    expect(registry.sourcesFor('result').map((d) => d.id)).toEqual(['fem.solve']);
    expect(capabilitySummary(registry.get('fem.solve')!)).toContain('model');
  });

  it('lets the agent tool registry read from a capability table without call-site changes', async () => {
    const registry = new CapabilityRegistry();
    registry.register({
      id: 'cas.simplify',
      name: 'Simplify',
      source: 'builtin',
      invoke: {
        params: { type: 'object', properties: { expr: { type: 'string' } }, required: ['expr'] },
        returns: { type: 'string' },
        effect: 'read',
        handler: (args) => textResult(String(args.expr)),
      },
    });
    const tools = new ToolRegistry(registry);
    expect(tools.size()).toBe(1);
    expect(tools.list()[0]?.name).toBe('cas.simplify');
    const result = await tools.invoke('cas.simplify', { expr: 'x+1' });
    expect(result.content[0]).toEqual({ type: 'text', text: 'x+1' });
    tools.unregister('cas.simplify');
    expect(tools.size()).toBe(0);
  });

  it('turns plugin manifest declarations into handoff descriptors', () => {
    const desc = pluginCapability({
      id: 'example.stats-bayes',
      name: 'Bayesian Inference',
      accepts: ['csv'],
      emits: ['figure', 'result'],
    });
    expect(desc.source).toBe('plugin');
    expect(desc.handoff).toEqual({ accepts: ['csv'], emits: ['figure', 'result'] });
    expect(pluginCapability({ id: 'undeclared', name: 'Undeclared' }).handoff).toBeUndefined();
  });

  it('keeps every built-in suite in the shared table', () => {
    ensureBuiltinCapabilities();
    expect(SUITE_CAPABILITIES.length).toBeGreaterThan(40);
    expect(capabilityRegistry.filterUi().map((d) => d.id)).toEqual(
      SUITE_CAPABILITIES.map((d) => d.id),
    );
    expect(capabilityRegistry.get('fem.solve')).toBeUndefined();
  });
});
