// ==========================================================================
// DICOM transfer-syntax decoders (Deflated Explicit VR LE + RLE Lossless)
//
// Adds two commonly encountered compressed transfer syntaxes on top of the
// uncompressed Part-10 reader. Both are zero-external-codec, pure TypeScript:
// Deflated uses fflate's zlib inflate; RLE implements DICOM PS3.5 Annex G
// segmented PackBits. JPEG/JPEG2000 still require an external codec and are
// reported explicitly rather than silently mis-decoded.
// ==========================================================================

import { unzlibSync } from 'fflate';

export const TS_IMPLICIT = '1.2.840.10008.1.2';
export const TS_EXPLICIT = '1.2.840.10008.1.2.1';
export const TS_DEFLATED = '1.2.840.10008.1.2.1.99';
export const TS_RLE = '1.2.840.10008.1.2.5';

export const SUPPORTED_TRANSFER_SYNTAXES: ReadonlyArray<{
  uid: string;
  name: string;
  compressed: boolean;
}> = [
  { uid: TS_IMPLICIT, name: 'Implicit VR Little Endian', compressed: false },
  { uid: TS_EXPLICIT, name: 'Explicit VR Little Endian', compressed: false },
  { uid: TS_DEFLATED, name: 'Deflated Explicit VR Little Endian', compressed: true },
  { uid: TS_RLE, name: 'RLE Lossless', compressed: true },
];

export function transferSyntaxName(uid: string): string {
  return SUPPORTED_TRANSFER_SYNTAXES.find((s) => s.uid === uid)?.name ?? uid;
}

/** Inflate the zlib-compressed DICOM dataset following the file meta group. */
export function inflateDeflatedDataset(compressed: Uint8Array): Uint8Array | null {
  try {
    return unzlibSync(compressed);
  } catch {
    return null;
  }
}

/** Decode one PackBits segment into `pixelCount` bytes. */
function decodePackBits(src: Uint8Array, start: number, end: number, pixelCount: number): Uint8Array | null {
  const out = new Uint8Array(pixelCount);
  let i = start;
  let o = 0;
  while (i < end && o < pixelCount) {
    const control = src[i++]!;
    if (control <= 127) {
      const count = control + 1;
      if (i + count > end || o + count > pixelCount) return null;
      for (let k = 0; k < count; k += 1) out[o++] = src[i++]!;
    } else if (control >= 129) {
      const count = 257 - control;
      if (i >= end || o + count > pixelCount) return null;
      const value = src[i++]!;
      for (let k = 0; k < count; k += 1) out[o++] = value;
    }
    // 128 is a no-op per PackBits.
  }
  return o === pixelCount ? out : null;
}

/**
 * Decode DICOM RLE Lossless pixel data (PS3.5 Annex G) for a single-frame
 * grayscale image. The 64-byte header stores up to 15 segment offsets; for
 * 8-bit each segment is one pixel byte, for 16-bit segment 0 is the high byte
 * and segment 1 the low byte.
 */
export function decodeRlePixelData(
  src: Uint8Array,
  rows: number,
  columns: number,
  bitsAllocated: number,
): Uint8Array | null {
  if (src.length < 64 || (bitsAllocated !== 8 && bitsAllocated !== 16)) return null;
  const pixelCount = rows * columns;
  const bytesPerPixel = bitsAllocated / 8;
  const segments = new DataView(src.buffer, src.byteOffset, 64);
  const planes: Uint8Array[] = [];
  for (let s = 0; s < bytesPerPixel; s += 1) {
    const start = segments.getUint32(s * 4, true);
    const next = s + 1 < bytesPerPixel ? segments.getUint32((s + 1) * 4, true) : src.length;
    if (start < 64 || next <= start || next > src.length) return null;
    const plane = decodePackBits(src, start, next, pixelCount);
    if (!plane) return null;
    planes.push(plane);
  }
  const out = new Uint8Array(pixelCount * bytesPerPixel);
  for (let p = 0; p < pixelCount; p += 1) {
    // Segments are ordered MSB-first by the DICOM RLE specification.
    for (let s = 0; s < bytesPerPixel; s += 1) {
      out[p * bytesPerPixel + s] = planes[s]![p]!;
    }
  }
  return out;
}
