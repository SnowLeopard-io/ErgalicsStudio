// ==========================================================================
// Canvas helpers for the raster image editor (DOM-side only)
// ==========================================================================

import {
  fitPreviewSize,
  type Annotation,
  type RasterImage,
  type Rect,
  type Rgb,
} from '@/core/image/edit';

export const MAX_LOAD_EDGE = 4096;

const rgbCss = (c: Rgb): string =>
  `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${(c.a ?? 255) / 255})`;

export function drawAnnotations(
  ctx: CanvasRenderingContext2D,
  annotations: Annotation[],
  selectedId: string | null = null,
): void {
  for (const a of annotations) {
    ctx.save();
    ctx.strokeStyle = rgbCss(a.color);
    ctx.fillStyle = rgbCss(a.color);
    ctx.lineWidth = 'strokeWidth' in a ? a.strokeWidth : 1;
    if (a.id === selectedId) ctx.setLineDash([6, 4]);

    if (a.kind === 'rect') {
      ctx.strokeRect(a.rect.x, a.rect.y, a.rect.w, a.rect.h);
      if (a.label) {
        ctx.font = `${Math.max(11, a.strokeWidth * 6)}px sans-serif`;
        ctx.fillText(a.label, a.rect.x, a.rect.y - 4);
      }
    } else if (a.kind === 'arrow') {
      const angle = Math.atan2(a.to.y - a.from.y, a.to.x - a.from.x);
      const head = Math.max(8, a.strokeWidth * 3.5);
      ctx.beginPath();
      ctx.moveTo(a.from.x, a.from.y);
      ctx.lineTo(a.to.x, a.to.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(a.to.x, a.to.y);
      ctx.lineTo(a.to.x - head * Math.cos(angle - Math.PI / 6), a.to.y - head * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(a.to.x - head * Math.cos(angle + Math.PI / 6), a.to.y - head * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
    } else if (a.kind === 'text') {
      ctx.font = `${a.size}px sans-serif`;
      ctx.fillText(a.text, a.at.x, a.at.y);
    } else if (a.kind === 'scalebar') {
      const barPx = a.length * a.pxPerUnit;
      const y = a.at.y;
      ctx.beginPath();
      ctx.moveTo(a.at.x, y);
      ctx.lineTo(a.at.x + barPx, y);
      ctx.moveTo(a.at.x, y - a.strokeWidth * 2);
      ctx.lineTo(a.at.x, y + a.strokeWidth * 2);
      ctx.moveTo(a.at.x + barPx, y - a.strokeWidth * 2);
      ctx.lineTo(a.at.x + barPx, y + a.strokeWidth * 2);
      ctx.stroke();
      ctx.font = `${Math.max(11, a.strokeWidth * 5)}px sans-serif`;
      ctx.fillText(`${a.length} ${a.unitLabel}`, a.at.x, y - a.strokeWidth * 4);
    }
    ctx.restore();
  }
}

/** Selection chrome is a UI overlay, not part of the exported image: keep
 *  its stroke width and dash length constant in screen pixels so it stays
 *  visible even when the raster is zoomed out to a few percent. */
export function drawSelection(
  ctx: CanvasRenderingContext2D,
  rect: Rect | null,
  zoom = 1,
): void {
  if (!rect || !rect.w || !rect.h) return;
  const k = 1 / Math.max(0.05, zoom);
  ctx.save();
  ctx.fillStyle = 'rgba(59, 130, 246, 0.12)';
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
  ctx.lineWidth = 3.5 * k;
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.8 * k;
  ctx.setLineDash([6 * k, 4 * k]);
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
  ctx.restore();
}

/** Composite raster + vector annotations into an exportable canvas. */
export function composeCanvas(raster: RasterImage, annotations: Annotation[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = raster.width;
  canvas.height = raster.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(raster.data), raster.width, raster.height), 0, 0);
  drawAnnotations(ctx, annotations);
  return canvas;
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  format: 'png' | 'jpeg' | 'webp',
): Promise<Blob> {
  const mime = format === 'png' ? 'image/png' : format === 'jpeg' ? 'image/jpeg' : 'image/webp';
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('canvas.toBlob returned null'));
    }, mime, 0.92);
  });
}

/** Decode a File or workspace bytes into a bounded working raster. */
export async function decodeToRaster(source: Blob | Uint8Array, mime?: string): Promise<{
  raster: RasterImage;
  downscaled: boolean;
}> {
  const blob = source instanceof Blob
    ? source
    : new Blob([source as BlobPart], { type: mime ?? 'image/png' });
  const bitmap = await createImageBitmap(blob);
  try {
    const fit = fitPreviewSize(bitmap.width, bitmap.height, MAX_LOAD_EDGE);
    const canvas = document.createElement('canvas');
    canvas.width = fit.width;
    canvas.height = fit.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    ctx.drawImage(bitmap, 0, 0, fit.width, fit.height);
    const image = ctx.getImageData(0, 0, fit.width, fit.height);
    return {
      raster: { width: fit.width, height: fit.height, data: image.data },
      downscaled: fit.scale < 1,
    };
  } finally {
    bitmap.close();
  }
}
