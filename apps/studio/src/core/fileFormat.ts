// ==========================================================================
// File format detection (spec §5.2, §5.3)
// ==========================================================================

import { getWasm } from './wasm';
import { decodeUtf8 } from './io/text';
import type { SupportedFormat } from '@ergalics/plugin-sdk';

export interface DetectedFormat {
  format: string;
  extension: string;
  byMagic: boolean;
}

const KNOWN_MAGIC: { bytes: number[]; format: string }[] = [
  { bytes: [0x50, 0x4b, 0x03, 0x04], format: 'zip' },
  { bytes: [0x25, 0x50, 0x44, 0x46], format: 'pdf' },
  { bytes: [0x89, 0x50, 0x4e, 0x47], format: 'png' },
  { bytes: [0xff, 0xd8, 0xff], format: 'jpeg' },
  { bytes: [0x47, 0x49, 0x46, 0x38], format: 'gif' },
  { bytes: [0x7f, 0x45, 0x4c, 0x46], format: 'elf' },
  // Binary glTF container ('glTF' little-endian u32 magic).
  { bytes: [0x67, 0x6c, 0x54, 0x46], format: 'glb' },
];

const EXTENSION_FORMATS: Record<string, string> = {
  '.clproj': 'clproj',
  '.cspkg': 'cspkg',
  '.json': 'json',
  '.xyz': 'xyz',
  '.pdb': 'pdb',
  '.csv': 'csv',
  '.txt': 'text',
  '.glb': 'glb',
  '.gltf': 'gltf',
  '.stl': 'stl',
  '.obj': 'obj',
  '.ply': 'ply',
  '.dat': 'dat',
  '.mtx': 'mtx',
  '.npz': 'npz',
  '.npy': 'npy',
  '.geojson': 'geojson',
  '.png': 'png',
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.webp': 'webp',
  '.gif': 'gif',
  // ---- Textual scientific formats (kept in step with plugin manifests) ----
  '.tsv': 'tsv',
  '.tab': 'tsv',
  '.cif': 'cif',
  '.poscar': 'poscar',
  '.vasp': 'poscar',
  '.fasta': 'fasta',
  '.fa': 'fasta',
  '.fas': 'fasta',
  '.fna': 'fasta',
  '.faa': 'fasta',
  '.ffn': 'fasta',
  '.frn': 'fasta',
  '.vcf': 'vcf',
  '.gpx': 'gpx',
  '.asc': 'asc',
  '.kml': 'kml',
  '.xy': 'xy',
  '.xye': 'xye',
};

// ---- Project data-file allowlist -----------------------------------------
//
// Project data files are stored as text (FileEntry.content) and parsed by
// parseDataText, so only text formats may enter via addDataFile. Binary
// scientific formats go through the drop pipeline (useFileRouting), which
// decodes them into CSVs before they reach the project.

const DATA_FILE_EXTENSIONS = new Set([
  '.csv',
  '.tsv',
  '.tab',
  '.dat',
  '.xyz',
  '.json',
  '.txt',
  '.md',
  '.mtx',
  '.geojson',
  '.cif',
  '.poscar',
  '.vasp',
  '.fasta',
  '.fa',
  '.fas',
  '.fna',
  '.faa',
  '.ffn',
  '.frn',
  '.vcf',
  '.gpx',
  '.asc',
  '.kml',
  '.xy',
  '.xye',
]);

/** Is this file name a supported (text) project data file? */
export function isSupportedDataFileName(name: string): boolean {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return false;
  return DATA_FILE_EXTENSIONS.has(name.slice(dot).toLowerCase());
}

// ---- Runtime source files -------------------------------------------------
//
// Multi-file code runs ship the project tree into the interpreter so one file
// can import another from a sibling folder (`from lib.stats import mean`).
// These are plain-text sources, so they are read with the same VFS path as
// data files — but they never appear in data pickers.

