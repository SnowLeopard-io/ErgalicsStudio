// ==========================================================================
// Example plugin: Image Viewer — research-grade
//
// Loads raster images (.png/.jpg/.jpeg/.webp/.gif/.bmp) and renders them
// fitted to the viewport. Beyond display, the plugin reads the raster header
// itself (dimensions, bit depth, channels, colour space) and the physical
// calibration a file may carry (PNG pHYs, JPEG EXIF XResolution/unit), then
// publishes the physical size, a scale bar and — after decoding — per-channel
// statistics and a 256-bin histogram. The header path works without a DOM.
// ==========================================================================

import type {
  ParamDefinition,
  Plugin,
  PluginApi,
  ContainerCapabilities,
  ComputeProgress,
  ComputeResult,
} from '@ergalics/plugin-sdk';
import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import {
  actionButton,
  actionFired,
  exportRowsCsv,
} from '@ergalics/plugin-sdk/tools';
import { bi } from '../../shared/chartStats';
import { clampNumber, readSeed, seedParam } from '../../shared/chartResearch';

export { imageViewerManifest } from './manifest';
import { imageViewerManifest } from './manifest';

export type ImageChannel = 'rgb' | 'r' | 'g' | 'b' | 'gray';
export type DeclaredColorSpace = 'auto' | 'srgb' | 'gray' | 'linear';

export interface ImageHeader {
  format: 'png' | 'jpeg' | 'gif' | 'bmp' | 'webp' | 'unknown';
  width: number;
  height: number;
  /** Bits per channel (8, 16, …). */
  bitDepth: number;
  channels: number;
  colorSpace: string;
  hasAlpha: boolean;
  /** Physical calibration from the file; 0 when the file carries none. */
  micronsPerPixel: number;
  calibration: 'pHYs' | 'EXIF' | 'none';
  /** EXIF orientation tag; 0 when absent. */
  orientation: number;
}

export interface ChannelStats {
  min: number;
  max: number;
  mean: number;
  /** 256 bins over [0, 255] of the selected channel. */
  histogram: number[];
}

interface State {
  image: HTMLImageElement | null;
  filename: string;
  mode: string;
  grid: boolean;
  header: ImageHeader | null;
  /** User calibration override; 0 keeps the file value. */
  micronsPerPixel: number;
  channel: ImageChannel;
  colorSpace: DeclaredColorSpace;
  /** Requested scale-bar length in µm; 0 picks a 1-2-5 value. */
  scaleBarLength: number;
  showScaleBar: boolean;
  seed: number;
  hasData: boolean;
}

const MAX_DECODE_SIDE = 1024;

const ascii = (bytes: Uint8Array, at: number, length: number): string =>
  Array.from(bytes.slice(at, at + length), (byte) => String.fromCharCode(byte)).join('');
const u16be = (b: Uint8Array, at: number): number => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u32be = (b: Uint8Array, at: number): number =>
  (((b[at] ?? 0) << 24) | ((b[at + 1] ?? 0) << 16) | ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0)) >>> 0;
const u16le = (b: Uint8Array, at: number): number => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u32le = (b: Uint8Array, at: number): number =>
  ((b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16) | ((b[at + 3] ?? 0) << 24)) >>> 0;

