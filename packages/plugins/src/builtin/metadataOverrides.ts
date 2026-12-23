// ==========================================================================
// Built-in plugin metadata reconciliation
//
// A number of legacy hand-written plugins implement `loadData(file)` and share
// the same compute path between imported and built-in data, but their manifest
// never declared the accepted formats. Similarly, 43 legacy visualizers and
// demos were left untiered. This module declares those *verified* capabilities
// in one auditable place and applies them only where the manifest is silent —
// it never overrides an explicit declaration and never invents units.
// ==========================================================================

import type { ArtifactKind, PluginManifest, ResearchTier, SupportedFormat } from '@ergalics/plugin-sdk/types';
import type { BuiltinPluginInfo } from './index';

const MIME: Record<string, string> = {
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.txt': 'text/plain',
  '.json': 'application/json',
  '.geojson': 'application/geo+json',
  '.gpx': 'application/gpx+xml',
  '.asc': 'text/plain',
  '.fits': 'application/fits',
  '.fit': 'application/fits',
  '.fasta': 'text/plain',
  '.fa': 'text/plain',
  '.vcf': 'text/plain',
  '.vcf.gz': 'application/gzip',
};

function formats(exts: string[], description: string): SupportedFormat[] {
  return exts.map((extension) => ({
    extension,
    mimeTypes: [MIME[extension] ?? 'application/octet-stream'],
    description,
  }));
}

/** Legacy visualizers / simulations with a real numerical or plotting model. */
const QUASI_RESEARCH = [
  'example.heatmap', 'example.contour', 'example.errorband', 'example.qqplot',
  'example.violin', 'example.parallel', 'example.sankey', 'example.treemap',
  'example.network', 'example.bar_chart', 'example.bubble', 'example.polar',
  'example.point-cloud', 'example.point-cloud-3d', 'example.surface-3d',
  'example.voxel-3d', 'example.model3d', 'example.particles', 'example.image',
  'example.nbody', 'example.fluid', 'example.wave', 'example.pendulum',
  'example.em-eigensolver', 'example.fluid-cfd-coupler', 'example.chem-reaction',
  'example.env-greenhouse', 'example.env-plume', 'example.env-earth3d',
  'example.ai-training',
];

/** Interactive illustrations and toy generators — explicitly not research tools. */
const DEMONSTRATION = [
  'example.electromag', 'example.optics', 'example.structure',
  'fun.mandelbrot', 'fun.spirograph', 'fun.lissajous', 'fun.life',
  'fun.harmonograph', 'fun.palette', 'fun.koch', 'fun.barnsley',
  'fun.fireworks', 'fun.truchet',
];

export const TIER_CLASSIFICATION: Record<string, { tier: ResearchTier; rationale: string }> = {
  ...Object.fromEntries(QUASI_RESEARCH.map((id) => [id, {
    tier: 'quasi-research' as const,
    rationale: 'numerical model or scientific visualization without third-party reference validation',
  }])),
  ...Object.fromEntries(DEMONSTRATION.map((id) => [id, {
    tier: 'demonstration' as const,
    rationale: 'interactive illustration / toy generator, not a research method',
  }])),
};

const CSV = formats(['.csv', '.tsv', '.txt'], 'delimited numeric table');
const CSV_JSON = formats(['.csv', '.tsv', '.txt', '.json'], 'delimited table or JSON dataset');
const JSON_ONLY = formats(['.json'], 'JSON model / dataset');
const GEOJSON = formats(['.geojson', '.json'], 'GeoJSON feature collection');

/**
 * Verified `loadData` capabilities of hand-written research plugins.
 * Every entry below was checked against the plugin's `loadData` implementation:
 * imported bytes go through the same compute path as built-in sample data.
 * `example.bio-neuron` is deliberately absent (parameter-driven only).
 */
