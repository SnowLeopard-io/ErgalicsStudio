import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUILTIN_PLUGINS } from '@ergalics/plugins/builtin';
import { PLUGIN_DISCIPLINES } from '@ergalics/plugins/categories';
import { BUILTIN_PLUGIN_STATS } from '@ergalics/plugins/builtin-stats';

/**
 * The welcome panel and the docs catalog both quote plugin totals. Those
 * numbers used to be typed by hand and silently drifted (163 vs 165). The
 * generated stats module is the single source of truth; this test fails when
 * it lags behind the registry or when a README quotes a different number.
 */
describe('builtin plugin stats', () => {
  it('matches the live registry', () => {
    expect(BUILTIN_PLUGIN_STATS.total).toBe(BUILTIN_PLUGINS.length);
    expect(BUILTIN_PLUGIN_STATS.disciplines).toBe(PLUGIN_DISCIPLINES.length);
    expect(BUILTIN_PLUGIN_STATS.autoload + BUILTIN_PLUGIN_STATS.manual).toBe(
      BUILTIN_PLUGIN_STATS.total,
    );
  });

  it('matches the generated docs catalog', () => {
    const catalog = readFileSync('apps/docs/technical/12-plugin-catalog.md', 'utf8');
    expect(catalog).toContain(
      `**${BUILTIN_PLUGIN_STATS.total} built-in plugins**`,
    );
    expect(catalog).toContain(
      `**${BUILTIN_PLUGIN_STATS.autoload}** scientific/analysis plugins`,
    );
  });

  it('keeps the README totals in sync', () => {
    const en = readFileSync('README.md', 'utf8');
    const zh = readFileSync('README.zh-CN.md', 'utf8');
    expect(en).toContain(`${BUILTIN_PLUGIN_STATS.total} built-in plugins`);
    expect(en).toContain(`${BUILTIN_PLUGIN_STATS.disciplines} discipline groups`);
    expect(zh).toContain(`${BUILTIN_PLUGIN_STATS.total} 个内置插件`);
    expect(zh).toContain(`${BUILTIN_PLUGIN_STATS.disciplines} 个学科分组`);
  });
});