/** PNG: IHDR dimensions/precision/colour type plus the pHYs calibration. */
function parsePng(bytes: Uint8Array): ImageHeader | null {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || signature.some((value, i) => bytes[i] !== value)) return null;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 0;
  let microns = 0;
  let calibration: ImageHeader['calibration'] = 'none';
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = u32be(bytes, offset);
    const type = ascii(bytes, offset + 4, 4);
    if (type === 'IHDR') {
      if (offset + 21 > bytes.length) return null;
      width = u32be(bytes, offset + 8);
      height = u32be(bytes, offset + 12);
      bitDepth = bytes[offset + 16] ?? 8;
      colorType = bytes[offset + 17] ?? 0;
    } else if (type === 'pHYs' && length >= 9) {
      const ppm = u32be(bytes, offset + 8);
      const unit = bytes[offset + 16] ?? 0;
      if (unit === 1 && ppm > 0) {
        microns = 1e6 / ppm;
        calibration = 'pHYs';
      }
    } else if (type === 'IDAT' || type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (!(width > 0 && height > 0)) return null;
  const kinds: Record<number, { channels: number; colorSpace: string; alpha: boolean }> = {
    0: { channels: 1, colorSpace: 'gray', alpha: false },
    2: { channels: 3, colorSpace: 'rgb', alpha: false },
    3: { channels: 1, colorSpace: 'palette', alpha: false },
    4: { channels: 2, colorSpace: 'graya', alpha: true },
    6: { channels: 4, colorSpace: 'rgba', alpha: true },
  };
  const kind = kinds[colorType];
  if (!kind) return null;
  return {
    format: 'png',
    width,
    height,
    bitDepth,
    channels: kind.channels,
    colorSpace: kind.colorSpace,
    hasAlpha: kind.alpha,
    micronsPerPixel: microns,
    calibration,
    orientation: 0,
  };
}

/** EXIF APP1 payload → resolution (µm/px) and orientation. */
function parseExif(bytes: Uint8Array, start: number, length: number): { microns: number; orientation: number } | null {
  if (length < 14 || ascii(bytes, start, 4) !== 'Exif') return null;
  const tiff = start + 6;
  const end = Math.min(bytes.length, start + length);
  const order = ascii(bytes, tiff, 2);
  const little = order === 'II';
  if (!little && order !== 'MM') return null;
  const read16 = (at: number): number =>
    little ? (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) : u16be(bytes, at);
  const read32 = (at: number): number => (little ? u32le(bytes, at) : u32be(bytes, at));
  if (tiff + 8 > end || read16(tiff + 2) !== 0x2a) return null;
  const ifd = tiff + read32(tiff + 4);
  if (ifd + 2 > end) return null;
  const count = read16(ifd);
  let orientation = 0;
  let xResolution = 0;
  let unit = 0;
  for (let i = 0; i < count; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) break;
    const tag = read16(entry);
    const type = read16(entry + 2);
    if (tag === 0x0112 && type === 3) orientation = read16(entry + 8);
    else if (tag === 0x011a && type === 5) {
      const at = tiff + read32(entry + 8);
      if (at + 8 <= end) xResolution = read32(at) / (read32(at + 4) || 1);
    } else if (tag === 0x0128 && type === 3) unit = read16(entry + 8);
  }
  const microns = xResolution > 0 ? (unit === 2 ? 25400 / xResolution : unit === 3 ? 10000 / xResolution : 0) : 0;
  return { microns, orientation };
}

/** JPEG: SOFn precision/dimensions/components plus any EXIF calibration. */
function parseJpeg(bytes: Uint8Array): ImageHeader | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  let width = 0;
  let height = 0;
  let precision = 8;
  let components = 0;
  let microns = 0;
  let calibration: ImageHeader['calibration'] = 'none';
  let orientation = 0;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const length = u16be(bytes, offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) break;
    if (marker === 0xe1) {
      const exif = parseExif(bytes, offset + 4, length - 2);
      if (exif) {
        if (exif.microns > 0) {
          microns = exif.microns;
          calibration = 'EXIF';
        }
        if (exif.orientation > 0) orientation = exif.orientation;
      }
    } else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      precision = bytes[offset + 4] ?? 8;
      height = u16be(bytes, offset + 5);
      width = u16be(bytes, offset + 7);
      components = bytes[offset + 9] ?? 0;
    }
    offset += 2 + length;
  }
  if (!(width > 0 && height > 0)) return null;
  const colorSpace = components === 1 ? 'gray' : components === 3 ? 'rgb' : components === 4 ? 'cmyk' : 'unknown';
  return {
    format: 'jpeg',
    width,
    height,
    bitDepth: precision,
    channels: components,
    colorSpace,
    hasAlpha: false,
    micronsPerPixel: microns,
    calibration,
    orientation,
  };
}

