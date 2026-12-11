import { describe, expect, it } from 'vitest';
import { encodeAnimation, exportSize, type FramePixels } from '../../apps/studio/src/core/animation/videoExport';

function solidFrame(width: number, height: number, colour: [number, number, number]): FramePixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = colour[0];
    data[i * 4 + 1] = colour[1];
    data[i * 4 + 2] = colour[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

describe('animation export', () => {
  it('falls back to GIF without WebCodecs', async () => {
    const frames = [solidFrame(4, 4, [220, 40, 40]), solidFrame(4, 4, [40, 120, 220])];
    const progress: number[] = [];
    const blob = await encodeAnimation(frames, { fps: 10, format: 'gif', onProgress: (done) => progress.push(done) });
    expect(blob.type).toBe('image/gif');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 6))).toBe('GIF89a');
    expect(progress).toEqual([1, 2]);
  });

  it('rejects empty or mismatched frame sets', async () => {
    await expect(encodeAnimation([])).rejects.toThrow('No frames');
    await expect(encodeAnimation([
      solidFrame(2, 2, [0, 0, 0]), solidFrame(3, 2, [0, 0, 0]),
    ], { format: 'gif' })).rejects.toThrow('share one resolution');
  });

  it('resolves resolution presets while preserving aspect ratio', () => {
    expect(exportSize(800, 600, 'native')).toEqual({ width: 800, height: 600 });
    expect(exportSize(3840, 2160, '1080p')).toEqual({ width: 1920, height: 1080 });
    expect(exportSize(800, 600, '2160p')).toEqual({ width: 800, height: 600 });
  });
});
