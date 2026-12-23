// File format detection tests (spec §5.2, §5.3)
import { describe, it, expect } from 'vitest';
import {
  detectByExtension,
  detectFormats,
  detectFormatByMagic,
  matchesFormats,
  collectSupportedExtensions,
  allSupportedExtensions,
  detectScientificFormat,
  scientificFormatFromName,
} from '@/core/fileFormat';
import type { SupportedFormat } from '@ergalics/plugin-sdk';

function fileOf(name: string, bytes: number[]): File {
  return new File([new Uint8Array(bytes)], name, { type: 'application/octet-stream' });
}

describe('detectByExtension', () => {
  it('maps known extensions (case-insensitive)', () => {
    expect(detectByExtension('data.xyz')?.format).toBe('xyz');
    expect(detectByExtension('notes.TXT')?.format).toBe('text');
    expect(detectByExtension('scene.glb')?.format).toBe('glb');
  });

  it('returns null for unknown extensions', () => {
    expect(detectByExtension('archive.7z')).toBeNull();
    expect(detectByExtension('noext')).toBeNull();
  });

  it('marks results as extension-based', () => {
    expect(detectByExtension('a.csv')).toMatchObject({ format: 'csv', byMagic: false });
  });

  it('detects plugin-declared scientific extensions (mtx/npz/npy/geojson)', () => {
    // Regression: these extensions are declared by builtin plugins but were
    // missing from EXTENSION_FORMATS, so drag-drop routed them to the
    // "unsupported format" banner instead of the owning plugin.
    expect(detectByExtension('cavity.mtx')?.format).toBe('mtx');
    expect(detectByExtension('matrix.NPZ')?.format).toBe('npz');
    expect(detectByExtension('dense.npy')?.format).toBe('npy');
    expect(detectByExtension('map.geojson')?.format).toBe('geojson');
  });

  it('detects textual research formats (crystal / sequence / variant / geo)', () => {
    // Regression: plugin manifests declare these formats but detection was
    // missing them, so dragging them in showed the "unsupported format"
    // banner (e.g. .cif crystal cells). Detection must recognize them so the
    // owning plugin (chem-crystal, bio-seqalign, bio-popgen, gpx, terrain)
    // can receive the file.
    expect(detectByExtension('quartz.CIF')?.format).toBe('cif');
    expect(detectByExtension('cell.poscar')?.format).toBe('poscar');
    expect(detectByExtension('cell.VASP')?.format).toBe('poscar');
    expect(detectByExtension('rRNA.fasta')?.format).toBe('fasta');
    expect(detectByExtension('gene.fa')?.format).toBe('fasta');
    expect(detectByExtension('protein.faa')?.format).toBe('fasta');
    expect(detectByExtension('samples.tsv')?.format).toBe('tsv');
    expect(detectByExtension('variants.vcf')?.format).toBe('vcf');
    expect(detectByExtension('track.gpx')?.format).toBe('gpx');
    expect(detectByExtension('dem.asc')?.format).toBe('asc');
    expect(detectByExtension('site.kml')?.format).toBe('kml');
  });
});