/** GIF: logical screen descriptor. */
function parseGif(bytes: Uint8Array): ImageHeader | null {
  const magic = ascii(bytes, 0, 6);
  if (magic !== 'GIF87a' && magic !== 'GIF89a') return null;
  if (bytes.length < 13) return null;
  const width = u16le(bytes, 6);
  const height = u16le(bytes, 8);
  if (!(width > 0 && height > 0)) return null;
  return {
    format: 'gif',
    width,
    height,
    bitDepth: 8,
    channels: 1,
    colorSpace: 'palette',
    hasAlpha: false,
    micronsPerPixel: 0,
    calibration: 'none',
    orientation: 0,
  };
}

/** BMP: BITMAPINFOHEADER (or larger) dimensions and bit depth. */
function parseBmp(bytes: Uint8Array): ImageHeader | null {
  if (bytes.length < 54 || ascii(bytes, 0, 2) !== 'BM') return null;
  const headerSize = u32le(bytes, 14);
  if (headerSize < 40) return null;
  const width = u32le(bytes, 18);
  const rawHeight = bytes[22]! | (bytes[23]! << 8) | (bytes[24]! << 16) | (bytes[25]! << 24);
  const height = Math.abs(rawHeight >> 0);
  const bitCount = u16le(bytes, 28);
  if (!(width > 0 && height > 0) || !(bitCount > 0)) return null;
  const channels = bitCount >= 32 ? 4 : bitCount >= 24 ? 3 : 1;
  const colorSpace = bitCount >= 32 ? 'rgba' : bitCount >= 24 ? 'rgb' : 'palette';
  return {
    format: 'bmp',
    width,
    height,
    bitDepth: channels === 1 ? 8 : 8,
    channels,
    colorSpace,
    hasAlpha: bitCount >= 32,
    micronsPerPixel: 0,
    calibration: 'none',
    orientation: 0,
  };
}

/** WebP: the VP8X canvas size and the VP8L lossless header. */
function parseWebp(bytes: Uint8Array): ImageHeader | null {
  if (bytes.length < 30 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null;
  const chunk = ascii(bytes, 12, 4);
  if (chunk === 'VP8X') {
    const flags = bytes[20] ?? 0;
    const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
    const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
    return {
      format: 'webp',
      width,
      height,
      bitDepth: 8,
      channels: (flags & 0x10) !== 0 ? 4 : 3,
      colorSpace: (flags & 0x10) !== 0 ? 'rgba' : 'rgb',
      hasAlpha: (flags & 0x10) !== 0,
      micronsPerPixel: 0,
      calibration: 'none',
      orientation: 0,
    };
  }
  if (chunk === 'VP8L') {
    const bits = (bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24)) >>> 0;
    const width = 1 + (bits & 0x3fff);
    const height = 1 + ((bits >>> 14) & 0x3fff);
    const alpha = (bits >>> 28) & 1;
    return {
      format: 'webp',
      width,
      height,
      bitDepth: 8,
      channels: alpha ? 4 : 3,
      colorSpace: alpha ? 'rgba' : 'rgb',
      hasAlpha: alpha === 1,
      micronsPerPixel: 0,
      calibration: 'none',
      orientation: 0,
    };
  }
  return null;
}

/** Read the raster header without decoding the pixels; null when unknown. */
export function parseImageHeader(bytes: Uint8Array): ImageHeader | null {
  if (bytes.length < 8) return null;
  return parsePng(bytes) ?? parseJpeg(bytes) ?? parseGif(bytes) ?? parseBmp(bytes) ?? parseWebp(bytes);
}

/** Physical extent for a calibration; null when the calibration is unusable. */
export function physicalSize(
  width: number,
  height: number,
  micronsPerPixel: number,
): { widthUm: number; heightUm: number; widthMm: number; heightMm: number } | null {
  if (!(micronsPerPixel > 0) || !(width > 0) || !(height > 0)) return null;
  return {
    widthUm: width * micronsPerPixel,
    heightUm: height * micronsPerPixel,
    widthMm: (width * micronsPerPixel) / 1000,
    heightMm: (height * micronsPerPixel) / 1000,
  };
}

