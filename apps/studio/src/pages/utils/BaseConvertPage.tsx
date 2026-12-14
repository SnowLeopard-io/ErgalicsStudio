// ==========================================================================
// Ergalics Studio — Base Converter (utility toolkit)
//
// Converts an integer between bases 2–36 (BigInt-backed, so 64-bit and
// beyond are exact). One input, live outputs in every common base plus an
// arbitrary radix; no project data involved.
// ==========================================================================

import { Button, Input } from '@ergalics/ui';
import { useMemo, useState } from 'react';
import { useT } from '@/i18n';
import { ToolShell } from '@/components/ToolShell';
import { PageHead } from '@/pages/research/ResearchPageHead';

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';

/** Parse `value` in `base` (2–36) exactly. Accepts 0x / 0b / 0o prefixes
 *  when the base selector is on auto-hex/bin/oct, underscores as separators,
 *  and an optional leading minus. Throws with a plain message on bad input. */
export function parseInBase(value: string, base: number): bigint | null {
  let s = value.trim().toLowerCase().replace(/_/g, '');
  if (!s) return null;
  let negative = false;
  if (s.startsWith('-')) { negative = true; s = s.slice(1); }
  else if (s.startsWith('+')) s = s.slice(1);
  if (base === 16 && s.startsWith('0x')) s = s.slice(2);
  if (base === 2 && s.startsWith('0b')) s = s.slice(2);
  if (base === 8 && s.startsWith('0o')) s = s.slice(2);
  if (!s) return null;
  let acc = 0n;
  const bigBase = BigInt(base);
  for (const ch of s) {
    const d = DIGITS.indexOf(ch);
    if (d < 0 || d >= base) throw new Error(`"${ch}" is not a valid digit in base ${base}`);
    acc = acc * bigBase + BigInt(d);
  }
  return negative ? -acc : acc;
}

/** Render a bigint in `base` (2–36), grouped for readability. */
export function formatInBase(value: bigint, base: number, group = true): string {
  const negative = value < 0n;
  let v = negative ? -value : value;
  if (v === 0n) return '0';
  const bigBase = BigInt(base);
  let out = '';
  while (v > 0n) {
    out = DIGITS[Number(v % bigBase)] + out;
    v /= bigBase;
  }
  if (negative) out = '-' + out;
  if (!group || base === 10) return out;
  // Group digits in 4s (nibbles for hex/bin, readable for the rest).
  const { sign, body } = out.startsWith('-')
    ? { sign: '-', body: out.slice(1) }
    : { sign: '', body: out };
  return sign + body.replace(/\B(?=(.{4})+$)/g, ' ');
}

const COMMON_BASES = [2, 8, 10, 16] as const;

const BASE_SAMPLES: Record<number, string> = {
  2: '1111 1111',
  8: '0o377',
  10: '255',
  16: '0xFF',
};

export default function BaseConvertPage() {
  const t = useT();
  const [input, setInput] = useState('255');
  const [base, setBase] = useState(10);
  const [customBase, setCustomBase] = useState(36);

  const parsed = useMemo(() => {
    try {
      return { ok: true as const, value: parseInBase(input, base) };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [input, base]);

  const bitLength = (v: bigint): number =>
    v === 0n ? 1 : (v < 0n ? -v : v).toString(2).length;

  return (
    <ToolShell toolId="base-convert">
      <div className="util-page">
        <PageHead toolId="base-convert" />
        <div className="util-card">
          <div className="util-row">
            <label className="field-label" htmlFor="bc-input">{t('bc.input')}</label>
            <Input
              id="bc-input"
              className="util-mono util-grow"
              type="text"
              value={input}
              placeholder={t('bc.placeholder')}
              spellCheck={false}
              data-touch-keypad="base"
              onChange={(e) => setInput(e.target.value)}
              aria-label={t('bc.input')}
            />
            <div className="seg" role="radiogroup" aria-label="base">
              {COMMON_BASES.map((b) => (
                <Button unstyled
                  key={b}
                  role="radio"
                  aria-checked={base === b}
                  className={`seg-btn${base === b ? ' seg-btn-on' : ''}`}
                  onClick={() => setBase(b)}
                >
                  {b}
                </Button>
              ))}
            </div>
          </div>

          <div className="util-row">
            <span className="util-note">{t('bc.samples')}</span>
            {BASE_SAMPLES[base] && (
              <Button unstyled
                className="util-chip"
                aria-label={`${t('bc.samples')} ${BASE_SAMPLES[base]}`}
                onClick={() => setInput(BASE_SAMPLES[base]!)}
              >
                {BASE_SAMPLES[base]}
              </Button>
            )}
          </div>

          {parsed.ok && parsed.value !== null ? (
            <div className="qs-grid">
              {COMMON_BASES.map((b) => (
                <div key={b} className="qs-stat">
                  <span className="qs-stat-label">{t('bc.base_n', { n: b })}</span>
                  <span className="qs-stat-value util-mono">{formatInBase(parsed.value!, b)}</span>
                </div>
              ))}
              <div className="qs-stat bc-stat-custom">
                <span className="qs-stat-label">{t('bc.custom_base')}</span>
                <div className="bc-custom-row">
                  <Input
                    className="util-mono bc-custom-base"
                    type="number"
                    min={2}
                    max={36}
                    value={customBase}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isInteger(n) && n >= 2 && n <= 36) setCustomBase(n);
                    }}
                    aria-label={t('bc.custom_base')}
                  />
                  <span className="util-mono bc-custom-out">
                    {formatInBase(parsed.value, customBase)}
                  </span>
                </div>
              </div>
              <div className="qs-stat">
                <span className="qs-stat-label">{t('bc.bit_length')}</span>
                <span className="qs-stat-value util-mono">
                  {bitLength(parsed.value)} · 2<sup>{bitLength(parsed.value) - 1}</sup>
                </span>
              </div>
            </div>
          ) : (
            <p className="util-error">{parsed.ok ? '' : `${t('bc.error')} — ${parsed.error}`}</p>
          )}
          <p className="util-note">{t('bc.hint')}</p>
        </div>
      </div>
    </ToolShell>
  );
}