describe('detectFormatByMagic', () => {
  it('detects PNG by its magic header', async () => {
    const result = await detectFormatByMagic(fileOf('image.png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]));
    expect(result.some((r) => r.format === 'png' && r.byMagic)).toBe(true);
  });

  it('detects ZIP by PK header', async () => {
    const result = await detectFormatByMagic(fileOf('bundle.zip', [0x50, 0x4b, 0x03, 0x04, 9, 9]));
    expect(result.some((r) => r.format === 'zip')).toBe(true);
  });

  it('returns empty for unknown magic', async () => {
    const result = await detectFormatByMagic(fileOf('random.bin', [1, 2, 3, 4, 5, 6, 7, 8]));
    expect(result).toHaveLength(0);
  });
});

describe('detectFormats', () => {
  it('combines magic + extension without duplicates', async () => {
    const result = await detectFormats(fileOf('img.png', [0x89, 0x50, 0x4e, 0x47]));
    const formats = result.map((r) => r.format);
    expect(formats).toContain('png');
    expect(formats.filter((f) => f === 'png')).toHaveLength(1);
  });
});

describe('matchesFormats / collectSupportedExtensions', () => {
  const pluginFormats: SupportedFormat[] = [
    { extension: '.xyz', mimeTypes: ['chemical/x-xyz'] },
    { extension: '.dat', mimeTypes: ['application/octet-stream'] },
  ];

  it('matches by extension', () => {
    expect(matchesFormats([{ format: 'xyz', extension: '.xyz', byMagic: false }], pluginFormats)).toBe(true);
    expect(matchesFormats([{ format: 'csv', extension: '.csv', byMagic: false }], pluginFormats)).toBe(false);
  });

  it('matches by format name without dot', () => {
    expect(matchesFormats([{ format: 'dat', extension: '.dat', byMagic: true }], pluginFormats)).toBe(true);
  });

  it('collects unique extensions', () => {
    expect(
      collectSupportedExtensions([
        { pluginId: 'a', formats: pluginFormats },
        { pluginId: 'b', formats: [{ extension: '.xyz', mimeTypes: [] }] },
      ]),
    ).toEqual(['.xyz', '.dat']);
  });

  it('advertises the complete built-in + plugin format set', () => {
    const supported = allSupportedExtensions([
      { pluginId: 'bio-seqalign', formats: [{ extension: '.fasta', mimeTypes: [] }] },
      { pluginId: 'bio-protein', formats: [{ extension: '.pdb', mimeTypes: [] }] },
    ]);
    // Plugin-declared formats are merged…
    expect(supported).toContain('.fasta');
    expect(supported).toContain('.pdb');
    // …and app-handled preview/project/scientific formats are always present,
    // even when those plugins are not loaded yet.
    for (const ext of [
      '.pdf', '.png', '.md', '.clproj', '.h5', '.parquet', '.fits', '.nc',
      '.mzml', '.nwb', '.fasta', '.fastq', '.nwk', '.jdx', '.edf', '.gff3', '.cif',
    ]) {
      expect(supported).toContain(ext);
    }
    // Sorted and de-duplicated.
    expect(supported).toEqual([...new Set(supported)].sort((a, b) => a.localeCompare(b)));
  });
});

describe('scientific format detection', () => {
  const header = (bytes: number[]) => new Uint8Array(bytes);

  it('detects HDF5 family by magic (also covers h5ad / MAT v7.3)', () => {
    expect(detectScientificFormat(header([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('hdf5');
  });

  it('detects Parquet by the PAR1 magic', () => {
    expect(detectScientificFormat(header([0x50, 0x41, 0x52, 0x31, 9, 9, 9]))).toBe('parquet');
  });

  it('detects FITS by the SIMPLE header', () => {
    expect(
      detectScientificFormat(header([0x53, 0x49, 0x4d, 0x50, 0x4c, 0x45, 0x20, 0x20, 0x3d])),
    ).toBe('fits');
  });

  it('detects NetCDF classic (CDF\\x01 / CDF\\x02)', () => {
    expect(detectScientificFormat(header([0x43, 0x44, 0x46, 0x01]))).toBe('netcdf');
    expect(detectScientificFormat(header([0x43, 0x44, 0x46, 0x02]))).toBe('netcdf');
  });

  it('returns null for non-scientific / unknown bytes', () => {
    expect(detectScientificFormat(header([1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull();
    expect(detectScientificFormat(header([0x50, 0x4b, 0x03, 0x04]))).toBeNull(); // zip, not scientific
  });

  it('falls back to extension when magic is absent', () => {
    expect(scientificFormatFromName('data.h5')).toBe('hdf5');
    expect(scientificFormatFromName('cube.parquet')).toBe('parquet');
    expect(scientificFormatFromName('image.fits')).toBe('fits');
    expect(scientificFormatFromName('climate.nc')).toBe('netcdf');
    expect(scientificFormatFromName('store.zarr')).toBe('zarr');
    expect(scientificFormatFromName('notes.txt')).toBeNull();
  });
});
