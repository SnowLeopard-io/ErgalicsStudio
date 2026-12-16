import { tl } from '@/i18n';
// ==========================================================================
// Ergalics Studio — Localized Zod Issue Formatter
//
// Translates Zod v4 validation issues into structured, bilingual
// `DataValidationIssue` entries carrying 1-based row indices, localized
// column labels (from `x-ergalics.labelI18n`), and actionable messages.
// ==========================================================================

import type { z } from 'zod';
import type {
  DataValidationCode,
  DataValidationIssue,
  ErgalicsJsonSchema,
} from '@ergalics/plugin-sdk/types';

function formatPath(path: ReadonlyArray<PropertyKey>): string {
  let out = '';
  for (const seg of path) {
    if (typeof seg === 'number') {
      out += `[${seg}]`;
    } else {
      const s = String(seg);
      out += out.length === 0 ? s : `.${s}`;
    }
  }
  return out || '(root)';
}

function lookupFieldSchema(
  root: ErgalicsJsonSchema | undefined,
  path: ReadonlyArray<PropertyKey>,
): ErgalicsJsonSchema | undefined {
  let cur = root;
  for (const seg of path) {
    if (!cur) return undefined;
    if (typeof seg === 'number') {
      cur = cur.items;
    } else {
      cur = cur.properties?.[String(seg)];
    }
  }
  return cur;
}

function resolveFieldLabel(
  fieldPath: string,
  fieldSchema: ErgalicsJsonSchema | undefined,
  locale: string,
): string {
  if (!fieldSchema) return fieldPath;
  return fieldSchema['x-ergalics']?.labelI18n?.[locale] ?? fieldSchema.title ?? fieldPath;
}

function formatActual(val: unknown): string {
  if (val === undefined || val === null || val === '') return '空值';
  return String(val);
}

/**
 * Convert Zod v4 issues into localized `DataValidationIssue[]`.
 *
 * @param issues Raw `zodError.issues`
 * @param opts   Row index (1-based for tabular, `null` for JSON), root schema,
 *               locale, and optional raw input record for showing actual value.
 */
export function formatZodIssues(
  issues: ReadonlyArray<z.core.$ZodIssue>,
  opts: {
    row: number | null;
    rootSchema?: ErgalicsJsonSchema;
    locale?: string;
    rawValue?: unknown;
  },
): DataValidationIssue[] {
  const locale = opts.locale ?? 'zh-CN';
  const rowPrefix =
    opts.row !== null ? (tl(locale, 'schemaMsg.row_p0', { p0: opts.row })) : '';

  return issues.map((issue) => {
    const field = formatPath(issue.path);
    const fieldSchema = lookupFieldSchema(opts.rootSchema, issue.path);
    const fieldLabel = resolveFieldLabel(field, fieldSchema, locale);
    const rawRec =
      typeof opts.rawValue === 'object' && opts.rawValue !== null
        ? (opts.rawValue as Record<string, unknown>)
        : undefined;
    const actual =
      issue.path.length === 1 && rawRec ? rawRec[String(issue.path[0])] : undefined;

    const { code, message, expected } = classifyIssue(
      issue,
      rowPrefix,
      fieldLabel,
      actual,
      locale,
      fieldSchema,
    );

    return {
      row: opts.row,
      field,
      fieldLabel,
      code,
      severity: 'error',
      message,
      ...(actual !== undefined ? { actual } : {}),
      ...(expected !== undefined ? { expected } : {}),
    };
  });
}

