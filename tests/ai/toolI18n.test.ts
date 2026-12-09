// Every tool the assistant can call must have a user-facing name and
// description in both locales. Without this guard a newly registered tool
// silently falls back to its raw id + English schema text in the capability
// panel (e.g. `fem.solve` used to show up untranslated).
import { describe, expect, it } from 'vitest';
import { setLocale, t } from '@/i18n';
import { ensureHostToolsRegistered, toolRegistry } from '@/core/ai/tools';
import { ensureSuiteCapabilities } from '@/core/capabilities';

describe('agent tool i18n coverage', () => {
  it('localizes the name and description of every registered tool in both locales', () => {
    ensureHostToolsRegistered();
    ensureSuiteCapabilities();

    const tools = toolRegistry.list();
    expect(tools.length).toBeGreaterThan(0);

    for (const locale of ['zh-CN', 'en-US'] as const) {
      setLocale(locale);
      for (const tool of tools) {
        for (const field of ['name', 'desc'] as const) {
          const key = `agent.tool.${tool.name}.${field}`;
          expect(t(key), `${locale} ${key}`).not.toBe(key);
        }
      }
    }
    setLocale('zh-CN');
  });
});