const RUNTIME_SOURCE_EXTENSIONS = new Set(['.py', '.r', '.js', '.mjs', '.cjs']);

/** Is this a text file the code runtimes may need (data or source)? */
export function isRuntimeTextFileName(name: string): boolean {
  if (isSupportedDataFileName(name)) return true;
  const dot = name.lastIndexOf('.');
  if (dot < 0) return false;
  return RUNTIME_SOURCE_EXTENSIONS.has(name.slice(dot).toLowerCase());
}

/** Accept-list for file pickers (mirrors {@link DATA_FILE_EXTENSIONS}). */
export const DATA_FILE_ACCEPT = Array.from(DATA_FILE_EXTENSIONS).join(',');

/** Detect a file's format by magic number (and WASM where available). */
export async function detectFormatByMagic(file: File): Promise<DetectedFormat[]> {
  const results: DetectedFormat[] = [];
  const prefix = new Uint8Array(await file.slice(0, 16).arrayBuffer());

  for (const magic of KNOWN_MAGIC) {
    const match = magic.bytes.every((b, i) => prefix[i] === b);
    if (match) {
      results.push({ format: magic.format, extension: `.${magic.format}`, byMagic: true });
    }
  }

  const wasm = getWasm();
  if (wasm) {
    try {
      // Numeric FileKind enum from the native core: Magic = 0, Extension = 1,
      // Unknown = 2 (see `@/native/ergalics_core`). Comparing against string
      // literals would be always-false and silently disable this branch.
      const kind = wasm.detect_file_kind(prefix);
      if (kind === 0 || kind === 1) {
        if (prefix[0] === 0x50) {
          // PK header → zip-family format
          if (!results.some((r) => r.format === 'zip')) {
            results.push({ format: 'zip', extension: '.zip', byMagic: true });
          }
        } else if (prefix[0] === 0x7b) {
          // '{' → JSON
          if (!results.some((r) => r.format === 'json')) {
            results.push({ format: 'json', extension: '.json', byMagic: true });
          }
        }
      }
    } catch {
      /* ignore */
    }
  }

  return results;
}

export function detectByExtension(name: string): DetectedFormat | null {
  const dot = name.lastIndexOf('.');
  // A name without a dot must not be treated as its last character.
  if (dot < 0) return null;
  const ext = name.slice(dot).toLowerCase();
  const format = EXTENSION_FORMATS[ext];
  if (!format) return null;
  return { format, extension: ext, byMagic: false };
}

export async function detectFormats(file: File): Promise<DetectedFormat[]> {
  const magic = await detectFormatByMagic(file);
  const ext = detectByExtension(file.name);
  const combined = [...magic];
  if (ext && !combined.some((c) => c.format === ext.format)) {
    combined.push(ext);
  }
  return combined;
}

/** Does a plugin support this detected format? */
export function matchesFormats(
  detected: DetectedFormat[],
  pluginFormats: SupportedFormat[],
): boolean {
  return detected.some((d) =>
    pluginFormats.some(
      (f) =>
        f.extension.toLowerCase() === d.extension.toLowerCase() ||
        f.extension.toLowerCase().replace('.', '') === d.format.toLowerCase(),
    ),
  );
}

// ---- Preview-only formats -------------------------------------------------
//
// Extensions the canvas can display even though no plugin declares them.
// Mirrors `classifyFile` in FileExplorer (image / PDF / video / audio) plus the
// plain-text kinds.

const PREVIEW_EXTENSIONS = [
  '.md',
  '.markdown',
  '.svg',
  '.bmp',
  '.ico',
  '.pdf',
  '.mp4',
  '.webm',
  '.mov',
  '.mp3',
  '.wav',
  '.ogg',
  '.oga',
  '.m4a',
  '.yml',
  '.yaml',
  '.toml',
  '.log',
  '.ini',
  '.sh',
  '.js',
  '.py',
  '.r',
];

