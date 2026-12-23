// ==========================================================================
// Ergalics Studio — compact data-quality summary for editor status bars
//
// Surfaces the shared `DataQualitySummary` produced during schema ingestion
// so dirty data (missing cells, duplicates, constant columns, unit gaps) is
// visible in the UI rather than only in the plugin payload.
// ==========================================================================

import { useEffect, useRef, useState } from 'react';
import { Button } from '@ergalics/ui';
import { t } from '@/i18n';
import { assessScale } from '@/core/data-schema/scaleLimits';
import type {
  DataQualitySummary,
  DataQualityWarning,
} from '@ergalics/plugin-sdk/types';

function warningText(w: DataQualityWarning): string {
  const column = w.column ?? '—';
  const count = w.count ?? 0;
  switch (w.code) {
    case 'quality.missing_values':
      return t('dataEditor.quality_missing_values', { column, count });
    case 'quality.constant_column':
      return t('dataEditor.quality_constant_column', { column });
    case 'quality.non_finite':
      return t('dataEditor.quality_non_finite', { column, count });
    case 'quality.missing_unit':
      return t('dataEditor.quality_missing_unit', { column });
    case 'quality.duplicate_rows':
      return t('dataEditor.quality_duplicate_rows_warn', { count });
    default:
      return w.code;
  }
}

export function DataQualityBadge({ quality }: { quality?: DataQualitySummary }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!quality) return null;
  const scale = assessScale(quality.rows, quality.columns);
  const scaleWarnings = scale.warnings.map((w) => {
    if (scale.tier === 'over-limit') {
      return t('dataEditor.quality_scale_over', { rows: quality.rows, max: scale.maxRecommendedRows });
    }
    if (w.startsWith('Large dataset')) {
      return t('dataEditor.quality_scale_large', { rows: quality.rows });
    }
    return t('dataEditor.quality_scale_wide', { columns: quality.columns });
  });
  const allWarnings: Array<{ text: string; severity: DataQualityWarning['severity'] }> = [
    ...scaleWarnings.map((text) => ({ text, severity: 'warning' as const })),
    ...quality.warnings.map((w) => ({ text: warningText(w), severity: w.severity })),
  ];
  if (allWarnings.length === 0) return null;

  const unitColumns = quality.columnsDetail.filter((c) => c.unit).length;
  const chips = [
    quality.missingCells > 0 ? t('dataEditor.quality_missing_cells', { count: quality.missingCells }) : null,
    quality.duplicateRows > 0 ? t('dataEditor.quality_duplicate_rows', { count: quality.duplicateRows }) : null,
    unitColumns < quality.columns
      ? t('dataEditor.quality_unit_coverage', { withUnit: unitColumns, total: quality.columns })
      : null,
  ].filter((v): v is string => v !== null);
  const shown = allWarnings.slice(0, 30);
  const hidden = allWarnings.length - shown.length;

  return (
    <span className="pds-quality" ref={rootRef}>
      <Button
        unstyled
        type="button"
        className="pds-quality-chip"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        ⚠ {t('dataEditor.quality_chip', { count: allWarnings.length })}
        {chips.length > 0 && <span className="pds-quality-stats"> · {chips.join(' · ')}</span>}
      </Button>
      {open && (
        <div className="pds-quality-popover" role="dialog" aria-label={t('dataEditor.quality_chip', { count: allWarnings.length })}>
          <ul className="pds-quality-list">
            {shown.map((w, i) => (
              <li key={`${i}:${w.text.slice(0, 24)}`} className={`pds-quality-row pds-quality-${w.severity}`}>
                <span className="pds-quality-dot" />
                <span>{w.text}</span>
              </li>
            ))}
            {hidden > 0 && <li className="pds-quality-more">{t('dataEditor.quality_more', { count: hidden })}</li>}
            <li className="pds-quality-more">
              {t('dataEditor.quality_route', {
                route: scale.route,
                tier: scale.tier,
                max: scale.maxRecommendedRows,
              })}
            </li>
          </ul>
        </div>
      )}
    </span>
  );
}
