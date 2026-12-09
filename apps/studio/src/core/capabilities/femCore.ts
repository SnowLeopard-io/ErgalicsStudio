// ==========================================================================
// FEM suite core (v2.8 R2.1)
//
// The Solve page used to be the only caller of the engineering solver. This
// module exposes the same computation as a callable core returning a
// ResultRecord, so code cells and the panel share one invoke path.
// ==========================================================================

import { runEngineeringBuild, type EngineeringBuild } from '@/core/engineering/build';
import { ensureCase } from '@/core/engineering/cases';
import { publishFemResult } from '@/core/result/femRecord';
import type { ResultRecord } from '@/core/result/types';
import type { EngineeringStep, EngineeringStudy } from '@/core/engineering/types';
import { useEngineeringStore } from '@/stores/engineeringStore';

export interface FemSolveParams {
  /** Study to solve; defaults to the active workbench study. */
  study?: EngineeringStudy;
  /** Step id; defaults to the active step or the first step. */
  stepId?: string;
  /** Parent computation (mesh import, pre-stress solve…). */
  parentResultId?: string;
  /** Optional cooperative cancellation, forwarded to CG iterations. */
  signal?: AbortSignal;
  onProgress?: (iteration: number, relativeResidual: number) => void;
}

export interface FemSolveOutcome {
  record: ResultRecord;
  result: EngineeringBuild['result'];
  stats: EngineeringBuild['stats'];
  cached: boolean;
}

/** Resolve the step exactly as the Solve page does. */
export function resolveFemStep(
  study: EngineeringStudy,
  activeStepId?: string,
): EngineeringStep {
  const steps = ensureCase(study.cases)[0]!.steps;
  return steps.find((step) => step.id === (activeStepId ?? steps[0]!.id)) ?? steps[0]!;
}

/**
 * Run one FEM solve and return its immutable result record. The record is
 * published before the promise resolves, so callers can immediately pass
 * `record.resultId` into another capability or a typed handoff.
 */
export async function femSolve(params: FemSolveParams = {}): Promise<FemSolveOutcome> {
  const study = params.study ?? useEngineeringStore.getState().study;
  if (!study) throw new Error('no engineering study is open; import a study first');
  const stepId = params.stepId ?? useEngineeringStore.getState().activeStepId;
  const step = resolveFemStep(study, stepId ?? undefined);
  const built = await runEngineeringBuild(study, {
    step,
    ...(params.signal ? { shouldCancel: () => params.signal!.aborted } : {}),
    ...(params.onProgress ? { onProgress: params.onProgress } : {}),
  });
  const record = publishFemResult(built.result, study, step, {
    ...(params.parentResultId ? { parentResultId: params.parentResultId } : {}),
  });
  return { record, result: built.result, stats: built.stats, cached: built.cached };
}
