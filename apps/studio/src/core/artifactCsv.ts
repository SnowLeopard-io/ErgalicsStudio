// ==========================================================================
// artifactCsv — render a research artifact as inline CSV text.
//
// The handoff queue transports data as inline CSV (or a VFS path / result
// id). A research artifact additionally carries the semantics — column roles,
// units, provenance — so a receiving tool can act on the result directly.
// This module produces the CSV half of that transport.
// ==========================================================================

import { payloadOf, type ResearchArtifact } from '@ergalics/plugin-sdk/types';

/** One value rendered as a CSV cell. */
function cell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  const text = String(value);
  if (text.includes(',') || text.includes('"') || text.includes('\n')) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * CSV text for an artifact, or an empty string when the artifact carries no
 * tabular data (a pure model artifact, for instance).
 */
export function artifactToCsv(artifact: ResearchArtifact): string {
  const table = payloadOf(artifact, 'table');
  if (table) {
    const lines = [table.header.map(cell).join(',')];
    for (const row of table.rows) lines.push(row.map(cell).join(','));
    return `${lines.join('\n')}\n`;
  }
  const series = payloadOf(artifact, 'series');
  if (series && series.series.length) {
    const widest = Math.max(...series.series.map((s) => s.points.length));
    const header = ['index'];
    for (const s of series.series) header.push(s.key);
    const lines = [header.join(',')];
    for (let i = 0; i < widest; i += 1) {
      const row: string[] = [String(i)];
      for (const s of series.series) row.push(cell(s.points[i]?.y));
      lines.push(row.join(','));
    }
    return `${lines.join('\n')}\n`;
  }
  return '';
}
