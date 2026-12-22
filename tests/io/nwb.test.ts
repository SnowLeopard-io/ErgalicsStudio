import { describe, it, expect } from 'vitest';
import { nwbRoleForPath, nwbUnitForPath } from '@/core/io/nwb';
import { scientificFormatFromName } from '@/core/fileFormat';

describe('NWB format detection', () => {
  it('resolves .nwb by extension (HDF5 magic cannot distinguish it)', () => {
    expect(scientificFormatFromName('session.nwb')).toBe('nwb');
    expect(scientificFormatFromName('session.NWB')).toBe('nwb');
  });
});

describe('NWB path semantics', () => {
  it('classifies acquisition timeseries data and timestamps', () => {
    expect(nwbRoleForPath('/acquisition/series1/data')).toBe('timeseries.data');
    expect(nwbRoleForPath('/acquisition/series1/timestamps')).toBe('timeseries.timestamps');
  });

  it('classifies units, processing and general groups', () => {
    expect(nwbRoleForPath('/units/spike_times')).toBe('units');
    expect(nwbRoleForPath('/processing/behavior/events/data')).toBe('processing');
    expect(nwbRoleForPath('/general/subject/age')).toBe('general');
  });

  it('infers seconds for timestamps and respects declared units', () => {
    expect(nwbUnitForPath('/acquisition/series1/timestamps')).toBe('s');
    expect(nwbUnitForPath('/acquisition/series1/data')).toBeNull();
    expect(nwbUnitForPath('/acquisition/series1/timestamps', 'ms')).toBe('ms');
  });
});
