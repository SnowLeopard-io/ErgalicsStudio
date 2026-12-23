import { tl } from '@/i18n';
// ==========================================================================
// Ergalics Studio — Unified Plugin Data Ingestion & Validation Pipeline
//
// Single validation gate shared by all 4 import entry points (right panel,
// global Data modal, canvas drag-drop, file-preview "open with plugin") and
// the online data editor. Never throws raw parser/Zod errors to the UI:
// returns a discriminated union (`ok` | `needs_mapping` | `invalid`).
// ==========================================================================

import { parseJsonText } from '@/core/validation/parse';
import type {
  DataQualitySummary,
  DataSourceOrigin,
  DataValidationIssue,
  PluginDataSchema,
  TabularRow,
  ValidatedDataPayload,
} from '@ergalics/plugin-sdk/types';
import { summarizeDataQuality } from './dataQuality';
import type { Plugin } from '@ergalics/plugin-sdk';
import {
  applyColumnMapping,
  parseRawTabularText,
  serializeTabularRows,
  suggestColumnMapping,
  type ColumnMappingSuggestion,
  type ParsedRawTable,
} from './column-mapper';
import { formatZodIssues } from './error-l10n';
import {
  compileJsonDocumentToZod,
  compileJsonSchemaToZod,
  compileTabularRowToZod,
} from './json-to-zod';

export interface ValidateDataOptions {
  fileName?: string;
  origin?: DataSourceOrigin;
  fileId?: string;
  locale?: string;
  /** Explicit targetKey -> sourceHeader mapping (bypasses auto-mapping gate). */
  columnMapping?: Record<string, string>;
  /** When true, rows failing Zod validation are skipped instead of blocking load. */
  skipInvalidRows?: boolean;
  /** Cap on detailed issue entries collected (default 200). */
  maxIssues?: number;
}

export type ValidationPipelineResult<T = unknown> =
  | {
      status: 'ok';
      payload: ValidatedDataPayload<T>;
      issues: DataValidationIssue[];
      skippedRows: number;
      mapping?: Record<string, string>;
      autoMappedNonExact?: boolean;
      /** Deterministic quality diagnostics for tabular imports. */
      quality?: DataQualitySummary;
    }
  | {
      status: 'needs_mapping';
      parsed: ParsedRawTable;
      suggestion: ColumnMappingSuggestion;
      issues: DataValidationIssue[];
    }
  | {
      status: 'invalid';
      issues: DataValidationIssue[];
      totalErrorCount: number;
      parsed?: ParsedRawTable;
      suggestion?: ColumnMappingSuggestion;
    };

function defaultFileName(schema: PluginDataSchema): string {
  const ext = schema.extensions[0] ?? (schema.kind === 'json' ? '.json' : '.csv');
  return `${schema.id || 'data'}${ext}`;
}

/**
 * Validate raw text against a `PluginDataSchema` using the compiled Zod v4
 * validator. Returns a structured discriminated result — never throws.
 */
