// ==========================================================================
// Ergalics Studio — explicit scientific workflow plans (v2.6 R1.1/R1.3)
//
// A plan is a small DAG of typed steps, previewed before execution and driven
// by an injected executor table. Sweep / convergence / report steps delegate
// to the existing pipelines instead of re-implementing their loops here.
// ==========================================================================

import { getVfs, type Vfs } from '@/core/vfs';
import { sha256Text } from '@/core/result/hash';

export type PlanStepKind = 'tool' | 'sweep' | 'convergence' | 'report';
export type PlanStepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped' | 'manual';
export type PlanStatus = 'draft' | 'running' | 'paused' | 'complete' | 'failed' | 'aborted';

export interface AgentPlanStep {
  id: string;
  title: string;
  kind: PlanStepKind;
  /** Tool name for `tool` steps; pipeline id for typed pipeline steps. */
  tool?: string;
  params: Record<string, unknown>;
  expectedOutput: string;
  dependsOn: string[];
  status: PlanStepStatus;
  attempts: number;
  maxRetries: number;
  result?: unknown;
  error?: string;
  resultFingerprint?: string;
}

export interface AgentPlan {
  id: string;
  prompt: string;
  createdAt: string;
  status: PlanStatus;
  steps: AgentPlanStep[];
  budget: {
    maxToolCalls: number;
    maxDurationMs: number;
  };
  usedToolCalls: number;
  /** Results of earlier steps, keyed by step kind, for typed handoff. */
  context?: Record<string, unknown>;
  startedAt?: string;
  finishedAt?: string;
}

export const PLAN_BUDGET = Object.freeze({
  maxToolCalls: 20,
  maxDurationMs: 10 * 60 * 1000,
});

let sequence = 0;
function stepId(index: number): string {
  sequence += 1;
  return `step-${index + 1}-${sequence.toString(36)}`;
}

function step(
  index: number,
  title: string,
  kind: PlanStepKind,
  params: Record<string, unknown>,
  expectedOutput: string,
  dependsOn: string[] = [],
  tool?: string,
): AgentPlanStep {
  return {
    id: stepId(index),
    title,
    kind,
    ...(tool ? { tool } : {}),
    params,
    expectedOutput,
    dependsOn,
    status: 'pending',
    attempts: 0,
    maxRetries: kind === 'sweep' ? 0 : 1,
  };
}

/** Extract a numeric range such as "50–210 GPa" from a research prompt. */
export function parseRange(prompt: string): { start: number; end: number; unit?: string } | null {
  const match = /(\d+(?:\.\d+)?)\s*(?:-|–|—|~|至|到)\s*(\d+(?:\.\d+)?)\s*(GPa|MPa|Pa|mm|cm|m|K|°C)?/i.exec(prompt);
  if (!match) return null;
  return {
    start: Number(match[1]),
    end: Number(match[2]),
    ...(match[3] ? { unit: match[3] } : {}),
  };
}

export function isSweepIntent(prompt: string): boolean {
  return /(扫|扫描|sweep|参数研究|参数分析|vary|影响)/i.test(prompt);
}

/**
 * Build a reviewable plan from a research intent. Sweep intents produce the
 * canonical five-step pipeline; anything else gets an inspect → compute →
 * report skeleton that the user can edit before confirming.
 */
export function planFromPrompt(prompt: string): AgentPlan {
  const range = parseRange(prompt);
  const steps: AgentPlanStep[] = isSweepIntent(prompt)
    ? [
        step(0, 'Inspect active study and data schema', 'tool', { tool: 'get_plugin_data_schema' }, 'schema summary'),
        step(1, 'Prepare parameter sweep design', 'tool', {
          tool: 'set_plugin_params',
          ...(range ? { range } : {}),
        }, 'validated sweep parameters', [], undefined),
        step(2, 'Run parameter sweep through Sweep Studio', 'sweep', {
          ...(range ? { range } : {}),
          prompt,
        }, 'sweep result with ResultRecord fingerprints'),
        step(3, 'Check mesh / numerical convergence', 'convergence', {
          ...(range ? { range } : {}),
        }, 'convergence verdict with observed order'),
        step(4, 'Publish self-contained verification report', 'report', {
          prompt,
          includeAuditChain: true,
        }, 'HTML report plus audit-chain signature'),
      ]
    : [
        step(0, 'Inspect available capabilities and data', 'tool', { tool: 'list_plugins' }, 'capability inventory'),
        step(1, 'Compute the requested result', 'tool', { tool: 'run_code', prompt }, 'ResultRecord with fingerprint'),
        step(2, 'Publish the verification report', 'report', { prompt, includeAuditChain: true }, 'HTML report'),
      ];

  // `tool` steps carry their tool name in params for easy UI editing; keep the
  // dedicated field in sync so the executor does not have to guess.
  for (const s of steps) {
    if (s.kind === 'tool' && typeof s.params.tool === 'string') s.tool = s.params.tool;
  }

  return {
    id: `plan-${Date.now().toString(36)}-${sequence.toString(36)}`,
    prompt,
    createdAt: new Date().toISOString(),
    status: 'draft',
    steps,
    budget: { ...PLAN_BUDGET },
    usedToolCalls: 0,
    context: {},
  };
}

