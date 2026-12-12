import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useProjectStore } from '@/stores/projectStore';
import { useNotebookStore } from '@/stores/notebookStore';
import { createEmptyProject, type Project } from '@/types/project';
import { createCell } from '@/core/notebook/notebook';
import { getProject, saveRun } from '@/core/storage';
import { on, NOTEBOOK_EXECUTED } from '@ergalics/plugin-sdk';
import {
  makeStreamMessage,
  registerKernelAdapter,
  type KernelAdapter,
  type KernelExecution,
  type KernelListener,
} from '@/core/kernels';

const mock = vi.hoisted(() => ({
  results: [] as Array<Promise<KernelExecution>>,
  disposed: 0,
}));

vi.mock('@/stores/pluginStore', () => ({ usePluginStore: { getState: () => ({ restoreState: vi.fn() }) } }));
vi.mock('@/stores/settingsStore', () => ({ useSettingsStore: { getState: () => ({ autoSaveInterval: 0 }) } }));
vi.mock('@/core/storage', () => ({
  getProject: vi.fn(), listProjects: vi.fn(async () => []), saveRun: vi.fn(async () => {}),
  listRuns: vi.fn(async () => []), deleteRun: vi.fn(), deleteRunsByProject: vi.fn(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function execution(stdout = ''): KernelExecution {
  return {
    requestId: 'req-1',
    ok: true,
    executionCount: 1,
    messages: stdout ? [makeStreamMessage('stdout', stdout)] : [],
    values: [],
    stdout,
    stderr: '',
    durationMs: 1,
    engine: 'python',
  };
}

function pythonAdapter(id: KernelAdapter['id'] = 'python'): KernelAdapter {
  const listeners = new Set<KernelListener>();
  return {
    id,
    name: 'Python test adapter',
    capabilities: { streaming: true, interrupt: true, tools: false, plots: false, tables: true },
    status: () => 'idle',
    version: () => 'test',
    start: async () => undefined,
    restart: async () => undefined,
    dispose: async () => { mock.disposed += 1; },
    interrupt: async () => undefined,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    execute: async () => mock.results.shift() ?? execution(),
  };
}

async function open(project: Project) {
  vi.mocked(getProject).mockResolvedValueOnce(project);
  await useProjectStore.getState().openProject(project.id);
}

function notebook(name: string) {
  const project = createEmptyProject(name);
  const cell = createCell('code', 'answer = 42');
  project.state.notebook = { cells: [cell] };
  return { project, cell };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mock.results.length = 0;
  mock.disposed = 0;
  registerKernelAdapter('python', pythonAdapter);
  useProjectStore.setState({ project: null, status: 'ready', dirty: false });
  useNotebookStore.getState().disposeRuntime();
});

afterEach(() => {
  useNotebookStore.getState().disposeRuntime();
  vi.clearAllTimers();
  vi.useRealTimers();
});

it('updates outputs and records runs in an unchanged project', async () => {
  const { project, cell } = notebook('A');
  await open(project);
  await useNotebookStore.getState().runCell(cell.id);

  expect(useProjectStore.getState().project?.state.notebook?.cells[0]?.ok).toBe(true);
  expect(vi.mocked(saveRun).mock.lastCall?.[0].projectId).toBe(project.id);
});

it.each([false, true])('discards late notebook results/errors after a project switch (error=%s)', async (error) => {
  const { project: a, cell } = notebook('A');
  const b = createEmptyProject('B');
  b.state.notebook = structuredClone(a.state.notebook);
  await open(a);
  const computation = deferred<KernelExecution>();
  mock.results.push(computation.promise);
  const event = vi.fn();
  const sub = on(NOTEBOOK_EXECUTED, event);

  try {
    const running = useNotebookStore.getState().runCell(cell.id);
    await open(b);
    expect(mock.disposed).toBeGreaterThan(0);
    expect(useNotebookStore.getState().runningCellId).toBeNull();
    if (error) computation.reject(new Error('disposed'));
    else computation.resolve(execution());
    await running;
    expect(useProjectStore.getState().project?.state.notebook?.cells[0]?.ok).toBeUndefined();
    expect(saveRun).not.toHaveBeenCalled();
    expect(event).not.toHaveBeenCalled();
  } finally { sub.unsubscribe(); }
});

it('invalidates a run when closing and reopening the same project id', async () => {
  const { project, cell } = notebook('A');
  await open(project);
  const computation = deferred<KernelExecution>();
  mock.results.push(computation.promise);
  const running = useNotebookStore.getState().runCell(cell.id);
  await open(project);
  computation.resolve(execution());
  await running;

  expect(useProjectStore.getState().project?.state.notebook?.cells[0]?.ok).toBeUndefined();
  expect(saveRun).not.toHaveBeenCalled();
});

it('ignores results from a disposed adapter while a new run is active', async () => {
  const { project, cell } = notebook('A');
  await open(project);
  const old = deferred<KernelExecution>();
  const latest = deferred<KernelExecution>();
  mock.results.push(old.promise, latest.promise);

  const first = useNotebookStore.getState().runCell(cell.id);
  useNotebookStore.getState().disposeRuntime();
  const second = useNotebookStore.getState().runCell(cell.id);
  old.resolve(execution('stale'));
  await first;
  expect(useNotebookStore.getState().runningCellId).toBe(cell.id);
  latest.resolve(execution('current'));
  await second;

  expect(useProjectStore.getState().project?.state.notebook?.cells[0]?.outputs).toEqual([
    { kind: 'stdout', text: 'current' },
  ]);
  expect(saveRun).toHaveBeenCalledOnce();
});

it('does not attach results to source edited during execution', async () => {
  const { project, cell } = notebook('A');
  await open(project);
  const computation = deferred<KernelExecution>();
  mock.results.push(computation.promise);
  const running = useNotebookStore.getState().runCell(cell.id);
  useNotebookStore.getState().updateCell(cell.id, { source: 'answer = 7' });
  computation.resolve(execution());
  await running;

  const updated = useProjectStore.getState().project?.state.notebook?.cells[0];
  expect(updated?.source).toBe('answer = 7');
  expect(updated?.ok).toBeUndefined();
  expect(vi.mocked(saveRun).mock.lastCall?.[0].projectId).toBe(project.id);
});

it('runs R cells through the selected adapter', async () => {
  const project = createEmptyProject('R');
  const cell = createCell('code', 'mean(c(1, 2))', 'r');
  project.state.notebook = { cells: [cell] };
  registerKernelAdapter('r', () => pythonAdapter('r'));
  await open(project);
  await useNotebookStore.getState().runCell(cell.id);

  expect(useProjectStore.getState().project?.state.notebook?.cells[0]?.ok).toBe(true);
});