/**
 * A 1-2-5 scale bar whose pixel length is closest to `targetPixels`.
 * Null for an unusable calibration or target.
 */
export function niceScaleBar(
  micronsPerPixel: number,
  targetPixels: number,
): { microns: number; pixels: number } | null {
  if (!(micronsPerPixel > 0) || !(targetPixels > 0)) return null;
  const ideal = targetPixels * micronsPerPixel;
  const exponent = 10 ** Math.floor(Math.log10(ideal));
  let best: { microns: number; pixels: number } | null = null;
  for (const factor of [1, 2, 5, 10]) {
    const microns = factor * exponent;
    const pixels = microns / micronsPerPixel;
    if (!best || Math.abs(pixels - targetPixels) < Math.abs(best.pixels - targetPixels)) {
      best = { microns, pixels };
    }
  }
  return best;
}

/** Min / max / mean and a 256-bin histogram of one channel. */
export function channelStats(
  rgba: Uint8Array | Uint8ClampedArray,
  channel: ImageChannel,
): ChannelStats {
  const histogram = new Array<number>(256).fill(0);
  let min = 255;
  let max = 0;
  let sum = 0;
  let count = 0;
  const pixels = Math.floor(rgba.length / 4);
  const push = (value: number): void => {
    const clamped = Math.max(0, Math.min(255, Math.round(value)));
    histogram[clamped]! += 1;
    if (clamped < min) min = clamped;
    if (clamped > max) max = clamped;
    sum += clamped;
    count += 1;
  };
  for (let p = 0; p < pixels; p += 1) {
    const r = rgba[p * 4] ?? 0;
    const g = rgba[p * 4 + 1] ?? 0;
    const b = rgba[p * 4 + 2] ?? 0;
    if (channel === 'r') push(r);
    else if (channel === 'g') push(g);
    else if (channel === 'b') push(b);
    else if (channel === 'gray') push(0.299 * r + 0.587 * g + 0.114 * b);
    else {
      push(r);
      push(g);
      push(b);
    }
  }
  return { min: count > 0 ? min : Number.NaN, max: count > 0 ? max : Number.NaN, mean: count > 0 ? sum / count : Number.NaN, histogram };
}

