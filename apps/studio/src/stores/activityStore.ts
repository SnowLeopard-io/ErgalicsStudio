import { create } from 'zustand';
import { createActivity, type Activity, type ActivityStatus } from '@/core/activity/model';

const MAX_ACTIVITIES = 200;

interface ActivityStore {
  activities: Activity[];
  start: (input: Parameters<typeof createActivity>[0]) => string;
  update: (id: string, patch: Partial<Activity> & { status?: ActivityStatus }) => void;
  finish: (id: string, resultId?: string) => void;
  fail: (id: string, error: string) => void;
  cancel: (id: string) => void;
  clear: () => void;
}

export const useActivityStore = create<ActivityStore>((set) => ({
  activities: [],
  start: (input) => {
    const activity = { ...createActivity(input), status: 'running' as const };
    set((s) => ({ activities: [activity, ...s.activities].slice(0, MAX_ACTIVITIES) }));
    return activity.id;
  },
  update: (id, patch) => set((s) => ({
    activities: s.activities.map((a) => a.id === id
      ? { ...a, ...patch, updatedAt: new Date().toISOString() }
      : a),
  })),
  finish: (id, resultId) => set((s) => ({
    activities: s.activities.map((a) => a.id === id
      ? { ...a, status: 'done' as const, ...(resultId ? { resultId } : {}), updatedAt: new Date().toISOString() }
      : a),
  })),
  fail: (id, error) => set((s) => ({
    activities: s.activities.map((a) => a.id === id
      ? { ...a, status: 'failed' as const, error, updatedAt: new Date().toISOString() }
      : a),
  })),
  cancel: (id) => set((s) => ({
    activities: s.activities.map((a) => a.id === id
      ? { ...a, status: 'cancelled' as const, updatedAt: new Date().toISOString() }
      : a),
  })),
  clear: () => set({ activities: [] }),
}));