export function validatePluginDataText(
  text: string,
  schema: PluginDataSchema,
  opts: ValidateDataOptions = {},
): ValidationPipelineResult {
  const locale = opts.locale ?? 'zh-CN';
  const fileName = opts.fileName ?? defaultFileName(schema);
  const origin: DataSourceOrigin = opts.origin ?? 'upload';
  const maxIssues = opts.maxIssues ?? 200;

  if (schema.kind === 'binary') {
    return {
      status: 'invalid',
      totalErrorCount: 1,
      issues: [
        {
          row: null,
          field: '(root)',
          fieldLabel: schema.title,
          code: 'schema.invalid',
          severity: 'error',
          message: tl(locale, 'schemaMsg.binary_format_cannot_be_validated_as'),
        },
      ],
    };
  }

  if (text.trim().length === 0) {
    return {
      status: 'invalid',
      totalErrorCount: 1,
      issues: [
        {
          row: null,
          field: '(root)',
          fieldLabel: schema.titleI18n?.[locale] ?? schema.title,
          code: 'parse.empty',
          severity: 'error',
          message: tl(locale, 'schemaMsg.data_content_is_empty'),
        },
      ],
    };
  }

  // ---- JSON schema validation ----
  if (schema.kind === 'json') {
    const parsed = parseJsonText<unknown>(text);
    if (!parsed.ok) {
      const details = parsed.error.details as { line?: number; column?: number } | undefined;
      return {
        status: 'invalid',
        totalErrorCount: 1,
        issues: [
          {
            row: details?.line ?? null,
            field: '(json)',
            fieldLabel: 'JSON',
            code: 'parse.syntax',
            severity: 'error',
            message: tl(locale, 'schemaMsg.json_syntax_error', {
              p0: details?.line
                ? tl(locale, 'schemaMsg.json_syntax_location', {
                    p0: details.line,
                    p1: details.column ?? 1,
                  })
                : '',
              p1: parsed.error.message,
            }),
          },
        ],
      };
    }

    const zodSchema = compileJsonDocumentToZod(schema);
    const res = zodSchema.safeParse(parsed.value);
    if (!res.success) {
      const issues = formatZodIssues(res.error.issues.slice(0, maxIssues), {
        row: null,
        rootSchema: schema.schema,
        locale,
        rawValue: parsed.value,
      });
      return {
        status: 'invalid',
        issues,
        totalErrorCount: res.error.issues.length,
      };
    }

    const normalizedText = JSON.stringify(res.data, null, 2);
    const file = new File([normalizedText], fileName.endsWith('.json') ? fileName : `${fileName}.json`, {
      type: 'application/json',
    });
    return {
      status: 'ok',
      issues: [],
      skippedRows: 0,
      payload: {
        schemaId: schema.id,
        kind: 'json',
        data: res.data,
        file,
        source: {
          origin,
          ...(opts.fileId ? { fileId: opts.fileId } : {}),
          fileName: file.name,
        },
      },
    };
  }

  // ---- Domain text validation ----
  if (schema.kind === 'text') {
    if (schema.schema) {
      const zodSchema = compileJsonSchemaToZod(schema.schema);
      const res = zodSchema.safeParse(text);
      if (!res.success) {
        const issues = formatZodIssues(res.error.issues.slice(0, maxIssues), {
          row: null,
          rootSchema: schema.schema,
          locale,
          rawValue: text,
        });
        return { status: 'invalid', issues, totalErrorCount: res.error.issues.length };
      }
    }
    const file = new File([text], fileName, { type: 'text/plain' });
    return {
      status: 'ok',
      issues: [],
      skippedRows: 0,
      payload: {
        schemaId: schema.id,
        kind: 'text',
        data: text,
        file,
        source: {
          origin,
          ...(opts.fileId ? { fileId: opts.fileId } : {}),
          fileName: file.name,
        },
      },
    };
  }

  // ---- Tabular validation + smart column mapping ----
  const parsed = parseRawTabularText(text, {
    delimiters: schema.delimiters,
    allowHeaderless: schema.allowHeaderless,
  });

  if (parsed.rows.length === 0) {
    return {
      status: 'invalid',
      totalErrorCount: 1,
      parsed,
      issues: [
        {
          row: null,
          field: '(table)',
          fieldLabel: schema.titleI18n?.[locale] ?? schema.title,
          code: 'table.min_rows',
          severity: 'error',
          message: tl(locale, 'schemaMsg.table_contains_no_data_rows'),
        },
      ],
    };
  }

  const suggestion = suggestColumnMapping(parsed, schema);
  const effectiveMapping = opts.columnMapping ?? suggestion.mapping;

  // When caller did not explicitly supply a mapping and confidence is low / missing required,
  // ask the UI to show the interactive Column Mapping modal rather than throwing.
  if (!opts.columnMapping && suggestion.needsConfirmation) {
    return {
      status: 'needs_mapping',
      parsed,
      suggestion,
      issues: suggestion.missingRequired.map((colKey) => ({
        row: null,
        field: colKey,
        fieldLabel:
          schema.rowSchema.properties?.[colKey]?.['x-ergalics']?.labelI18n?.[locale] ??
          schema.rowSchema.properties?.[colKey]?.title ??
          colKey,
        code: 'table.missing_column',
        severity: 'warning',
        message: tl(locale, 'schemaMsg.required_column_p0_could_not_be', { p0: colKey }),
      })),
    };
  }

  // Verify required columns are mapped even when explicit mapping was provided.
  const requiredCols = schema.rowSchema.required ?? [];
  const missingExplicit = requiredCols.filter((k) => !effectiveMapping[k]);
  if (missingExplicit.length > 0) {
    return {
      status: 'invalid',
      totalErrorCount: missingExplicit.length,
      parsed,
      suggestion,
      issues: missingExplicit.map((colKey) => ({
        row: null,
        field: colKey,
        fieldLabel:
          schema.rowSchema.properties?.[colKey]?.['x-ergalics']?.labelI18n?.[locale] ??
          schema.rowSchema.properties?.[colKey]?.title ??
          colKey,
        code: 'table.missing_column',
        severity: 'error',
        message: tl(locale, 'schemaMsg.missing_mapping_for_required_column_p0', { p0: colKey }),
      })),
    };
  }

  const mappedRawRows = applyColumnMapping(parsed, effectiveMapping, schema);
  const rowZod = compileTabularRowToZod(schema);
  const validRows: TabularRow[] = [];
  const collectedIssues: DataValidationIssue[] = [];
  let totalErrorCount = 0;
  let skippedRows = 0;

  for (let i = 0; i < mappedRawRows.length; i += 1) {
    const rawRow = mappedRawRows[i]!;
    const res = rowZod.safeParse(rawRow);
    if (res.success) {
      validRows.push(res.data);
    } else {
      const rowIssues = formatZodIssues(res.error.issues, {
        row: i + 1,
        rootSchema: schema.rowSchema,
        locale,
        rawValue: rawRow,
      });
      totalErrorCount += rowIssues.length;
      if (opts.skipInvalidRows) {
        skippedRows += 1;
        for (const issue of rowIssues) {
          if (collectedIssues.length < maxIssues) {
            collectedIssues.push({ ...issue, severity: 'warning' });
          }
        }
      } else {
        for (const issue of rowIssues) {
          if (collectedIssues.length < maxIssues) {
            collectedIssues.push(issue);
          }
        }
      }
    }
  }

  if (!opts.skipInvalidRows && totalErrorCount > 0) {
    return {
      status: 'invalid',
      issues: collectedIssues,
      totalErrorCount,
      parsed,
      suggestion,
    };
  }

  // Row-count bounds checked after filtering skipped rows.
  if (schema.minRows !== undefined && validRows.length < schema.minRows) {
    const issue: DataValidationIssue = {
      row: null,
      field: '(table)',
      fieldLabel: schema.titleI18n?.[locale] ?? schema.title,
      code: 'table.min_rows',
      severity: 'error',
      message: tl(locale, 'schemaMsg.not_enough_valid_rows_p0_need', { p0: validRows.length, p1: schema.minRows }),
    };
    return {
      status: 'invalid',
      issues: [issue, ...collectedIssues].slice(0, maxIssues),
      totalErrorCount: totalErrorCount + 1,
      parsed,
      suggestion,
    };
  }

  if (schema.maxRows !== undefined && validRows.length > schema.maxRows) {
    const issue: DataValidationIssue = {
      row: null,
      field: '(table)',
      fieldLabel: schema.titleI18n?.[locale] ?? schema.title,
      code: 'table.max_rows',
      severity: 'error',
      message: tl(locale, 'schemaMsg.too_many_rows_p0_maximum_p1', { p0: validRows.length, p1: schema.maxRows }),
    };
    return {
      status: 'invalid',
      issues: [issue],
      totalErrorCount: 1,
      parsed,
      suggestion,
    };
  }

  const exportFmt = schema.defaultExportFormat ?? 'csv';
  const normalizedCsv = serializeTabularRows(validRows, schema, exportFmt);
  const mime = exportFmt === 'tsv' ? 'text/tab-separated-values' : 'text/csv';
  const file = new File([normalizedCsv], fileName, { type: mime });
  const quality = summarizeDataQuality(validRows, schema);

  return {
    status: 'ok',
    issues: collectedIssues,
    skippedRows,
    mapping: effectiveMapping,
    autoMappedNonExact: !opts.columnMapping && !suggestion.isExactHeaderMatch,
    quality,
    payload: {
      schemaId: schema.id,
      kind: 'tabular',
      data: validRows,
      file,
      quality,
      source: {
        origin,
        ...(opts.fileId ? { fileId: opts.fileId } : {}),
        fileName,
        columnMapping: effectiveMapping,
        ...(skippedRows > 0 ? { skippedRows } : {}),
      },
    },
  };
}

/**
 * Deliver a validated payload to a plugin:
 * - Prefers `plugin.loadValidatedData(payload)` when implemented;
 * - Falls back seamlessly to `plugin.loadData(payload.file)` so all legacy
 *   plugins work with zero modification.
 */
export async function deliverValidatedPayload(
  plugin: Plugin,
  payload: ValidatedDataPayload,
): Promise<void> {
  if (typeof plugin.loadValidatedData === 'function') {
    await plugin.loadValidatedData(payload);
    return;
  }
  if (typeof plugin.loadData === 'function') {
    await plugin.loadData(payload.file);
    return;
  }
  throw new Error(`Plugin "${plugin.manifest.id}" does not accept data input`);
}
