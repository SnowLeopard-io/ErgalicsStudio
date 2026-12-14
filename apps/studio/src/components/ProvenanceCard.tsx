import { Button, IconButton } from '@ergalics/ui';
import { useState } from 'react';
import { useLocale, useT } from '@/i18n';
import { Modal } from '@/components/Modal';
import { displayMetricLabel } from './metric-label';
import { ChevronDownIcon, ClipboardIcon, DownloadIcon, RefreshIcon } from '@/components/icons';
import { useResultStore } from '@/stores/resultStore';
import { usePluginStore } from '@/stores/pluginStore';
import { useProjectStore } from '@/stores/projectStore';
import { useAppStore } from '@/stores/appStore';
import { downloadBlob } from '@/core/download';
import { saveTextArtifact } from '@/core/workspace-artifacts';
import { bilingualMethodDescription } from '@/core/result/methods';
import { buildReproductionScript } from '@/core/result/reproduceScript';
import { metricDisplayText } from '@/core/result/format';
import { reproduceResult, type ReproductionOutcome } from '@/core/result/reproduction';

interface Props {
  resultId: string;
  onClose: () => void;
}

type CopyKind = 'method' | 'id' | 'hash';

/** FR-3: full, two-click provenance for one computation. */
export function ProvenanceCard({ resultId, onClose }: Props) {
  const t = useT();
  const { locale } = useLocale();
  const record = useResultStore((s) => s.records.find((r) => r.resultId === resultId));
  const publishResult = useResultStore((s) => s.publishResult);
  const name = usePluginStore((s) => s.registry.find((p) => p.id === record?.pluginId)?.name);
  const project = useProjectStore((s) => s.project);
  const notify = useAppStore((s) => s.notify);
  const [outcome, setOutcome] = useState<ReproductionOutcome | null>(null);
  const [copied, setCopied] = useState<CopyKind | null>(null);

  const copyText = async (text: string, kind: CopyKind) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.setTimeout(() => setCopied((c) => (c === kind ? null : c)), 1600);
    } catch {
      void downloadBlob(
        `${record?.resultId ?? 'result'}-${kind}.txt`,
        text,
        'text/plain;charset=utf-8',
      );
    }
  };

  if (!record) {
    return (
      <Modal
        open title={t('prov.title')} onClose={onClose}
        footer={<Button onClick={onClose}>{t('prov.close')}</Button>}
      >
        {t('prov.noRecord')}
      </Modal>
    );
  }

  const warnings = record.metrics.filter((m) => m.severity === 'warn' || m.severity === 'error');
  const copyMethod = () => void copyText(bilingualMethodDescription(record), 'method');
  const reproduce = () => setOutcome(reproduceResult(record, publishResult));
  const downloadScript = () =>
    void downloadBlob(
      `reproduce-${record.resultId}.py`,
      buildReproductionScript(record),
      'text/x-python;charset=utf-8',
    );
  // Workspace channel of the reproduction script — mirrors the ExportArtifacts
  // dual-channel convention (download + save-to-workspace) used everywhere.
  const saveScript = async () => {
    if (!project) {
      notify('error', t('labs.no_project'));
      return;
    }
    try {
      const path = await saveTextArtifact(
        project,
        'code',
        `reproduce-${record.resultId}.py`,
        buildReproductionScript(record),
      );
      notify('success', t('labs.saved_ws', { path }));
    } catch {
      notify('error', t('labs.save_failed'));
    }
  };

  const copyButton = (value: string, kind: 'id' | 'hash', label: string) => (
    <IconButton
      className="prov-mini"
      title={t('prov.copy')}
      aria-label={`${t('prov.copy')} ${label}`}
      onClick={() => void copyText(value, kind)}
    >
      {copied === kind ? t('prov.copiedShort') : <ClipboardIcon size={14} />}
    </IconButton>
  );

  return (
    <Modal
      open className="prov-modal" title={t('prov.title')} onClose={onClose} width={928}
      footer={
        <>
          <Button variant="primary" onClick={copyMethod}>
            <ClipboardIcon size={15} />
            {copied === 'method' ? t('prov.copied') : t('prov.copyMethod')}
          </Button>
          <Button onClick={reproduce}><RefreshIcon size={15} />{t('prov.reproduce')}</Button>
          <Button onClick={downloadScript}><DownloadIcon size={15} />{t('prov.downloadScript')}</Button>
          <Button onClick={() => void saveScript()}>{t('prov.saveScript')}</Button>
          <Button variant="ghost" onClick={onClose}>{t('prov.close')}</Button>
        </>
      }
    >
      <div className="prov-head">
        {name && name !== record.pluginId && <strong>{name}</strong>}
        <code>{record.pluginId}</code>
        <span>v{record.pluginVersion}</span>
      </div>
      <div className="prov-body">
        <div className="prov-summary">
          <section className="prov-record">
            <h3>{t('prov.overview')}</h3>
            <dl>
              <dt>{t('prov.resultId')}</dt>
              <dd>
                <code>{record.resultId}</code>
                {copyButton(record.resultId, 'id', t('prov.resultId'))}
              </dd>
              <dt>{t('prov.createdAt')}</dt>
              <dd><time dateTime={record.createdAt}>{new Date(record.createdAt).toLocaleString(locale)}</time></dd>
              <dt>{t('prov.environment')}</dt>
              <dd>
                <span>{record.environment.appVersion}</span>
                <span>{record.environment.backend}</span>
                <span>{record.environment.locale}</span>
              </dd>
              <dt>{t('prov.seed')}</dt>
              <dd>{record.seed ?? t('prov.notRecorded')}</dd>
            </dl>
            <h3>{t('prov.input')}</h3>
            <dl>
              <dt>{t('prov.dataHash')}</dt>
              <dd>
                {record.input.dataHash ? (
                  <>
                    <code>{record.input.dataHash}</code>
                    {copyButton(record.input.dataHash, 'hash', t('prov.dataHash'))}
                  </>
                ) : t('prov.notRecorded')}
              </dd>
              {record.input.sources.map((source) => (
                <div key={`${source.name}:${source.hash}`}>
                  <dt>{source.name}</dt>
                  <dd><code>{source.hash}</code></dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="prov-results">
            <h3>{t('prov.metrics')}</h3>
            <ul className="prov-metrics">
              {record.metrics.map((m) => (
                <li key={m.key} className={`prov-metric sev-${m.severity ?? 'info'}`} title={m.hint}>
                  <span>{displayMetricLabel(record.pluginId, m.key, m.label, locale === 'zh-CN')}</span>
                  <span className="prov-metric-value">{metricDisplayText(m)}</span>
                </li>
              ))}
            </ul>
            {warnings.length === 0 ? (
              <p className="prov-no-warnings">{t('prov.noWarnings')}</p>
            ) : (
              <ul className="prov-warnings" aria-label={t('prov.warnings')}>
                {warnings.map((m) => (
                  <li key={m.key} className={`sev-${m.severity}`}>
                    <strong>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
                        <path d="M12 3 1.8 21h20.4L12 3zM12 9v5m0 2v2" />
                      </svg>
                      {m.severity === 'error' ? t('prov.error') : t('prov.warn')} · {m.label}
                    </strong>
                    {m.hint && <p>{m.hint}</p>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <details className="prov-section">
          <summary>{t('prov.params')} <ChevronDownIcon size={16} /></summary>
          <pre className="prov-pre">{JSON.stringify(record.params, null, 2)}</pre>
        </details>
        {(record.artifacts.length > 0 || !!record.benchmarks?.length) && (
          <section className="prov-section">
            <h3>{t('prov.artifacts')}</h3>
            {record.artifacts.map((a) => (
              <div key={`${a.kind}:${a.name}`} className="prov-row">
                <span>{a.kind}</span><span>{a.name}</span><code>{a.hash}</code>
              </div>
            ))}
            {record.benchmarks?.map((b) => (
              <div key={b.id} className="prov-row">
                <span>{b.id}</span><span>{b.detail}</span>
                <strong className={b.passed ? 'prov-pass' : 'prov-fail'}>{b.passed ? 'PASS' : 'FAIL'}</strong>
              </div>
            ))}
          </section>
        )}

        <details className="prov-section">
          <summary>{t('prov.methods')} <ChevronDownIcon size={16} /></summary>
          <pre className="prov-pre prov-method">{bilingualMethodDescription(record)}</pre>
          <Button variant="ghost" size="sm" onClick={copyMethod}>
            <ClipboardIcon size={14} /> {copied === 'method' ? t('prov.copiedShort') : t('prov.copy')}
          </Button>
        </details>

        {outcome && (
          <section className="prov-section" aria-live="polite">
            <h3>{t('prov.reproducedAs')}</h3>
            <code>{outcome.record.resultId}</code>
            <table className="prov-table">
              <thead>
                <tr><th>{t('prov.metrics')}</th><th>{t('prov.comparison')}</th><th>{t('prov.matched')}</th></tr>
              </thead>
              <tbody>
                {outcome.comparison.map((row) => (
                  <tr key={row.key} className={row.matched ? '' : 'prov-fail'}>
                    <td>{row.label}</td>
                    <td><code>{row.original} → {row.reproduced}</code></td>
                    <td>{row.matched ? t('prov.matched') : t('prov.mismatched')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {outcome.unverifiable.length > 0 && (
              <>
                <h4>{t('prov.unverifiable')}</h4>
                <ul className="prov-warn-list">
                  {outcome.unverifiable.map((note) => <li key={note}>{note}</li>)}
                </ul>
              </>
            )}
          </section>
        )}
      </div>
    </Modal>
  );
}
