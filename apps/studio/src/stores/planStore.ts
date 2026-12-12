// ==========================================================================
// Agent plan store — preview / confirm / control / persist (v2.6 R1)
// ==========================================================================

import { create } from 'zustand';
import {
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

function persist(plan: AgentPlan | null): void {
  const projectId = useProjectStore.getState().project?.id;
  if (plan && projectId) void savePlan(plan, projectId).catch(() => undefined);
}

export const usePlanStore = create<PlanStore>((set) => ({
  plan: null,
  events: [],

  preview: (prompt) => {
    const plan = planFromPrompt(prompt);
    const nextRunner = new PlanRunner(plan, createPlanExecutors());
    nextRunner.subscribe((event: PlanEvent) => {
      const text = event.type === 'step-error'
        ? `${event.stepId}: ${event.reason}${event.retrying ? ' (retrying)' : ''}`
        : `${event.type} ${'stepId' in event ? event.stepId : ('status' in event ? event.status : '')}`;
      set((s) => ({ events: [...s.events.slice(-40), text] }));
    });
    runner = nextRunner;
    set({ plan, events: [] });
    persist(plan);
  },

  confirm: async () => {
    if (!runner) return;
    runner.confirm();
    set({ plan: runner.plan });
    persist(runner.plan);
    await runner.run();
    set({ plan: runner.plan });
    persist(runner.plan);
  },

  pause: () => { runner?.pause(); },
  resume: () => { runner?.resume(); },
  abort: () => {
    runner?.abort();
    if (runner) set({ plan: runner.plan });
    persist(runner?.plan ?? null);
  },

  takeover: (stepId, result) => {
    runner?.takeover(stepId, result);
    if (runner) {
      set({ plan: runner.plan });
      persist(runner.plan);
    }
  },

  updateStep: (stepId, patch) => {
    runner?.updateStep(stepId, patch);
    if (runner) {
      set({ plan: runner.plan });
      persist(runner.plan);
    }
  },

  clear: () => {
    runner = null;
    set({ plan: null, events: [] });
  },
}));