export function validatePlan(plan: AgentPlan): string[] {
  const issues: string[] = [];
  if (plan.steps.length === 0) issues.push('plan has no steps');
  if (plan.steps.length > 12) issues.push('plan exceeds 12 steps');
  const ids = new Set(plan.steps.map((s) => s.id));
  for (const s of plan.steps) {
    if (s.kind === 'tool' && !s.tool) issues.push(`${s.id}: tool step has no tool`);
    for (const dep of s.dependsOn) {
      if (!ids.has(dep)) issues.push(`${s.id}: unknown dependency ${dep}`);
    }
  }
  if (plan.budget.maxToolCalls > 100) issues.push('tool-call budget is too high');
  return issues;
}

export interface PlanExecutors {
  invokeTool: (name: string, args: Record<string, unknown>) => Promise<unknown> | unknown;
  runSweep?: (params: Record<string, unknown>) => Promise<unknown> | unknown;
  convergence?: (params: Record<string, unknown>) => Promise<unknown> | unknown;
  report?: (params: Record<string, unknown>) => Promise<unknown> | unknown;
}

export type PlanEvent =
  | { type: 'plan-status'; status: PlanStatus }
  | { type: 'step-status'; stepId: string; status: PlanStepStatus; attempts: number }
  | { type: 'step-error'; stepId: string; reason: string; retrying: boolean }
  | { type: 'step-result'; stepId: string; result: unknown };

/** Deterministic step fingerprint, shared with the audit chain's hash format. */
export function fingerprintResult(result: unknown): string {
  try {
    return sha256Text(JSON.stringify(result));
  } catch {
    return 'unserializable';
  }
}

/** Execute a plan with explicit pause/abort/manual-takeover control. */
export class PlanRunner {
  private paused: boolean;
  private aborted = false;
  private listeners = new Set<(event: PlanEvent) => void>();

  constructor(
    public plan: AgentPlan,
    private readonly executors: PlanExecutors,
  ) {
    // A rehydrated plan arrives already paused; honour that state so Resume
    // can restart the loop without an intermediate Confirm.
    this.paused = plan.status === 'paused';
  }

