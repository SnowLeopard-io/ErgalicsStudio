// ==========================================================================
// Ergalics Studio — background task registry
//
// A small, UI-facing list of long operations that are not owned by one of the
// domain stores (figure/report exports, paper packages). Domain work that
// already exposes progress (plugin computes, FEA solves, chunked ingestion)
// is read directly by <TaskCenter>, so it never needs to be duplicated here.
// ==========================================================================

import { create } from 'zustand';
import { useCallback } from 'react';

export type TaskStatus = 'running' | 'done' | 'error';

export interface BackgroundTask {
  id: string;
  /** Already-localized label shown in the task list. */
  label: string;
  /** Optional secondary line (error message, file name, …). */
  detail?: string;
  /** 0..1 when known; omitted for indeterminate work. */
  progress?: number;
  status: TaskStatus;
  startedAt: number;
  endedAt?: number;
  cancel?: () => void;
  retry?: () => void;
}

interface TaskStore {
  tasks: BackgroundTask[];
  addTask: (input: Omit<BackgroundTask, 'id' | 'status' | 'startedAt'>) => string;
  finishTask: (id: string, status: Extract<TaskStatus, 'done' | 'error'>, detail?: string) => void;
  removeTask: (id: string) => void;
  clearFinished: () => void;
}

let nextId = 0;

export const useTaskStore = create<TaskStore>((set) => ({
  tasks: [],

  addTask: (input) => {
    const id = `task-${++nextId}`;
    set((s) => ({
      tasks: [
        ...s.tasks,
        { ...input, id, status: 'running' as const, startedAt: Date.now() },
      ].slice(-20),
    }));
    return id;
  },

  finishTask: (id, status, detail) => {
    set((s) => ({
      tasks: s.tasks.map((t) =>
        t.id === id
          ? {
              ...t,
              status,
              ...(detail !== undefined ? { detail } : {}),
              endedAt: Date.now(),
              // A completed task cannot be cancelled; retry stays available.
              cancel: undefined,
            }
          : t,
      ),
    }));
  },

  removeTask: (id) => {
    set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }));
  },

  clearFinished: () => {
    set((s) => ({ tasks: s.tasks.filter((t) => t.status === 'running') }));
  },
}));

/**
 * Shared "register + settle" wrapper for registered background tasks. Pages
 * previously each hand-rolled the same addTask/finishTask try-catch; this
 * hook is the single implementation (failure stays listed with retry).
 */
export function useTrackedTask() {
  const addTask = useTaskStore((s) => s.addTask);
  const finishTask = useTaskStore((s) => s.finishTask);
  return useCallback(
    async <T,>(label: string, run: () => Promise<T>, retry?: () => void): Promise<T> => {
      const id = addTask({ label, ...(retry ? { retry } : {}) });
      try {
        const out = await run();
        finishTask(id, 'done');
        return out;
      } catch (err) {
        finishTask(id, 'error', err instanceof Error ? err.message : String(err));
        throw err;
      }
    },
    [addTask, finishTask],
  );
}
