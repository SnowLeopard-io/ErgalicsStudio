// ==========================================================================
// Animation export (V2.4 R2.2) — WebCodecs H.264/MP4 with GIF fallback
// ==========================================================================
//
// Frames arrive as plain RGBA buffers so this layer stays independent of the
// renderer. WebCodecs produces AVC chunks that mp4-muxer wraps in MP4; when
// WebCodecs is unavailable, gifenc writes an animated GIF instead.
// ==========================================================================

import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';

export interface FramePixels {
  width: number;
  height: number;
  /** Tightly packed RGBA bytes. */
  data: Uint8Array | Uint8ClampedArray;
}

export type VideoFormat = 'mp4' | 'gif';

export interface EncodeOptions {
  fps?: number;
  /** H.264 target bitrate, in bits per second (default 4 Mbps). */
  bitrate?: number;
  format?: VideoFormat;
  onProgress?: (done: number, total: number) => void;
}

function assertFrames(frames: readonly FramePixels[]): void {
  if (frames.length === 0) throw new Error('No frames to encode');
  const { width, height } = frames[0]!;
  if (!(width > 0 && height > 0)) throw new Error('Invalid frame size');
  for (const frame of frames) {
    if (frame.width !== width || frame.height !== height) {
      throw new Error('All animation frames must share one resolution');
    }
  }
}

async function encodeMp4(frames: readonly FramePixels[], options: EncodeOptions): Promise<Blob> {
  const fps = Math.max(1, Math.floor(options.fps ?? 30));
  const bitrate = Math.max(100_000, Math.floor(options.bitrate ?? 4_000_000));
  const { width, height } = frames[0]!;
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width, height, frameRate: fps },
    fastStart: 'in-memory',
  });

  let fatal: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (error) => { fatal = error instanceof Error ? error : new Error(String(error)); },
  });
  encoder.configure({
    codec: 'avc1.42001f',
    width,
    height,
    bitrate,
    framerate: fps,
    avc: { format: 'avc' },
  });

  for (let i = 0; i < frames.length; i += 1) {
    if (fatal) throw fatal;
    const frame = frames[i]!;
    const videoFrame = new VideoFrame(frame.data as AllowSharedBufferSource, {
      format: 'RGBA',
      codedWidth: width,
      codedHeight: height,
      timestamp: Math.round(i * 1_000_000 / fps),
      duration: Math.round(1_000_000 / fps),
    });
    encoder.encode(videoFrame, { keyFrame: i % (fps * 2) === 0 });
    videoFrame.close();
    if (encoder.encodeQueueSize > 4) await encoder.flush();
    options.onProgress?.(i + 1, frames.length);
  }
  await encoder.flush();
  encoder.close();
  if (fatal) throw fatal;
  muxer.finalize();
  return new Blob([target.buffer], { type: 'video/mp4' });
}

function encodeGif(frames: readonly FramePixels[], options: EncodeOptions): Blob {
  const fps = Math.max(1, Math.floor(options.fps ?? 30));
  const delay = Math.round(1000 / fps);
  const { width, height } = frames[0]!;
  const gif = GIFEncoder();
  for (let i = 0; i < frames.length; i += 1) {
    const data = frames[i]!.data;
    const palette = quantize(data, 256);
    const indexed = applyPalette(data, palette);
    gif.writeFrame(indexed, width, height, { palette, delay, repeat: 0 });
    options.onProgress?.(i + 1, frames.length);
  }
  gif.finish();
  return new Blob([gif.bytes()], { type: 'image/gif' });
}

/** Encode RGBA frames to MP4 (H.264) when possible, GIF otherwise. */
export async function encodeAnimation(
  frames: readonly FramePixels[],
  options: EncodeOptions = {},
): Promise<Blob> {
  assertFrames(frames);
  const wantsGif = options.format === 'gif';
  const canMp4 = typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  if (!wantsGif && canMp4) return encodeMp4(frames, options);
  return encodeGif(frames, options);
}

export type ExportResolution = 'native' | '1080p' | '2160p';

/** Resolve a resolution preset, preserving the natural aspect ratio. */
export function exportSize(
  sourceWidth: number,
  sourceHeight: number,
  preset: ExportResolution,
): { width: number; height: number } {
  if (preset === 'native') return { width: sourceWidth, height: sourceHeight };
  const maxEdge = preset === '1080p' ? 1920 : 3840;
  const scale = Math.min(maxEdge / sourceWidth, maxEdge / sourceHeight, 1);
  const width = Math.max(2, Math.round(sourceWidth * scale / 2) * 2);
  const height = Math.max(2, Math.round(sourceHeight * scale / 2) * 2);
  return { width, height };
}