  subscribe(listener: (event: PlanEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: PlanEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private setStatus(status: PlanStatus): void {
    this.plan.status = status;
    if (status === 'running' && !this.plan.startedAt) this.plan.startedAt = new Date().toISOString();
    if (status === 'complete' || status === 'failed' || status === 'aborted') {
      this.plan.finishedAt = new Date().toISOString();
    }
    this.emit({ type: 'plan-status', status });
  }

  confirm(): void {
    if (this.plan.status !== 'draft' && this.plan.status !== 'failed') return;
    const issues = validatePlan(this.plan);
    if (issues.length > 0) throw new Error(issues.join('; '));
    // A retry re-queues only failed steps; completed and manually taken-over
    // steps keep their results so retrying never repeats paid work.
    if (this.plan.status === 'failed') {
      for (const s of this.plan.steps) {
        if (s.status === 'failed') {
          s.status = 'pending';
          delete s.error;
        }
      }
    }
    this.setStatus('running');
  }

  pause(): void {
    if (this.plan.status === 'running' || this.plan.status === 'paused') {
      this.paused = true;
      this.setStatus('paused');
    }
  }

  resume(): void {
    if (this.paused && (this.plan.status === 'paused' || this.plan.status === 'running')) {
      this.paused = false;
      this.setStatus('running');
    }
  }

  abort(): void {
    this.aborted = true;
    this.paused = false;
    if (this.plan.status === 'running' || this.plan.status === 'paused') this.setStatus('aborted');
  }

  /** Change a not-yet-executed step (title / params / tool / retries). */
  updateStep(stepId: string, patch: Partial<Pick<AgentPlanStep, 'title' | 'params' | 'tool' | 'maxRetries'>>): void {
    const target = this.plan.steps.find((s) => s.id === stepId);
    if (!target || target.status !== 'pending') return;
    Object.assign(target, patch);
    if (target.kind === 'tool' && typeof target.params.tool === 'string') target.tool = target.params.tool;
  }

  /** Human-in-the-loop: fill a step result and let the DAG continue. */
  takeover(stepId: string, result: unknown): void {
    const target = this.plan.steps.find((s) => s.id === stepId);
    if (!target) throw new Error(`unknown step ${stepId}`);
    target.status = 'manual';
    target.result = result;
    target.resultFingerprint = fingerprintResult(result);
    this.plan.context ??= {};
    this.plan.context[target.kind] = result;
    this.emit({ type: 'step-result', stepId, result });
    this.emit({ type: 'step-status', stepId, status: 'manual', attempts: target.attempts });
    if (this.plan.status === 'failed') this.setStatus('running');
  }

  private async runStep(target: AgentPlanStep, signal?: AbortSignal): Promise<void> {
    const dependenciesDone = target.dependsOn.every((id) => {
      const dep = this.plan.steps.find((s) => s.id === id);
      return dep?.status === 'done' || dep?.status === 'manual';
    });
    if (!dependenciesDone) {
      target.status = 'skipped';
      this.emit({ type: 'step-status', stepId: target.id, status: 'skipped', attempts: target.attempts });
      return;
    }

    let lastError = '';
    for (let attempt = 0; attempt <= target.maxRetries; attempt += 1) {
      if (this.aborted || signal?.aborted) return;
      target.attempts += 1;
      target.status = 'running';
      this.emit({ type: 'step-status', stepId: target.id, status: 'running', attempts: target.attempts });
      try {
        const args = { ...(this.plan.context ?? {}), ...target.params, ...(signal ? { signal } : {}) };
        const result = target.kind === 'tool'
          ? await this.executors.invokeTool(target.tool ?? '', args)
          : target.kind === 'sweep'
            ? await this.executors.runSweep?.(args)
            : target.kind === 'convergence'
              ? await this.executors.convergence?.(args)
              : await this.executors.report?.(args);
        // A human may have taken this step over while the tool was in flight.
        // Their result wins; the late tool result must not overwrite it.
        if ((target.status as PlanStepStatus) === 'manual') return;
        this.plan.context ??= {};
        this.plan.context[target.kind] = result;
        target.status = 'done';
        target.result = result;
        delete target.error;
        target.resultFingerprint = fingerprintResult(result);
        this.emit({ type: 'step-result', stepId: target.id, result });
        this.emit({ type: 'step-status', stepId: target.id, status: 'done', attempts: target.attempts });
        return;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        const retrying = attempt < target.maxRetries;
        this.emit({ type: 'step-error', stepId: target.id, reason: lastError, retrying });
      }
    }
    target.status = 'failed';
    target.error = `${target.title}: ${lastError || 'unknown failure'}`;
    this.emit({ type: 'step-status', stepId: target.id, status: 'failed', attempts: target.attempts });
  }

  private activeRun: Promise<AgentPlan> | null = null;

  /** Idempotent: repeated confirm/resume calls never start a second loop. */
  async run(signal?: AbortSignal): Promise<AgentPlan> {
    if (this.activeRun) return this.activeRun;
    if (this.plan.status !== 'running') throw new Error(`plan is ${this.plan.status}, confirm it first`);
    this.activeRun = this.drive(signal).finally(() => { this.activeRun = null; });
    return this.activeRun;
  }

  private async drive(signal?: AbortSignal): Promise<AgentPlan> {
    const deadline = Date.now() + this.plan.budget.maxDurationMs;
    for (const target of this.plan.steps) {
      while (this.paused && !this.aborted && !signal?.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (this.aborted || signal?.aborted || Date.now() > deadline) break;
      if (this.plan.usedToolCalls >= this.plan.budget.maxToolCalls) break;
      if (target.status === 'done' || target.status === 'manual' || target.status === 'skipped') continue;
      this.plan.usedToolCalls += 1;
      await this.runStep(target, signal);
    }
    if (this.aborted || signal?.aborted) this.setStatus('aborted');
    else if (Date.now() > deadline || this.plan.usedToolCalls >= this.plan.budget.maxToolCalls) {
      this.setStatus('failed');
    } else if (this.plan.steps.every((s) => s.status === 'done' || s.status === 'manual' || s.status === 'skipped')) {
      this.setStatus('complete');
    } else {
      this.setStatus('failed');
    }
    return this.plan;
  }
}

// ---- workspace persistence (R1.3) -----------------------------------------

export const AGENT_PLAN_PATH = '.agent-plan.json';

function planRoot(projectId: string): string {
  return `/ergalics-projects/${projectId}`;
}

export async function savePlan(plan: AgentPlan, projectId: string, vfs: Vfs = getVfs()): Promise<void> {
  await vfs.writeFile(planRoot(projectId), AGENT_PLAN_PATH, `${JSON.stringify(plan, null, 2)}\n`);
}

export async function loadPlan(projectId: string, vfs: Vfs = getVfs()): Promise<AgentPlan | null> {
  if (!await vfs.exists(planRoot(projectId), AGENT_PLAN_PATH)) return null;
  try {
    const parsed = JSON.parse(await vfs.readFile(planRoot(projectId), AGENT_PLAN_PATH)) as AgentPlan;
    if (!parsed || !Array.isArray(parsed.steps)) return null;
    return parsed;
  } catch {
    return null;
  }
}
