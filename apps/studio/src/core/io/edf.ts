// ==========================================================================
// Ergalics Studio — EDF / EDF+ (European Data Format) reader
//
// Parses the fixed 256-byte header + per-signal 256-byte headers and decodes
// little-endian 16-bit signed samples into physical units for EEG / ECG /
// polysomnography signals. Zero dependencies.
// ==========================================================================

import type { RawVariable } from './types';

interface SignalHeader {
  label: string;
  dimension: string;
  pMin: number;
  pMax: number;
  dMin: number;
  dMax: number;
  samplesPerRecord: number;
}

const ascii = (bytes: Uint8Array, start: number, len: number): string =>
  new TextDecoder('ascii').decode(bytes.subarray(start, start + len)).trim();

const num = (bytes: Uint8Array, start: number, len: number): number =>
  Number(ascii(bytes, start, len));

/** Parse EDF header metadata (also used for validation without decoding). */
export function parseEdfHeader(bytes: Uint8Array): {
  patient: string;
  recording: string;
  startDate: string;
  startTime: string;
  recordCount: number;
  recordDuration: number;
  headerBytes: number;
  signals: SignalHeader[];
} {
  if (bytes.length < 256) throw new Error('truncated EDF header');
  const version = ascii(bytes, 0, 8);
  if (!version.startsWith('EDF')) throw new Error('not an EDF/EDF+ file');
  const headerBytes = num(bytes, 184, 8);
  if (!Number.isFinite(headerBytes) || headerBytes < 256 || headerBytes > bytes.length) {
    throw new Error('invalid EDF header length');
  }
  const ns = num(bytes, 252, 4);
  if (!Number.isFinite(ns) || ns < 1 || headerBytes < 256 + ns * 256) {
    throw new Error('invalid EDF signal count');
  }
  const signals: SignalHeader[] = [];
  for (let i = 0; i < ns; i += 1) {
    const off = 256 + i * 256;
    const samplesPerRecord = num(bytes, off + 216, 8);
    if (!Number.isFinite(samplesPerRecord) || samplesPerRecord < 1) {
      throw new Error(`invalid EDF sample count for signal ${i}`);
    }
    signals.push({
      label: ascii(bytes, off, 16),
      dimension: ascii(bytes, off + 96, 8),
      pMin: num(bytes, off + 104, 8),
      pMax: num(bytes, off + 112, 8),
      dMin: num(bytes, off + 120, 8),
      dMax: num(bytes, off + 128, 8),
      samplesPerRecord,
    });
  }
  return {
    patient: ascii(bytes, 8, 80),
    recording: ascii(bytes, 88, 80),
    startDate: ascii(bytes, 168, 8),
    startTime: ascii(bytes, 176, 8),
    recordCount: num(bytes, 236, 8),
    recordDuration: num(bytes, 244, 8),
    headerBytes,
    signals,
  };
}

/** Decode an EDF file into one float64 variable per channel. */
export function loadEdf(bytes: Uint8Array): RawVariable[] {
  const header = parseEdfHeader(bytes);
  const samplesPerRecordTotal = header.signals.reduce((a, s) => a + s.samplesPerRecord, 0);
  const recordBytes = samplesPerRecordTotal * 2;
  if (recordBytes <= 0) throw new Error('EDF file has no samples');
  const dataBytes = bytes.length - header.headerBytes;
  const availableRecords = Math.floor(dataBytes / recordBytes);
  const records = header.recordCount >= 0 && header.recordCount <= availableRecords
    ? header.recordCount
    : availableRecords;
  if (records < 1) throw new Error('EDF file contains no complete data records');

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offsetBySignal: number[] = [];
  let acc = 0;
  for (const s of header.signals) {
    offsetBySignal.push(acc);
    acc += s.samplesPerRecord;
  }

  const out: RawVariable[] = header.signals.map((sig, idx) => {
    const total = records * sig.samplesPerRecord;
    const data = new Float64Array(total);
    const scale = sig.dMax !== sig.dMin ? (sig.pMax - sig.pMin) / (sig.dMax - sig.dMin) : 1;
    const sigOffset = offsetBySignal[idx]!;
    for (let r = 0; r < records; r += 1) {
      const base = header.headerBytes + r * recordBytes + sigOffset * 2;
      for (let j = 0; j < sig.samplesPerRecord; j += 1) {
        const digital = view.getInt16(base + j * 2, true);
        data[r * sig.samplesPerRecord + j] = (digital - sig.dMin) * scale + sig.pMin;
      }
    }
    return {
      name: sig.label || `signal_${idx + 1}`,
      data,
      shape: [total],
      labels: ['sample'],
      unit: sig.dimension || null,
      attrs: {
        format: 'EDF',
        columns: ['sample', sig.label || `signal_${idx + 1}`],
        sampleRate: header.recordDuration > 0 ? sig.samplesPerRecord / header.recordDuration : Number.NaN,
        recordDuration: header.recordDuration,
        recordCount: records,
        digitalRange: [sig.dMin, sig.dMax],
        physicalRange: [sig.pMin, sig.pMax],
        patient: header.patient,
        recording: header.recording,
        startDate: header.startDate,
        startTime: header.startTime,
      },
    };
  });
  return out;
}
