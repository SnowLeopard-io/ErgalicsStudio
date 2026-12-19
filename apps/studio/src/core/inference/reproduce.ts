// ==========================================================================
// Inference Forge — headless reproduction of a recorded inference run
//
// Repro Lock's `inference` runner needs to rerun a locked run with the exact
// algorithm / template / parameters / seed it was recorded with, then report
// the same diagnostic metrics so the lock can assert them. This module is the
// pure computation shared by that runner: given restored config + input
// arrays it samples, diagnoses and emits the metric set that
// InferenceForgePage.record() originally published. No UI, no stores.
// ==========================================================================

import { buildModel } from './model';
import { runHmc } from './hmc';
import { runNuts } from './nuts';
import { constrainChains, summarizeChains } from './diag';
import { loo, waic } from './compare';
import { buildTemplate, templateLogLik, type TemplateArrays, type TemplateKind } from './templates';
import type { InferenceConfig } from './types';

const MAX_CRITERION_DRAWS = 400;

export interface ReproduceInferenceArgs {
  config: InferenceConfig;
  template: TemplateKind;
  arrays: TemplateArrays;
}

export interface ReproduceInferenceMetrics {
  [key: string]: number;
  rHatMax: number;
  essBulkMin: number;
  divergences: number;
  acceptRate: number;
}

/**
 * Rerun one inference from restored inputs and compute the same diagnostic
 * metrics the interactive run recorded. Same seed + config + data yields the
 * same numbers (samplers derive per-chain RNG deterministically), so the
 * repro lock can assert them within tolerance.
 */
export async function reproduceInference(
  args: ReproduceInferenceArgs,
): Promise<ReproduceInferenceMetrics> {
  const { config, template } = args;
  const arrays = args.arrays;
  const built = buildTemplate(template, arrays);
  const model = buildModel(built.spec, built.data);
  const sampler = config.algorithm === 'hmc' ? runHmc : runNuts;
  const samplerRun = await sampler(model, config);
  const constrained = constrainChains(samplerRun.chains, model);
  const { samples: draws, diagnostics } = summarizeChains(constrained, model.paramNames);

  const rHatMax = Math.max(...model.paramNames.map((p) => diagnostics.rHat[p] ?? 1));
  const essBulkMin = Math.min(...model.paramNames.map((p) => diagnostics.essBulk[p] ?? 0));
  const divergences = samplerRun.chains.reduce((s, c) => s + c.divergences, 0);
  const acceptRate = samplerRun.chains.reduce((s, c) => s + c.acceptRate, 0) / samplerRun.chains.length;

  const metrics: ReproduceInferenceMetrics = { rHatMax, essBulkMin, divergences, acceptRate };

  if (built.spec.likelihood) {
    const firstParam = model.paramNames[0]!;
    const n = draws[firstParam]!.length;
    const stride = Math.max(1, Math.floor(n / MAX_CRITERION_DRAWS));
    const names = model.paramNames;
    const theta: Record<string, number> = {};
    const logLik: Float64Array[] = [];
    for (let s = 0; s < n; s += stride) {
      for (const p of names) theta[p] = draws[p]![s]!;
      logLik.push(
        Float64Array.from(arrays.y, (_, i) => templateLogLik(template, theta, arrays, i)),
      );
    }
    const w = waic(logLik);
    const l = loo(logLik);
    metrics.elpdWaic = w.elpd;
    metrics.elpdLoo = l.elpd;
  }
  return metrics;
}
