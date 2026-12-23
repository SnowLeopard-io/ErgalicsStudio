// ==========================================================================
// Ergalics Studio — JCAMP-DX spectroscopic data reader
//
// Parses JCAMP-DX V4/V5 ASCII spectra (NMR / IR / MS / UV-Vis): header
// parameters (XFACTOR/YFACTOR, FIRSTX/LASTX/DELTAX/NPOINTS),
// ##XYDATA=(X++(Y..Y)), ##XYPOINTS, ##PEAKTABLE and standard JCAMP digit
// compression ('+' repeats the preceding digit). Zero dependencies.
// ==========================================================================

import type { RawVariable } from './types';
import { decodeUtf8 } from './text';

/** Decode a JCAMP-DX number, including '+' digit-repeat compression. */
export function decodeJcampNumber(token: string): number {
  let out = '';
  let inExponent = false;
  for (let i = 0; i < token.length; i += 1) {
    const ch = token[i]!;
    if (ch === '+' && !inExponent && /\d/.test(out.at(-1) ?? '')) {
      out += out.at(-1)!;
      continue;
    }
    if (ch === 'E' || ch === 'e' || ch === 'D' || ch === 'd') inExponent = true;
    out += ch === 'D' || ch === 'd' ? 'E' : ch;
  }
  return Number(out);
}

function tokens(line: string): string[] {
  return line.trim().split(/[\s,;]+/).filter(Boolean);
}

/** Parse JCAMP-DX text into one [x, y] spectrum variable. */
export function loadJcamp(bytes: Uint8Array): RawVariable[] {
  const text = decodeUtf8(bytes);
  const lines = text.split(/\r?\n/);
  const meta: Record<string, string> = {};
  let dataFormat = '';
  let dataLines: string[] = [];
  let inData = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('$$')) continue;
    if (line.startsWith('##')) {
      const eq = line.indexOf('=');
      const key = (eq < 0 ? line.slice(2) : line.slice(2, eq)).trim().toUpperCase();
      const val = eq < 0 ? '' : line.slice(eq + 1).trim();
      if (key === 'END') break;
      if (key === 'XYDATA' || key === 'XYPOINTS' || key === 'PEAKTABLE' || key === 'DATA TABLE') {
        dataFormat = key;
        // Extract the parenthesized form, e.g. "##XYDATA=(X++(Y..Y))".
        inData = true;
        dataLines = [];
        continue;
      }
      if (inData) {
        // A second ##DATA TYPE etc. terminates the current data block.
        inData = false;
      }
      meta[key] = val;
      continue;
    }
    if (inData && !line.startsWith('##')) dataLines.push(line);
  }

  if (!dataFormat) throw new Error('JCAMP-DX file has no XYDATA / XYPOINTS / PEAKTABLE block');
  const factor = (key: string, fallback = 1) => {
    const v = meta[key] !== undefined ? decodeJcampNumber(meta[key]!) : fallback;
    return Number.isFinite(v) && v !== 0 ? v : fallback;
  };
  const xFactor = factor('XFACTOR');
  const yFactor = factor('YFACTOR');
  // Header values FIRSTX / LASTX / DELTAX are already in scaled physical units;
  // only the raw integers inside the data block are multiplied by XFACTOR/YFACTOR.
  const firstX = meta.FIRSTX !== undefined ? decodeJcampNumber(meta.FIRSTX) : Number.NaN;
  const lastX = meta.LASTX !== undefined ? decodeJcampNumber(meta.LASTX) : Number.NaN;
  const nPoints = meta.NPOINTS !== undefined ? decodeJcampNumber(meta.NPOINTS) : Number.NaN;
  const deltaX = meta.DELTAX !== undefined
    ? decodeJcampNumber(meta.DELTAX)
    : (Number.isFinite(firstX) && Number.isFinite(lastX) && Number.isFinite(nPoints) && nPoints > 1
      ? (lastX - firstX) / (nPoints - 1)
      : Number.NaN);

  const xs: number[] = [];
  const ys: number[] = [];
  const isPaired = dataFormat === 'XYPOINTS' || dataFormat === 'PEAKTABLE' || dataFormat === 'DATA TABLE';

  if (isPaired) {
    for (const line of dataLines) {
      const tk = tokens(line);
      for (let i = 0; i + 1 < tk.length; i += 2) {
        xs.push(decodeJcampNumber(tk[i]!) * xFactor);
        ys.push(decodeJcampNumber(tk[i + 1]!) * yFactor);
      }
    }
  } else {
    let xCursor = Number.isFinite(firstX) ? firstX : Number.NaN;
    for (const line of dataLines) {
      const tk = tokens(line);
      if (tk.length < 2) continue;
      // In (X++(Y..Y)), the first token of each line is the absolute x of the
      // first y value on that line (already factored by XFACTOR in V5, or raw
      // in V4 — match the header's FIRSTX convention).
      const lineX = decodeJcampNumber(tk[0]!);
      const x0 = Number.isFinite(lineX) ? lineX * xFactor : xCursor;
      for (let i = 1; i < tk.length; i += 1) {
        const step = Number.isFinite(deltaX) ? deltaX : 1;
        const x = x0 + (i - 1) * step;
        xs.push(x);
        ys.push(decodeJcampNumber(tk[i]!) * yFactor);
      }
      xCursor = x0 + (tk.length - 1) * (Number.isFinite(deltaX) ? deltaX : 1);
    }
  }

  if (xs.length === 0) throw new Error('JCAMP-DX file contains no decodable data points');
  const data = new Float64Array(xs.length * 2);
  for (let i = 0; i < xs.length; i += 1) {
    data[i * 2] = xs[i]!;
    data[i * 2 + 1] = ys[i]!;
  }

  const xUnits = meta.XUNITS ?? meta.XYUNITS?.split(',')[0]?.trim() ?? '';
  const yUnits = meta.YUNITS ?? meta.XYUNITS?.split(',')[1]?.trim() ?? '';
  return [{
    name: 'jcamp_spectrum',
    data,
    shape: [xs.length, 2],
    labels: ['point', 'coordinate'],
    unit: yUnits || null,
    attrs: {
      format: 'JCAMP-DX',
      dataType: meta['DATA TYPE'] ?? '',
      title: meta.TITLE ?? '',
      xUnits,
      yUnits,
      columns: ['x', 'y'],
      nPoints: xs.length,
    },
  }];
}
