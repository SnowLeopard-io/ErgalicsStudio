// AnnData (.h5ad) support — the sparse-matrix reconstruction is a pure
// function, so it can be verified without loading the h5wasm WebAssembly
// binary. Format detection is tested so `.h5ad` routes to the AnnData loader
// rather than the generic HDF5 path.
import { describe, expect, it } from 'vitest';
import { reconstructSparseMatrix } from '@/core/io/anndata';
import { detectScientificFormat, scientificFormatFromName } from '@/core/fileFormat';

const HDF5_MAGIC = new Uint8Array([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('AnnData sparse reconstruction', () => {
  it('expands a CSC matrix (indptr indexes columns)', () => {
    // 2×3 CSC: [[1,0,4],[0,3,0]]
    // data=[1,3,4] indices=[0,1,0] indptr=[0,1,2,3]
    const out = reconstructSparseMatrix(
      Float32Array.from([1, 3, 4]),
      Uint32Array.from([0, 1, 0]),
      Uint32Array.from([0, 1, 2, 3]),
      2,
      3,
      false,
    );
    expect(Array.from(out)).toEqual([1, 0, 4, 0, 3, 0]);
  });

  it('expands a CSR matrix (indptr indexes rows)', () => {
    // 2×3 CSR: [[1,0,4],[0,3,0]]
    // data=[1,4,3] indices=[0,2,1] indptr=[0,2,3]
    const out = reconstructSparseMatrix(
      Float32Array.from([1, 4, 3]),
      Uint32Array.from([0, 2, 1]),
      Uint32Array.from([0, 2, 3]),
      2,
      3,
      true,
    );
    expect(Array.from(out)).toEqual([1, 0, 4, 0, 3, 0]);
  });

  it('drops out-of-range indices without corrupting neighbours', () => {
    const out = reconstructSparseMatrix(
      Float32Array.from([9, 5]),
      Uint32Array.from([99, 1]),
      Uint32Array.from([0, 2]),
      1,
      2,
      true,
    );
    expect(Array.from(out)).toEqual([0, 5]);
  });
});

describe('.h5ad format detection', () => {
  it('routes the extension to h5ad', () => {
    expect(scientificFormatFromName('cells.h5ad')).toBe('h5ad');
    expect(scientificFormatFromName('cells.H5AD')).toBe('h5ad');
  });

  it('still detects the HDF5 magic number for plain .h5 files', () => {
    expect(detectScientificFormat(HDF5_MAGIC)).toBe('hdf5');
    expect(scientificFormatFromName('matrix.h5')).toBe('hdf5');
  });
});
