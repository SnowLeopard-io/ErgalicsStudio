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

function stepsTable(records: readonly ResultRecord[], zh: boolean): string {
  const headers = zh
    ? ['#', '计算步骤', '内核', 'Schema', '参数', '输出 / 指纹']
    : ['#', 'Step', 'Kernel', 'Schema', 'Parameters', 'Outputs / fingerprint'];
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

function reproductionSection(records: readonly ResultRecord[], zh: boolean): string {
  if (zh) {
    return [
      '<h2>复现指引</h2>',
      '<ol>',
      '<li>在 Ergalics Studio 中导入同一项目的 <code>project.clproj</code> 与工作区文件。</li>',
      '<li>按上表参数与 seed 重新执行每一步；未记录 seed 的步骤需在内核侧显式固定随机源。</li>',
      '<li>导入附带的 <code>repro.lock</code> 与 <code>audit-chain.json</code>，执行一次链校验与签名验证。</li>',
      '<li>比对新结果的 SHA-256 指纹；任一参数、输出或 seed 被改动都会改变指纹并使链校验失败。</li>',
      '</ol>',
      '<table><thead><tr><th>步骤</th><th>Seed</th><th>环境</th></tr></thead><tbody>',
      ...records.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.seed ?? '(none)')}</td><td>${esc(`${r.environment.appVersion} · ${r.environment.locale} · ${r.environment.backend}`)}</td></tr>`),
      '</tbody></table>',
    ].join('\n');
  }
  return [
    '<h2>Reproduction guide</h2>',
    '<ol>',
    '<li>Import the accompanying <code>project.clproj</code> and workspace files into Ergalics Studio.</li>',
    '<li>Re-run each step with the parameters and seed shown above; pin the random source explicitly wherever no seed was recorded.</li>',
    '<li>Import <code>repro.lock</code> and <code>audit-chain.json</code>, then run chain and signature verification.</li>',
    '<li>Compare the new SHA-256 fingerprints. Any parameter, output or seed change alters a fingerprint and breaks chain verification.</li>',
    '</ol>',
    '<table><thead><tr><th>Step</th><th>Seed</th><th>Environment</th></tr></thead><tbody>',
    ...records.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.seed ?? '(none)')}</td><td>${esc(`${r.environment.appVersion} · ${r.environment.locale} · ${r.environment.backend}`)}</td></tr>`),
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
  const title = zh ? '计算审计报告' : 'Computation Audit Report';
  const verdict = chain.ok ? (zh ? '通过' : 'PASS') : (zh ? '失败' : 'FAIL');
  const verdictClass = chain.ok ? 'ok' : 'bad';
  const signatureText = sigOk === null
    ? (zh ? '未签名' : 'not signed')
    : sigOk
      ? `${zh ? '已验证' : 'verified'} · ${esc(signature?.signer ?? '')} · <code>${esc(signature?.fingerprint ?? '')}</code>`
      : `${zh ? '未通过' : 'FAILED'} · ${esc(signature?.reason ?? '')}`;

  const issueRows = chain.issues.length
    ? [
        `<h2>${zh ? '校验问题' : 'Verification issues'}</h2><table><thead><tr><th>${zh ? '步骤' : 'Step'}</th><th>${zh ? '原因' : 'Reason'}</th><th>${zh ? '说明' : 'Detail'}</th></tr></thead><tbody>`,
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
    `<div class="card"><span class="muted">${zh ? '记录数' : 'Records'}</span><strong>${records.length}</strong></div>`,
    `<div class="card"><span class="muted">${zh ? '链校验' : 'Chain'}</span><strong class="${verdictClass}">${verdict}</strong></div>`,
    `<div class="card"><span class="muted">${zh ? '已验证指纹' : 'Verified fingerprints'}</span><strong>${chain.verified}</strong></div>`,
    `<div class="card"><span class="muted">${zh ? 'Schema 失败' : 'Schema failures'}</span><strong class="${schemaFailures ? 'bad' : 'ok'}">${schemaFailures}</strong></div>`,
    '</div>',
    `<p><strong>${zh ? '签名' : 'Signature'}:</strong> ${signatureText}</p>`,
    `<h2>${zh ? '计算步骤' : 'Computation steps'}</h2>`,
    stepsTable(records, zh),
    issueRows,
    reproductionSection(records, zh),
    '</body></html>',
  ].join('\n');
}

export function auditReportFileName(projectName = 'project'): string {
  const safe = projectName.replace(/[^\w\u4e00-\u9fa5.-]+/g, '_') || 'project';
  return `${safe}-audit-report.html`;
}
