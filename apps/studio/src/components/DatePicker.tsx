// ==========================================================================
// Ergalics Studio — compact date picker
//
// A native date input renders as the OS control (an oversized, mismatched
// widget in the dark workbench), so the lineage time brush uses this small
// themed calendar popover instead. Value format stays the same `YYYY-MM-DD`
// string the rest of the app parses.
// ==========================================================================

import { Button } from '@ergalics/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { td, useT } from '@/i18n';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function toValue(year: number, month: number, day: number): string {
  return `${year}-${pad(month + 1)}-${pad(day)}`;
}

function parseValue(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

interface DatePickerProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}

export function DatePicker({ value, onChange, placeholder }: DatePickerProps) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const selected = parseValue(value);
  const today = useMemo(() => new Date(), []);
  const [cursor, setCursor] = useState(() => {
    const base = selected ?? today;
    return { year: base.getFullYear(), month: base.getMonth() };
  });

  useEffect(() => {
    if (!selected) return;
    setCursor({ year: selected.getFullYear(), month: selected.getMonth() });
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps -- intentional dep subset: other captured values are read-only snapshots and must not retrigger this effect

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const cells = useMemo(() => {
    const first = new Date(cursor.year, cursor.month, 1);
    const startOffset = first.getDay();
    const days = new Date(cursor.year, cursor.month + 1, 0).getDate();
    const items: Array<{ day: number; value: string } | null> = [];
    for (let i = 0; i < startOffset; i += 1) items.push(null);
    for (let day = 1; day <= days; day += 1) {
      items.push({ day, value: toValue(cursor.year, cursor.month, day) });
    }
    return items;
  }, [cursor]);

  const todayValue = toValue(today.getFullYear(), today.getMonth(), today.getDate());
  const weekdays = [0, 1, 2, 3, 4, 5, 6].map((i) => td(`datepicker.dow.${i}`));
  const shiftMonth = (delta: number) => {
    setCursor((prev) => {
      const next = new Date(prev.year, prev.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  return (
    <div className="datepicker" ref={rootRef}>
      <Button unstyled
        className={`datepicker-trigger${value ? '' : ' is-empty'}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <svg className="datepicker-icon" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="2" y="3.2" width="12" height="10.8" rx="2" />
          <path d="M2 6.6h12M5.4 1.8v2.6M10.6 1.8v2.6" />
        </svg>
        <span>{value || placeholder}</span>
      </Button>
      {open && (
        <div className="datepicker-pop" role="dialog" aria-label={placeholder}>
          <header className="datepicker-head">
            <Button unstyled onClick={() => shiftMonth(-1)} aria-label={t('datepicker.prev')}>
              ‹
            </Button>
            <span>{t('datepicker.month', { year: cursor.year, month: cursor.month + 1 })}</span>
            <Button unstyled onClick={() => shiftMonth(1)} aria-label={t('datepicker.next')}>
              ›
            </Button>
          </header>
          <div className="datepicker-grid">
            {weekdays.map((label, index) => (
              <span key={`dow-${index}`} className="datepicker-dow">
                {label}
              </span>
            ))}
            {cells.map((cell, index) =>
              cell ? (
                <Button unstyled
                  key={cell.value}
                  className={`datepicker-day${cell.value === value ? ' is-selected' : ''}${
                    cell.value === todayValue ? ' is-today' : ''
                  }`}
                  onClick={() => {
                    onChange(cell.value);
                    setOpen(false);
                  }}
                >
                  {cell.day}
                </Button>
              ) : (
                <span key={`blank-${index}`} />
              ),
            )}
          </div>
          <footer className="datepicker-foot">
            <Button unstyled
              onClick={() => {
                onChange('');
                setOpen(false);
              }}
            >
              {t('datepicker.clear')}
            </Button>
            <Button unstyled
              onClick={() => {
                onChange(todayValue);
                setOpen(false);
              }}
            >
              {t('datepicker.today')}
            </Button>
          </footer>
        </div>
      )}
    </div>
  );
}
