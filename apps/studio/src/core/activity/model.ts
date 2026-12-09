// ==========================================================================
// Unified activity model (v2.8 R5)
//
// One capability call is one activity: queued → running(progress) →
// done|failed|cancelled. Every surface (cell result, notification, lineage,
// inbox) reads the same record, so states never disagree.
// ==========================================================================

export type ActivityStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface Activity {
  id: string;
  capabilityId: string;
  source: 'code' | 'panel';
  status: ActivityStatus;
  label: string;
  params: Record<string, unknown>;
  progress?: { iteration?: number; fraction?: number; detail?: string };
  resultId?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export function createActivity(input: {
  capabilityId: string;
  source: Activity['source'];
  params?: Record<string, unknown>;
  label?: string;
}): Activity {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    capabilityId: input.capabilityId,
    source: input.source,
    status: 'queued',
    label: input.label ?? input.capabilityId,
    params: input.params ?? {},
    createdAt: now,
    updatedAt: now,
  };
}
