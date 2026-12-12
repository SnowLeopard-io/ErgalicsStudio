// ==========================================================================
// Notebook store (business layer)
//
// Cells live in `project.state.notebook` (write-through, like figureStore).
// Execution uses a dedicated `createCodeRuntime` instance — lazily created on
// the first cell run and kept alive after the Notebook surface unmounts, so
// coming back to the notebook never re-downloads/re-initialises Pyodide. It
// is still terminated when the project session changes, because interpreter
// globals must not leak across projects. Finished cell runs are recorded in
// the experiment store (source 'notebook') and announced as
// `notebook:executed` on the host bus.
// ==========================================================================

import { create } from 'zustand';
import { NOTEBOOK_EXECUTED, emit } from '@ergalics/plugin-sdk';
import {
  disposeKernelAdapters,
  executeOnKernel,
  getKernelAdapter,
  kernelValueBus,
  recommendKernel,
  type KernelExecution,
  type KernelId,
} from '@/core/kernels';
import type { NotebookCell, NotebookCellOutput } from '@/core/notebook/notebook';
import { createCell } from '@/core/notebook/notebook';
import { getCasService, parseCasCell } from '@/core/cas';
import { useProjectStore, getProjectSession } from '@/stores/projectStore';
import { useExperimentStore } from '@/stores/experimentStore';
import { logger } from '@ergalics/plugin-sdk';

interface NotebookStore {
  runningCellId: string | null;
  /** True while the very first run of a session is still booting the Python
   *  runtime (worker spawn + WASM download) — the cell UI shows a booting
   *  hint instead of a bare "running" so a slow first run doesn't read as a
   *  hang. */
  bootingRuntime: boolean;
  /** Add a cell (markdown/code) after `afterId`, or at the end. */
  addCell: (type: 'md' | 'code' | 'cas', afterId?: string) => void;
  removeCell: (id: string) => void;
  updateCell: (id: string, patch: Partial<Pick<NotebookCell, 'type' | 'source' | 'kernel'>>) => void;
  moveCell: (id: string, dir: -1 | 1) => void;
  /** Execute a code cell; resolves when the cell has been updated. */
  runCell: (id: string) => Promise<void>;
  /** Kill the running cell (stop button). The worker is torn down — a wedged
   *  `while True` has no other exit — and the next run boots a fresh one. */
  stopRun: () => void;
  /** Terminate the Pyodide worker (project switch). Safe to call twice. */
  disposeRuntime: () => void;
}

let runSeq = 0;
/** Abort handle for the active cell (CAS worker swap or adapter interrupt). */
let runController: AbortController | null = null;
let activeKernel: KernelId | null = null;

/** Resolve the cell's kernel: explicit choice first, task-aware suggestion next. */
function cellKernel(cell: NotebookCell): KernelId {
  return cell.kernel ?? recommendKernel(cell.source).kernel;
}

function writeCells(cells: NotebookCell[]): void {
  const { project, setDirty } = useProjectStore.getState();
  if (!project) return;
  useProjectStore.setState({
    project: {
      ...project,
      state: { ...project.state, notebook: { cells } },
    },
  });
  setDirty(true);
}

function mutateCells(fn: (cells: NotebookCell[]) => NotebookCell[]): void {
  const { project } = useProjectStore.getState();
  const cells = project?.state.notebook?.cells ?? [];
  writeCells(fn(cells));
}

/** One-line preview of a kernel exchange value for the cell output. */
function valuePreview(value: { name: string; kind: string; value?: unknown; rows?: number; columns?: string[]; unit?: string }) {
  if (value.kind === 'arrow') {
    return { name: value.name, preview: `table · ${value.columns?.length ?? 0} cols × ${value.rows ?? 0} rows` };
  }
  if (value.kind === 'quantity') return { name: value.name, preview: `${String(value.value)} ${value.unit ?? ''}`.trim() };
  return { name: value.name, preview: String(value.value ?? '') };
}

