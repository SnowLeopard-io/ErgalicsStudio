// Code-mode sample programs: structural invariants (i18n, dialect syntax,
// studio module usage, no accidental await on the synchronous plot bridge).
import { describe, it, expect } from 'vitest';
import { CODE_SAMPLES, CODE_SAMPLE_LANGUAGES } from '@/editor/code/samples';

const PY = CODE_SAMPLES.filter((s) => s.language === 'python');
const R = CODE_SAMPLES.filter((s) => s.language === 'r');
const JS = CODE_SAMPLES.filter((s) => s.language === 'js');

describe('CODE_SAMPLES', () => {
  it('has unique ids and non-empty bodies', () => {
    const ids = CODE_SAMPLES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of CODE_SAMPLES) {
      expect(s.source.trim().length).toBeGreaterThan(0);
      expect(s.name).toBeTruthy();
      expect(s.description).toBeTruthy();
    }
  });

  it('covers Python, R and JavaScript', () => {
    for (const lang of CODE_SAMPLE_LANGUAGES) {
      expect(CODE_SAMPLES.some((s) => s.language === lang.id), `no ${lang.id} samples`).toBe(true);
    }
    expect(PY.length).toBeGreaterThan(0);
    expect(R.length).toBeGreaterThan(0);
    expect(JS.length).toBeGreaterThan(0);
  });

  it('localizes names and descriptions for en-US', () => {
    for (const s of CODE_SAMPLES) {
      expect(s.nameI18n['en-US']).toBeTruthy();
      expect(s.descriptionI18n['en-US']).toBeTruthy();
    }
  });

  it('uses the studio module idiom of each dialect and never awaits the sync plot bridge', () => {
    for (const s of PY) {
      expect(s.source).toContain('import studio');
    }
    for (const s of R) {
      expect(s.source).toContain('studio$');
    }
    for (const s of JS) {
      expect(s.source).toContain('studio.');
    }
    for (const s of CODE_SAMPLES) {
      expect(s.source).not.toMatch(/await\s+studio\./);
    }
  });

  it('references only resolvable bundled data files', () => {
    const known = new Set([
      'telemetry.csv',
      'galaxy.dat',
      'bar-data.csv',
      'radar-data.csv',
      'network-edges.csv',
      'bubble-data.csv',
      'violin-data.csv',
      'sankey-data.csv',
      'boxplot-data.csv',
      'parallel-data.csv',
      'errorband-data.csv',
      'treemap-data.csv',
      'qq-data.dat',
      'distribution.dat',
      'scatter-clusters.dat',
      'dataset.json',
      'field.json',
      'contour-data.json',
      'nbody.json',
      'protein.json',
      'diamond.xyz',
      'crystal.xyz',
      'tornado.xyz',
    ]);
    for (const s of CODE_SAMPLES) {
      const refs = [
        ...s.source.matchAll(/studio(?:\.|\$)(?:load|load_csv|loadCSV)\('([^']+)'\)/g),
      ].map((m) => m[1]!);
      for (const ref of refs) {
        expect(known.has(ref), `${s.id} references unknown file ${ref}`).toBe(true);
      }
    }
  });
});
