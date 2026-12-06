// ==========================================================================
// Ergalics Studio — result picker window
//
// Binds a figure panel to the ResultRecord that produced its numbers. Reuses
// the shared file-window shell and two-column picker so choosing a result
// feels identical to choosing a project data file.
// ==========================================================================

import { useMemo } from 'react';
import { useT, useLocale } from '@/i18n';
import { FilesManagerModal } from './FilesManagerModal';
import { FilePickerPanel, type FilePickerColumn } from './FilePicker';
import { useResultStore } from '@/stores/resultStore';
import { usePluginStore } from '@/stores/pluginStore';

/** Sentinel item id for "no result — manual data". */
const MANUAL = '__manual__';

interface ResultPickerModalProps {
  open: boolean;
  /** Currently bound result id ('' = manual data). */
  value?: string;
  onChoose: (resultId: string) => void;
  onClose: () => void;
}

export function ResultPickerModal({ open, value, onChoose, onClose }: ResultPickerModalProps) {
  const t = useT();
  const { locale } = useLocale();
  const records = useResultStore((s) => s.records);
  const registry = usePluginStore((s) => s.registry);

  const columns = useMemo<FilePickerColumn[]>(() => {
    const nameOf = (pluginId: string) => {
      const entry = registry.find((e) => e.id === pluginId);
      return entry?.nameI18n?.[locale] ?? entry?.name ?? pluginId;
    };
    // Newest first — the result a user just computed is the one they want.
    const items = [...records].reverse().map((r) => {
      const shown = r.metrics
        .slice(0, 2)
        .map((m) => `${m.label} ${m.display ?? m.value}${m.unit ?? ''}`)
        .join(' · ');
      const more = r.metrics.length > 2 ? ` +${r.metrics.length - 2}` : '';
      return {
        id: r.resultId,
        name: nameOf(r.pluginId),
        icon: '∑',
        description: shown ? `${shown}${more}` : r.resultId.slice(0, 8),
        meta: new Date(r.createdAt).toLocaleString(locale),
        title: `${nameOf(r.pluginId)} · ${r.resultId}`,
      };
    });

    return [
      {
        key: 'results',
        title: t('figure.source_picker_records'),
        items,
        empty: t('figure.source_picker_empty'),
      },
      {
        key: 'manual',
        title: t('figure.source_picker_manual'),
        items: [
          {
            id: MANUAL,
            name: t('figure.source_result_none'),
            icon: '✎',
            description: t('figure.source_picker_manual_desc'),
          },
        ],
        empty: '',
      },
    ];
  }, [records, registry, locale, t]);

  return (
    <FilesManagerModal
      open={open}
      title={t('figure.source_picker_title')}
      onClose={onClose}
      bodyClassName="project-files result-picker"
    >
      <div className="project-files-hint">{t('figure.source_picker_hint')}</div>
      <FilePickerPanel
        columns={columns}
        value={value || MANUAL}
        onChoose={(item) => {
          onChoose(item.id === MANUAL ? '' : item.id);
          onClose();
        }}
      />
    </FilesManagerModal>
  );
}