export const useNotebookStore = create<NotebookStore>((set, get) => ({
  runningCellId: null,
  bootingRuntime: false,

  addCell: (type, afterId) => {
    mutateCells((cells) => {
      const cell = createCell(type);
      if (!afterId) return [...cells, cell];
      const idx = cells.findIndex((c) => c.id === afterId);
      if (idx < 0) return [...cells, cell];
      const next = cells.slice();
      next.splice(idx + 1, 0, cell);
      return next;
    });
  },

  removeCell: (id) => {
    mutateCells((cells) => cells.filter((c) => c.id !== id));
  },

  updateCell: (id, patch) => {
    mutateCells((cells) => cells.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  },

  moveCell: (id, dir) => {
    mutateCells((cells) => {
      const idx = cells.findIndex((c) => c.id === id);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= cells.length) return cells;
      const next = cells.slice();
      const [cell] = next.splice(idx, 1);
      next.splice(target, 0, cell!);
      return next;
    });
  },

  runCell: async (id) => {
    const { project } = useProjectStore.getState();
    const cell = project?.state.notebook?.cells.find((c) => c.id === id);
    if (!project || !cell || (cell.type !== 'code' && cell.type !== 'cas')) return;
    if (useNotebookStore.getState().runningCellId) return; // one cell at a time

    const token = ++runSeq;
    const session = getProjectSession();
    const isCurrent = () => token === runSeq && session === getProjectSession()
      && useProjectStore.getState().project?.id === project.id;
    const kernel = cellKernel(cell);

    set({ runningCellId: id });
    const started = performance.now();
    // First run of a session boots the kernel worker — surface that distinctly.
    const firstBoot = cell.type !== 'cas' && getKernelAdapter(kernel).status() === 'stopped';
    if (firstBoot) set({ bootingRuntime: true });
    let outputs: NotebookCellOutput[];
    let ok: boolean;
    let durationMs: number;

    runController = new AbortController();
    activeKernel = kernel;
    try {
      if (cell.type === 'cas') {
        const input = parseCasCell(cell.source);
        const result = await getCasService().run({ ...input, signal: runController.signal });
        if (!isCurrent()) return;
        durationMs = result.durationMs;
        ok = result.ok && !result.degraded;
        outputs = [{
          kind: result.ok ? 'stdout' : 'error',
          text: [
            result.expression,
            result.latex ? `LaTeX: ${result.latex}` : '',
            ...(result.solutions ?? []),
            ...result.warnings,
            ...(result.error ? [result.error] : []),
          ].filter(Boolean).join('\n'),
        }];
      } else {
        // Project data files are exposed to the cell by their original name.
        const files: Record<string, string> = {};
        for (const f of project.data.files ?? []) files[f.name] = f.content;
        const result: KernelExecution = await executeOnKernel(kernel, {
          code: cell.source,
          files,
          // A previous cell's Arrow/Quantity values are handed over directly.
          inputs: kernelValueBus.list(),
          signal: runController.signal,
        });
        if (!isCurrent()) return;
        kernelValueBus.replace(result.values);
        durationMs = result.durationMs || Math.round(performance.now() - started);
        ok = result.ok;

        outputs = [];
        if (result.stdout) outputs.push({ kind: 'stdout', text: result.stdout });
        if (result.stderr) outputs.push({ kind: 'stderr', text: result.stderr });
        if (!result.ok && result.error) outputs.push({ kind: 'error', text: result.error });
        const entries = result.values.map((value) => valuePreview(value));
        if (entries.length > 0) outputs.push({ kind: 'vars', entries });
      }
    } catch (err) {
      if (!isCurrent()) return;
      durationMs = Math.round(performance.now() - started);
      ok = false;
      outputs = [{ kind: 'error', text: String(err) }];
      logger.error('notebook', 'cell execution failed', err);
    } finally {
      runController = null;
      activeKernel = null;
      // A superseded run must not leave the flag stuck on — the next run
      // sets it again if it is still the first boot.
      if (firstBoot) set({ bootingRuntime: false });
    }

    if (!isCurrent()) return;
    const currentCell = useProjectStore.getState().project?.state.notebook?.cells.find((c) => c.id === id);
    // A result describes the executed source/kernel, not edits made meanwhile.
    if (currentCell?.source === cell.source && currentCell.type === cell.type && currentCell.kernel === cell.kernel) {
      mutateCells((cells) =>
        cells.map((c) => (c.id === id ? { ...c, outputs, ok, durationMs } : c)),
      );
    }
    set({ runningCellId: null });

    emit(NOTEBOOK_EXECUTED, { cellId: id, ok, durationMs, kernel });
    if (!isCurrent()) return;
    // Feed the experiment history so notebook runs appear in 运行记录/血缘.
    await useExperimentStore.getState().recordRun({
      source: 'notebook',
      label: `notebook cell ${cell.source.slice(0, 24) || '…'}`,
      params: { kernel },
      durationMs,
      failed: !ok,
    });
  },

  stopRun: () => {
    if (!get().runningCellId) return;
    // Invalidate first, then interrupt the active adapter: a late result must
    // never be written into the cell as if its run had completed.
    ++runSeq;
    runController?.abort();
    runController = null;
    const kernel = activeKernel;
    activeKernel = null;
    if (kernel) {
      try {
        void getKernelAdapter(kernel).interrupt();
      } catch {
        /* a dying adapter cannot block the stop button */
      }
    }
    set({ runningCellId: null, bootingRuntime: false });
  },

  disposeRuntime: () => {
    ++runSeq;
    runController?.abort();
    runController = null;
    activeKernel = null;
    set({ runningCellId: null, bootingRuntime: false });
    void disposeKernelAdapters();
  },
}));

// A Python interpreter's globals and callbacks belong to one project session.
let notebookSession = getProjectSession();
let notebookProjectId = useProjectStore.getState().project?.id;
useProjectStore.subscribe((state) => {
  const session = getProjectSession();
  if (session === notebookSession && state.project?.id === notebookProjectId) return;
  notebookSession = session;
  notebookProjectId = state.project?.id;
  useNotebookStore.getState().disposeRuntime();
});
