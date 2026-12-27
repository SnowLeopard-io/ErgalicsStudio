import type { Board, Layer } from './types';

const TILE_PIXELS = 16;
export const FILTER_MARGIN = 4;

export interface LayerCoverage {
  columns: number;
  rows: number;
  index: Uint16Array;
  covered: number;
}

// PlaneGeometry starts at the top left, while the first DataTexture row is
// the bottom of the board. Keep tiles touching any ink, including the fringe
// sampled by filtering. Pack transparent tiles at the end for distant views.
export function layerCoverage({ width, height }: Board, { rgba }: Layer): LayerCoverage | undefined {
  const columns = Math.min(128, Math.ceil(width / TILE_PIXELS));
  const rows = Math.min(128, Math.ceil(height / TILE_PIXELS));
  if (columns * rows < 4) return undefined;
  const index = new Uint16Array(columns * rows * 6);
  let covered = 0;
  let unused = index.length;
  for (let row = 0; row < rows; row++) {
    const bottom = Math.max(0, Math.floor(height * (rows - row - 1) / rows) - FILTER_MARGIN);
    const top = Math.min(height, Math.ceil(height * (rows - row) / rows) + FILTER_MARGIN);
    for (let col = 0; col < columns; col++) {
      const left = Math.max(0, Math.floor(width * col / columns) - FILTER_MARGIN);
      const right = Math.min(width, Math.ceil(width * (col + 1) / columns) + FILTER_MARGIN);
      let ink = false;
      for (let y = bottom; y < top && !ink; y++) {
        for (let x = left; x < right; x++) {
          if (rgba[4 * (y * width + x) + 3]) { ink = true; break; }
        }
      }
      const a = row * (columns + 1) + col;
      const b = a + columns + 1;
      if (!ink) unused -= 6;
      index.set([a, b, a + 1, b, b + 1, a + 1], ink ? covered : unused);
      if (ink) covered += 6;
    }
  }
  // Keep the two-triangle plane when very little fill would be saved.
  if (covered === 0 || covered >= index.length * 0.7) return undefined;
  return { columns, rows, index, covered };
}
