// ==========================================================================
// V2 / R3.3 — mesh-convergence study.
//
// A convergence study answers one question: "is the reported quantity mesh
// independent, and how fast does it approach the continuum value?" This module
// keeps that question answerable without coupling the engineering solver:
//
//   * `refinePlanarMeshLevels` produces the refinement ladder (red refinement,
//     h halving per level) from any planar mesh,
//   * `convergenceStudyFromLevels` turns a ladder of solved values into rates,
//     a Richardson extrapolate and a converged flag,
//   * `convergenceStudyOnPlanarMesh` wires the two together for 2-D studies.
//
// 3-D studies can reuse the same analysis by feeding their own meshes, so the
// math lives here and stays unit-testable.
// ==========================================================================

import { redRefineOnce } from '@ergalics/sci-kernels/fem/mesh/refine';
import { nodeCount, triangleSignedArea, type PlanarMesh } from '@ergalics/sci-kernels/fem/mesh/types';

export interface ConvergenceLevel {
  /** Characteristic mesh size (the refinement driver, usually 1/nDivisions). */
  h: number;
  /** Solved value of the tracked quantity on this mesh. */
  value: number;
  /** Optional diagnostic columns for the report. */
  nodes?: number;
  elements?: number;
  dofs?: number;
  solveTimeMs?: number;
  iterations?: number;
}

export interface ConvergenceStudy {
  levels: ConvergenceLevel[];
  /** Observed order of accuracy per level pair (p_i = log((f3-f2)/(f2-f1))/log(h3/h2)). */
  rates: number[];
  /** Richardson extrapolated continuum estimate (three finest levels). */
  extrapolatedValue: number | null;
  /** Relative change between the two finest levels. */
  finestChange: number;
  /** Converged when the finest change is within the requested tolerance. */
  converged: boolean;
  tolerance: number;
}

/**
 * Produce `levels` planar meshes by repeated red refinement. Each refinement
 * halves every edge, so the characteristic size h halts as 1, 1/2, 1/4 ….
 */
export function refinePlanarMeshLevels(base: PlanarMesh, levels: number): PlanarMesh[] {
  const count = Math.max(1, Math.min(levels, 8));
  const meshes: PlanarMesh[] = [base];
  for (let i = 1; i < count; i += 1) meshes.push(redRefineOnce(meshes[i - 1]!));
  return meshes;
}

/**
 * Analyze a ladder of solved values. Values must be ordered finest→coarsest or
 * coarsest→finest; the function normalises to coarsest→finest internally.
 * The rate is estimated on the three finest levels, and the Richardson
 * extrapolate removes the leading truncation error.
 */
export function convergenceStudyFromLevels(
  input: readonly ConvergenceLevel[],
  options: { tolerance?: number } = {},
): ConvergenceStudy {
  if (input.length < 2) throw new Error('convergence study needs at least two mesh levels');
  const levels = [...input].sort((a, b) => b.h - a.h); // coarsest first
  // Observed order p = log(|Δ_coarse| / |Δ_fine|) / log(h_coarse / h_fine).
  // The first pair has no predecessor, so it cannot carry a rate.
  const ratesCoarseFirst: number[] = [];
  for (let i = 0; i < levels.length - 1; i += 1) {
    if (i === 0) {
      ratesCoarseFirst.push(Number.NaN);
      continue;
    }
    const coarse = levels[i - 1]!;
    const mid = levels[i]!;
    const fine = levels[i + 1]!;
    const deltaCoarse = mid.value - coarse.value;
    const deltaFine = fine.value - mid.value;
    const hRatio = Math.log(coarse.h / mid.h);
    if (!Number.isFinite(deltaCoarse) || !Number.isFinite(deltaFine) || deltaCoarse === 0 || deltaFine === 0 || hRatio === 0) {
      ratesCoarseFirst.push(Number.NaN);
      continue;
    }
    ratesCoarseFirst.push(Math.log(Math.abs(deltaCoarse / deltaFine)) / Math.abs(hRatio));
  }

  const finest = levels[levels.length - 1]!;
  const nextFinest = levels[levels.length - 2]!;
  const finestChange = Math.abs(finest.value - nextFinest.value) / Math.max(Math.abs(finest.value), 1e-30);
  const tolerance = options.tolerance ?? 1e-3;
  let extrapolatedValue: number | null = null;
  if (levels.length >= 3) {
    const coarse = levels[levels.length - 3]!;
    const mid = levels[levels.length - 2]!;
    const fine = levels[levels.length - 1]!;
    const deltaCoarse = mid.value - coarse.value;
    const deltaFine = fine.value - mid.value;
    const ratio = Math.abs(deltaCoarse / deltaFine);
    const hRatio = Math.log(coarse.h / mid.h);
    if (Number.isFinite(ratio) && ratio > 0 && Number.isFinite(hRatio) && hRatio !== 0) {
      const order = Math.log(ratio) / Math.abs(hRatio);
      // Error model f = exact + C·h^p ⇒ exact = f_fine − error_fine.
      const errorFine = deltaFine / (1 - 2 ** order);
      if (Number.isFinite(errorFine)) extrapolatedValue = fine.value - errorFine;
    }
  }
  return {
    levels: [...levels].reverse(), // finest first, matching UI tables
    rates: [...ratesCoarseFirst].reverse(),
    extrapolatedValue,
    finestChange,
    converged: finestChange <= tolerance,
    tolerance,
  };
}

/**
 * Convenience driver for 2-D studies: refine a planar mesh `levels` times,
 * call `solveOnMesh(mesh, h)` on each, and analyze the resulting ladder.
 */
export function convergenceStudyOnPlanarMesh(
  base: PlanarMesh,
  levels: number,
  solveOnMesh: (mesh: PlanarMesh, h: number) => { value: number; iterations?: number; solveTimeMs?: number },
  options: { tolerance?: number } = {},
): ConvergenceStudy {
  const meshes = refinePlanarMeshLevels(base, levels);
  const results = meshes.map((mesh, index) => {
    const h = 1 / 2 ** index;
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const solved = solveOnMesh(mesh, h);
    const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      h,
      value: solved.value,
      ...(solved.iterations !== undefined ? { iterations: solved.iterations } : {}),
      solveTimeMs: solved.solveTimeMs ?? end - start,
      nodes: nodeCount(mesh),
      elements: mesh.elements.length,
    } satisfies ConvergenceLevel;
  });
  return convergenceStudyFromLevels(results, options);
}

/**
 * Characteristic mesh size of a planar mesh: the mean equivalent-edge length
 * derived from the element areas (h = sqrt(4·A/√3) per equilateral triangle).
 */
export function characteristicMeshSize(mesh: PlanarMesh): number {
  let sum = 0;
  let count = 0;
  for (const element of mesh.elements) {
    const area = Math.abs(triangleSignedArea(mesh.nodes, element.a, element.b, element.c));
    if (!(area > 0)) continue;
    sum += Math.sqrt(4 * area / Math.sqrt(3));
    count += 1;
  }
  return count > 0 ? sum / count : 0;
}
