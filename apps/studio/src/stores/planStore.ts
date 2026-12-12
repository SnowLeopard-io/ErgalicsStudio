// ==========================================================================
// Agent plan store — preview / confirm / control / persist (v2.6 R1)
// ==========================================================================

import { create } from 'zustand';
import {
  loadPlan,
  planFromPrompt,
  PlanRunner,
  savePlan,
  type AgentPlan,
  type AgentPlanStep,
  type PlanEvent,
} from '@/core/ai/plan';
import { createPlanExecutors } from '@/core/ai/planRuntime';
import { useProjectStore } from './projectStore';

interface PlanStore {
  plan: AgentPlan | null;
  events: string[];
  /** Restore the workspace plan when a project is opened (R1.3). */
  hydrate: (projectId: string) => Promise<void>;
  preview: (prompt: string) => void;
  confirm: () => Promise<void>;
  pause: () => void;
  resume: () => void;
  abort: () => void;
  takeover: (stepId: string, result: unknown) => void;
  updateStep: (stepId: string, patch: Partial<Pick<AgentPlanStep, 'title' | 'params' | 'tool' | 'maxRetries'>>) => void;
  clear: () => void;
}

let runner: PlanRunner | null = null;
let hydratedFor: string | null = null;

function persist(plan: AgentPlan | null): void {
  const projectId = useProjectStore.getState().project?.id;
  if (plan && projectId) void savePlan(plan, projectId).catch(() => undefined);
}

export const usePlanStore = create<PlanStore>((set) => {
  const sync = (active: PlanRunner): void => {
    set({ plan: active.plan });
    persist(active.plan);
  };

  const attach = (plan: AgentPlan): void => {
    const nextRunner = new PlanRunner(plan, createPlanExecutors());
    nextRunner.subscribe((event: PlanEvent) => {
      const text = event.type === 'step-error'
        ? `${event.stepId}: ${event.reason}${event.retrying ? ' (retrying)' : ''}`
        : `${event.type} ${'stepId' in event ? event.stepId : ('status' in event ? event.status : '')}`;
      set((s) => ({ events: [...s.events.slice(-40), text] }));
    });
    runner = nextRunner;
    sync(nextRunner);
  };

  const runActive = async (): Promise<void> => {
    const active = runner;
    if (!active) return;
    try {
      await active.run();
    } finally {
      sync(active);
    }
  };

  return {
    plan: null,
    events: [],

    hydrate: async (projectId) => {
      if (hydratedFor === projectId) return;
      hydratedFor = projectId;
      // Never clobber a plan created in this session.
      if (runner?.plan) return;
      const stored = await loadPlan(projectId);
      if (!stored) return;
      // In-flight calls from a previous session are gone. Surface the plan as
      // paused so the user explicitly resumes instead of silently skipping
      // steps whose tool results no longer exist.
      if (stored.status === 'running') stored.status = 'paused';
      attach(stored);
      set({ events: [] });
    },

    preview: (prompt) => {
      const plan = planFromPrompt(prompt);
      attach(plan);
      set({ events: [] });
    },

    confirm: async () => {
      if (!runner) return;
      runner.confirm();
      sync(runner);
      await runActive();
    },

    pause: () => {
      if (!runner) return;
      runner.pause();
      sync(runner);
    },

    resume: () => {
      if (!runner) return;
      runner.resume();
      sync(runner);
      void runActive().catch(() => undefined);
    },

    abort: () => {
      if (!runner) return;
      runner.abort();
      sync(runner);
    },

    takeover: (stepId, result) => {
      const recoverFromFailure = runner?.plan.status === 'failed';
      if (!runner) return;
      runner.takeover(stepId, result);
      sync(runner);
      // "Human executes, Agent continues" — resume the remaining DAG when the
      // takeover rescued a failed plan. run() is idempotent while already live.
      if (recoverFromFailure) void runActive().catch(() => undefined);
    },

    updateStep: (stepId, patch) => {
      if (!runner) return;
      runner.updateStep(stepId, patch);
      sync(runner);
    },

    clear: () => {
      runner = null;
      hydratedFor = useProjectStore.getState().project?.id ?? null;
      set({ plan: null, events: [] });
    },
  };
});
