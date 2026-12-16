import { describe, expect, it } from 'vitest';
import { dataParamsFromPayload, shouldInvalidateOutputs } from '../apps/studio/src/stores/pluginStore';

describe('plugin command payloads', () => {
  it('keeps action buttons out of the data payload', () => {
    const defs = [
      { key: 'seed', type: 'range' },
      { key: 'sendToFigure', type: 'button' },
      { key: 'exportCsv', type: 'button' },
    ];
    expect(dataParamsFromPayload(defs, { seed: 42, sendToFigure: true })).toEqual({ seed: 42 });
    expect(dataParamsFromPayload(defs, { seed: 42, exportCsv: { action: 'exportCsv' } })).toEqual({ seed: 42 });
    expect(dataParamsFromPayload(defs, { seed: 7 })).toEqual({ seed: 7 });
  });

  it('does not invalidate outputs for a pure command click', () => {
    const defs = [
      { key: 'seed', type: 'range' },
      { key: 'sendToFigure', type: 'button' },
    ];
    // First interaction after loading data: no prior params cached.
    expect(shouldInvalidateOutputs(defs, undefined, { sendToFigure: { action: 'sendToFigure' } })).toBe(false);
    // Command click after a real parameter change must not clear either.
    expect(shouldInvalidateOutputs(defs, { seed: 42 }, { seed: 42, sendToFigure: true })).toBe(false);
    // A real input change still invalidates.
    expect(shouldInvalidateOutputs(defs, { seed: 42 }, { seed: 7 })).toBe(true);
  });
});
