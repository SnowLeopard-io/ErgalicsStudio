// ==========================================================================
// Ergalics Studio — Right Panel Plugin Data Contract Card
//
// Surfaces a plugin's expected data structure (columns, types, units, ranges,
// JSON fields, or legacy format descriptions) right inside the RightPanel
// above parameters, with 4 direct actions: Online Edit, Pick Project Data,
// Upload File, and Load Template.
// ==========================================================================

import { Button } from '@ergalics/ui';
import { useMemo, useRef, useState } from 'react';
import { t, useLocale } from '@/i18n';
import type { Plugin } from '@ergalics/plugin-sdk';
import type {
  ErgalicsJsonSchema,
  PluginDataSchema,
  TabularDataSchema,
} from '@ergalics/plugin-sdk/types';
import {
  columnLabel,
  extractTabularColumns,
  resolvePluginDataSchemas,
  type TabularColumnDescriptor,
} from '@/core/data-schema/presets';
import { resolveDataFile } from '@/core/dataFiles';
import { isSupportedDataFileName } from '@/core/fileFormat';
import { useDataEditorStore } from '@/stores/dataEditorStore';
import { useProjectStore } from '@/stores/projectStore';
import { useAppStore } from '@/stores/appStore';
import { DataFilePickerModal } from '@/components/DataFilePickerModal';
import { ChevronDownIcon, ChevronRightIcon, DatabaseIcon, DownloadIcon, LayersIcon, TableIcon, ToolIcon } from '@/components/icons';

function formatTypeBadge(col: TabularColumnDescriptor): string {
  switch (col.displayType) {
    case 'number':
      return t('dataEditor.num');
    case 'integer':
      return t('dataEditor.int');
    case 'boolean':
      return t('dataEditor.bool');
    case 'enum':
      return t('dataEditor.enum');
    case 'date':
      return t('dataEditor.date');
    case 'string':
      return t('dataEditor.str');
    default:
      return t('dataEditor.any');
  }
}

function formatConstraints(schema: ErgalicsJsonSchema): string {
  const parts: string[] = [];
  if (schema.enum && schema.enum.length > 0) {
    parts.push(schema.enum.map(String).join(' / '));
  }
  if (schema.exclusiveMinimum !== undefined) parts.push(`> ${schema.exclusiveMinimum}`);
  else if (schema.minimum !== undefined) parts.push(`≥ ${schema.minimum}`);
  if (schema.exclusiveMaximum !== undefined) parts.push(`< ${schema.exclusiveMaximum}`);
  else if (schema.maximum !== undefined) parts.push(`≤ ${schema.maximum}`);
  if (schema.minLength !== undefined && schema.minLength > 1) {
    parts.push(t('dataEditor.len_p0', { p0: schema.minLength }));
  }
  return parts.join(', ');
}

interface PluginDataSectionProps {
  pluginId: string;
  plugin: Plugin;
}

