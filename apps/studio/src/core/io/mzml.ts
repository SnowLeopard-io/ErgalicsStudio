// ==========================================================================
// Ergalics Studio — mzML reader (mass spectrometry, PSI-MS standard)
//
// mzML is an XML text format. Each `<spectrum>` carries one or more binary
// arrays (m/z + intensity), base64-encoded and optionally zlib-compressed.
// This reader is dependency-light on purpose: the XML is parsed with a small
// regex scanner (no DOM — the loader also runs under Node in tests), and zlib
// inflation is imported from `fflate` only when a compressed array is seen.
//
// Every spectrum / chromatogram becomes a RawVariable shaped [N, 2] so it can
// be flattened into a two-column table (m/z, intensity / time, intensity) and
// flow through the same Standard/plot pipeline as any imported CSV.
// ==========================================================================

import type { RawVariable } from './types';
import { decodeUtf8 } from './text';

/** PSI-MS accessions we care about (see https://www.psidev.info/mzML). */
const ACC = {
  mzArray: 'MS:1000514',
  intensityArray: 'MS:1000515',
  timeArray: 'MS:1000529',
  float32: 'MS:1000521',
  float64: 'MS:1000523',
  int32: 'MS:1000518',
  zlib: 'MS:1000574',
  noCompression: 'MS:1000576',
  msLevel: 'MS:1000511',
  scanStartTime: 'MS:1000016',
  polarityPositive: 'MS:1000130',
  polarityNegative: 'MS:1000129',
  centroid: 'MS:1000127',
  profile: 'MS:1000128',
} as const;

/** Read one XML attribute value from a tag; cache the per-name regex. */
const attrRe = new Map<string, RegExp>();
function attr(tag: string | undefined, name: string): string | undefined {
  if (!tag) return undefined;
  let re = attrRe.get(name);
  if (!re) {
    re = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i');
    attrRe.set(name, re);
  }
  return tag.match(re)?.[1];
}

/** Decode XML entities that legally appear in cvParam/names. */
function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

interface CvParam {
  accession: string;
  name: string;
  value?: string;
  unitName?: string;
}

function parseCvParams(block: string): CvParam[] {
  const out: CvParam[] = [];
  const re = /<cvParam\b([^>]*)\/?\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) {
    out.push({
      accession: attr(m[1], 'accession') ?? '',
      name: decodeEntities(attr(m[1], 'name') ?? ''),
      value: attr(m[1], 'value'),
      unitName: attr(m[1], 'unitName'),
    });
  }
  return out;
}

/** base64 → bytes (works in both the browser and Node 18+). */
function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** Classify one binary array's cvParams in a single pass. */
function arrayFlags(params: CvParam[]) {
  let compressed = false;
  let is64 = false;
  let isInt32 = false;
  for (const p of params) {
    if (p.accession === ACC.zlib || /zlib/i.test(p.name)) compressed = true;
    if (p.accession === ACC.float64 || /64-bit float/i.test(p.name)) is64 = true;
    if (p.accession === ACC.int32 || /32-bit integer/i.test(p.name)) isInt32 = true;
  }
  return { compressed, is64, isInt32 };
}

/** Decode one mzML binary array into numbers, honouring precision + zlib. */
async function decodeBinaryArray(
  block: string,
  params: CvParam[],
  fallbackName: string,
): Promise<{ values: Float64Array; name: string } | null> {
  const binMatch = block.match(/<binary\b[^>]*>([\s\S]*?)<\/binary>/i);
  if (!binMatch?.[1]) return null;
  let bytes = base64ToBytes(binMatch[1]);
  const { compressed, is64, isInt32 } = arrayFlags(params);

  if (compressed) {
    // PSI-MS "zlib compression" normally means a zlib-wrapped stream, but some
    // writers emit raw deflate. Try both so real instrument exports don't fail.
    const { unzlibSync, inflateSync } = await import('fflate');
    try {
      bytes = unzlibSync(bytes);
    } catch {
      bytes = inflateSync(bytes);
    }
  }

  // Default to 64-bit when precision is not declared (mzML permits readers to
  // infer it from the cvParams; most writers emit 64-bit).
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const stride = is64 ? 8 : 4;
  const count = Math.floor(bytes.byteLength / stride);
  const out = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    const off = i * stride;
    out[i] = is64
      ? view.getFloat64(off, true)
      : isInt32
        ? view.getInt32(off, true)
        : view.getFloat32(off, true);
  }

  const named = params.find((p) => p.name)?.name ?? fallbackName;
  return { values: out, name: named };
}

