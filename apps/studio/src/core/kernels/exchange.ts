// ==========================================================================
// Ergalics Studio — cross-kernel data exchange (v2.5 R1.2)
//
// Tables cross kernel boundaries as Apache Arrow IPC streams; scalars with a
// physical unit cross as the platform Quantity structure. Both representations
// already exist in the app (bigdata + units), so no parallel data model is
// introduced here. The R bridge materialises Arrow tables as native data.frame
// calls, which is what makes "Python DataFrame → R cell" work without a
// manual CSV export/import.
// ==========================================================================

import {
  createDataTable,
  datasetToTable,
  isDataTable,
  isDataset,
  isScalar,
  type ColumnData,
  type ColumnType,
  type DataValue,
} from '@ergalics/plugin-sdk/types';
import { encodeArrowBatch, rowsToArrowTable, tableFromIPC } from '@/core/bigdata/arrow-batch';
import { quantity } from '@/core/units/quantity';
import type { KernelValue } from './protocol';

type Row = Record<string, unknown>;

function kindOf(value: unknown): 'integer' | 'float' | 'boolean' | 'string' {
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'float';
  if (typeof value === 'boolean') return 'boolean';
  return 'string';
}

function tableToArrowValue(name: string, table: DataValue & { columnNames(): string[] }): KernelValue | null {
  if (!isDataTable(table)) return null;
  const columns = table.columnNames();
  if (columns.length === 0) return null;
  const kinds = columns.map((column) => {
    const data = table.getColumn(column) ?? [];
    return kindOf(data[0]);
  });
  const rows: string[][] = [];
  for (let i = 0; i < table.length; i += 1) {
    rows.push(columns.map((column) => {
      const value = (table.getColumn(column) as unknown[] | undefined)?.[i];
      return value === undefined || value === null ? '' : String(value);
    }));
  }
  const arrow = rowsToArrowTable(rows, columns, kinds);
  return {
    kind: 'arrow',
    name,
    ipc: encodeArrowBatch(arrow),
    rows: table.length,
    columns,
    ...(table.provenance ? { provenance: table.provenance } : {}),
  };
}

/** Convert one host DataValue into the portable kernel exchange form. */
export function dataValueToKernelValue(name: string, value: DataValue): KernelValue | null {
  if (isDataTable(value)) return tableToArrowValue(name, value);
  if (isDataset(value)) return tableToArrowValue(name, datasetToTable(value));
  if (isScalar(value)) return { kind: 'scalar', name, value: value.value };
  return null;
}

/** Decode an Arrow exchange value back into plain rows (JSON-friendly). */
export function kernelArrowToRows(value: Extract<KernelValue, { kind: 'arrow' }>): Row[] {
  const table = tableFromIPC(value.ipc);
  const columns = table.schema.fields.map((field) => field.name);
  const out: Row[] = [];
  for (const row of table.toArray()) {
    const record: Row = {};
    for (const column of columns) {
      const cell = (row as unknown as Record<string, unknown>)[column];
      record[column] = cell instanceof Uint8Array ? new TextDecoder().decode(cell) : cell ?? null;
    }
    out.push(record);
  }
  return out;
}

/** Build a platform Quantity from an exchange value (unit metadata preserved). */
export function kernelValueToQuantity(value: Extract<KernelValue, { kind: 'quantity' }>) {
  return quantity(value.value, value.unit);
}

export function scalarToKernelQuantity(
  name: string,
  value: number,
  unit: string,
): KernelValue {
  const q = quantity(value, unit);
  return {
    kind: 'quantity',
    name,
    value: q.value,
    unit: q.expr,
    dims: Array.from(q.dims),
    scale: q.scale,
    expr: q.expr,
  };
}

function rIdentifier(name: string): string {
  const safe = name.replace(/[^A-Za-z0-9_.]/g, '_').replace(/^(\d|\.)/, 'x$1');
  return safe || 'value';
}

function rLiteral(value: unknown): string {
  if (value === null || value === undefined) return 'NA';
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'NaN';
    if (value === Infinity) return 'Inf';
    if (value === -Infinity) return '-Inf';
    return String(value);
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return JSON.stringify(String(value));
}

/**
 * Render upstream kernel values as R assignments. Arrow tables become
 * `data.frame(...)`; Quantity values become numeric vectors with their unit
 * preserved in a comment so downstream inference can still read it.
 */
export function kernelValuesToRCode(values: readonly KernelValue[]): string {
  const lines: string[] = [];
  for (const value of values) {
    const name = rIdentifier(value.name);
    if (value.kind === 'arrow') {
      const rows = kernelArrowToRows(value);
      const columns = value.columns.length
        ? value.columns
        : Object.keys(rows[0] ?? {});
      const args = columns.map((column) => {
        const cells = rows.map((row) => rLiteral(row[column])).join(', ');
        return `${rIdentifier(column)} = c(${cells})`;
      });
      lines.push(`${name} <- data.frame(${args.join(', ')})`);
    } else if (value.kind === 'quantity') {
      lines.push(`${name} <- ${rLiteral(value.value)} # unit: ${value.unit.replace(/[\r\n]/g, ' ')}`);
    } else {
      lines.push(`${name} <- ${rLiteral(value.value)}`);
    }
  }
  return lines.join('\n');
}

/** Convert an exchange value back into the host's panel-ready DataValue. */
export function kernelValueToDataValue(value: KernelValue): DataValue | null {
  if (value.kind === 'arrow') {
    const rows = kernelArrowToRows(value);
    const columns = value.columns.map((name) => {
      const sample = rows.find((row) => row[name] !== null && row[name] !== undefined)?.[name];
      const numeric = typeof sample === 'number' && Number.isFinite(sample);
      const type: ColumnType = numeric ? 'f64' : 'string';
      const data: ColumnData = numeric
        ? Float64Array.from(rows.map((row) => Number(row[name] ?? NaN)))
        : rows.map((row) => String(row[name] ?? ''));
      return { name, type, data };
    });
    return createDataTable(`kernel:${value.name}`, columns, {
      provenance: value.provenance ?? `kernel:${value.name}`,
    });
  }
  if (value.kind === 'quantity') return { kind: 'scalar', value: value.value };
  return { kind: 'scalar', value: value.value };
}

/** Convert all exchange values into the shape consumed by workbench panels. */
export function kernelValuesToDataValues(values: readonly KernelValue[]): Record<string, DataValue> {
  const out: Record<string, DataValue> = {};
  for (const value of values) {
    const converted = kernelValueToDataValue(value);
    if (converted) out[value.name] = converted;
  }
  return out;
}

/** Prepend upstream data to an R cell; no file export/import step required. */
export function withKernelInputs(code: string, values: readonly KernelValue[]): string {
  if (values.length === 0) return code;
  const prefix = kernelValuesToRCode(values);
  return `${prefix}\n${code}`;
}
