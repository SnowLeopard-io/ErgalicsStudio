import { describe, expect, it, vi } from 'vitest';
import { MemoryVfs } from '@/core/vfs';
import {
  loadPlan,
  parseRange,
  planFromPrompt,
  PlanRunner,
  savePlan,
  validatePlan,
} from '@/core/ai/plan';

const PROMPT = '扫材料模量 50–210 GPa 对悬臂梁一阶频率的影响';

describe('scientific workflow plans', () => {
  it('builds a five-step DAG for sweep intents', () => {
    const plan = planFromPrompt(PROMPT);
    expect(plan.status).toBe('draft');
    expect(plan.steps).toHaveLength(5);
    expect(plan.steps.map((s) => s.kind)).toEqual(['tool', 'tool', 'sweep', 'convergence', 'report']);
    expect(parseRange(PROMPT)).toEqual({ start: 50, end: 210, unit: 'GPa' });
    expect(validatePlan(plan)).toEqual([]);
  });

  it('requires confirmation, then delegates each step to its pipeline', async () => {
    const plan = planFromPrompt(PROMPT);
    const invokeTool = vi.fn(async () => ({ ok: true }));
    const runSweep = vi.fn(async () => ({ resultId: 'sweep-1' }));
    const convergence = vi.fn(async () => ({ converged: true }));
    const report = vi.fn(async () => ({ html: '<html/>' }));
    const runner = new PlanRunner(plan, { invokeTool, runSweep, convergence, report });

    await expect(runner.run()).rejects.toThrow(/confirm/);
    runner.confirm();
    await runner.run();

    expect(plan.status).toBe('complete');
    expect(invokeTool).toHaveBeenCalledTimes(2);
    expect(runSweep).toHaveBeenCalledOnce();
    expect(convergence).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledOnce();
    expect(plan.steps.every((s) => s.resultFingerprint)).toBe(true);
  });

  it('pauses between steps, accepts manual takeover and resumes', async () => {
    const plan = planFromPrompt('analyze beam frequency');
    plan.steps = plan.steps.slice(0, 1);
    let release!: (value: unknown) => void;
    const pending = new Promise<unknown>((resolve) => { release = resolve; });
    const invokeTool = vi.fn(() => pending);
    const runner = new PlanRunner(plan, { invokeTool });
    runner.confirm();

    const events: string[] = [];
    runner.subscribe((event) => events.push(event.type));
    const running = runner.run();
    runner.pause();
    runner.takeover(plan.steps[0]!.id, { manual: true });
    release({ late: true });
    runner.resume();
    await running;

    expect(plan.steps[0]!.status).toBe('manual');
    expect(events).toContain('step-result');
    expect(invokeTool).toHaveBeenCalledTimes(1);
  });

  it('reports retries and stops after the retry budget without silent degradation', async () => {
    const plan = planFromPrompt('analyze beam frequency');
    plan.steps = plan.steps.slice(0, 1);
    plan.steps[0]!.maxRetries = 1;
    const invokeTool = vi.fn(async () => { throw new Error('schema mismatch'); });
    const errors: string[] = [];
    const runner = new PlanRunner(plan, { invokeTool });
    runner.subscribe((event) => {
      if (event.type === 'step-error') errors.push(event.reason);
    });
    runner.confirm();
    await runner.run();

    expect(invokeTool).toHaveBeenCalledTimes(2);
    expect(errors).toEqual(['schema mismatch', 'schema mismatch']);
    expect(plan.steps[0]!.status).toBe('failed');
    expect(plan.steps[0]!.error).toContain('schema mismatch');
    expect(plan.status).toBe('failed');
  });

  it('persists a plan into the workspace for cross-session continuation', async () => {
    const vfs = new MemoryVfs();
    const plan = planFromPrompt(PROMPT);
    await savePlan(plan, 'p1', vfs);
    const loaded = await loadPlan('p1', vfs);

    expect(loaded?.id).toBe(plan.id);
    expect(loaded?.steps.map((s) => s.kind)).toEqual(plan.steps.map((s) => s.kind));
  });

  it('records pause in the plan state and resumes without a second confirm', async () => {
    const plan = planFromPrompt('analyze beam frequency');
    plan.steps = plan.steps.slice(0, 2);
    const runner = new PlanRunner(plan, { invokeTool: async () => ({ ok: true }) });
    runner.confirm();

    const running = runner.run();
    runner.pause();
    expect(plan.status).toBe('paused');
    runner.resume();
    expect(plan.status).toBe('running');
    await running;

    expect(plan.status).toBe('complete');
    expect(plan.steps.every((s) => s.status === 'done')).toBe(true);
  });

  it('retries only failed steps and never starts two concurrent loops', async () => {
    const plan = planFromPrompt('analyze beam frequency');
    plan.steps = plan.steps.slice(0, 2);
    plan.steps[0]!.maxRetries = 0;
    let calls = 0;
    const invokeTool = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error('boom');
      return { ok: true };
    });
    const runner = new PlanRunner(plan, { invokeTool });

    runner.confirm();
    await Promise.all([runner.run(), runner.run()]);
    expect(invokeTool).toHaveBeenCalledTimes(2);
    expect(plan.status).toBe('failed');

    runner.confirm();
    await runner.run();
    expect(invokeTool).toHaveBeenCalledTimes(3);
    expect(plan.status).toBe('complete');
    expect(plan.steps.map((s) => s.status)).toEqual(['done', 'done']);
  });

  it('reopens a failed plan for continuation after manual takeover', () => {
    const plan = planFromPrompt('analyze beam frequency');
    plan.steps = plan.steps.slice(0, 1);
    plan.status = 'failed';
    plan.steps[0]!.status = 'failed';
    const runner = new PlanRunner(plan, { invokeTool: () => ({}) });

    runner.takeover(plan.steps[0]!.id, { manual: true });
    expect(plan.steps[0]!.status).toBe('manual');
    expect(plan.status).toBe('running');
    expect(plan.steps[0]!.resultFingerprint).toMatch(/^[0-9a-f]{64}$/);
  });
});