function classifyIssue(
  issue: z.core.$ZodIssue,
  rowPrefix: string,
  fieldLabel: string,
  actual: unknown,
  locale: string,
  fieldSchema: ErgalicsJsonSchema | undefined,
): { code: DataValidationCode; message: string; expected?: string } {
  const label = tl(locale, 'schemaMsg.p0', { p0: fieldLabel });
  const rec = issue as unknown as Record<string, unknown>;

  if (issue.code === 'invalid_type') {
    const expectedType = String(rec.expected ?? 'value');
    const isMissing = actual === undefined || actual === '' || rec.received === 'undefined';
    if (isMissing) {
      return {
        code: 'cell.required',
        expected: expectedType,
        message: tl(locale, 'schemaMsg.p0_p1_is_required', { p0: rowPrefix, p1: label }),
      };
    }
    if (expectedType === 'number') {
      return {
        code: 'cell.type_number',
        expected: 'number',
        message: tl(locale, 'schemaMsg.p0_p1_must_be_a_valid', { p0: rowPrefix, p1: label, p2: formatActual(actual) }),
      };
    }
    if (expectedType === 'int' || expectedType === 'integer') {
      return {
        code: 'cell.type_integer',
        expected: 'integer',
        message: tl(locale, 'schemaMsg.p0_p1_must_be_an_integer', { p0: rowPrefix, p1: label, p2: formatActual(actual) }),
      };
    }
    if (expectedType === 'boolean') {
      return {
        code: 'cell.type_boolean',
        expected: 'boolean',
        message: tl(locale, 'schemaMsg.p0_p1_must_be_a_boolean', { p0: rowPrefix, p1: label, p2: formatActual(actual) }),
      };
    }
    return {
      code: 'cell.type_string',
      expected: expectedType,
      message: tl(locale, 'schemaMsg.p0_p1_must_be_of_type', { p0: rowPrefix, p1: label, p2: expectedType, p3: formatActual(actual) }),
    };
  }

  if (issue.code === 'too_small') {
    const min = rec.minimum;
    const inclusive = rec.inclusive !== false;
    const origin = String(rec.origin ?? '');
    if (origin === 'string') {
      if (min === 1) {
        return {
          code: 'cell.required',
          expected: 'non-empty string',
          message: tl(locale, 'schemaMsg.p0_p1_must_not_be_empty', { p0: rowPrefix, p1: label }),
        };
      }
      return {
        code: 'cell.range_min',
        expected: `length >= ${String(min)}`,
        message: tl(locale, 'schemaMsg.p0_p1_must_be_at_least', { p0: rowPrefix, p1: label, p2: String(min) }),
      };
    }
    if (origin === 'array') {
      return {
        code: 'table.min_rows',
        expected: `>= ${String(min)} items`,
        message: tl(locale, 'schemaMsg.p0_p1_must_contain_at_least', { p0: rowPrefix, p1: label, p2: String(min) }),
      };
    }
    const op = inclusive ? '≥' : '>';
    return {
      code: 'cell.range_min',
      expected: `${op} ${String(min)}`,
      message: tl(locale, 'schemaMsg.p0_p1_must_be_p2_p3', { p0: rowPrefix, p1: label, p2: op, p3: String(min), p4: formatActual(actual) }),
    };
  }

  if (issue.code === 'too_big') {
    const max = rec.maximum;
    const inclusive = rec.inclusive !== false;
    const origin = String(rec.origin ?? '');
    if (origin === 'string') {
      return {
        code: 'cell.range_max',
        expected: `length <= ${String(max)}`,
        message: tl(locale, 'schemaMsg.p0_p1_must_be_at_most', { p0: rowPrefix, p1: label, p2: String(max) }),
      };
    }
    const op = inclusive ? '≤' : '<';
    return {
      code: 'cell.range_max',
      expected: `${op} ${String(max)}`,
      message: tl(locale, 'schemaMsg.p0_p1_must_be_p2_p3_2', { p0: rowPrefix, p1: label, p2: op, p3: String(max), p4: formatActual(actual) }),
    };
  }

  if (issue.code === 'invalid_value' || issue.code === 'invalid_union') {
    const allowed = Array.isArray(rec.values)
      ? (rec.values as unknown[]).map(String).join(' / ')
      : fieldSchema?.enum
        ? fieldSchema.enum.map(String).join(' / ')
        : undefined;
    if (allowed) {
      return {
        code: 'cell.enum',
        expected: allowed,
        message: tl(locale, 'schemaMsg.p0_p1_must_be_one_of', { p0: rowPrefix, p1: label, p2: allowed, p3: formatActual(actual) }),
      };
    }
  }

  if (issue.code === 'invalid_format') {
    const fmt = String(rec.format ?? 'format');
    const code: DataValidationCode = fmt === 'regex' ? 'cell.pattern' : 'cell.format';
    return {
      code,
      expected: fmt,
      message: tl(locale, 'schemaMsg.p0_p1_has_invalid_format_p2', { p0: rowPrefix, p1: label, p2: fmt }),
    };
  }

  return {
    code: 'json.schema',
    message: tl(locale, 'schemaMsg.p0_p1_p2', { p0: rowPrefix, p1: label, p2: issue.message }),
  };
}
