// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProvenanceCard } from '@/components/ProvenanceCard';
import { getLocale, setLocale, t } from '@/i18n';
import type { ResultRecord } from '@/core/result/types';

// The dialog consumes a snapshot. It does not need a workspace, GPU, or a
// plugin host in order to display a previously saved result.
const snapshotStore = vi.hoisted(() => ({ records: [] as ResultRecord[], publishResult: vi.fn() }));
vi.mock('@/stores/resultStore', () => ({
  useResultStore: (select: (s: typeof snapshotStore) => unknown) => select(snapshotStore),
}));
vi.mock('@/stores/pluginStore', () => ({
  usePluginStore: (select: (s: { registry: never[] }) => unknown) => select({ registry: [] }),
}));

const initialLocale = getLocale();
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  snapshotStore.records = [];
  host.remove();
  setLocale(initialLocale);
  vi.unstubAllGlobals();
});

const record: ResultRecord = {
  resultId: 'record-1234',
  pluginId: 'example.astro-transit',
  pluginVersion: '1.0.0',
  createdAt: '2026-12-12T13:25:00Z',
  environment: { appVersion: __APP_VERSION__, locale: 'zh-CN', backend: 'cpu' },
  input: { dataHash: '', sources: [] },
  params: { model: 'demo' },
  metrics: [
    { key: 'period', label: 'P', value: 4.2, display: '4.2 ± 0.001681 d', unit: 'd' },
    { key: 'r2', label: 'R²', value: 0.6827, severity: 'warn', hint: 'Check residuals.' },
  ],
  artifacts: [],
};

async function show(snapshot: ResultRecord) {
  snapshotStore.records = [snapshot];
  await act(async () => {
    root.render(<ProvenanceCard resultId={snapshot.resultId} onClose={vi.fn()} />);
  });
  return document.querySelector<HTMLElement>('.prov-modal[role="dialog"]')!;
}

describe('Result provenance', () => {
  it('keeps published precision and warnings distinct from missing input metadata', async () => {
    setLocale('zh-CN');
    const dialog = await show(record);
    expect(dialog.querySelector('.prov-metric-value')?.textContent).toBe('4.2 ± 0.001681 d');
    expect(dialog.querySelector('.prov-metric')?.textContent).toContain('周期 P');
    expect(dialog.querySelector('.prov-warnings')?.textContent).toContain('Check residuals.');
    expect(dialog.querySelectorAll('.prov-record dd')).toHaveLength(5);
    const missing = [...dialog.querySelectorAll('.prov-record dd')].filter((v) => v.textContent === t('prov.notRecorded'));
    expect(missing).toHaveLength(2);
    expect(dialog.querySelector('.prov-method')?.textContent).toContain('P = 4.2 ± 0.001681 d');
    expect(dialog.querySelector('.prov-method')?.textContent).not.toContain('周期 P');
    const params = dialog.querySelector('details')!;
    await act(async () => params.querySelector('summary')!.click());
    expect(params.open).toBe(true);
    expect(JSON.parse(params.querySelector('pre')!.textContent!)).toEqual(record.params);
  });

  it('preserves a zero seed and full hashes and does not relabel other plugins', async () => {
    setLocale('en-US');
    const hash = 'abc12378'.repeat(8);
    const dialog = await show({
      ...record,
      pluginId: 'example.other',
      seed: 0,
      input: { dataHash: hash, sources: [{ name: 'trial.csv', hash }] },
    });
    const terms = [...dialog.querySelectorAll('.prov-record dt')];
    expect(terms.find((el) => el.textContent === 'Random seed')?.nextElementSibling?.textContent).toBe('0');
    expect(dialog.querySelector('.prov-record')?.textContent).toContain(hash);
    expect(dialog.querySelector('.prov-record')?.textContent).toContain('trial.csv');
    expect(dialog.querySelector('.prov-metric span')?.textContent).toBe('P');
  });
});
