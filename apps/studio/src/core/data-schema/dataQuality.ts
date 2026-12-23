// ==========================================================================
// Ergalics Studio — shared tabular data-quality diagnostics
//
// Runs on the validated row set of any tabular import so plugins receive a
// consistent quality summary (missing cells, constant columns, duplicate rows,
// non-finite values, unit coverage) instead of crashing or silently ignoring
// dirty data. Pure TypeScript, zero runtime dependencies.
// ==========================================================================

import type {
  DataQualityColumn,
  DataQualitySummary,
  DataQualityWarning,
  ErgalicsJsonSchema,
  TabularDataSchema,
  TabularRow,
} from '@ergalics/plugin-sdk/types';

const isMissing = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

function isNumericColumn(prop: ErgalicsJsonSchema | undefined): boolean {
  const type = prop?.type;
  const scalar = Array.isArray(type)
    ? type.find((t) => t === 'number' || t === 'integer')
    : type;
  return scalar === 'number' || scalar === 'integer';
}

function isNonFinite(value: unknown): boolean {
  if (typeof value === 'number') return !Number.isFinite(value);
  if (typeof value === 'string' && value.trim() !== '') return !Number.isFinite(Number(value));
  return false;
}

/** Compute a deterministic quality summary for one validated tabular payload. */
export function summarizeDataQuality(
  rows: readonly TabularRow[],
  schema: TabularDataSchema,
): DataQualitySummary {
  const props = schema.rowSchema.properties ?? {};
  const names = new Set<string>(Object.keys(props));
  for (const row of rows) {
    for (const key of Object.keys(row)) names.add(key);
  }

  const columnsDetail: DataQualityColumn[] = [];
  const warnings: DataQualityWarning[] = [];
  const signatures = new Set<string>();
  let missingCells = 0;

  for (const name of names) {
    const prop = props[name];
    const meta = prop?.['x-ergalics'];
    const numeric = isNumericColumn(prop);
    const values = new Set<string>();
    let missing = 0;
    let nonFinite = 0;
    for (const row of rows) {
      const raw = row[name];
      if (isMissing(raw)) {
        missing += 1;
        continue;
      }
      values.add(String(raw));
      if (numeric && isNonFinite(raw)) nonFinite += 1;
    }
    missingCells += missing;
    const unique = values.size;
    const column: DataQualityColumn = {
      name,
      missing,
      unique,
      constant: rows.length > 0 && unique <= 1,
      nonFinite,
      ...(meta?.unit ? { unit: meta.unit } : {}),
      ...(meta?.role ? { role: meta.role } : {}),
    };
    columnsDetail.push(column);

    if (missing > 0) {
      warnings.push({
        code: 'quality.missing_values',
        severity: missing / Math.max(1, rows.length) > 0.1 ? 'warning' : 'info',
        column: name,
        count: missing,
      });
    }
    if (column.constant) {
      warnings.push({ code: 'quality.constant_column', severity: 'warning', column: name });
    }
    if (nonFinite > 0) {
      warnings.push({
        code: 'quality.non_finite',
        severity: 'warning',
        column: name,
        count: nonFinite,
      });
    }
    if (!meta?.unit && prop && numeric) {
      warnings.push({ code: 'quality.missing_unit', severity: 'info', column: name });
    }
  }

  const colNames = columnsDetail.map((c) => c.name);
  let duplicateRows = 0;
  for (const row of rows) {
    const sig = JSON.stringify(colNames.map((name) => (isMissing(row[name]) ? null : row[name])));
    if (signatures.has(sig)) duplicateRows += 1;
    else signatures.add(sig);
  }
  if (duplicateRows > 0) {
    warnings.push({ code: 'quality.duplicate_rows', severity: 'warning', count: duplicateRows });
  }

  return {
    rows: rows.length,
    columns: columnsDetail.length,
    missingCells,
    duplicateRows,
    columnsDetail,
    warnings,
  };
}
