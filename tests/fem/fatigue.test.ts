// ==========================================================================
// FEM core — fatigue post-processing verification.
//
//   - Rainflow counting (ASTM E1049 three-point) on hand-checked sequences;
//   - Basquin S–N round-trip and endurance limit;
//   - Goodman mean-stress correction;
//   - Miner linear damage summation.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import {
  basquinCycles,
  extractTurningPoints,
  FatigueCycle,
  FatigueMaterial,
  goodmanCorrectedAmplitude,
  minerDamage,
  rainflowCount,
} from '@ergalics/sci-kernels/fem/post/fatigue';

describe('fem fatigue: rainflow counting', () => {
  it('extracts alternating turning points from a raw history', () => {
    expect(extractTurningPoints([0, 1, 2, 3, 2, 1, 0, -1, 0])).toEqual([0, 3, -1, 0]);
    expect(extractTurningPoints([1, 1, 1])).toEqual([1]);
  });

  it('counts a single closed triangle as one full cycle', () => {
    const cycles = rainflowCount([0, 5, 0]);
    expect(cycles).toHaveLength(1);
    expect(cycles[0]!.range).toBeCloseTo(5, 12);
    expect(cycles[0]!.mean).toBeCloseTo(2.5, 12);
    expect(cycles[0]!.count).toBe(1);
  });

  it('counts two nested closed triangles independently', () => {
    const cycles = rainflowCount([0, 5, 0, 3, 0]);
    const byRange = cycles.sort((a, b) => b.range - a.range);
    expect(byRange).toHaveLength(2);
    expect(byRange[0]!.range).toBeCloseTo(5, 12);
    expect(byRange[0]!.count).toBe(1);
    expect(byRange[1]!.range).toBeCloseTo(3, 12);
    expect(byRange[1]!.count).toBe(1);
  });

  it('separates an inner cycle from the enclosing cycle', () => {
    // 0 → 5 → 2 → 6 → 0: the 5↔2 dip is an inner cycle (range 3); the outer
    // 0↔6 span closes a full cycle (range 6).
    const cycles = rainflowCount([0, 5, 2, 6, 0]);
    const byRange = cycles.sort((a, b) => a.range - b.range);
    expect(byRange.map((c) => c.range)).toEqual([expect.closeTo(3, 12), expect.closeTo(6, 12)]);
    expect(byRange[0]!.count).toBe(1);
    expect(byRange[1]!.count).toBe(1);
    expect(byRange[0]!.mean).toBeCloseTo(3.5, 12);
    expect(byRange[1]!.mean).toBeCloseTo(3, 12);
  });

  it('counts residual turning points as half cycles', () => {
    const cycles = rainflowCount([0, 5, 2]);
    // No closed cycle; the two intervals become half cycles.
    expect(cycles).toHaveLength(2);
    const total = cycles.reduce((s, c) => s + c.count, 0);
    expect(total).toBeCloseTo(1, 12);
    expect(cycles.map((c) => c.range).sort((a, b) => a - b)).toEqual([
      expect.closeTo(3, 12),
      expect.closeTo(5, 12),
    ]);
  });
});

describe('fem fatigue: Basquin, Goodman, Miner', () => {
  const material: FatigueMaterial = { fatigueStrength: 1000, exponent: -0.1 };

  it('Basquin S–N round-trips and honors the endurance limit', () => {
    const sigmaAt = (N: number): number => material.fatigueStrength * Math.pow(N, material.exponent);
    for (const N of [1, 1e3, 1e5, 1e7]) {
      expect(basquinCycles(sigmaAt(N), material) / N).toBeCloseTo(1, 8);
    }
    expect(basquinCycles(0, material)).toBe(0);
    const withLimit: FatigueMaterial = { ...material, enduranceLimit: 100 };
    expect(basquinCycles(80, withLimit)).toBe(Infinity);
    expect(Number.isFinite(basquinCycles(150, withLimit))).toBe(true);
  });

  it('Goodman correction scales the amplitude by 1/(1 − σm/σu)', () => {
    expect(goodmanCorrectedAmplitude(100, 200, 400)).toBeCloseTo(200, 12);
    expect(goodmanCorrectedAmplitude(100, 0, 400)).toBeCloseTo(100, 12);
    // Mean at the ultimate strength ⇒ infinite equivalent amplitude.
    expect(goodmanCorrectedAmplitude(100, 400, 400)).toBe(Infinity);
  });

  it('Miner damage equals the sum of cycle counts over allowable cycles', () => {
    const cycles: FatigueCycle[] = [
      { range: 200, mean: 0, count: 1 },
      { range: 100, mean: 0, count: 1000 },
    ];
    const result = minerDamage(cycles, material);
    const expected = 1 / basquinCycles(100, material) + 1000 / basquinCycles(50, material);
    expect(result.damage).toBeCloseTo(expected, 18);
    expect(result.cyclesToFailure).toBeCloseTo(1 / expected, 6);
    expect(result.cycleDamage).toHaveLength(2);
  });

  it('Miner reaches unity at failure and accelerates with mean stress', () => {
    const amp = material.fatigueStrength; // N = 1 at this amplitude
    const oneCycle: FatigueCycle[] = [{ range: 2 * amp, mean: 0, count: 1 }];
    expect(minerDamage(oneCycle, material).damage).toBeCloseTo(1, 12);

    const withMean: FatigueCycle[] = [{ range: 2 * amp, mean: 200, count: 1 }];
    const corrected = goodmanCorrectedAmplitude(amp, 200, 400);
    const expected = 1 / basquinCycles(corrected, { ...material });
    const result = minerDamage(withMean, { ...material, ultimateStrength: 400 });
    expect(result.damage).toBeCloseTo(expected, 10);
    expect(result.damage).toBeGreaterThan(1);
  });
});
