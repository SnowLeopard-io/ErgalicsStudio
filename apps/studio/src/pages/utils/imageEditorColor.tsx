// ==========================================================================
// In-app color picker for the raster image editor.
//
// Native <input type="color"> opens an OS popover that does not reliably
// dismiss on outside clicks inside the embedded workbench pane. This popover
// is rendered in a portal so it cannot be clipped by the scrolling inspector,
// and closes on outside pointerdown, Escape, or a second click on the swatch.
// ==========================================================================

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const PRESETS = [
  '#d62728', '#1f77b4', '#2ca02c', '#ff7f0e', '#9467bd', '#8c564b',
  '#e377c2', '#17becf', '#000000', '#7f7f7f', '#ffff00', '#ffffff',
];

const POPOVER_W = 228;
const POPOVER_H = 236;

interface Hsv { h: number; s: number; v: number }

function hexToHsv(hex: string): Hsv {
  const s = hex.replace('#', '');
  const r = parseInt(s.slice(0, 2), 16) / 255 || 0;
  const g = parseInt(s.slice(2, 4), 16) / 255 || 0;
  const b = parseInt(s.slice(4, 6), 16) / 255 || 0;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

function hsvToHex({ h, s, v }: Hsv): string {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const sector = Math.floor((h % 360) / 60) % 6;
  const rgb = [
    [c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x],
  ][sector] ?? [0, 0, 0];
  return `#${rgb.map((n) => Math.round((n + m) * 255).toString(16).padStart(2, '0')).join('')}`;
}

const normalizeHex = (raw: string): string | null => {
  const s = raw.trim().replace(/^#/, '');
  return /^[0-9a-fA-F]{6}$/.test(s) ? `#${s.toLowerCase()}` : null;
};

interface ColorFieldProps {
  value: string;
  onChange: (hex: string) => void;
  label?: string;
}

export function ColorField({ value, onChange, label }: ColorFieldProps) {
  const [open, setOpen] = useState(false);
  const [hexDraft, setHexDraft] = useState(value);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const svRef = useRef<HTMLDivElement | null>(null);

  const valid = normalizeHex(value) ?? '#000000';
  const hsv = hexToHsv(valid);
  const hue = hsv.h;

  useEffect(() => { setHexDraft(valid); }, [valid]);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, window.innerWidth - POPOVER_W - 8));
    const below = r.bottom + 6;
    const above = r.top - POPOVER_H - 6;
    const top = below + POPOVER_H <= window.innerHeight - 8
      ? below
      : Math.max(8, above);
    setPos({ left, top });
  }, []);

  useLayoutEffect(() => {
    if (open) updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, updatePosition]);

  const setFromSv = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = svRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const v = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
    onChange(hsvToHex({ h: hue, s, v }));
  };

  return (
    <div className="ie-color-field">
      <button
        ref={triggerRef}
        type="button"
        className="ie-color-swatch"
        style={{ backgroundColor: valid }}
        aria-label={label ?? 'Color'}
        aria-expanded={open}
        title={valid}
        onClick={() => setOpen((v) => !v)}
      />
      <span className="ie-color-hex">{valid}</span>
      {open && createPortal(
        <div
          ref={popoverRef}
          className="ie-color-popover"
          style={{ left: pos.left, top: pos.top }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div
            ref={svRef}
            className="ie-color-sv"
            style={{ backgroundColor: `hsl(${hue}, 100%, 50%)` }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setFromSv(e);
            }}
            onPointerMove={(e) => {
              if (e.buttons === 1) setFromSv(e);
            }}
          >
            <span className="ie-color-cursor"
              style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }} />
          </div>
          <input
            type="range"
            className="ie-color-hue"
            min={0}
            max={360}
            value={Math.round(hue)}
            aria-label="Hue"
            onChange={(e) => onChange(hsvToHex({ ...hsv, h: Number(e.target.value) }))}
          />
          <div className="ie-color-presets">
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="ie-color-preset"
                style={{ backgroundColor: preset }}
                title={preset}
                aria-label={preset}
                onClick={() => { onChange(preset); setOpen(false); }}
              />
            ))}
          </div>
          <input
            className="ie-color-hex-input"
            value={hexDraft}
            spellCheck={false}
            aria-label="Hex color"
            onChange={(e) => {
              setHexDraft(e.target.value);
              const next = normalizeHex(e.target.value);
              if (next) onChange(next);
            }}
            onBlur={() => setHexDraft(valid)}
          />
        </div>,
        document.body,
      )}
    </div>
  );
}
