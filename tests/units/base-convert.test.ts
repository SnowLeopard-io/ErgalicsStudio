// Base converter pure helpers: round-trips across bases 2–36 and error cases.

import { describe, expect, it } from 'vitest';
import { formatInBase, parseInBase } from '../../apps/studio/src/pages/utils/BaseConvertPage';

describe('parseInBase', () => {
  it('parses every common base', () => {
    expect(parseInBase('1010', 2)).toBe(10n);
    expect(parseInBase('17', 8)).toBe(15n);
    expect(parseInBase('255', 10)).toBe(255n);
    expect(parseInBase('ff', 16)).toBe(255n);
    expect(parseInBase('FF', 16)).toBe(255n);
    expect(parseInBase('z', 36)).toBe(35n);
  });

  it('accepts prefixes, separators and signs', () => {
    expect(parseInBase('0xFF', 16)).toBe(255n);
    expect(parseInBase('0b1010', 2)).toBe(10n);
    expect(parseInBase('0o377', 8)).toBe(255n);
    expect(parseInBase('1111_1111', 2)).toBe(255n);
    expect(parseInBase('-0x10', 16)).toBe(-16n);
    expect(parseInBase('+255', 10)).toBe(255n);
  });

  it('returns null on empty input', () => {
    expect(parseInBase('', 10)).toBeNull();
    expect(parseInBase('0x', 16)).toBeNull();
  });

  it('rejects digits outside the base', () => {
    expect(() => parseInBase('2', 2)).toThrow();
    expect(() => parseInBase('g', 16)).toThrow();
    expect(() => parseInBase('xyz!', 36)).toThrow();
  });

  it('is exact beyond Number.MAX_SAFE_INTEGER', () => {
    const v = parseInBase('1FFFFFFFFFFFFFFFF', 16)!;
    expect(v.toString(10)).toBe('36893488147419103231');
    expect(parseInBase(v.toString(10), 10)).toBe(v);
  });
});

describe('formatInBase', () => {
  it('round-trips every base 2–36', () => {
    const v = 1234567890123n;
    for (let b = 2; b <= 36; b += 1) {
      const text = formatInBase(v, b, false).toLowerCase();
      expect(parseInBase(text, b)).toBe(v);
    }
  });

  it('handles zero and negatives', () => {
    expect(formatInBase(0n, 16)).toBe('0');
    expect(formatInBase(-255n, 16)).toBe('-ff');
  });

  it('groups digits without changing the value', () => {
    expect(formatInBase(65535n, 2, true).replace(/ /g, '')).toBe('1111111111111111');
  });
});

describe('world clock offset parsing', () => {
  it('parses Intl longOffset names, including bare GMT', async () => {
    const { parseGmtOffset } = await import(
      '../../apps/studio/src/pages/utils/WorldClockPage'
    );
    // Zero offset is rendered as a bare "GMT" (no ±HH:MM suffix).
    expect(parseGmtOffset('GMT')).toBe(0);
    expect(parseGmtOffset('GMT+00:00')).toBe(0);
    expect(parseGmtOffset('GMT+08:00')).toBe(480);
    expect(parseGmtOffset('GMT-05:30')).toBe(-330);
    expect(parseGmtOffset('GMT+13:45')).toBe(825);
    expect(parseGmtOffset('other')).toBeNull();
  });
});

describe('periodic table periods', () => {
  it('maps f-block grid rows back to their true period', async () => {
    const { ELEMENTS, periodOf } = await import(
      '../../apps/studio/src/pages/utils/periodic-data'
    );
    const bySym = (s: string) => ELEMENTS.find((e) => e.sym === s)!;
    expect(periodOf(bySym('H'))).toBe(1);
    expect(periodOf(bySym('Fe'))).toBe(4);
    expect(periodOf(bySym('La'))).toBe(6); // lanthanide strip row 9
    expect(periodOf(bySym('Lu'))).toBe(6);
    expect(periodOf(bySym('Ac'))).toBe(7); // actinide strip row 10
    expect(periodOf(bySym('Lr'))).toBe(7);
    for (const e of ELEMENTS) {
      expect(periodOf(e)).toBeGreaterThanOrEqual(1);
      expect(periodOf(e)).toBeLessThanOrEqual(7);
    }
  });
});

describe('periodic dataset integrity', () => {
  it('covers 118 elements with unique z, symbols and grid slots', async () => {
    const { ELEMENTS, F_BLOCK_MARKERS } = await import(
      '../../apps/studio/src/pages/utils/periodic-data'
    );
    expect(ELEMENTS).toHaveLength(118);
    const zs = new Set(ELEMENTS.map((e) => e.z));
    expect(zs.size).toBe(118);
    const syms = new Set(ELEMENTS.map((e) => e.sym));
    expect(syms.size).toBe(118);
    const slots = new Set(ELEMENTS.map((e) => `${e.row}:${e.col}`));
    expect(slots.size).toBe(118);
    // f-block marker cells do not collide with any real element cell.
    for (const m of F_BLOCK_MARKERS) {
      expect(slots.has(`${m.row}:${m.col}`)).toBe(false);
    }
  });
});
