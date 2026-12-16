import { tl } from '@/i18n';
// ==========================================================================
// Ergalics Studio — self-contained computation audit report (v2.5 R2.3)
//
// One HTML file suitable for a paper supplement: every computation step, its
// schema check, kernel version, parameters, seed, environment and SHA-256
// fingerprint, followed by the chain/signature verdict and a short
// reproduction guide. No external CSS/JS/font is referenced.
// ==========================================================================

import { isSha256Fingerprint, verifyAuditChain } from './auditChain';
import {
  signAuditChain,
  verifyAuditEnvelope,
  type AuditEnvelopeVerification,
  type AuditSigningKey,
} from './auditSignature';
import type { ResultRecord } from './types';

const STYLE = `
:root{color-scheme:light dark;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
body{max-width:1080px;margin:2rem auto;padding:0 1.25rem;line-height:1.55}
h1{font-size:1.8rem;margin-bottom:.25rem}h2{font-size:1.25rem;margin-top:2rem;border-bottom:1px solid #8884;padding-bottom:.3rem}
p,li,td,th{font-size:.92rem}table{border-collapse:collapse;width:100%;margin:.75rem 0}
th,td{border:1px solid #8886;padding:.45rem .55rem;text-align:left;vertical-align:top}
th{background:#8882}code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.85rem}
.ok{color:#137333}.bad{color:#c5221f}.warn{color:#b06000}
.summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:.75rem;margin:1rem 0}
.card{border:1px solid #8886;border-radius:8px;padding:.75rem}.card strong{display:block;font-size:1.1rem}
.muted{opacity:.75}pre{white-space:pre-wrap;word-break:break-word;background:#8882;padding:.6rem;border-radius:6px}
`;

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function code(value: unknown): string {
  const text = esc(value);
  return text.length > 700 ? `${text.slice(0, 700)}…` : text;
}

export interface SchemaCheck {
  ok: boolean;
  issues: string[];
}

/** Minimal structural validation without trusting any stored check result. */
export function checkResultSchema(record: ResultRecord): SchemaCheck {
  const issues: string[] = [];
  if (!record.resultId) issues.push('missing resultId');
  if (!record.pluginId) issues.push('missing pluginId');
  if (!record.input || typeof record.input.dataHash !== 'string') issues.push('invalid input.dataHash');
  if (!record.params || typeof record.params !== 'object') issues.push('invalid params');
  if (!Array.isArray(record.metrics)) issues.push('invalid metrics');
  if (!Array.isArray(record.artifacts)) issues.push('invalid artifacts');
  if (!record.environment?.appVersion) issues.push('missing environment.appVersion');
  if (!isSha256Fingerprint(record.fingerprint)) issues.push('missing SHA-256 fingerprint');
  if (record.parentResultId && !isSha256Fingerprint(record.parentFingerprint)) {
    issues.push('missing parentFingerprint');
  }
  return { ok: issues.length === 0, issues };
}

export interface AuditReportOptions {
  projectName?: string;
  locale?: 'zh-CN' | 'en-US' | 'en';
  /** Existing signed envelope; when omitted a fresh session signature is created. */
  envelope?: ReturnType<typeof signAuditChain>;
  /** Key used only when `envelope` is absent and signing is requested. */
  sign?: boolean;
  signingKey?: AuditSigningKey;
}

