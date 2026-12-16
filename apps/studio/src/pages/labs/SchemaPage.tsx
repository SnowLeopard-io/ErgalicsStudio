// ==========================================================================
// Ergalics Studio — Schema inference & validation page (/studio/schema).
//
// Standalone research tool over the pure core kernel (src/core/dataeng/schema):
// upload a CSV/JSON dataset, infer the table schema (types, missing/unique
// ratios, ranges, categories, primary-key candidates, functional
// dependencies, correlations), emit a draft-07 JSON Schema, validate a
// second dataset against it with a violation table, run schema-drift
// detection (colored by severity) and keep a serialisable data contract in
// localStorage. Academic, low-saturation style; global i18n only.
// ==========================================================================

import { Button } from '@ergalics/ui';
import { useEffect, useState } from 'react';
import { useT } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore } from '@/stores/projectStore';
import {
  deserializeContract,
  diffSchemas,
  inferSchema,
  parseDataRows,
  serializeContract,
  suggestContract,
  toJsonSchema,
  validateAgainstSchema,
} from '@/core/dataeng/schema';
import type { DataContract, DriftItem, TableSchema, ValidationResult } from '@/core/dataeng/schema';
import { resolveDataFile } from '@/core/dataFiles';
import { ToolShell } from '@/components/ToolShell';
import { ResearchPageHead } from '@/pages/research/ResearchPageHead';
import { ExportArtifacts } from '@/components/ExportArtifacts';
import { DataFilePickField } from '@/components/DataFilePickerModal';

const CONTRACT_KEY_PREFIX = 'ergalics:schema-contract';

/**
 * Storage key of the data contract for a project.
 *
 * The contract embeds the column names and types of a dataset — project
 * data. A single global key carried project A's schema into project B,
 * where the drift check then compared B's data against A's columns.
 */
function contractKey(projectId: string | null): string {
  return `${CONTRACT_KEY_PREFIX}:${projectId ?? 'no-project'}`;
}

const fmtPct = (v: number): string => `${(v * 100).toFixed(1)}%`;

/** Severity → inline color (error red / warning amber / info neutral). */
function sevColor(severity: string): string {
  if (severity === 'error') return 'var(--color-error, #b4544a)';
  if (severity === 'warning') return 'var(--color-warning, #c9a97f)';
  return 'var(--color-text-tertiary, #8b98a8)';
}

function loadSavedContract(projectId: string | null): DataContract | null {
  try {
    const raw = localStorage.getItem(contractKey(projectId));
    return raw ? deserializeContract(raw) : null;
  } catch {
    return null;
  }
}

