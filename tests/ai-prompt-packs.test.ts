import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PROMPT_PACKS,
  promptPackSections,
  resolvePromptPacks,
  signPromptPack,
  verifyPromptPack,
  type PromptPack,
} from '@/core/ai/promptPacks';
import { buildSystemPrompt } from '@/core/ai/protocol';

function customPack(overrides: Partial<PromptPack> = {}): PromptPack {
  return {
    id: 'engineering',
    source: 'user',
    priority: 100,
    label: { zh: '我的结构约定', en: 'My structures rules' },
    units: [{ zh: '一律用 SI。', en: 'Always use SI.' }],
    workflow: [{ zh: '先看约束。', en: 'Check constraints first.' }],
    pitfalls: [{ zh: '别忘自重。', en: 'Do not forget self-weight.' }],
    ...overrides,
  };
}

describe('domain prompt packs', () => {
  it('selects built-in packs by discipline and renders a bilingual domain layer', () => {
    const zh = resolvePromptPacks({ disciplines: ['engineering', 'chem'] });
    expect(zh.active.map((p) => p.id)).toEqual(['engineering', 'chem']);
    expect(zh.conflicts).toEqual([]);
    expect(promptPackSections('zh-CN', zh.active).join('\n')).toContain('结构与工程');
    expect(promptPackSections('en-US', zh.active).join('\n')).toContain('Structures & engineering');
  });

  it('lets user packs win by priority and reports equal-priority conflicts', () => {
    const mine = customPack();
    const resolved = resolvePromptPacks({ disciplines: ['engineering'], custom: [mine] });
    expect(resolved.active[0]?.source).toBe('user');
    expect(resolved.conflicts).toEqual([]);

    const market = customPack({ source: 'market', priority: 100, label: { zh: '市场包', en: 'Market pack' } });
    const conflicted = resolvePromptPacks({
      disciplines: ['engineering'],
      custom: [mine],
      market: [market],
    });
    expect(conflicted.conflicts).toContain('engineering: 我的结构约定 / 市场包');
  });

  it('appends the domain layer to the unchanged base prompt', () => {
    const base = buildSystemPrompt('zh-CN', { canOperate: true, vision: false });
    const withPack = buildSystemPrompt('zh-CN', {
      canOperate: true,
      vision: false,
      packs: [BUILTIN_PROMPT_PACKS[0]!],
    });
    expect(withPack.startsWith(base)).toBe(true);
    expect(withPack).toContain('[结构与工程]');
    expect(withPack).toContain('网格收敛性自检');
  });

  it('signs a pack and rejects tampered or unsigned content', () => {
    const pack = customPack();
    const signed: PromptPack = { ...pack, signature: signPromptPack(pack, '11'.repeat(32)) };
    expect(verifyPromptPack(signed)).toEqual({ ok: true });

    const tampered: PromptPack = {
      ...signed,
      pitfalls: [{ zh: '被篡改', en: 'tampered' }],
    };
    expect(verifyPromptPack(tampered).reason).toBe('invalid-signature');
    expect(verifyPromptPack(pack)).toEqual({ ok: false, reason: 'unsigned' });
  });
});