function flattenPair(a: Float64Array, b: Float64Array): Float64Array {
  const n = Math.min(a.length, b.length);
  const out = new Float64Array(n * 2);
  for (let i = 0; i < n; i += 1) {
    out[i * 2] = a[i]!;
    out[i * 2 + 1] = b[i]!;
  }
  return out;
}

/** Parse every `<spectrum>` / `<chromatogram>` element into a RawVariable. */
export async function loadMzml(buffer: ArrayBuffer): Promise<RawVariable[]> {
  const text = decodeUtf8(buffer);
  if (!/<mzML\b/i.test(text)) {
    throw new Error('not an mzML file: missing <mzML> root element');
  }

  const out: RawVariable[] = [];
  const elementRe = /<(spectrum|chromatogram)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let element: RegExpExecArray | null;
  let index = 0;
  while ((element = elementRe.exec(text))) {
    const kind = element[1]!.toLowerCase();
    const openTag = element[2] ?? '';
    const body = element[3] ?? '';
    const id = attr(openTag, 'id') ?? `${kind}_${index}`;
    const params = parseCvParams(body);

    const arraysRe = /<binaryDataArray\b([^>]*)>([\s\S]*?)<\/binaryDataArray>/gi;
    const decoded: { accession: string; name: string; values: Float64Array }[] = [];
    let arr: RegExpExecArray | null;
    while ((arr = arraysRe.exec(body))) {
      const block = arr[2] ?? '';
      const arrayParams = parseCvParams(block);
      const accession = arrayParams.find(
        (p) => p.accession === ACC.mzArray || p.accession === ACC.intensityArray ||
          p.accession === ACC.timeArray,
      )?.accession ?? '';
      const result = await decodeBinaryArray(block, arrayParams, accession || 'values');
      if (result) decoded.push({ accession, name: result.name, values: result.values });
    }

    const pick = (accession: string, nameHint: RegExp): Float64Array => {
      const hit = decoded.find((d) => d.accession === accession);
      if (hit) return hit.values;
      const byName = decoded.find((d) => nameHint.test(d.name));
      return byName?.values ?? new Float64Array(0);
    };

    let data: Float64Array;
    let labels: [string, string];
    if (kind === 'spectrum') {
      data = flattenPair(pick(ACC.mzArray, /m\/z/i), pick(ACC.intensityArray, /intensit/i));
      labels = ['m/z', 'intensity'];
    } else {
      data = flattenPair(pick(ACC.timeArray, /time/i), pick(ACC.intensityArray, /intensit/i));
      labels = ['time', 'intensity'];
    }
    if (data.length === 0) {
      index += 1;
      continue;
    }

    const accessions = new Set(params.map((p) => p.accession));
    const msLevel = params.find((p) => p.accession === ACC.msLevel)?.value;
    const rt = params.find((p) => p.accession === ACC.scanStartTime)?.value;
    const attrs: Record<string, string | number> = { kind };
    if (msLevel) attrs.msLevel = Number(msLevel);
    if (rt) attrs.retentionTime = Number(rt);
    if (accessions.has(ACC.polarityPositive)) attrs.polarity = 'positive';
    else if (accessions.has(ACC.polarityNegative)) attrs.polarity = 'negative';
    if (accessions.has(ACC.centroid)) attrs.peakMode = 'centroid';
    else if (accessions.has(ACC.profile)) attrs.peakMode = 'profile';
    out.push({
      name: id,
      data,
      shape: [data.length / 2, 2],
      labels,
      attrs,
      unit: kind === 'spectrum' ? undefined : 's',
    });
    index += 1;
  }

  if (out.length === 0) {
    throw new Error('mzML file contains no decodable spectrum or chromatogram arrays');
  }
  return out;
}