export function PluginDataSection({ pluginId, plugin }: PluginDataSectionProps) {
  const { locale } = useLocale();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [slotIndex, setSlotIndex] = useState(0);

  const schemas = useMemo(
    () => resolvePluginDataSchemas(plugin.manifest),
    [plugin.manifest],
  );
  const legacyFormats = plugin.manifest.formats ?? [];
  const hasLoadData =
    typeof plugin.loadData === 'function' || typeof plugin.loadValidatedData === 'function';

  const safeSlot = slotIndex < schemas.length ? slotIndex : 0;
  const activeSchema: PluginDataSchema | null = schemas[safeSlot] ?? null;

  const bindingKey = activeSchema ? `${pluginId}::${activeSchema.id}` : `${pluginId}::legacy`;
  const binding = useDataEditorStore((s) => s.bindings[bindingKey]);
  const stale = useDataEditorStore((s) => s.staleBindings[bindingKey]);
  const openEditor = useDataEditorStore((s) => s.openEditor);
  const ingestForPlugin = useDataEditorStore((s) => s.ingestForPlugin);
  const loadTemplateForPlugin = useDataEditorStore((s) => s.loadTemplateForPlugin);
  const reloadStaleBinding = useDataEditorStore((s) => s.reloadStaleBinding);
  const dismissStale = useDataEditorStore((s) => s.dismissStale);

  // Hide card completely for pure simulation/educational plugins with no data input.
  if (!hasLoadData && schemas.length === 0 && legacyFormats.length === 0) {
    return null;
  }

  const acceptExt = activeSchema
    ? activeSchema.extensions.join(',')
    : legacyFormats.map((f) => f.extension).join(',');

  const canOnlineEdit =
    activeSchema !== null
      ? activeSchema.kind !== 'binary'
      : legacyFormats.some((f) => isSupportedDataFileName(`x${f.extension}`));

  const handleUploadFile = async (file: File | undefined) => {
    if (!file) return;
    const isBinary = activeSchema?.kind === 'binary' || !isSupportedDataFileName(file.name);
    if (isBinary) {
      if (typeof plugin.loadData === 'function') {
        try {
          await plugin.loadData(file);
          useAppStore
            .getState()
            .notify('success', t('dataEditor.loaded_p0', { p0: file.name }));
        } catch (err) {
          useAppStore
            .getState()
            .notify('error', `${t('dataEditor.load_failed')}${String(err)}`);
        }
      }
      return;
    }

    const text = await file.text();
    let fileId: string | undefined;
    const projectStore = useProjectStore.getState();
    if (projectStore.project && isSupportedDataFileName(file.name)) {
      try {
        fileId = (await projectStore.addDataFile(file)) ?? undefined;
      } catch {
        /* non-fatal */
      }
    }

    await ingestForPlugin({
      pluginId,
      schemaId: activeSchema?.id,
      fileName: file.name,
      text,
      origin: fileId ? 'project-file' : 'upload',
      fileId,
    });
  };

  const handlePickProjectFile = async (name: string) => {
    const project = useProjectStore.getState().project;
    const entry = project?.data.files.find((f) => f.name === name);
    const text = entry ? entry.content : await resolveDataFile(name);
    if (text === undefined) {
      useAppStore
        .getState()
        .notify('error', t('dataEditor.cannot_read_file_p0', { p0: name }));
      return;
    }
    await ingestForPlugin({
      pluginId,
      schemaId: activeSchema?.id,
      fileName: name,
      text,
      origin: entry ? 'project-file' : 'example',
      fileId: entry?.id,
    });
  };

  const titleText = activeSchema
    ? activeSchema.titleI18n?.[locale] ?? activeSchema.title
    : t('dataEditor.data_input');

  // The shared XY editor validates table shape, not the sample size
  // required by the transit detector. Keep both requirements visible.
  const transit = pluginId === 'example.astro-transit' && activeSchema?.kind === 'tabular';
  const descText = transit
    ? t('dataEditor.fitting_requires_20_or_more_valid')
    : activeSchema?.descriptionI18n?.[locale] ?? activeSchema?.description;

  return (
    <section className="pds-card" aria-label={t('dataEditor.plugin_data_contract')}>
      <Button unstyled
        className="pds-card-head"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
      >
        <span className="pds-card-title">
          <TableIcon size={16} />
          <span>{titleText}</span>
        </span>
        {collapsed ? <ChevronRightIcon size={14} /> : <ChevronDownIcon size={14} />}
      </Button>

      {!collapsed && (
        <div className="pds-card-body">
          {schemas.length > 1 && (
            <div className="pds-slot-tabs" role="tablist">
              {schemas.map((s, idx) => (
                <Button unstyled
                  key={s.id}
                  role="tab"
                  aria-selected={idx === safeSlot}
                  className={`pds-slot-tab${idx === safeSlot ? ' is-active' : ''}`}
                  onClick={() => setSlotIndex(idx)}
                >
                  {s.kind === 'tabular' ? 'CSV/表格' : s.kind.toUpperCase()}
                </Button>
              ))}
            </div>
          )}

          {binding && (
            <div className="pds-binding-bar">
              <span className="pds-binding-name" title={binding.fileName}>
                {binding.origin === 'draft' ? '✎ ' : binding.origin === 'example' ? '✦ ' : '▦ '}
                {binding.fileName}
              </span>
              <span className="pds-binding-badge">
                {binding.origin === 'project-file'
                  ? t('dataEditor.project')
                  : binding.origin === 'draft'
                    ? t('dataEditor.draft')
                    : t('dataEditor.sample')}
              </span>
            </div>
          )}

          {stale && activeSchema && (
            <div className="pds-stale-banner">
              <span>
                {t('dataEditor.p0_was_updated_externally', { p0: stale.fileName })}
              </span>
              <div className="pds-stale-actions">
                <Button
                  size="xs" variant="primary"
                  onClick={() => void reloadStaleBinding(pluginId, activeSchema.id)}
                >
                  {t('dataEditor.reload')}
                </Button>
                <Button
                  size="xs"
                  onClick={() => dismissStale(pluginId, activeSchema.id)}
                >
                  {t('dataEditor.ignore')}
                </Button>
              </div>
            </div>
          )}

          {descText && <p className="pds-desc">{descText}</p>}

          {/* Structured schema preview */}
          {activeSchema?.kind === 'tabular' && (
            <TabularContractList schema={activeSchema} locale={locale} tableOnly={transit} />
          )}

          {activeSchema?.kind === 'json' && (
            <div className="pds-json-meta">
              <div className="pds-schema-note">
                {t('dataEditor.json_fields')}
              </div>
              <ul className="pds-col-list">
                {Object.entries(activeSchema.schema.properties ?? {}).map(([key, prop]) => {
                  const req = activeSchema.schema.required?.includes(key) ?? false;
                  const lbl = prop['x-ergalics']?.labelI18n?.[locale] ?? prop.title ?? key;
                  return (
                    <li key={key} className="pds-col-row">
                      <span className="pds-col-key">
                        <code>{key}</code>
                        {req && <span className="pds-req">*</span>}
                      </span>
                      <span className="pds-col-type">
                        {Array.isArray(prop.type) ? prop.type.join('|') : prop.type ?? 'any'}
                      </span>
                      <span className="pds-col-extra">{lbl !== key ? lbl : ''}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {activeSchema?.kind === 'text' && (
            <p className="pds-schema-note">
              {activeSchema.grammarSummaryI18n?.[locale] ??
                activeSchema.grammarSummary ??
                activeSchema.extensions.join(', ')}
            </p>
          )}

          {/* Legacy fallback when plugin hasn't declared dataSchema yet */}
          {!activeSchema && legacyFormats.length > 0 && (
            <div className="pds-legacy-formats">
              <div className="pds-ext-tags">
                {legacyFormats.map((f) => (
                  <span key={f.extension} className="tag tag-muted" title={f.description}>
                    {f.extension}
                  </span>
                ))}
              </div>
              {legacyFormats[0]?.description && (
                <p className="pds-schema-note">{legacyFormats[0].description}</p>
              )}
            </div>
          )}

          {/* 4 direct action buttons */}
          <div className="pds-actions">
            {canOnlineEdit && (
              <Button
                size="sm"
                onClick={() =>
                  openEditor({
                    pluginId,
                    schema: activeSchema,
                    layout: 'docked',
                  })
                }
              >
                <ToolIcon kind="notebook" size={14} />{t('dataEditor.edit_data')}
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => setPickerOpen(true)}
            >
              <DatabaseIcon size={14} />{t('dataEditor.project_data')}
            </Button>
            <Button
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <DownloadIcon size={14} style={{ transform: 'rotate(180deg)' }} />{t('dataEditor.upload')}
            </Button>
            {activeSchema && activeSchema.kind !== 'binary' && (
              <Button
                size="sm"
                onClick={() => void loadTemplateForPlugin(pluginId, activeSchema)}
              >
                <LayersIcon size={14} />{t('dataEditor.template')}
              </Button>
            )}
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept={acceptExt || undefined}
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleUploadFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <DataFilePickerModal
        open={pickerOpen}
        mode="pick"
        value={binding?.fileName}
        onChoose={(name) => void handlePickProjectFile(name)}
        onClose={() => setPickerOpen(false)}
      />
    </section>
  );
}

function TabularContractList({
  schema,
  locale,
  tableOnly,
}: {
  schema: TabularDataSchema;
  locale: string;
  tableOnly: boolean;
}) {
  const cols = useMemo(() => extractTabularColumns(schema), [schema]);
  const notes: string[] = [];
  if (schema.minRows !== undefined) {
    const scope = tableOnly ? (t('dataEditor.table_check')) : '';
    notes.push(scope + (t('dataEditor.p0_rows', { p0: schema.minRows })));
  }
  if (schema.allowExtraColumns) {
    notes.push(t('dataEditor.extra_cols_allowed'));
  }
  if (schema.allowHeaderless) {
    notes.push(t('dataEditor.headerless_ok'));
  }

  return (
    <div className="pds-tabular-meta">
      <ul className="pds-col-list">
        {cols.map((col) => {
          const label = columnLabel(col, locale);
          const constraint = formatConstraints(col.schema);
          const tip = [
            col.meta.descriptionI18n?.[locale] ?? col.schema.description,
            col.meta.aliases?.length
              ? `${t('dataEditor.aliases')}${col.meta.aliases.join(', ')}`
              : '',
          ]
            .filter(Boolean)
            .join(' · ');

          return (
            <li key={col.key} className="pds-col-row" title={tip || undefined}>
              <span className="pds-col-key">
                <code>{col.key}</code>
                {col.required && (
                  <span className="pds-req" title={t('dataEditor.required')}>
                    *
                  </span>
                )}
              </span>
              <span className="pds-col-type">
                {formatTypeBadge(col)}
                {col.meta.unit ? ` (${col.meta.unit})` : ''}
              </span>
              <span className="pds-col-extra">
                {constraint || (label !== col.key ? label : col.required ? '' : t('dataEditor.opt'))}
              </span>
            </li>
          );
        })}
      </ul>
      {notes.length > 0 && <div className="pds-schema-note">{notes.join(' · ')}</div>}
    </div>
  );
}