/** Collect all supported extensions across plugins for error messages. */
export function collectSupportedExtensions(
  formats: { pluginId: string; formats: SupportedFormat[] }[],
): string[] {
  const set = new Set<string>();
  for (const { formats: list } of formats) {
    for (const f of list) set.add(f.extension);
  }
  return [...set];
}

/**
 * Extensions the app handles itself, regardless of which plugins happen to be
 * loaded at that moment: the preview/project formats and the scientific binary
 * importers. Keeping this list static stops the "unsupported file" hint from
 * shrinking to only the plugins that finished autoloading.
 */
export function builtinSupportedExtensions(): string[] {
  return [
    ...Object.keys(EXTENSION_FORMATS),
    ...Object.keys(SCIENTIFIC_EXTENSIONS),
    ...DATA_FILE_EXTENSIONS,
    // Preview-only formats handled by the canvas (PDF/video/audio, extra
    // image and text kinds) — these have no plugin manifest behind them.
    ...PREVIEW_EXTENSIONS,
  ];
}

/** Complete, de-duplicated and sorted extension list for user-facing hints. */
export function allSupportedExtensions(
  formats: { pluginId: string; formats: SupportedFormat[] }[],
): string[] {
  const set = new Set<string>(builtinSupportedExtensions());
  for (const { formats: list } of formats) {
    for (const f of list) set.add(f.extension.toLowerCase());
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

// ---- Scientific binary formats (research data) -------------------------
//
// These cannot travel the text path used by CSV/XYZ, so they are detected by
// magic number up front. The actual decoders live in `@/core/io` and are wired
// once their WASM dependencies (h5wasm, parquet-wasm, fitsjs, netcdfjs,
// zarrita) are installed — detection here has no such dependency.

export type ScientificFormat =
  | 'hdf5' | 'h5ad' | 'parquet' | 'fits' | 'netcdf' | 'zarr'
  | 'mzml' | 'nwb'
  | 'fasta' | 'fastq' | 'newick' | 'jcamp' | 'edf' | 'gff' | 'cif'
  | 'stl' | 'obj' | 'gltf' | 'las' | 'geotiff' | 'shapefile';

const SCIENTIFIC_MAGIC: { bytes: number[]; format: ScientificFormat }[] = [
  // HDF5 family: HDF5, h5ad (single-cell), MAT v7.3 — all HDF5 containers.
  { bytes: [0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a], format: 'hdf5' },
  // Parquet: "PAR1" appears at both ends of the file.
  { bytes: [0x50, 0x41, 0x52, 0x31], format: 'parquet' },
  // FITS: the primary HDU header begins with the ASCII "SIMPLE  = ".
  { bytes: [0x53, 0x49, 0x4d, 0x50, 0x4c, 0x45], format: 'fits' },
  // NetCDF classic: "CDF\x01" / "CDF\x02". (NetCDF-4 is HDF5-based → 'hdf5'.)
  { bytes: [0x43, 0x44, 0x46, 0x01], format: 'netcdf' },
  { bytes: [0x43, 0x44, 0x46, 0x02], format: 'netcdf' },
  // EDF / EDF+ starts with the ASCII signature "EDF".
  { bytes: [0x45, 0x44, 0x46], format: 'edf' },
  // LAS LiDAR point clouds start with the ASCII signature "LASF".
  { bytes: [0x4c, 0x41, 0x53, 0x46], format: 'las' },
  // TIFF / GeoTIFF byte-order + magic 42.
  { bytes: [0x49, 0x49, 0x2a, 0x00], format: 'geotiff' },
  { bytes: [0x4d, 0x4d, 0x00, 0x2a], format: 'geotiff' },
  // ESRI Shapefile big-endian file code 9994.
  { bytes: [0x00, 0x00, 0x27, 0x0a], format: 'shapefile' },
];

const SCIENTIFIC_EXTENSIONS: Record<string, ScientificFormat> = {
  '.h5': 'hdf5',
  '.hdf5': 'hdf5',
  '.hdf': 'hdf5',
  '.h5ad': 'h5ad',
  '.mat': 'hdf5', // MAT v7.3 (HDF5-based); legacy MAT v7 is unsupported.
  '.parquet': 'parquet',
  '.fits': 'fits',
  '.fit': 'fits',
  '.nc': 'netcdf',
  '.zarr': 'zarr',
  // mzML is XML text (no distinctive magic) — extension-driven.
  '.mzml': 'mzml',
  // NWB 2.x is an HDF5 container; extension must win over the HDF5 magic.
  '.nwb': 'nwb',
  // Sequence / phylogenetics / spectroscopy / neurophysiology / genomics / crystallography.
  '.fa': 'fasta',
  '.fasta': 'fasta',
  '.fna': 'fasta',
  '.faa': 'fasta',
  '.frn': 'fasta',
  '.fq': 'fastq',
  '.fastq': 'fastq',
  '.nwk': 'newick',
  '.newick': 'newick',
  '.tree': 'newick',
  '.jdx': 'jcamp',
  '.dx': 'jcamp',
  '.jcamp': 'jcamp',
  '.edf': 'edf',
  '.edf+': 'edf',
  '.gff': 'gff',
  '.gff3': 'gff',
  '.gtf': 'gff',
  '.cif': 'cif',
  '.mmcif': 'cif',
  // Geometry / point cloud (materials, engineering, earth & environment).
  '.stl': 'stl',
  '.obj': 'obj',
  '.gltf': 'gltf',
  '.las': 'las',
  '.tif': 'geotiff',
  '.tiff': 'geotiff',
  '.shp': 'shapefile',
};

/** Detect a scientific binary format from a file's leading bytes. */
export function detectScientificFormat(bytes: Uint8Array): ScientificFormat | null {
  for (const magic of SCIENTIFIC_MAGIC) {
    if (magic.bytes.every((b, i) => bytes[i] === b)) return magic.format;
  }
  // Text-based scientific formats have no binary magic. Peek at a bounded
  // printable-ASCII head so a correctly-named-but-magic-less file still routes
  // right, without paying a full UTF-8 decode on a large binary.
  const sample = bytes.subarray(0, 512);
  if (sample.length && sample.every((b) => b === 0x09 || b === 0x0a || b === 0x0d || (b >= 0x20 && b !== 0x7f))) {
    const head = decodeUtf8(sample);
    if (/<mzML\b/i.test(head)) return 'mzml';
    if (/^##JCAMP-DX=/im.test(head) || /^##TITLE=/im.test(head)) return 'jcamp';
    if (/^##gff-version\s/im.test(head)) return 'gff';
    if (/^data_[A-Za-z0-9_-]+/m.test(head) && /^_atom_site\./m.test(head)) return 'cif';
    if (/^>[^\r\n,;\t]+/m.test(head)) return 'fasta';
    if (/^@[^\r\n,;\t]+\r?\n[ACGTNacgtn.]+\r?\n\+/.test(head)) return 'fastq';
    if (/^\([^)]*,[^)]*\)\s*[A-Za-z0-9_'"]*\s*:/.test(head)) return 'newick';
    if (/^solid\b/i.test(head) && /facet\s+normal\b/i.test(head)) return 'stl';
    if (/^v\s+-?\d/m.test(head) && /^f\s+\d/m.test(head)) return 'obj';
    if (/^\{\s*"asset"\s*:\s*\{[^}]*"version"\s*:\s*"2\./.test(head.trimStart())) return 'gltf';
  }
  return null;
}

/** Resolve a scientific format from a file name (extension fallback). */
export function scientificFormatFromName(name: string): ScientificFormat | null {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  return SCIENTIFIC_EXTENSIONS[name.slice(dot).toLowerCase()] ?? null;
}