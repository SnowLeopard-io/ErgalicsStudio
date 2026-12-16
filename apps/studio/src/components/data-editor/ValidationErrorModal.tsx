// ==========================================================================
// Ergalics Studio — Structured Data Validation Error Modal
//
// Replaces raw thrown parser exceptions with a row/column addressable
// diagnostics table and one-click actions to either repair the offending
// cells in the online editor or skip invalid rows and proceed.
// ==========================================================================

import { Button } from '@ergalics/ui';
import { t, useLocale } from '@/i18n';
import { Modal } from '@/components/Modal';
import { useDataEditorStore } from '@/stores/dataEditorStore';

export function ValidationErrorModal() {
  const { locale } = useLocale();
  const request = useDataEditorStore((s) => s.errorRequest);
  const closeError = useDataEditorStore((s) => s.closeError);
  const openEditor = useDataEditorStore((s) => s.openEditor);
  const ingestForPlugin = useDataEditorStore((s) => s.ingestForPlugin);

  if (!request) return null;

  const firstIssue = request.issues[0];

  const handleOpenInEditor = (row?: number | null, field?: string) => {
    openEditor({
      pluginId: request.pluginId,
      schema: request.schema,
      fileName: request.fileName,
      text: request.text,
      origin: request.origin === 'project-file' ? 'project-file' : 'draft',
      fileId: request.fileId,
      layout: 'modal',
      focusRow: row ?? firstIssue?.row ?? undefined,
      focusField: field ?? firstIssue?.field,
    });
  };

  const handleSkipBadRows = async () => {
    await ingestForPlugin({
      pluginId: request.pluginId,
      schemaId: request.schema.id,
      fileName: request.fileName,
      text: request.text,
      origin: request.origin,
      fileId: request.fileId,
      columnMapping: request.columnMapping,
      skipInvalidRows: true,
    });
  };

  return (
    <Modal
      open
      onClose={closeError}
      title={
        t('dataEditor.data_validation_failed_p0', { p0: request.fileName })
      }
      width={720}
      footer={
        <div className="pds-modal-footer">
          <Button size="sm" onClick={closeError}>
            {t('dataEditor.close')}
          </Button>
          <div className="pds-modal-footer-right">
            {request.canSkipInvalidRows && (
              <Button
                size="sm"
                onClick={() => void handleSkipBadRows()}
              >
                {t('dataEditor.skip_invalid_rows_load')}
              </Button>
            )}
            {request.schema.kind !== 'binary' && (
              <Button
                size="sm" variant="primary"
                onClick={() => handleOpenInEditor()}
              >
                {t('dataEditor.fix_in_online_editor')}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="pds-error-body">
        <div className="pds-error-summary">
          {t('dataEditor.validation_summary', {
            p0: request.totalErrorCount,
            p1: request.schema.titleI18n?.[locale] ?? request.schema.title,
            p2:
              request.totalErrorCount > request.issues.length
                ? t('dataEditor.validation_summary_truncated', { p0: request.issues.length })
                : '',
          })}
        </div>

        <div className="pds-preview-wrap pds-error-table-wrap">
          <table className="pds-preview-table">
            <thead>
              <tr>
                <th>{t('dataEditor.row_2')}</th>
                <th>{t('dataEditor.field')}</th>
                <th>{t('dataEditor.message')}</th>
                <th>{t('dataEditor.actual')}</th>
              </tr>
            </thead>
            <tbody>
              {request.issues.map((issue, idx) => (
                <tr
                  key={`${issue.row ?? 'root'}-${issue.field}-${idx}`}
                  className="pds-error-row"
                  onClick={() => handleOpenInEditor(issue.row, issue.field)}
                >
                  <td className="pds-row-num">{issue.row ?? '—'}</td>
                  <td>
                    <code>{issue.field}</code>
                  </td>
                  <td>{issue.message}</td>
                  <td className="pds-actual-cell">
                    {issue.actual === undefined || issue.actual === ''
                      ? t('dataEditor.empty')
                      : String(issue.actual)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}
