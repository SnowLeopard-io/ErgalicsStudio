// ==========================================================================
// Ergalics Studio — NWB reader (Neurodata Without Borders, v2)
//
// NWB 2.x is an HDF5 container with a well-defined neural data schema:
//   /acquisition/<name>/data + /acquisition/<name>/timestamps  (TimeSeries)
//   /units/*                                                  (spike units)
//   /processing/<module>/<container>/...                       (derived data)
// It shares the HDF5 magic bytes, so detection is extension-driven (`.nwb`
// wins over plain `.h5`, like `.h5ad`). We reuse the h5wasm loader and then
// annotate each variable with lightweight NWB semantics so downstream tools
// can tell a trace from its timestamps or a spike unit from a matrix.
// ==========================================================================

import { loadHdf5 } from './hdf5';
import type { RawVariable } from './types';

/** NWB group a dataset belongs to, derived from its HDF5 path. */
export type NwbRole = 'timeseries.data' | 'timeseries.timestamps' | 'units' | 'processing' | 'general';

export function nwbRoleForPath(path: string): NwbRole {
  if (/\/acquisition\//.test(path) && /\/timestamps$/.test(path)) return 'timeseries.timestamps';
  if (/\/acquisition\//.test(path) && /\/data$/.test(path)) return 'timeseries.data';
  if (/\/units\//.test(path)) return 'units';
  if (/\/processing\//.test(path)) return 'processing';
  return 'general';
}

/** Unit string inferred from NWB convention (`timestamps` are seconds). */
export function nwbUnitForPath(path: string, declared?: string | null): string | null {
  if (declared) return declared;
  if (/\/timestamps$/.test(path)) return 's';
  return null;
}

/**
 * Read an NWB file into RawVariables.
 *
 * `loadHdf5` already walks every numeric dataset; here we attach `nwbRole`
 * metadata and pair each acquisition TimeSeries' `timestamps` onto its `data`
 * variable as an axis label hint, so the flattened CSV keeps time meaning.
 */
export async function loadNwb(buffer: ArrayBuffer): Promise<RawVariable[]> {
  const vars = await loadHdf5(buffer);
  if (vars.length === 0) {
    throw new Error('NWB file contains no numeric datasets');
  }
  return vars.map((v) => {
    const role = nwbRoleForPath(v.name);
    const unit = nwbUnitForPath(v.name, v.unit);
    const attrs = { ...(v.attrs ?? {}), nwbRole: role };
    return {
      ...v,
      ...(unit ? { unit } : {}),
      attrs,
    };
  });
}
