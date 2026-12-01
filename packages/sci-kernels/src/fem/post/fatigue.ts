// ==========================================================================
// FEM core — fatigue post-processing: rainflow cycle counting (ASTM E1049
// three-point algorithm), Basquin S–N life, Goodman mean-stress correction and
// Miner linear damage accumulation.
//
// Pipeline: a stress (or strain) history → turning points → rainflow cycles
// {range, mean, count} → per-cycle equivalent fully-reversed amplitude
// (Goodman) → allowable cycles N (Basquin) → damage Σ n_i / N_i (Miner).
// ==========================================================================

export interface FatigueCycle {
  /** Stress range (peak − valley, positive). */
  range: number;
  /** Mean stress (peak + valley)/2. */
  mean: number;
  /** Cycle count (full = 1, half = 0.5). */
  count: number;
}

/**
 * Reduce a time series to alternating turning points (local extrema plus the
 * two endpoints), dropping consecutive duplicates and monotone interior
 * samples. This is the canonical pre-processing step of rainflow counting.
 */
export function extractTurningPoints(history: ArrayLike<number>): number[] {
  const clean: number[] = [];
  for (let i = 0; i < history.length; i += 1) {
    const v = history[i]!;
    if (clean.length === 0 || clean[clean.length - 1]! !== v) clean.push(v);
  }
  if (clean.length <= 2) return clean;
  const points: number[] = [clean[0]!];
  for (let i = 1; i < clean.length - 1; i += 1) {
    const d1 = Math.sign(clean[i]! - clean[i - 1]!);
    const d2 = Math.sign(clean[i + 1]! - clean[i]!);
    if (d1 !== 0 && d2 !== 0 && d1 !== d2) points.push(clean[i]!);
  }
  points.push(clean[clean.length - 1]!);
  return points;
}

/**
 * ASTM E1049 three-point rainflow cycle counting.
 *
 * For the last three turning points A, B, C: if |C−B| ≥ |B−A| the range
 * |B−A| closes as one full cycle and A, B are removed. Residual turning
 * points after the scan are counted as half cycles (count 0.5).
 */
export function rainflowCount(history: ArrayLike<number>): FatigueCycle[] {
  const points = extractTurningPoints(history);
  const cycles: FatigueCycle[] = [];
  const stack: number[] = [];
  const push = (a: number, b: number, count: number): void => {
    cycles.push({ range: Math.abs(b - a), mean: (a + b) / 2, count });
  };
  for (const p of points) {
    stack.push(p);
    while (stack.length >= 3) {
      const A = stack[stack.length - 3]!;
      const B = stack[stack.length - 2]!;
      const C = stack[stack.length - 1]!;
      if (Math.abs(C - B) >= Math.abs(B - A)) {
        push(A, B, 1);
        stack.splice(stack.length - 3, 2); // remove A and B, keep C
      } else {
        break;
      }
    }
  }
  // Remaining turning points form half cycles.
  for (let i = 0; i + 1 < stack.length; i += 1) push(stack[i]!, stack[i + 1]!, 0.5);
  return cycles;
}

// ---- S–N (Basquin) and mean-stress correction ------------------------------

export interface FatigueMaterial {
  /** Stress amplitude at one cycle (fatigue strength coefficient). */
  fatigueStrength: number;
  /** Basquin exponent b (negative; e.g. −0.1). */
  exponent: number;
  /** Ultimate tensile strength for the Goodman correction (optional). */
  ultimateStrength?: number;
  /** Endurance limit: amplitudes below it contribute no damage (optional). */
  enduranceLimit?: number;
}

/**
 * Allowable cycles to failure from the Basquin relation
 *   σ_a = σ_f · N^b   ⇒   N = (σ_a / σ_f)^(1/b).
 * Returns Infinity at or below the endurance limit (if given), and 0 for a
 * non-positive amplitude.
 */
export function basquinCycles(stressAmplitude: number, material: FatigueMaterial): number {
  if (!(stressAmplitude > 0)) return 0;
  if (material.enduranceLimit !== undefined && stressAmplitude <= material.enduranceLimit) {
    return Infinity;
  }
  const ratio = stressAmplitude / material.fatigueStrength;
  return Math.pow(ratio, 1 / material.exponent);
}

/**
 * Goodman mean-stress correction to an equivalent fully-reversed amplitude:
 *   σ_a,eq = σ_a / (1 − σ_m / σ_u).
 * A mean at or above the ultimate strength is treated as infinite damage
 * (returned as Infinity), since the denominator collapses to ≤ 0.
 */
export function goodmanCorrectedAmplitude(
  stressAmplitude: number,
  meanStress: number,
  ultimateStrength: number,
): number {
  if (!(ultimateStrength > 0)) throw new Error('fem: Goodman correction needs a positive ultimate strength');
  const denom = 1 - meanStress / ultimateStrength;
  if (denom <= 0) return Number.POSITIVE_INFINITY;
  return stressAmplitude / denom;
}

export interface FatigueLifeResult {
  /** Miner accumulated damage (failure at ≥ 1). */
  damage: number;
  /** Estimated cycles to failure (1 / damage rate), Infinity when damage = 0. */
  cyclesToFailure: number;
  /** Per-cycle damage contributions (same order as input). */
  cycleDamage: number[];
}

/**
 * Miner linear damage for a set of counted cycles. Each cycle is corrected
 * with Goodman (when `ultimateStrength` is set) and converted to allowable
 * cycles with Basquin; damage = Σ count_i / N_i.
 */
export function minerDamage(cycles: FatigueCycle[], material: FatigueMaterial): FatigueLifeResult {
  const cycleDamage: number[] = [];
  let damage = 0;
  for (const cycle of cycles) {
    const amplitude = cycle.range / 2;
    const corrected =
      material.ultimateStrength !== undefined
        ? goodmanCorrectedAmplitude(amplitude, cycle.mean, material.ultimateStrength)
        : amplitude;
    const allowable = Number.isFinite(corrected) ? basquinCycles(corrected, material) : 0;
    const d = allowable === Infinity ? 0 : allowable > 0 ? cycle.count / allowable : Infinity;
    cycleDamage.push(d);
    damage += d;
  }
  return {
    damage,
    cyclesToFailure: damage > 0 && Number.isFinite(damage) ? 1 / damage : Infinity,
    cycleDamage,
  };
}
