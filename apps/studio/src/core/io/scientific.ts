// ==========================================================================
// Ergalics Studio — scientific data dispatcher
//
// Single entry point: given a dropped/opened `File`, detect whether it is a
// scientific binary format and route it to the right loader, returning a list
// of `RawVariable`s (one per variable/dataset/HDU). The caller is responsible
// for turning those into `Dataset`s / project data files.
// ==========================================================================

import {
  detectScientificFormat,
  scientificFormatFromName,
  type ScientificFormat,
} from '@/core/fileFormat';
import { loadHdf5 } from './hdf5';
import { loadAnndata } from './anndata';
import { loadParquet } from './parquet';
import { loadFits } from './fits';
import { loadNetcdf } from './netcdf';
import { loadZarr } from './zarr';
import { loadMzml } from './mzml';
import { loadNwb } from './nwb';
import { loadFasta } from './fasta';
import { loadNewick } from './newick';
import { loadJcamp } from './jcamp';
import { loadEdf } from './edf';
import { loadGff } from './gff';
import { loadCif } from './cif';
import { loadStl } from './stl';
import { loadObj } from './obj';
import { loadGltf } from './gltf';
import { loadLas } from './las';
import { loadGeoTiff } from './geotiff';
import { loadShapefile } from './shapefile';
import type { RawVariable } from './types';

export { toDataset, dataTableToCSV, sanitizeName, asFloat64 } from './types';
export type { RawVariable, NumericArray } from './types';

// `.h5ad` / `.nwb` are HDF5 containers, so magic detection alone cannot tell
// them apart from a plain `.h5`. For text formats the extension is likewise
// authoritative when present (a header sniff is only a fallback).
const EXT_PRIORITY = new Set<ScientificFormat>([
  'h5ad', 'nwb', 'mzml', 'fasta', 'fastq', 'newick', 'jcamp', 'gff', 'cif',
  'stl', 'obj', 'gltf', 'las', 'geotiff', 'shapefile',
]);

/** Parse a scientific-format file into its constituent numeric variables. */
export async function loadScientificData(file: File): Promise<RawVariable[]> {
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf, 0, Math.min(512, buf.byteLength));
  const byName = scientificFormatFromName(file.name);
  const fmt: ScientificFormat | null =
    (byName && EXT_PRIORITY.has(byName) ? byName : null)
    ?? detectScientificFormat(head)
    ?? byName;
  if (!fmt) throw new Error(`unsupported scientific format: ${file.name}`);
  let variables: RawVariable[];
  switch (fmt) {
    case 'h5ad':
      variables = await loadAnndata(buf);
      if (variables.length === 0) variables = await loadHdf5(buf);
      break;
    case 'hdf5':
      variables = await loadHdf5(buf);
      break;
    case 'nwb':
      variables = await loadNwb(buf);
      break;
    case 'mzml':
      variables = await loadMzml(buf);
      break;
    case 'fasta':
    case 'fastq':
      variables = loadFasta(new Uint8Array(buf));
      break;
    case 'newick':
      variables = loadNewick(new Uint8Array(buf));
      break;
    case 'jcamp':
      variables = loadJcamp(new Uint8Array(buf));
      break;
    case 'edf':
      variables = loadEdf(new Uint8Array(buf));
      break;
    case 'gff':
      variables = loadGff(new Uint8Array(buf));
      break;
    case 'cif':
      variables = loadCif(new Uint8Array(buf));
      break;
    case 'stl':
      variables = loadStl(new Uint8Array(buf));
      break;
    case 'obj':
      variables = loadObj(new Uint8Array(buf));
      break;
    case 'gltf':
      variables = loadGltf(new Uint8Array(buf));
      break;
    case 'las':
      variables = loadLas(new Uint8Array(buf));
      break;
    case 'geotiff':
      variables = await loadGeoTiff(new Uint8Array(buf));
      break;
    case 'shapefile':
      variables = loadShapefile(new Uint8Array(buf));
      break;
    case 'parquet':
      variables = await loadParquet(buf);
      break;
    case 'fits':
      variables = await loadFits(buf);
      break;
    case 'netcdf':
      variables = await loadNetcdf(buf);
      break;
    case 'zarr': {
      // A dropped File can't represent a Zarr directory; build a blob URL so the
      // reader can fetch individual chunk files. Real remote stores pass a URL.
      // The reader materializes every array before returning, so the URL can be
      // revoked as soon as loading finishes (success or failure).
      const baseUrl = URL.createObjectURL(file);
      try {
        variables = await loadZarr(baseUrl);
      } finally {
        URL.revokeObjectURL(baseUrl);
      }
      break;
    }
  }
  for (const v of variables) if (v.source === undefined) v.source = file.name;
  return variables;
}
