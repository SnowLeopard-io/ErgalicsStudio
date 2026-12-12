import { describe, expect, it } from 'vitest';
import {
  auditReportFileName,
  buildAuditReport,
  checkResultSchema,
} from '@/core/result/auditReport';
import { createResultRecord } from '@/core/result/record';

const record = createResultRecord({
  pluginId: 'stats.t',
  pluginVersion: '1.2.3',
  kernelVersion: 'pyodide-0.27',
  params: { n: 20, alpha: 0.05 },
  seed: 42,
  environment: { appVersion: '2.5.0', locale: 'en', backend: 'cpu' },
  metrics: [{ key: 'mean', label: 'Mean', value: 3.5, unit: 'm' }],
});

describe('audit report', () => {
  it('validates the record schema independently', () => {
    expect(checkResultSchema(record)).toEqual({ ok: true, issues: [] });
    const broken = { ...record, fingerprint: undefined } as typeof record;
    expect(checkResultSchema(broken).ok).toBe(false);
  });

  it('produces a self-contained signed HTML report with steps and reproduction guide', () => {
    const html = buildAuditReport([record], {
      projectName: 'Beam Study',
      locale: 'en',
      sign: true,
    });

    expect(html).toContain('<!doctype html>');
    expect(html).toContain('<style>');
    expect(html).not.toMatch(/<script\b|src="https?:/);
    expect(html).toContain('stats.t');
    expect(html).toContain('pyodide-0.27');
    expect(html).toContain(record.fingerprint!);
    expect(html).toContain('Reproduction guide');
    expect(html).toContain('Signature:</strong> verified');
    expect(html).toContain('PASS');
  });

  it('reports broken chains instead of silently passing', () => {
    const tampered = { ...record, params: { n: 999 } } as typeof record;
    const html = buildAuditReport([tampered], {
      locale: 'zh-CN',
      envelope: {
        schema: 'ergalics.audit-chain/1',
        algorithm: 'sha256',
        records: [tampered],
        tailFingerprint: record.fingerprint,
      },
    });

    expect(html).toContain('失败');
    expect(html).toContain('fingerprint-mismatch');
    expect(html).toContain('复现指引');
  });

  it('uses a filesystem-safe filename', () => {
    expect(auditReportFileName('Beam/Study: 1')).toBe('Beam_Study_1-audit-report.html');
  });
});
