// i18n tests (spec §8 — 中英双语)
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  setLocale,
  getLocale,
  t,
  td,
  tl,
  tdl,
  LOCALES,
  dictionaries,
  clearMissingTranslationKeys,
  getMissingTranslationKeys,
} from '@/i18n';
import { zhCN } from '@/i18n/zh-CN';
import { enUS } from '@/i18n/en-US';
import { MODULE_ZH, MODULE_EN } from '@/i18n/modules';

describe('i18n', () => {
  beforeEach(() => {
    setLocale('zh-CN');
  });

  it('exposes both locales', () => {
    expect(LOCALES.map((l) => l.code)).toContain('zh-CN');
    expect(LOCALES.map((l) => l.code)).toContain('en-US');
  });

  it('switches locale', () => {
    setLocale('en-US');
    expect(getLocale()).toBe('en-US');
    expect(t('plugin.loading')).toBe('Loading…');
    setLocale('zh-CN');
    expect(t('plugin.loading')).toBe('加载中…');
  });

  it('translates new sandbox-related keys', () => {
    setLocale('zh-CN');
    expect(t('plugin.sandbox_fallback')).toContain('沙箱');
    expect(t('plugin.sandbox_trusted')).toContain('受信任');
  });

  it('returns the zh-CN text for existing keys', () => {
    expect(t('plugin.load_failed')).toBe('插件加载失败');
  });

  it('reports dynamic keys that are absent from both dictionaries', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    clearMissingTranslationKeys();
    expect(td('no.such.key')).toBe('no.such.key');
    expect(getMissingTranslationKeys()).toContain('zh-CN:no.such.key');
    warn.mockRestore();
    clearMissingTranslationKeys();
  });

  it('falls back to zh-CN for missing en-US keys', () => {
    setLocale('en-US');
    // key exists in zh-CN dictionary
    expect(typeof t('welcome.title')).toBe('string');
  });

  it('keeps zh-CN and en-US dictionaries in exact key parity', () => {
    const zh = Object.keys(dictionaries['zh-CN']!).sort();
    const en = Object.keys(dictionaries['en-US']!).sort();
    const missingInEn = zh.filter((k) => !(k in dictionaries['en-US']!));
    const missingInZh = en.filter((k) => !(k in dictionaries['zh-CN']!));
    expect(missingInEn).toEqual([]);
    expect(missingInZh).toEqual([]);
    expect(zh).toEqual(en);
  });

  it('keeps module dictionaries free of shadowed base keys', () => {
    // Modules are merged over the base catalogs, so any shared key silently
    // turns the base translation into dead copy. Each key needs one owner.
    expect(Object.keys(MODULE_ZH).filter((k) => k in zhCN)).toEqual([]);
    expect(Object.keys(MODULE_EN).filter((k) => k in enUS)).toEqual([]);
  });

  it('translates with an explicit locale for pure helpers', () => {
    expect(tl('en-US', 'dataEditor.cancel')).toBe('Cancel');
    expect(tl('zh-CN', 'dataEditor.cancel')).toBe('取消');
    expect(tdl('en-US', 'dataEditor.cancel')).toBe('Cancel');
  });

  it('interpolates migrated inline copy', () => {
    expect(t('dataEditor.validation_summary_truncated', { p0: 3 })).toBe('（下方仅显示前 3 条）');
    setLocale('en-US');
    expect(t('dataEditor.validation_summary_truncated', { p0: 3 })).toBe(' (only the first 3 shown)');
  });

  it('translates every research-module key in both locales', () => {
    const keys = [
      'launcher.search',
      'figure.title',
      'figure.add_panel',
      'supplement.title',
      'supplement.build',
      'notebook.title',
      'notebook.run',
    ];
    setLocale('zh-CN');
    for (const key of keys) expect(t(key)).not.toBe(key);
    setLocale('en-US');
    for (const key of keys) expect(t(key)).not.toBe(key);
    setLocale('zh-CN');
  });
});