function stepsTable(records: readonly ResultRecord[], locale: string): string {
  const headers = [
    '#',
    tl(locale, 'audit.table_step'),
    tl(locale, 'audit.table_kernel'),
    'Schema',
    tl(locale, 'audit.table_parameters'),
    tl(locale, 'audit.table_outputs'),
  ];
  const rows = records.map((record, index) => {
    const schema = checkResultSchema(record);
    const metrics = record.metrics
      .map((m) => `${m.key}=${m.display ?? m.value}${m.unit ? ` ${m.unit}` : ''}`)
      .join(', ');
    return [
      String(index + 1),
      `<div><code>${esc(record.pluginId)}</code></div><div class="muted">${esc(record.pluginVersion)} · ${esc(record.resultId)}</div>`,
      esc(record.kernelVersion ?? record.environment.backend ?? 'unknown'),
      schema.ok
        ? '<span class="ok">PASS</span>'
        : `<span class="bad">FAIL</span><div class="muted">${esc(schema.issues.join('; '))}</div>`,
      `<pre>${code(JSON.stringify(record.params))}</pre>`,
      `<div>${code(metrics || '(no metrics)')}</div><div class="muted">fingerprint <code>${esc(record.fingerprint)}</code></div>` +
        (record.parentFingerprint
          ? `<div class="muted">parent <code>${esc(record.parentFingerprint)}</code></div>`
          : ''),
    ];
  });
  return `<table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

function reproductionSection(records: readonly ResultRecord[], locale: string): string {
  const li = (key: 'audit.reproduction_intro_1' | 'audit.reproduction_intro_2' | 'audit.reproduction_intro_3' | 'audit.reproduction_intro_4') =>
    `<li>${tl(locale, key)}</li>`;
  return [
    `<h2>${tl(locale, 'audit.reproduction_title')}</h2>`,
    '<ol>',
    li('audit.reproduction_intro_1'),
    li('audit.reproduction_intro_2'),
    li('audit.reproduction_intro_3'),
    li('audit.reproduction_intro_4'),
    '</ol>',
    `<table><thead><tr><th>${tl(locale, 'audit.reproduction_table_step')}</th><th>Seed</th><th>${tl(locale, 'audit.reproduction_table_environment')}</th></tr></thead><tbody>`,
    ...records.map(
      (r, i) =>
        `<tr><td>${i + 1}</td><td>${esc(r.seed ?? '(none)')}</td><td>${esc(
          `${r.environment.appVersion} · ${r.environment.locale} · ${r.environment.backend}`,
        )}</td></tr>`,
    ),
    '</tbody></table>',
  ].join('\n');
}

/** Build a standalone HTML audit report string. */
export function buildAuditReport(
  records: readonly ResultRecord[],
  options: AuditReportOptions = {},
): string {
  const zh = (options.locale ?? 'zh-CN') === 'zh-CN';
  const envelope = options.envelope ?? (options.sign
    ? signAuditChain(records, options.signingKey)
    : undefined);
  const envelopeVerification: AuditEnvelopeVerification | null = envelope
    ? verifyAuditEnvelope(envelope)
    : null;
  const chain = envelopeVerification ?? verifyAuditChain(records);
  const signature = envelopeVerification?.signature ?? null;
  const schemaFailures = records.filter((r) => !checkResultSchema(r).ok).length;
  const sigOk = signature ? signature.ok : null;
  const title = tl(options.locale ?? 'zh-CN', 'audit.computation_audit_report');
  const verdict = chain.ok ? (tl(options.locale ?? 'zh-CN', 'audit.pass')) : (tl(options.locale ?? 'zh-CN', 'audit.fail'));
  const verdictClass = chain.ok ? 'ok' : 'bad';
  const signatureText = sigOk === null
    ? (tl(options.locale ?? 'zh-CN', 'audit.not_signed'))
    : sigOk
      ? `${tl(options.locale ?? 'zh-CN', 'audit.verified')} · ${esc(signature?.signer ?? '')} · <code>${esc(signature?.fingerprint ?? '')}</code>`
      : `${tl(options.locale ?? 'zh-CN', 'audit.failed')} · ${esc(signature?.reason ?? '')}`;

  const issueRows = chain.issues.length
    ? [
        `<h2>${tl(options.locale ?? 'zh-CN', 'audit.verification_issues')}</h2><table><thead><tr><th>${tl(options.locale ?? 'zh-CN', 'audit.step')}</th><th>${tl(options.locale ?? 'zh-CN', 'audit.reason')}</th><th>${tl(options.locale ?? 'zh-CN', 'audit.detail')}</th></tr></thead><tbody>`,
        ...chain.issues.map((i) => `<tr><td><code>${esc(i.resultId)}</code></td><td>${esc(i.reason)}</td><td>${esc(i.message)}</td></tr>`),
        '</tbody></table>',
      ].join('\n')
    : '';

  return [
    '<!doctype html><html lang="' + (zh ? 'zh-CN' : 'en') + '"><head><meta charset="utf-8">',
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>`,
    `<style>${STYLE}</style></head><body>`,
    `<h1>${esc(title)}</h1>`,
    `<p class="muted">${esc(options.projectName ?? 'Ergalics Studio')} · ${esc(new Date().toISOString())}</p>`,
    '<div class="summary">',
    `<div class="card"><span class="muted">${tl(options.locale ?? 'zh-CN', 'audit.records')}</span><strong>${records.length}</strong></div>`,
    `<div class="card"><span class="muted">${tl(options.locale ?? 'zh-CN', 'audit.chain')}</span><strong class="${verdictClass}">${verdict}</strong></div>`,
    `<div class="card"><span class="muted">${tl(options.locale ?? 'zh-CN', 'audit.verified_fingerprints')}</span><strong>${chain.verified}</strong></div>`,
    `<div class="card"><span class="muted">${tl(options.locale ?? 'zh-CN', 'audit.schema_failures')}</span><strong class="${schemaFailures ? 'bad' : 'ok'}">${schemaFailures}</strong></div>`,
    '</div>',
    `<p><strong>${tl(options.locale ?? 'zh-CN', 'audit.signature')}:</strong> ${signatureText}</p>`,
    `<h2>${tl(options.locale ?? 'zh-CN', 'audit.computation_steps')}</h2>`,
    stepsTable(records, options.locale ?? 'zh-CN'),
    issueRows,
    reproductionSection(records, options.locale ?? 'zh-CN'),
    '</body></html>',
  ].join('\n');
}

export function auditReportFileName(projectName = 'project'): string {
  const safe = projectName.replace(/[^\w\u4e00-\u9fa5.-]+/g, '_') || 'project';
  return `${safe}-audit-report.html`;
}