export const IMPORT_CAPABILITIES: Record<string, {
  formats: SupportedFormat[];
  accepts: ArtifactKind[];
}> = {
  'example.geomap': { formats: GEOJSON, accepts: ['csv'] },
  'example.geo-solar': { formats: JSON_ONLY, accepts: [] },
  'example.geo-climograph': { formats: CSV, accepts: ['csv'] },
  'example.geo-pop-pyramid': { formats: CSV, accepts: ['csv'] },
  'example.geo-interp': { formats: formats(['.csv', '.tsv', '.txt', '.geojson', '.json'], 'point table or GeoJSON'), accepts: ['csv'] },
  'example.geo-measure': { formats: CSV, accepts: ['csv'] },
  'example.geo-tissot': { formats: JSON_ONLY, accepts: [] },
  'example.geo-terrain': { formats: formats(['.asc', '.txt'], 'ESRI ASCII Grid'), accepts: ['field'] },
  'example.geo-gpx': { formats: formats(['.gpx'], 'GPX track'), accepts: ['csv'] },
  'example.geo-globe': { formats: JSON_ONLY, accepts: [] },
  'ai.vectordb': { formats: formats(['.json', '.csv'], 'vector dataset'), accepts: ['csv'] },
  'ai.recsys': { formats: CSV, accepts: ['csv'] },
  'ai.xai': { formats: CSV_JSON, accepts: ['csv'] },
  'astro.pipeline': { formats: formats(['.fits', '.fit', '.csv', '.tsv', '.txt'], 'FITS image or photometry table'), accepts: ['csv', 'field'] },
  'example.bio-enzyme': { formats: CSV_JSON, accepts: ['csv'] },
  'example.bio-seqalign': { formats: formats(['.fasta', '.fa', '.csv', '.tsv', '.txt', '.json'], 'FASTA or delimited sequences'), accepts: ['csv'] },
  'example.bio-popgen': { formats: formats(['.vcf', '.vcf.gz', '.csv', '.tsv', '.txt', '.json'], 'VCF or genotype table'), accepts: ['csv'] },
  'example.eng-circuit': { formats: JSON_ONLY, accepts: [] },
  'example.eng-truss': { formats: JSON_ONLY, accepts: ['csv'] },
  'example.eng-vibration': { formats: CSV_JSON, accepts: ['csv'] },
  'example.bio-mendel': { formats: CSV, accepts: ['csv'] },
  'example.geo-carbondating': { formats: CSV, accepts: ['csv'] },
  'example.geo-soilwater': { formats: CSV, accepts: ['csv'] },
  'example.geo-hydrology': { formats: CSV, accepts: ['csv'] },
  'example.stats-markov': { formats: CSV, accepts: ['csv', 'matrix'] },
  'example.stats-zipf': { formats: CSV, accepts: ['csv'] },
  'example.stats-doe': { formats: CSV, accepts: ['csv'] },
  'example.stats-timeseries': { formats: CSV, accepts: ['csv', 'series'] },
  'example.stats-multivariate': { formats: CSV, accepts: ['csv', 'matrix'] },
  'example.stats-nonparametric': { formats: CSV, accepts: ['csv'] },
  'example.stats-survival': { formats: CSV, accepts: ['csv'] },
  'example.stats-meta': { formats: CSV, accepts: ['csv'] },
  'example.stats-bayes': { formats: CSV, accepts: ['csv'] },
  'example.econ-econometrics': { formats: CSV, accepts: ['csv', 'result'] },
  'example.psych-sdt': { formats: CSV, accepts: ['csv'] },
  'example.psych-rt': { formats: CSV, accepts: ['csv'] },
  'example.protein': { formats: CSV_JSON, accepts: ['csv'] },
};

function withVerifiedMetadata(manifest: PluginManifest): PluginManifest {
  const tier = !manifest.research?.tier ? TIER_CLASSIFICATION[manifest.id]?.tier : undefined;
  const importInfo = IMPORT_CAPABILITIES[manifest.id];
  const formats = !manifest.formats ? importInfo?.formats : undefined;
  const accepts = !manifest.accepts && importInfo?.accepts.length ? importInfo.accepts : undefined;
  if (!tier && !formats && !accepts) return manifest;
  return {
    ...manifest,
    ...(tier ? { research: { ...manifest.research, tier } } : {}),
    ...(formats ? { formats } : {}),
    ...(accepts ? { accepts } : {}),
  };
}

/** Apply verified metadata only where the original manifest left it undefined. */
export function applyMetadataOverrides(entries: BuiltinPluginInfo[]): BuiltinPluginInfo[] {
  return entries.map((entry) => {
    const manifest = withVerifiedMetadata(entry.manifest);
    return manifest === entry.manifest ? entry : { ...entry, manifest };
  });
}
