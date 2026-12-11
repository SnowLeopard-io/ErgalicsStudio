/** Shared byte-size formatter for workbench file info and previews.
 *  `empty` is the placeholder for a missing/zero size ('—' in the info panel,
 *  '' inline in the preview overlay). */
export function fmtSize(n: number, empty = '—'): string {
  if (!Number.isFinite(n) || n <= 0) return empty;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