/** Deterministic fingerprint over the raw bytes (FNV-1a, two passes). */
export function bytesFingerprint(bytes: Uint8Array): string {
  const pass = (basis: number, reverse: boolean): string => {
    let hash = basis >>> 0;
    for (let i = 0; i < bytes.length; i += 1) {
      hash ^= bytes[reverse ? bytes.length - 1 - i : i]!;
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  };
  return pass(0x811c9dc5, false) + pass(0x24b93860, true);
}

export class ImageViewerPlugin implements Plugin {
  readonly manifest = imageViewerManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private state: State = {
    image: null,
    filename: '',
    mode: 'contain',
    grid: false,
    header: null,
    micronsPerPixel: 0,
    channel: 'rgb',
    colorSpace: 'auto',
    scaleBarLength: 0,
    showScaleBar: true,
    seed: 42,
    hasData: false,
  };
  private objectUrl: string | null = null;
  /** Monotonic token so a slow decode can't clobber a newer loadData(). */
  private loadSeq = 0;
  private sourceBytes: Uint8Array | null = null;
  private channelSummary: ChannelStats | null = null;

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    // Bump the load token so any in-flight decode becomes stale and discards
    // itself (instead of publishing state / drawing into a destroyed plugin).
    this.loadSeq += 1;
    this.release();
    this.sourceBytes = null;
    this.state.header = null;
    clearScienceOutputs(this.manifest.id);
  }

  async activate(context: { container: ContainerCapabilities }) {
    this.ctx = context.container;
  }

  async deactivate() {
    this.ctx = null;
  }

  async render(container: ContainerCapabilities) {
    this.ctx = container;
    this.draw();
  }

  updateParams(params: Record<string, unknown>) {
    if (typeof params.mode === 'string') this.state.mode = params.mode;
    if (typeof params.grid === 'boolean') this.state.grid = params.grid;
    if (params.channel === 'rgb' || params.channel === 'r' || params.channel === 'g' || params.channel === 'b' || params.channel === 'gray') {
      this.state.channel = params.channel;
    }
    if (params.colorSpace === 'auto' || params.colorSpace === 'srgb' || params.colorSpace === 'gray' || params.colorSpace === 'linear') {
      this.state.colorSpace = params.colorSpace;
    }
    if (params.micronsPerPixel !== undefined) {
      this.state.micronsPerPixel = clampNumber(params.micronsPerPixel, 0, 1e6, this.state.micronsPerPixel);
    }
    if (params.scaleBarLength !== undefined) {
      this.state.scaleBarLength = clampNumber(params.scaleBarLength, 0, 1e9, this.state.scaleBarLength);
    }
    if (typeof params.showScaleBar === 'boolean') this.state.showScaleBar = params.showScaleBar;
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
    // Recompute first: the export and the reading must reflect this payload.
    this.refresh();
    if (actionFired(params, 'exportCsv')) this.exportCsv();
  }

  getParams(): ParamDefinition[] {
    const zh = this.api.locale === 'zh-CN';
    const option = (value: string, en: string, zhLabel: string) => ({
      value,
      label: en,
      labelI18n: { 'zh-CN': zhLabel, 'en-US': en },
    });
    return [
      {
        key: 'mode',
        label: 'Fit',
        labelI18n: { 'zh-CN': '适配', 'en-US': 'Fit' },
        type: 'select',
        value: this.state.mode,
        options: [
          option('contain', 'Contain', '适应'),
          option('cover', 'Cover', '填充'),
          option('stretch', 'Stretch', '拉伸'),
        ],
      },
      { key: 'grid', label: 'Gridlines', labelI18n: { 'zh-CN': '网格线', 'en-US': 'Gridlines' }, type: 'checkbox', value: this.state.grid },
      {
        key: 'channel',
        label: 'Channel',
        labelI18n: { 'zh-CN': '通道', 'en-US': 'Channel' },
        type: 'select',
        value: this.state.channel,
        options: [
          option('rgb', 'RGB composite', 'RGB 合成'),
          option('r', 'Red', '红'),
          option('g', 'Green', '绿'),
          option('b', 'Blue', '蓝'),
          option('gray', 'Gray', '灰度'),
        ],
        hint: zh ? '用于通道统计与直方图。' : 'Used for the channel statistics and histogram.',
      },
      {
        key: 'colorSpace',
        label: 'Color Space',
        labelI18n: { 'zh-CN': '色彩空间声明', 'en-US': 'Color Space' },
        type: 'select',
        value: this.state.colorSpace,
        options: [
          option('auto', 'From the file', '按文件'),
          option('srgb', 'sRGB', 'sRGB'),
          option('gray', 'Gray', '灰度'),
          option('linear', 'Linear', '线性'),
        ],
        hint: zh ? '只做声明与记录，不做色彩变换。' : 'A declaration recorded with the reading; no colour transform is applied.',
      },
      {
        key: 'micronsPerPixel',
        label: 'µm / pixel',
        labelI18n: { 'zh-CN': '微米/像素', 'en-US': 'µm / pixel' },
        type: 'number',
        value: this.state.micronsPerPixel,
        group: 'scale',
        inline: true,
        hint: zh ? '0 表示使用文件自带的标定（PNG pHYs / EXIF）。' : '0 keeps the calibration the file carries (PNG pHYs / EXIF).',
      },
      {
        key: 'scaleBarLength',
        label: 'Scale Bar (µm)',
        labelI18n: { 'zh-CN': '标尺长度（µm）', 'en-US': 'Scale Bar (µm)' },
        type: 'number',
        value: this.state.scaleBarLength,
        group: 'scale',
        inline: true,
        hint: zh ? '0 自动选择 1-2-5 的整齐长度。' : '0 picks a 1-2-5 length automatically.',
      },
      {
        key: 'showScaleBar',
        label: 'Show Scale Bar',
        labelI18n: { 'zh-CN': '显示标尺', 'en-US': 'Show Scale Bar' },
        type: 'checkbox',
        value: this.state.showScaleBar,
      },
      seedParam(this.state.seed, zh),
      actionButton('exportCsv', 'Export Channel CSV', '导出通道 CSV'),
    ];
  }

  /** Export the 256-bin channel histogram and summary statistics as CSV. */
  private exportCsv(): void {
    const summary = this.channelSummary;
    if (!summary) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN' ? '请先加载图片并解码通道。' : 'Load and decode an image first.',
      );
      return;
    }
    // One regular table: the 256-bin histogram of the selected channel. The
    // summary stats (min/max/mean) are already published as science metrics.
    const rows: Array<Array<number>> = summary.histogram.map((count, i) => [i, count]);
    exportRowsCsv(this.api, `image-viewer-${this.state.channel}-histogram`, ['bin', 'count'], rows);
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  private effectiveCalibration(): number {
    if (this.state.micronsPerPixel > 0) return this.state.micronsPerPixel;
    return this.state.header?.micronsPerPixel ?? 0;
  }

  async loadData(file: File) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const header = parseImageHeader(bytes);
    if (header) {
      this.state.header = header;
      this.state.filename = file.name;
      this.sourceBytes = bytes;
      this.api.reportDataScale(header.width * header.height);
    } else if (!file.type.startsWith('image/')) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '不是图片文件' : 'Not an image file');
      return;
    }
    // A browser decode may still fail on a damaged file; the header reading
    // above is the part that works everywhere.
    const canDecode = typeof Image === 'function' && typeof URL?.createObjectURL === 'function';
    if (!canDecode) {
      this.state.hasData = header !== null;
      this.refresh();
      return;
    }
    const seq = ++this.loadSeq;
    // Each load owns its own object URL and only publishes state if it is
    // still the latest request. Previously a stale decode (or the shared
    // release()) could revoke the *newer* load's URL or overwrite its state.
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    try {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('decode failed'));
        image.src = objectUrl;
      });
    } catch {
      URL.revokeObjectURL(objectUrl);
      if (seq === this.loadSeq) {
        this.api.notify('error', this.api.locale === 'zh-CN' ? '图片解码失败' : 'Image decode failed');
        // Keep the header reading when we have one.
        this.state.hasData = header !== null;
        this.refresh();
      }
      return;
    }
    if (seq !== this.loadSeq) {
      // A newer load started while we were decoding — discard this one.
      URL.revokeObjectURL(objectUrl);
      return;
    }
    this.release();
    this.objectUrl = objectUrl;
    this.state.image = image;
    this.state.filename = file.name;
    this.state.hasData = true;
    this.measureChannels(image);
    this.refresh();
  }

  /** Decode into a bounded offscreen canvas and summarise the selected channel. */
  private measureChannels(image: HTMLImageElement): void {
    this.channelSummary = null;
    if (typeof document?.createElement !== 'function') return;
    try {
      const scale = Math.min(1, MAX_DECODE_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) return;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      this.channelSummary = channelStats(pixels, this.state.channel);
    } catch {
      // A tainted canvas (e.g. a remote URL) must not break the viewer.
      this.channelSummary = null;
    }
  }

  private refresh(): void {
    this.draw();
    this.publish();
  }

  private publish(): void {
    const header = this.state.header;
    if (!header) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    push('width', 'width', String(header.width), 'info');
    push('height', 'height', String(header.height), 'info');
    push('bitDepth', 'bit depth', `${header.bitDepth} bit`, 'info');
    push('format', 'format', header.format.toUpperCase(), 'info');
    const declared = s.colorSpace === 'auto' ? header.colorSpace : s.colorSpace;
    push('colorSpace', 'colour', declared, 'info', bi(api, `Channels: ${header.channels}${header.hasAlpha ? ' (alpha)' : ''}; the reading does not transform colours.`, `通道数：${header.channels}${header.hasAlpha ? '（含 alpha）' : ''}；本读取不做色彩变换。`));
    const calibration = this.effectiveCalibration();
    if (calibration > 0) {
      push('micronsPerPixel', 'µm/px', fmtMetric(calibration), 'info', bi(api, header.calibration === 'none' ? 'User calibration.' : `From the file (${header.calibration}).`, header.calibration === 'none' ? '用户标定。' : `来自文件（${header.calibration}）。`));
      const physical = physicalSize(header.width, header.height, calibration);
      if (physical) {
        push('physicalWidth', 'physical width', `${fmtMetric(physical.widthUm)} µm`, 'info');
        push('physicalHeight', 'physical height', `${fmtMetric(physical.heightUm)} µm`, 'info');
        const bar = s.scaleBarLength > 0
          ? { microns: s.scaleBarLength, pixels: s.scaleBarLength / calibration }
          : niceScaleBar(calibration, Math.min(120, header.width * 0.25));
        if (bar) push('scaleBar', 'scale bar', `${fmtMetric(bar.microns)} µm · ${fmtMetric(bar.pixels)} px`, 'info');
      }
    } else {
      push('micronsPerPixel', 'µm/px', '—', 'warn', bi(api, 'No calibration in the file and none set.', '文件没有标定，也没有手动设置。'));
    }
    if (header.orientation > 1) {
      push('orientation', 'EXIF orientation', String(header.orientation), 'warn', bi(api, 'The stored pixels are not in display orientation.', '存储的像素方向与显示方向不同。'));
    }
    if (this.channelSummary) {
      const summary = this.channelSummary;
      push('channel', 'channel', s.channel, 'info');
      push('channelMin', 'min', fmtMetric(summary.min), 'info');
      push('channelMax', 'max', fmtMetric(summary.max), 'info');
      push('channelMean', 'mean', fmtMetric(summary.mean), 'info');
      push('histogramBins', 'histogram', '256 bins', 'info', bi(api, 'The centre of each entry is the bin index in the canvas preview.', '每个条目的中心即画布预览中的分箱索引。'));
    }
    if (this.sourceBytes) {
      push('imageFingerprint', 'image fingerprint', bytesFingerprint(this.sourceBytes), 'info', bi(api, 'FNV-1a ×2 of the file bytes; identifies the raster.', '文件字节的双重 FNV-1a 指纹，标识该栅格图。'));
    }
    push('seed', 'seed', String(s.seed), 'info');
    setScienceOutputs(this.manifest.id, metrics);
  }

  async compute(_input: unknown, onProgress?: (p: ComputeProgress) => void): Promise<ComputeResult> {
    const total = 4;
    for (let i = 0; i < total; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      onProgress?.({ done: i + 1, total });
    }
    const img = this.state.image;
    const header = this.state.header;
    if (!img && !header) return { ok: false, error: 'no image' };
    return {
      ok: true,
      output: {
        width: header?.width ?? img?.naturalWidth ?? 0,
        height: header?.height ?? img?.naturalHeight ?? 0,
        bitDepth: header?.bitDepth ?? 0,
        channels: header?.channels ?? 0,
        name: this.state.filename,
      },
    };
  }

  private release() {
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    this.state.image = null;
    this.channelSummary = null;
  }

  private draw() {
    if (!this.ctx?.canvas2d) return;
    const canvas = this.ctx.canvas2d;
    canvas.width = canvas.clientWidth || 400;
    canvas.height = canvas.clientHeight || 300;
    const g = canvas.getContext('2d');
    if (!g) return;
    const bg = getComputedStyle(canvas).backgroundColor || '#0a0e13';
    g.fillStyle = bg;
    g.fillRect(0, 0, canvas.width, canvas.height);
    const zh = this.api.locale === 'zh-CN';
    const font = `11px ${zh ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;

    const img = this.state.image;
    const header = this.state.header;
    if (!img && !header) {
      g.fillStyle = 'rgba(150, 165, 185, 0.85)';
      g.font = `12px ${zh ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
      g.textAlign = 'center';
      g.fillText(zh ? '未加载图片 — 拖入图片文件或打开「示例数据」' : 'No image — drop an image file or load sample data', canvas.width / 2, canvas.height / 2);
      return;
    }
    if (!img) {
      // Header-only reading (no decoder in this environment, or a damaged file).
      g.fillStyle = 'rgba(200, 214, 228, 0.9)';
      g.font = font;
      g.textAlign = 'center';
      const lines = [
        `${this.state.filename || '—'}`,
        `${header!.format.toUpperCase()} · ${header!.width}×${header!.height} · ${header!.bitDepth} bit · ${header!.channels} ch`,
        this.effectiveCalibration() > 0 ? `${fmtMetric(this.effectiveCalibration())} µm/px` : (zh ? '无空间标定' : 'no calibration'),
      ];
      lines.forEach((line, i) => g.fillText(line, canvas.width / 2, canvas.height / 2 - 20 + i * 18));
      return;
    }

    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const cw = canvas.width;
    const ch = canvas.height;
    const pad = 12;
    let dw = iw;
    let dh = ih;
    if (this.state.mode === 'contain') {
      const s = Math.min((cw - pad * 2) / iw, (ch - pad * 2) / ih);
      dw = iw * s;
      dh = ih * s;
    } else if (this.state.mode === 'cover') {
      const s = Math.max((cw - pad * 2) / iw, (ch - pad * 2) / ih);
      dw = iw * s;
      dh = ih * s;
    } else {
      dw = cw - pad * 2;
      dh = ch - pad * 2;
    }
    const dx = (cw - dw) / 2;
    const dy = (ch - dh) / 2;

    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, dx, dy, dw, dh);

    if (this.state.grid) {
      g.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      g.lineWidth = 1;
      const step = 24;
      g.beginPath();
      for (let x = dx; x <= dx + dw; x += step) {
        g.moveTo(x, dy);
        g.lineTo(x, dy + dh);
      }
      for (let y = dy; y <= dy + dh; y += step) {
        g.moveTo(dx, y);
        g.lineTo(dx + dw, y);
      }
      g.stroke();
    }

    // Scale bar: µm length → pixels through the effective calibration.
    const calibration = this.effectiveCalibration();
    if (this.state.showScaleBar && calibration > 0) {
      const bar = this.state.scaleBarLength > 0
        ? { microns: this.state.scaleBarLength, pixels: this.state.scaleBarLength / calibration }
        : niceScaleBar(calibration, Math.min(120, dw * 0.25));
      if (bar && bar.pixels > 0) {
        // Pixels are in image space; the displayed size may be scaled.
        const displayPx = bar.pixels * (dw / iw);
        const x0 = dx + dw - 16 - displayPx;
        const y0 = dy + dh - 16;
        if (displayPx > 4) {
          g.strokeStyle = 'rgba(248, 250, 252, 0.95)';
          g.lineWidth = 2;
          g.beginPath();
          g.moveTo(x0, y0);
          g.lineTo(x0, y0 - 5);
          g.lineTo(x0 + displayPx, y0 - 5);
          g.lineTo(x0 + displayPx, y0);
          g.moveTo(x0, y0 - 5);
          g.lineTo(x0 + displayPx, y0 - 5);
          g.stroke();
          g.fillStyle = 'rgba(248, 250, 252, 0.95)';
          g.font = font;
          g.textAlign = 'center';
          g.fillText(`${fmtMetric(bar.microns)} µm`, x0 + displayPx / 2, y0 - 9);
        }
      }
    }

    g.textAlign = 'left';
    g.font = font;
    g.fillStyle = 'rgba(200, 214, 228, 0.8)';
    const summary = this.channelSummary;
    const channelNote = summary && Number.isFinite(summary.mean)
      ? ` · ${this.state.channel} mean ${fmtMetric(summary.mean)}`
      : '';
    g.fillText(
      `${this.state.filename} · ${iw}×${ih}${header ? ` · ${header.bitDepth} bit` : ''}${channelNote}`,
      dx,
      dy + dh + 13,
    );
  }
}

export default function createImageViewerPlugin(): Plugin {
  return new ImageViewerPlugin();
}
