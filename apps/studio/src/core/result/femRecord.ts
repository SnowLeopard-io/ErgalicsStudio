// ==========================================================================
// FEM solve → ResultRecord projection (v2.8 R2.2)
//
// Both the Solve page and `studio.invoke('fem.solve', …)` publish through
// this one function. The record is the computation fact; the engineering
// store's `result` field is only the live field data used for plotting.
// ==========================================================================

import { engineeringFingerprint } from '@/core/engineering/study';
import { SOLVER_VERSION } from '@/core/engineering/solve';
import type {
  EngineeringSolveResult,
  EngineeringStep,
  EngineeringStudy,
} from '@/core/engineering/types';
import type { ResultMetric, ResultRecord } from './types';
import { useResultStore } from '@/stores/resultStore';

export const FEM_CAPABILITY_ID = 'engineering.fem';

export interface PublishFemResultOptions {
  /** Result of the parent computation (mesh import, coupled pre-solve…). */
  parentResultId?: string;
  /** Override the run's seed when the step is stochastic. */
  seed?: number;
}

/** Project one engineering solve onto an immutable, fingerprinted record. */
export function publishFemResult(
  built: EngineeringSolveResult,
  study: EngineeringStudy,
  step: EngineeringStep,
  options: PublishFemResultOptions = {},
): ResultRecord {
  const metrics: ResultMetric[] = Object.entries(built.metrics)
    .filter(([, value]) => typeof value === 'number' && Number.isFinite(value))
    .map(([key, value]) => ({
      key,
      label: key.replace(/([a-z])([A-Z])/g, '$1 $2'),
      value: value as number,
      severity: /error|residual/i.test(key) ? 'info' : 'ok',
    }));
  metrics.push(
    {
      key: 'iterations',
      label: 'Iterations',
      value: built.iterations,
      severity: 'info',
    },
    {
      key: 'relativeResidual',
      label: 'Relative residual',
      value: built.residual,
      severity: 'info',
    },
  );

  const fingerprint = engineeringFingerprint(study, {
    solverName: built.solver?.name,
    solverVersion: built.solver?.version,
  });
  return useResultStore.getState().publishResult({
    pluginId: FEM_CAPABILITY_ID,
    pluginVersion: built.solver?.version ?? SOLVER_VERSION,
    dataHash: `${fingerprint.meshHash}:${fingerprint.caseHash}`,
    params: {
      study: study.name,
      stepId: step.id,
      stepKind: step.kind,
      solver: built.solver?.name ?? 'ergalics-fem',
    },
    metrics,
    parentResultId: options.parentResultId,
    seed: options.seed,
  });
}
