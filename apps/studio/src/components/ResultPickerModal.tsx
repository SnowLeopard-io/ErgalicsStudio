// ==========================================================================
// Ergalics Studio — result picker window
//
// Binds a figure panel to the ResultRecord that produced its numbers. Reuses
// the shared file-window shell and two-column picker so choosing a result
// feels identical to choosing a project data file.
// ==========================================================================

import { Button, Checkbox } from '@ergalics/ui';
import { useEffect, useMemo, useState } from 'react';
import { useT, useLocale } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { FilesManagerModal } from './FilesManagerModal';
import { FilePickerPanel, type FilePickerColumn } from './FilePicker';
import { useResultStore } from '@/stores/resultStore';
import { usePluginStore } from '@/stores/pluginStore';
import { getTool } from '@/pages/research/toolRegistry';
import { tdl } from '@/i18n';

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
  const showPluginCanvas = useAppStore((s) => s.showPluginCanvas);
  const [showAll, setShowAll] = useState(false);

  // Each panel opens with the compact "latest per plugin" view. The toggle is
  // a per-open convenience, not a sticky preference.
  useEffect(() => {
    if (open) setShowAll(false);
  }, [open]);

  const columns = useMemo<FilePickerColumn[]>(() => {
    const nameOf = (pluginId: string) => {
      const entry = registry.find((e) => e.id === pluginId);
      if (entry) return entry.nameI18n?.[locale] ?? entry.name ?? pluginId;
      // Suite-generated records use the `suite.<tool-id>` namespace; resolve
      // them through the shared capability registry so the picker shows a
      // real suite name instead of an internal id.
      if (pluginId.startsWith('suite.')) {
        const tool = getTool(pluginId.slice('suite.'.length));
        if (tool) return tdl(locale, tool.titleKey);
      }
      return pluginId;
    };
    // Newest first. The picker defaults to one row per plugin: repeated
    // development runs leave dozens of historical records per plugin, and a
    // flat 800-row list is unusable. The full history stays one click away.
    const newestFirst = [...records].reverse();
    const latestByPlugin = new Map<string, (typeof records)[number]>();
    for (const r of newestFirst) {
      if (!latestByPlugin.has(r.pluginId)) latestByPlugin.set(r.pluginId, r);
    }
    const visible = showAll ? newestFirst : [...latestByPlugin.values()];
    // An older result can already be bound to this panel. Keep it visible so
    // the current selection is never silently dropped from the compact view.
    if (!showAll && value) {
      const current = newestFirst.find((r) => r.resultId === value);
      if (current && !visible.some((r) => r.resultId === current.resultId)) {
        visible.unshift(current);
      }
    }
    const items = visible.map((r) => {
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
        title: showAll
          ? t('figure.source_picker_records_all', { count: records.length })
          : t('figure.source_picker_records'),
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
  }, [records, registry, locale, t, showAll, value]);

  return (
    <FilesManagerModal
      open={open}
      title={t('figure.source_picker_title')}
      onClose={onClose}
      bodyClassName="project-files result-picker"
    >
      <div className="project-files-toolbar result-picker-toolbar">
        <span className="project-files-hint">
          {showAll
            ? t('figure.source_picker_show_all_hint')
            : t('figure.source_picker_latest_hint')}
        </span>
        <label className="result-picker-toggle">
          <Checkbox
            checked={showAll}
            onChange={(e) => setShowAll(e.target.checked)}
          />
          <span>{t('figure.source_picker_show_all', { count: records.length })}</span>
        </label>
        {records.length === 0 && (
          <Button size="sm" onClick={() => { onClose(); showPluginCanvas(); }}>
            {t('figure.source_picker_go_run')}
          </Button>
        )}
      </div>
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