export default function SchemaPage() {
  const t = useT();
  const notify = useAppStore((s) => s.notify);
  // The contract belongs to one project — it must be loaded from and saved
  // to that project's own slot.
  const projectId = useProjectStore((s) => s.project?.id ?? null);

  const [schema, setSchema] = useState<TableSchema | null>(null);
  const [sourceName, setSourceName] = useState('');
  const [error, setError] = useState('');
  const [secondName, setSecondName] = useState('');
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [drift, setDrift] = useState<DriftItem[] | null>(null);
  const [contract, setContract] = useState<DataContract | null>(() => loadSavedContract(projectId));
  const [contractSavedAt, setContractSavedAt] = useState('');

  // Switching projects swaps the contract: the old one described the other
  // project's columns.
  useEffect(() => {
    setContract(loadSavedContract(projectId));
    setContractSavedAt('');
  }, [projectId]);

  const parseUpload = (text: string, format: 'csv' | 'json') => {
    try {
      return parseDataRows(text, format);
    } catch (err) {
      setError(t('schema.parse_failed', { msg: err instanceof Error ? err.message : String(err) }));
      return null;
    }
  };

  const loadFirst = (name: string, text: string): void => {
    setError('');
    const format = /\.json$/i.test(name) ? 'json' : 'csv';
    const rows = parseUpload(text, format);
    if (!rows) return;
    setSchema(inferSchema(rows));
    setSourceName(name);
    // A new reference schema invalidates the previous comparison results.
    setValidation(null);
    setDrift(null);
    setSecondName('');
  };

  const onFirstFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    loadFirst(file.name, await file.text());
  };

  const onProjectFirst = async (name: string): Promise<void> => {
    const text = await resolveDataFile(name);
    if (text === undefined) {
      setError(t('profile.data_file_not_found', { file: name }));
      return;
    }
    loadFirst(name, text);
  };

  const loadSecond = (name: string, text: string): void => {
    if (!schema) return;
    setError('');
    const format = /\.json$/i.test(name) ? 'json' : 'csv';
    const rows = parseUpload(text, format);
    if (!rows) return;
    setSecondName(name);
    setValidation(validateAgainstSchema(rows, schema));
    setDrift(diffSchemas(schema, inferSchema(rows)));
  };

  const onSecondFile = async (file: File | undefined): Promise<void> => {
    if (!file || !schema) return;
    loadSecond(file.name, await file.text());
  };

  const onProjectSecond = async (name: string): Promise<void> => {
    if (!schema) return;
    const text = await resolveDataFile(name);
    if (text === undefined) {
      setError(t('profile.data_file_not_found', { file: name }));
      return;
    }
    loadSecond(name, text);
  };

  const saveContract = (): void => {
    if (!schema) return;
    const doc = suggestContract(schema);
    try {
      localStorage.setItem(contractKey(projectId), serializeContract(doc));
      setContract(doc);
      const savedAt = new Date().toLocaleString();
      setContractSavedAt(savedAt);
      notify('success', t('schema.contract_saved', { time: savedAt }));
    } catch {
      setError(t('schema.parse_failed', { msg: 'localStorage unavailable' }));
    }
  };

  const exportArtifacts = [
    {
      key: 'json-schema',
      label: t('schema.json_schema'),
      filename: `${sourceName.replace(/\.[^.]+$/, '') || 'schema'}.schema.json`,
      mime: 'application/json',
      dir: 'results' as const,
      disabled: !schema,
      content: () => (schema ? JSON.stringify(toJsonSchema(schema), null, 2) : null),
    },
    {
      key: 'contract',
      label: t('schema.contract_download'),
      filename: 'data-contract.json',
      mime: 'application/json',
      dir: 'results' as const,
      disabled: !contract,
      content: () => (contract ? serializeContract(contract) : null),
    },
  ];

  return (
    <ToolShell toolId="schema">
      <div className="analysis-body research-workspace">
        <ResearchPageHead toolId="schema" />
        <div className="analysis-row">
          <label className="btn">
            {t('schema.upload')}
            <input
              type="file"
              accept=".csv,.json"
              style={{ display: 'none' }}
              onChange={(e) => {
                void onFirstFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          <DataFilePickField
            value={sourceName}
            onChange={onProjectFirst}
            placeholderKey="analysis.select_file"
            allowClear={false}
          />
          {schema && (
            <span className="figures-panel-meta">
              {sourceName} · {t('schema.rows_label')} {schema.rowCount} · {t('schema.cols_label')}{' '}
              {schema.columnNames.length}
            </span>
          )}
        </div>
        {!schema && !error && <p className="analysis-note">{t('schema.no_source')}</p>}
        {error && <p className="analysis-error">{error}</p>}

        {schema && (
          <>
            <h4 className="share-section-title">{t('schema.overview')}</h4>
            <div className="schema-tablewrap">
              <table className="sweep-table">
                <thead>
                  <tr>
                    <th>{t('schema.col_name')}</th>
                    <th>{t('schema.col_type')}</th>
                    <th>{t('schema.col_nullable')}</th>
                    <th>{t('schema.col_missing')}</th>
                    <th>{t('schema.col_unique')}</th>
                    <th>{t('schema.col_range')}</th>
                    <th>{t('schema.col_categories')}</th>
                    <th>{t('schema.col_pattern')}</th>
                    <th>{t('schema.col_pk')}</th>
                  </tr>
                </thead>
                <tbody>
                  {schema.columns.map((col) => (
                    <tr key={col.name}>
                      <td>{col.name}</td>
                      <td>{col.type}</td>
                      <td>{col.nullable ? t('common.yes') : t('common.no')}</td>
                      <td>{fmtPct(col.missingRatio)}</td>
                      <td>{fmtPct(col.uniqueRatio)}</td>
                      <td>
                        {col.min !== undefined || col.max !== undefined
                          ? `${String(col.min ?? '')} … ${String(col.max ?? '')}`
                          : '—'}
                      </td>
                      <td>{col.categories ? String(col.categories.length) : '—'}</td>
                      <td>{col.pattern ? <code>{col.pattern}</code> : '—'}</td>
                      <td>{col.primaryKeyCandidate ? '✓' : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <h4 className="share-section-title">{t('schema.fd_title')}</h4>
            {schema.functionalDependencies.length === 0 ? (
              <p className="analysis-note">{t('schema.fd_none')}</p>
            ) : (
              <ul className="res-chip-grid">
                {schema.functionalDependencies.map((fd, i) => (
                  <li key={i} className="res-chip">
                    <span className="res-chip-pair">
                      <code>{fd.determinant}</code>
                      <span className="res-chip-sep">→</span>
                      <code>{fd.dependent}</code>
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <h4 className="share-section-title">{t('schema.corr_title')}</h4>
            {schema.correlations.length === 0 ? (
              <p className="analysis-note">{t('schema.corr_none')}</p>
            ) : (
              <ul className="res-chip-grid">
                {schema.correlations.map((c, i) => (
                  <li key={i} className="res-chip">
                    <span className="res-chip-pair">
                      <code>{c.a}</code>
                      <span className="res-chip-sep">×</span>
                      <code>{c.b}</code>
                    </span>
                    <span className="res-chip-r">r={c.r.toFixed(3)}</span>
                  </li>
                ))}
              </ul>
            )}

            <h4 className="share-section-title">
              {t('schema.contract_title')}
              <Button size="sm" style={{ marginLeft: 'auto' }} onClick={saveContract}>
                {t('schema.contract_save')}
              </Button>
            </h4>
            {contract ? (
              <p className="analysis-note">
                {contractSavedAt ? t('schema.contract_saved', { time: contractSavedAt }) : t('schema.contract_exists')}{' '}
                {t('schema.contract_keys')}: {contract.constraints.uniqueKeys.map((k) => k.join('+')).join(', ') || '—'} ·{' '}
                {t('schema.contract_nonnull')}: {contract.constraints.nonNullColumns.length}
              </p>
            ) : (
              <p className="analysis-note">{t('schema.contract_none')}</p>
            )}

            <ExportArtifacts artifacts={exportArtifacts} />

            <h4 className="share-section-title">{t('schema.second_title')}</h4>
            <div className="analysis-row">
              <label className="btn">
                {t('schema.upload_second')}
                <input
                  type="file"
                  accept=".csv,.json"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    void onSecondFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
              <DataFilePickField
                value={secondName}
                onChange={onProjectSecond}
                placeholderKey="analysis.select_file"
                allowClear={false}
              />
              {secondName && <span className="figures-panel-meta">{secondName}</span>}
            </div>

            {validation && (
              <>
                <p className="analysis-note">
                  {t('schema.errors')}: <strong>{validation.errorCount}</strong> · {t('schema.warnings')}:{' '}
                  <strong>{validation.warningCount}</strong> · {t('schema.violating_rows')}:{' '}
                  {fmtPct(validation.violatingRowRatio)}
                </p>
                {validation.violations.length === 0 ? (
                  <p className="analysis-note">{t('schema.no_violations')}</p>
                ) : (
                  <div className="schema-tablewrap">
                    <table className="sweep-table">
                      <thead>
                        <tr>
                          <th>{t('schema.violation_row')}</th>
                          <th>{t('schema.violation_column')}</th>
                          <th>{t('schema.violation_code')}</th>
                          <th>{t('schema.violation_severity')}</th>
                          <th>{t('schema.violation_reason')}</th>
                          <th>{t('schema.violation_actual')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {validation.violations.slice(0, 200).map((v, i) => (
                          <tr key={i}>
                            <td>{v.row < 0 ? '—' : v.row + 1}</td>
                            <td>{v.column}</td>
                            <td><code>{v.code}</code></td>
                            <td style={{ color: sevColor(v.severity) }}>
                              {v.severity === 'error' ? t('schema.sev_error') : t('schema.sev_warning')}
                            </td>
                            <td>{v.reason}</td>
                            <td>{v.actual === null ? '—' : String(v.actual)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {drift && (
              <>
                <h4 className="share-section-title">{t('schema.drift_title')}</h4>
                {drift.length === 0 ? (
                  <p className="analysis-note">{t('schema.no_drift')}</p>
                ) : (
                  <div className="schema-tablewrap">
                    <table className="sweep-table">
                      <thead>
                        <tr>
                          <th>{t('schema.drift_kind')}</th>
                          <th>{t('schema.drift_column')}</th>
                          <th>{t('schema.violation_severity')}</th>
                          <th>{t('schema.drift_detail')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {drift.map((d, i) => (
                          <tr key={i} className={d.severity === 'error' ? 'schema-drift-error' : undefined}>
                            <td><code>{d.kind}</code></td>
                            <td>{d.column}</td>
                            <td style={{ color: sevColor(d.severity) }}>
                              {d.severity === 'error'
                                ? t('schema.sev_error')
                                : d.severity === 'warning'
                                  ? t('schema.sev_warning')
                                  : t('schema.sev_info')}
                            </td>
                            <td>{d.detail}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </ToolShell>
  );
}
