import { describe, expect, it } from 'vitest';
import { MemoryVfs } from '@/core/vfs';
import {
  loadUserPromptPacks,
  resolveActivePacks,
  saveUserPromptPacks,
  validatePromptPack,
} from '@/core/ai/promptPackWorkspace';
import type { PromptPack } from '@/core/ai/promptPacks';

const PACK: PromptPack = {
  id: 'engineering',
  source: 'user',
  priority: 100,
  label: { zh: '我的结构约定', en: 'My structures rules' },
  units: [{ zh: '全部用 SI。', en: 'Use SI throughout.' }],
  workflow: [{ zh: '先查约束。', en: 'Check constraints first.' }],
  pitfalls: [{ zh: '别忘自重。', en: 'Do not forget self-weight.' }],
};

describe('workspace prompt packs', () => {
  it('round-trips custom packs through .prompt-pack.json', async () => {
    const vfs = new MemoryVfs();
    await saveUserPromptPacks([PACK], 'p1', vfs);
    expect(await loadUserPromptPacks('p1', vfs)).toEqual([PACK]);
    expect(await loadUserPromptPacks('missing', vfs)).toEqual([]);
  });

  it('rejects packs that smuggle executable capability', async () => {
    expect(validatePromptPack({ ...PACK, code: 'fetch("/x")' })).toContain('forbidden key: code');
    expect(validatePromptPack({ ...PACK, tools: ['run_code'] })).toContain('forbidden key: tools');
    const vfs = new MemoryVfs();
    await expect(saveUserPromptPacks([{ ...PACK, script: 'x' } as PromptPack], 'p1', vfs))
      .rejects.toThrow(/forbidden key: script/);
  });

  it('injects the active plugin discipline and lets the workspace pack win', async () => {
    const vfs = new MemoryVfs();
    await saveUserPromptPacks([PACK], 'p1', vfs);
    const resolution = await resolveActivePacks('p1', 'example.fem-lab', vfs);

    expect(resolution.active.map((p) => p.id)).toEqual(['engineering']);
    expect(resolution.active[0]?.source).toBe('user');
    expect(resolution.active[0]?.label.zh).toBe('我的结构约定');
  });
});
