// ==========================================================================
// Domain prompt pack editor (v2.6 R2.2) — workspace JSON + effective layer
// ==========================================================================

import { Button, Textarea } from '@ergalics/ui';
import { useCallback, useEffect, useState } from 'react';
import { useT } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { usePluginStore } from '@/stores/pluginStore';
import { useProjectStore } from '@/stores/projectStore';
import {
  loadUserPromptPacks,
  resolveActivePacks,
  saveUserPromptPacks,
} from '@/core/ai/promptPackWorkspace';
import type { PromptPack, PromptPackResolution } from '@/core/ai/promptPacks';

const EMPTY_FILE = '{\n  "packs": []\n}\n';

export function AgentPromptPackPanel() {
  const t = useT();
  const notify = useAppStore((s) => s.notify);
  const projectId = useProjectStore((s) => s.project?.id);
  const [text, setText] = useState(EMPTY_FILE);
  const [resolution, setResolution] = useState<PromptPackResolution | null>(null);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    if (!projectId) {
      setText(EMPTY_FILE);
      setResolution(null);
      return;
    }
    const packs = await loadUserPromptPacks(projectId);
    setText(`${JSON.stringify({ packs }, null, 2)}\n`);
    setResolution(await resolveActivePacks(projectId, usePluginStore.getState().activeId));
  }, [projectId]);

  useEffect(() => {
    void reload().catch(() => undefined);
  }, [reload]);

  const save = async () => {
    setError('');
    if (!projectId) return;
    try {
      const parsed = JSON.parse(text) as { packs?: PromptPack[] };
      if (!parsed || !Array.isArray(parsed.packs)) throw new Error('packs must be an array');
      await saveUserPromptPacks(parsed.packs, projectId);
      await reload();
      notify('success', t('agent.pack.saved'));
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      setError(t('agent.pack.invalid', { reason }));
    }
  };

  return (
    <section className="ai-setting-group ai-pack">
      <h3 className="ai-setting-title">{t('agent.pack.title')}</h3>
      <div className="ai-plan-meta">{t('agent.pack.active')}</div>
      {resolution?.active.length ? (
        <ul className="ai-pack-list">
          {resolution.active.map((p) => (
            <li key={`${p.source}-${p.id}`}>
              {p.label.zh} / {p.label.en} <span className="ai-plan-kind">{p.source} · {p.id}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ai-policy-note">{t('agent.pack.none')}</p>
      )}
      {resolution && resolution.conflicts.length > 0 && (
        <p className="ai-policy-note" role="status">
          {t('agent.pack.conflicts', { list: resolution.conflicts.join('; ') })}
        </p>
      )}
      <label className="ai-field">
        <span>{t('agent.pack.editor')}</span>
        <p className="ai-policy-note">{t('agent.pack.hint')}</p>
        <Textarea unstyled
          className="ai-draft-code ai-pack-editor"
          rows={12}
          spellCheck={false}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      {error && <p className="ai-advice-text" role="alert">{error}</p>}
      <Button size="sm" variant="primary" onClick={() => void save()}>
        {t('agent.pack.save')}
      </Button>
    </section>
  );
}
