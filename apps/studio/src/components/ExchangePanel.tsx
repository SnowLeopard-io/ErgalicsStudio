// ==========================================================================
// Single-file exchange controls (v2.6 R3.1) — export / share / import
// ==========================================================================

import { useRef, useState } from 'react';
import { useT } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { usePluginStore } from '@/stores/pluginStore';
import { usePlanStore } from '@/stores/planStore';
import { useProjectStore } from '@/stores/projectStore';
import { useReviewStore } from '@/stores/reviewStore';
import { getVfs } from '@/core/vfs';
import { downloadBlob } from '@/core/download';
import { getSessionAuditKey } from '@/core/result/auditSignature';
import {
  buildErgalicsFile,
  importErgalicsFile,
  verifyErgalicsFile,
  type ErgFileOptions,
} from '@/core/package/ergalicsFile';
import { decodeShareLink, encodeShareLink, shareLinkFits } from '@/core/package/shareLink';

function archiveOptions(): ErgFileOptions {
  return {
    vfs: getVfs(),
    auditKey: getSessionAuditKey(),
    agentPlan: usePlanStore.getState().plan,
    plugins: usePluginStore.getState().registry.map((entry) => ({
      id: entry.id,
      version: entry.version,
      enabled: entry.loaded,
    })),
    reproLock: true,
    integrity: true,
  };
}

export function ExchangePanel() {
  const t = useT();
  const notify = useAppStore((s) => s.notify);
  const project = useProjectStore((s) => s.project);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const exportFile = async () => {
    if (!project || busy) return;
    setBusy(true);
    try {
      const bytes = await buildErgalicsFile(project, archiveOptions());
      const verified = verifyErgalicsFile(bytes);
      if (!verified.ok) throw new Error(verified.issues.join('; '));
      const safe = project.name.replace(/[^\w.-]+/g, '_') || 'project';
      downloadBlob(`${safe}.ergalics`, bytes, 'application/zip');
      notify('success', t('exchange.verified', { n: verified.manifest?.replay.length ?? 0 }));
    } catch (err) {
      notify('error', t('exchange.failed', { reason: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(false);
    }
  };

  const share = async () => {
    if (!project || busy) return;
    setBusy(true);
    try {
      const bytes = await buildErgalicsFile(project, archiveOptions());
      const url = encodeShareLink(bytes, window.location.href);
      if (!shareLinkFits(url)) {
        notify('warning', t('exchange.link_too_long'));
        return;
      }
      await navigator.clipboard.writeText(url);
      notify('success', t('exchange.link_copied'));
    } catch (err) {
      notify('error', t('exchange.failed', { reason: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(false);
    }
  };

  const importArchive = async (file: File) => {
    setBusy(true);
    try {
      let bytes = new Uint8Array(await file.arrayBuffer());
      if (file.name.endsWith('.url') || file.name.endsWith('.txt')) {
        bytes = decodeShareLink(await file.text()) ?? bytes;
      }
      const verified = verifyErgalicsFile(bytes);
      if (!verified.ok) throw new Error(verified.issues.join('; '));
      const imported = importErgalicsFile(bytes);
      if (imported.manifest.review) {
        useReviewStore.getState().open(imported.manifest);
        notify('success', t('exchange.review_opened'));
        return;
      }
      await useProjectStore.getState().loadProjectFromText(imported.projectText);
      const opened = useProjectStore.getState().project;
      if (opened) {
        const vfs = getVfs();
        const root = `/ergalics-projects/${opened.id}`;
        for (const entry of imported.files) {
          try {
            await vfs.writeFile(root, entry.path, entry.content);
          } catch {
            // One unreadable member must not abort the whole import.
          }
        }
      }
      notify('success', t('exchange.imported'));
    } catch (err) {
      notify('error', t('exchange.failed', { reason: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <section className="supplement-exchange">
      <h3 className="ai-setting-title">{t('exchange.title')}</h3>
      <div className="ai-plan-actions">
        <button type="button" className="btn btn-sm btn-primary" disabled={!project || busy} onClick={() => void exportFile()}>
          {t('exchange.export')}
        </button>
        <button type="button" className="btn btn-sm" disabled={!project || busy} onClick={() => void share()}>
          {t('exchange.share')}
        </button>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => inputRef.current?.click()}>
          {t('exchange.import')}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".ergalics,.zip,.url,.txt"
          aria-label={t('exchange.import')}
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void importArchive(file);
          }}
        />
      </div>
    </section>
  );
}
