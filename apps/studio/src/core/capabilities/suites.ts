// ==========================================================================
// Suite invoke facets (v2.8 R2.1)
//
// Suites publish callable capabilities into the shared table. Handlers are
// lazily imported so opening the workbench never pulls the FEM solver into
// the initial bundle.
// ==========================================================================

import { capabilityRegistry } from './registry';

let registered = false;

export function ensureSuiteCapabilities(): void {
  if (registered) return;
  registered = true;

  capabilityRegistry.register({
    id: 'fem.solve',
    name: 'FEM Solve',
    titleKey: 'tool.fea-solver.title',
    descriptionKey: 'tool.fea-solver.desc',
    source: 'suite',
    icon: 'solver',
    handoff: { accepts: ['mesh', 'result'], emits: ['result', 'csv', 'field'] },
    invoke: {
      description: 'Solve the active engineering study and publish a ResultRecord.',
      params: {
        type: 'object',
        properties: {
          stepId: { type: 'string', description: 'Solve step id (defaults to the active step)' },
          parentResultId: { type: 'string', description: 'Parent computation record id' },
        },
      },
      returns: {
        type: 'object',
        properties: {
          value: { type: 'object' },
          resultId: { type: 'string' },
          warnings: { type: 'array' },
        },
      },
      effect: 'read',
      timeout: 120_000,
      call: async (args) => {
        const { femSolve } = await import('./femCore');
        const outcome = await femSolve({
          ...(typeof args.stepId === 'string' ? { stepId: args.stepId } : {}),
          ...(typeof args.parentResultId === 'string' ? { parentResultId: args.parentResultId } : {}),
          ...(args.signal instanceof AbortSignal ? { signal: args.signal } : {}),
        });
        return {
          value: outcome.result.metrics,
          resultId: outcome.record.resultId,
          warnings: outcome.cached ? ['solve served from the content-addressed cache'] : [],
        };
      },
    },
  });
}
