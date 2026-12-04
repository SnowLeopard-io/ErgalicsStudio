// ==========================================================================
// Self-contained HTML verification report.
//
// The report is a single HTML document with no external asset, no script
// dependency and no network fetch, so it can be archived in a `.clproj`
// record, attached to a submission or opened offline. Content is derived
// from the engineering study, the solve result, the convergence ladder and
// the reproducibility fingerprint. Warn/error findings are shown verbatim
// instead of being silently dropped.
// ==========================================================================

import { engineeringFingerprint, type EngineeringFingerprint } from './study';
import type { EngineeringSolveResult, EngineeringStudy } from './types';
import type { ConvergenceLevel, ConvergenceStudy } from './convergence';

export interface VerificationReportInput {
  study: EngineeringStudy;
  result?: EngineeringSolveResult | null;
  convergence?: ConvergenceStudy | null;
  /** Free-form note appended to the summary section. */
  note?: string;
  /** Studio/app version; defaults to a stable placeholder. */
  appVersion?: string;
  /** Cloud-map screenshot as a data URL (PNG/JPEG). */
  cloudMapDataUrl?: string;
  /** Extra key/value rows for the metric table. */
  extraMetrics?: Record<string, number>;
  generatedAt?: Date;
}

export interface VerificationHtmlReport {
  title: string;
  html: string;
  fingerprint: EngineeringFingerprint;
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmt(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  if (value !== 0 && (Math.abs(value) >= 1e6 || Math.abs(value) < 1e-3)) {
    return value.toExponential(4);
  }
  return Number(value.toPrecision(6)).toString();
}

function table(headers: string[], rows: string[][]): string {
  return [
    '<table>',
    '<thead><tr>',
    ...headers.map((header) => `<th>${esc(header)}</th>`),
    '</tr></thead>',
    '<tbody>',
    ...rows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>`),
    '</tbody>',
    '</table>',
  ].join('\n');
}

/** Inline SVG convergence curve (h vs value), no external chart library. */
function convergenceSvg(convergence: ConvergenceStudy): string {
  const levels = [...convergence.levels].sort((a, b) => a.h - b.h);
  if (levels.length < 2) return '<p class="muted">No convergence data.</p>';
  const width = 520;
  const height = 220;
  const padding = 34;
  const xs = levels.map((level) => level.h);
  const ys = levels.map((level) => level.value);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = maxX - minX || 1;
  const spanY = maxY - minY || 1;
  const point = (level: ConvergenceLevel): string => {
    const x = padding + ((level.h - minX) / spanX) * (width - 2 * padding);
    const y = height - padding - ((level.value - minY) / spanY) * (height - 2 * padding);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  };
  const dots = levels.map((level) => `<circle cx="${point(level).split(',')[0]}" cy="${point(level).split(',')[1]}" r="3" fill="var(--accent)" />`).join('');
  return [
    '<svg class="convergence" viewBox="0 0 520 220" role="img" aria-label="mesh convergence">',
    `<polyline fill="none" stroke="var(--accent)" stroke-width="2" points="${levels.map(point).join(' ')}" />`,
    dots,
    `<text x="${padding}" y="${height - 8}" class="axis">h ${minY === maxY ? '' : `→`}</text>`,
    '</svg>',
  ].join('');
}

export function buildVerificationHtmlReport(input: VerificationReportInput): VerificationHtmlReport {
  const study = input.study;
  const generatedAt = input.generatedAt ?? new Date();
  const fingerprint = engineeringFingerprint(study);
  const warnings: string[] = [];
  const errors: string[] = [];
  if (input.convergence && !input.convergence.converged) {
    warnings.push(`mesh convergence: finest relative change ${fmt(input.convergence.finestChange)} exceeds tolerance ${fmt(input.convergence.tolerance)}`);
  }
  if (input.result && input.result.residual > 1e-6) {
    warnings.push(`solve residual ${fmt(input.result.residual)} above the reporting threshold`);
  }

  const metricRows: string[][] = [];
  if (input.result) {
    for (const [key, value] of Object.entries(input.result.metrics)) {
      metricRows.push([key, fmt(value)]);
    }
  }
  for (const [key, value] of Object.entries(input.extraMetrics ?? {} as Record<string, number>)) {
    metricRows.push([key, fmt(Number(value))]);
  }

  const convergenceRows = (input.convergence?.levels ?? [] as ConvergenceLevel[]).map((level: ConvergenceLevel) => [
    fmt(level.h),
    fmt(level.value),
    String(level.nodes ?? '—'),
    String(level.elements ?? '—'),
    String(level.solveTimeMs ?? '—'),
  ]);
  const materialRows = study.materials.map((material) => [
    material.name,
    Object.entries(material.properties)
      .map(([key, value]) => `${key}=${Array.isArray(value) ? value.join('/') : fmt(Number(value))}`)
      .join(', '),
  ]);
  const boundaryRows = study.boundaryConditions.map((condition) => [
    condition.name,
    condition.kind,
    `${condition.target.dimension}:${condition.target.tag}`,
    Object.entries(condition.components).map(([index, value]) => `${index}=${fmt(Number(value))}`).join(', '),
  ]);

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(input.appVersion ?? 'Ergalics Studio')} — ${esc(study.name)} verification report</title>
<style>
  :root { --fg: #101418; --muted: #5b6572; --accent: #2563eb; --line: #d8dee6; --bg: #ffffff; }
  body { margin: 0; padding: 32px 36px; background: var(--bg); color: var(--fg);
         font: 14px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  h2 { font-size: 16px; margin: 26px 0 8px; }
  .muted { color: var(--muted); }
  .meta { color: var(--muted); margin: 0 0 18px; }
  table { border-collapse: collapse; width: 100%; margin: 8px 0 16px; }
  th, td { border-bottom: 1px solid var(--line); padding: 6px 10px; text-align: left; vertical-align: top; }
  th { color: var(--muted); font-weight: 600; }
  .callout { border-left: 3px solid var(--accent); padding: 8px 12px; margin: 12px 0; background: #f3f7ff; }
  .warn { border-color: #d97706; background: #fff7ed; }
  .error { border-color: #dc2626; background: #fef2f2; }
  .convergence { width: 100%; max-width: 560px; }
  code { background: #f3f4f6; padding: 2px 5px; border-radius: 4px; font-size: 12px; }
  img.cloud-map { max-width: 100%; border: 1px solid var(--line); margin: 8px 0; }
</style>
</head>
<body>
  <h1>${esc(study.name)} verification report</h1>
  <p class="meta">${esc(input.appVersion ?? 'Ergalics Studio')} · generated ${esc(generatedAt.toISOString())}</p>

  <h2>Summary</h2>
  ${input.note ? `<p>${esc(input.note)}</p>` : ''}
  ${input.result ? `<div class="callout">Step <strong>${esc(input.result.stepName)}</strong> (${esc(input.result.kind)}) solved in ${input.result.iterations} iterations, residual ${fmt(input.result.residual)}.</div>` : ''}

  <h2>Mesh</h2>
  ${table(['Metric', 'Value'], [
    ['nodes', String(study.mesh.nodes.length)],
    ['elements', String(study.mesh.elements.length)],
    ['groups', String(study.mesh.groups.length)],
    ['bounds', study.mesh.bounds.map((value) => fmt(value)).join(', ')],
  ])}

  <h2>Materials</h2>
  ${materialRows.length > 0 ? table(['Material', 'Properties'], materialRows) : '<p class="muted">No materials declared.</p>'}

  <h2>Boundary conditions</h2>
  ${boundaryRows.length > 0 ? table(['Name', 'Kind', 'Target', 'Components'], boundaryRows) : '<p class="muted">No boundary conditions declared.</p>'}

  <h2>Metrics</h2>
  ${metricRows.length > 0 ? table(['Key', 'Value'], metricRows) : '<p class="muted">No solve metrics recorded.</p>'}

  ${input.cloudMapDataUrl ? `<h2>Cloud map</h2><img class="cloud-map" src="${esc(input.cloudMapDataUrl)}" alt="solution cloud map" />` : ''}

  <h2>Convergence</h2>
  ${input.convergence
    ? `${convergenceSvg(input.convergence)}
       ${table(['h', 'value', 'nodes', 'elements', 'solve time (ms)'], convergenceRows)}
       <p class="muted">rates: ${input.convergence.rates.map((rate) => fmt(rate)).join(', ')} · extrapolated: ${fmt(input.convergence.extrapolatedValue ?? undefined)} · finest change: ${fmt(input.convergence.finestChange)} · tolerance: ${fmt(input.convergence.tolerance)} · converged: ${input.convergence.converged ? 'yes' : 'no'}</p>`
    : '<p class="muted">No convergence study attached.</p>'}

  <h2>Findings</h2>
  ${errors.map((message) => `<div class="callout error"><strong>error</strong> ${esc(message)}</div>`).join('\n')}
  ${warnings.map((message) => `<div class="callout warn"><strong>warning</strong> ${esc(message)}</div>`).join('\n')}
  ${errors.length === 0 && warnings.length === 0 ? '<p class="muted">No warnings or errors.</p>' : ''}

  <h2>Reproducibility</h2>
  ${table(['Hash', 'Value'], [
    ['mesh', fingerprint.meshHash],
    ['case', fingerprint.caseHash],
    ['solver', `${fingerprint.solver.name} ${fingerprint.solver.version}`],
    ['materials', Object.entries(fingerprint.materialHashes).map(([key, value]) => `${key}:${value}`).join(', ') || '—'],
  ])}

  <p class="muted">Version: ${esc(input.appVersion ?? 'Ergalics Studio')} · schema ${esc(study.schema)} · result schema ${esc(input.result?.schema ?? '—')}</p>
</body>
</html>
`;
  return {
    title: `${study.name} verification report`,
    html,
    fingerprint,
  };
}

/** Browser-only download helper. Safe to import in Node tests (never called there). */
export function downloadVerificationHtmlReport(report: VerificationHtmlReport, filename?: string): void {
  if (typeof document === 'undefined') {
    throw new Error('downloadVerificationHtmlReport requires a DOM host; call it from the browser UI');
  }
  const blob = new Blob([report.html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename ?? `${report.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.html`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

// The report uses the shared number formatter from ../materials; callers that
// need the same formatting import it there (no re-export here, so the
// engineering barrel stays duplicate-free).
