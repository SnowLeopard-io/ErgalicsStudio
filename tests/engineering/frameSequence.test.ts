import { describe, expect, it } from 'vitest';
import { buildFrameSequence, selectFrameRange } from '../../apps/studio/src/core/engineering/frameSequence';
import type { EngineeringField } from '../../apps/studio/src/core/engineering/types';

function packedField(frames: number, nodes: number, name = 'temperatureHistory'): EngineeringField {
  const values = new Float64Array(nodes * frames);
  for (let f = 0; f < frames; f += 1) {
    for (let n = 0; n < nodes; n += 1) values[n * frames + f] = (f + 1) * 10 + n;
  }
  return { name, location: 'node', components: frames, values, unit: 'K' };
}

describe('engineering frame sequence', () => {
  it('expands packed history fields into per-frame snapshots', () => {
    const velocity: EngineeringField = {
      name: 'velocity', location: 'node', components: 3,
      values: new Float64Array([1, 0, 0, 2, 0, 0]),
    };
    const final: EngineeringField = {
      name: 'temperature', location: 'node', components: 1,
      values: new Float64Array([99, 99]),
    };
    const frames = buildFrameSequence(
      [packedField(3, 2), final, velocity],
      { finalTime: 1 },
    );
    expect(frames.map((f) => f.time)).toEqual([0, 0.5, 1]);
    expect(frames).toHaveLength(3);
    // The final static field is replaced by the matching history snapshot.
    expect(frames[1]!.fields.map((f) => f.name)).toEqual(['velocity', 'temperature']);
    const temperature = frames[1]!.fields.find((f) => f.name === 'temperature')!;
    expect(temperature.components).toBe(1);
    expect(Array.from(temperature.values)).toEqual([20, 21]);
    expect(temperature.unit).toBe('K');
    // Static fields are carried into every frame.
    expect(frames[2]!.fields.find((f) => f.name === 'velocity')).toBe(velocity);
  });

  it('produces a single frame for studies without transient fields', () => {
    const staticField: EngineeringField = {
      name: 'stress', location: 'element', components: 1,
      values: new Float64Array([1, 2]), time: 4,
    };
    const frames = buildFrameSequence([staticField]);
    expect(frames).toHaveLength(1);
    expect(frames[0]!.fields).toEqual([staticField]);
    expect(frames[0]!.time).toBe(4);
  });

  it('selects an inclusive range at a fixed stride', () => {
    const frames = Array.from({ length: 500 }, (_, i) => ({ index: i, time: i, fields: [] }));
    const picked = selectFrameRange(frames, { start: 100, end: 492, stride: 8 });
    expect(picked).toHaveLength(50);
    expect(picked[0]!.index).toBe(100);
    expect(picked.at(-1)!.index).toBe(492);
    expect(selectFrameRange(frames, { start: 499, end: 0, stride: 0 })).toEqual([frames[499]]);
    expect(selectFrameRange([], {})).toEqual([]);
  });
});
