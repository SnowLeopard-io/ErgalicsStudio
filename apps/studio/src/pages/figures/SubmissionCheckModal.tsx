// ==========================================================================
// Ergalics Studio — submission check panel (FR-03)
//
// Grouped pass/fail checklist for the active figure sheet, aligned to the
// IEEE/Elsevier profiles in core/submit/checklist. The panel also owns the
// submission export settings (format/dpi/color-mode/font-embedding) that the
// checklist inspects. Every failing item offers "locate the issue": controls
// inside this dialog are focused in place; page controls close the dialog
// first, then scroll + focus.
// ==========================================================================

import { useEffect, useMemo, useRef } from 'react';
import { Modal } from '@/components/Modal';
import { NumField } from '@/components/NumField';
import { useT } from '@/i18n';
import {
  runSubmissionCheck,
  SUBMISSION_TARGETS,
} from '@/core/submit/checklist';
import type {
  SubmissionDoc,
  SubmissionExportSettings,
  SubmissionTargetId,
} from '@/core/submit/checklist';
import type { FigureExportFormat } from '@/core/figure/compose';
import { downloadBlob } from '@/core/download';
import { checklistToJson, checklistToMarkdown } from '@/core/submit/export';

interface SubmissionCheckModalProps {
  open: boolean;
  onClose: () => void;
  /** The figure document under check (active sheet). */
  doc: SubmissionDoc;
  targetId: SubmissionTargetId;
  onTargetChange: (id: SubmissionTargetId) => void;
  settings: SubmissionExportSettings;
  onSettingsChange: (patch: Partial<SubmissionExportSettings>) => void;
}

const GROUP_ORDER = ['image', 'annotation', 'text', 'metadata'] as const;

export function SubmissionCheckModal({
  open,
  onClose,
  doc,
  targetId,
  onTargetChange,
  settings,
  onSettingsChange,
}: SubmissionCheckModalProps) {
  const t = useT();
  const result = useMemo(() => runSubmissionCheck(doc, targetId), [doc, targetId]);
  const locatedTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (locatedTimer.current !== null) window.clearTimeout(locatedTimer.current);
    },
    [],
  );

  // Programmatic focus on a div/row does not reliably trigger :focus-visible,
  // so the destination gets an explicit short-lived ring. Without it "locate"
  // only closes the dialog and the user sees no feedback when the target is
  // already in view.
  const reveal = (el: HTMLElement) => {
    for (const node of document.querySelectorAll('.is-located')) {
      node.classList.remove('is-located');
    }
    el.classList.add('is-located');
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.focus({ preventScroll: true });
    if (locatedTimer.current !== null) window.clearTimeout(locatedTimer.current);
    locatedTimer.current = window.setTimeout(() => {
      el.classList.remove('is-located');
      locatedTimer.current = null;
    }, 1800);
  };

  const locate = (target: string) => {
    const el = document.getElementById(target);
    if (!el) return;
    if (el.closest('.modal')) {
      reveal(el as HTMLElement);
      return;
    }
    // Page control: release the dialog first, then scroll + focus.
    onClose();
    window.setTimeout(() => {
      const pageEl = document.getElementById(target);
      if (pageEl) reveal(pageEl as HTMLElement);
    }, 60);
  };

  return (
    <Modal
      open={open}
      title={t('submit.check_title')}
      width={560}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className="btn"
            onClick={() =>
              void downloadBlob(
                'checklist.md',
                checklistToMarkdown(result, (key, params) => t(key, params)),
                'text/markdown;charset=utf-8',
              )
            }
          >
            {t('submit.export_md')}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() =>
              void downloadBlob(
                'checklist.json',
                checklistToJson(result, (key, params) => t(key, params)),
                'application/json;charset=utf-8',
              )
            }
          >
            {t('submit.export_json')}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.ok')}
          </button>
        </>
      }
    >
      <div className="submit-panel">
        <div className="submit-settings">
          <div className="figures-field">
            <label className="figures-label" htmlFor="submit-target">
              {t('submit.target')}
            </label>
            <select
              id="submit-target"
              className="input"
              value={targetId}
              onChange={(e) => onTargetChange(e.target.value as SubmissionTargetId)}
            >
              {(Object.keys(SUBMISSION_TARGETS) as SubmissionTargetId[]).map((id) => (
                <option key={id} value={id}>
                  {SUBMISSION_TARGETS[id].name}
                </option>
              ))}
            </select>
          </div>
          <div className="figures-field">
            <label className="figures-label" htmlFor="submit-export-format">
              {t('submit.format')}
            </label>
            <select
              id="submit-export-format"
              className="input"
              value={settings.format}
              onChange={(e) =>
                onSettingsChange({ format: e.target.value as FigureExportFormat })
              }
            >
              <option value="svg">SVG</option>
              <option value="pdf">PDF</option>
              <option value="png600">PNG (600 dpi)</option>
            </select>
          </div>
          <div className="figures-field figures-field-small">
            <label className="figures-label" htmlFor="submit-export-dpi">
              {t('submit.dpi')}
            </label>
            <NumField
              id="submit-export-dpi"
              value={settings.rasterDpi}
              ariaLabel={t('submit.dpi')}
              onChange={(n) => onSettingsChange({ rasterDpi: Math.max(1, n) })}
            />
          </div>
          <div className="figures-field">
            <label className="figures-label" htmlFor="submit-color-mode">
              {t('submit.color_mode')}
            </label>
            <select
              id="submit-color-mode"
              className="input"
              value={settings.colorMode}
              onChange={(e) =>
                onSettingsChange({ colorMode: e.target.value as 'rgb' | 'cmyk' })
              }
            >
              <option value="rgb">RGB</option>
              <option value="cmyk">CMYK</option>
            </select>
          </div>
          <div className="figures-field">
            <label className="figures-label" htmlFor="submit-font-embed">
              {t('submit.font_embed')}
            </label>
            <input
              id="submit-font-embed"
              type="checkbox"
              className="submit-font-embed"
              checked={settings.fontEmbedded}
              onChange={(e) => onSettingsChange({ fontEmbedded: e.target.checked })}
            />
          </div>
        </div>

        <p className="submit-summary">
          {result.passed
            ? t('submit.all_passed')
            : t('submit.summary', { total: result.total, failed: result.failedCount })}
        </p>

        {GROUP_ORDER.map((group) => {
          const items = result.groups.find((g) => g.group === group)?.items ?? [];
          return (
            <section key={group} className="submit-group">
              <h3 className="submit-group-title">{t(`submit.group.${group}`)}</h3>
              <ul className="submit-list">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className={`submit-item ${item.passed ? 'submit-item-ok' : 'submit-item-fail'}`}
                  >
                    <div className="submit-item-head">
                      <span className={`tag ${item.passed ? 'tag-success' : 'tag-error'}`}>
                        {item.passed ? t('submit.passed') : t('submit.failed')}
                      </span>
                      <span className="submit-item-label">{t(item.labelKey)}</span>
                    </div>
                    {!item.passed && (
                      <div className="submit-item-body">
                        <p className="submit-item-message">
                          {t(item.messageKey, item.params)}
                        </p>
                        <p className="submit-item-fix">{t(item.fixKey, item.params)}</p>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => locate(item.focusTarget)}
                        >
                          {t('submit.locate')}
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
