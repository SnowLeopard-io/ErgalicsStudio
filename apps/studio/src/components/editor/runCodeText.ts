// ==========================================================================
// Ergalics Studio — shared code text execution pipeline
//
// Both the full code-mode surface (CodeEditor) and the compact file editors
// used in split panes (CodeFileEditor) execute code through this module, so
// running a `.py` / `.r` / `.js` file behaves identically wherever it is
// mounted: Pyodide / webR / IR kernel, console + variables + result preview,
// produced files, and experiment history all flow through the same path.
// ==========================================================================

import type { DataValue } from '@ergalics/plugin-sdk/types';
import { hashString } from '@ergalics/plugin-sdk';
import { td } from '@/i18n';
import { useEditorStore } from '@/stores/editorStore';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore } from '@/stores/projectStore';
import { useExperimentStore, numericMetrics } from '@/stores/experimentStore';
import { clearHostPreview } from '@/stores/pluginStore';
import { collectRuntimeFiles } from '@/core/dataFiles';
import {
  executeOnKernel,
  getKernelAdapter,
  kernelValueBus,
  kernelValuesToDataValues,
  type KernelAdapter,
} from '@/core/kernels';
import { parseCodeToIR } from '@/editor/code/parse';
import { interpret } from '@/editor/runtime/interpreter';
import { createWorkbenchStudioApi } from '@/editor/runtime/workbench-host';
import { warmRRuntime } from '@/core/r/runtime-warm';
import { logger } from '@ergalics/plugin-sdk';
import type { CodeLanguage } from '@/types/editor';

export interface CodeRunResult {
  ok: boolean;
  outputs: Record<string, DataValue>;
  error?: string;
}

export interface CodeRunOptions {
  /** Optional explicit full webR adapter; otherwise resolved from the registry. */
  rAdapter?: KernelAdapter | null;
  /** Optional label recorded in experiment history. */
  label?: string;
}

/**
 * Resolve the session's booted webR adapter without triggering a download.
 * Every surface (code mode, split file editors, assistant panel) should use
 * the full engine whenever preload succeeded and fall back to built-in IR
 * otherwise — never silently downgrade just because a caller omitted an arg.
 */
function fullRAdapter(explicit?: KernelAdapter | null): KernelAdapter | null {
  if (explicit?.version() === 'webr') return explicit;
  try {
    const adapter = getKernelAdapter('r');
    return adapter.version() === 'webr' ? adapter : null;
  } catch {
    return null;
  }
}

/** Persist only files a run actually produced (not the staged input echo). */
async function saveRunOutputs(
  files: Record<string, string> | undefined,
  binaryFiles: Record<string, string> | undefined,
  staged: Record<string, string>,
  expectedProjectId: string | null,
): Promise<void> {
  const produced: Record<string, string> = {};
  for (const [path, text] of Object.entries(files ?? {})) {
    if (staged[path] === text) continue;
    produced[path] = text;
  }
  const producedBinary = binaryFiles ?? {};
  if (Object.keys(produced).length === 0 && Object.keys(producedBinary).length === 0) return;
  await useAppStore.getState().saveWorkspaceFiles(produced, producedBinary, expectedProjectId ?? undefined);
}

/** Run IR-interpreted languages (JavaScript, and R as a webR fallback). */
async function runViaIR(
  code: string,
  lang: CodeLanguage,
): Promise<{ ok: boolean; outputs: Record<string, DataValue>; error?: string }> {
  const { program, rawCount } = parseCodeToIR(code, lang);
  if (rawCount > 0) {
    useEditorStore.getState().appendConsole({
      stream: 'stderr',
      text: td('editor.run.unsupported_notice', {
        count: rawCount,
        lang: lang === 'r' ? 'R' : 'JavaScript',
      }),
    });
  }
  const result = await interpret(program, createWorkbenchStudioApi());
  if (result.ok) {
    useEditorStore.getState().setVariables(result.variables);
    return { ok: true, outputs: result.variables };
  }
  const msg = result.error?.message ?? 'run failed';
  useEditorStore.getState().setError(msg);
  useEditorStore.getState().appendConsole({ stream: 'stderr', text: msg });
  return { ok: false, outputs: {}, error: msg };
}

/** Execute `code` with the shared editor runtime and publish its output. */
export async function runCodeText(
  code: string,
  language: CodeLanguage,
  opts: CodeRunOptions = {},
): Promise<CodeRunResult> {
  const startedAt = Date.now();
  // The run belongs to the project it was started in: a long simulation the
  // user switches away from must not write its outputs into the new project.
  const runProjectId = useProjectStore.getState().project?.id ?? null;
  if (!useAppStore.getState().terminalOpen) useAppStore.getState().setTerminalOpen(true);
  useEditorStore.getState().setRunning(true);
  useEditorStore.getState().clearConsole();
  useEditorStore.getState().setError(null);
  useEditorStore.getState().setVariables({});
  clearHostPreview();

  let ok = false;
  let outputs: Record<string, DataValue> = {};
  const rAdapter = language === 'r' ? fullRAdapter(opts.rAdapter) : null;
  try {
    if (language === 'python') {
      const staged = await collectRuntimeFiles();
      const result = await executeOnKernel('python', {
        code,
        files: staged,
        inputs: kernelValueBus.list(),
      });
      // The kernel adapter collects print()/stderr into result.stdout/stderr;
      // bridge it to editorStore.console for the terminal drawer.
      if (result.stdout) {
        useEditorStore.getState().appendConsole({ stream: 'stdout', text: result.stdout });
      }
      if (result.ok) {
        ok = true;
        outputs = kernelValuesToDataValues(result.values);
        kernelValueBus.replace(result.values);
        useEditorStore.getState().setVariables(outputs);
        void saveRunOutputs(result.files, result.binaryFiles, staged, runProjectId).catch((err) => {
          logger.warn('code-run', `failed to save produced files: ${String(err)}`);
        });
      } else {
        const msg = result.stderr || result.error || 'run failed';
        useEditorStore.getState().setError(result.error ?? msg);
        useEditorStore.getState().appendConsole({ stream: 'stderr', text: msg });
      }
    } else if (language === 'r' && rAdapter) {
      const result = await executeOnKernel('r', {
        code,
        files: await collectRuntimeFiles(),
        inputs: kernelValueBus.list(),
      });
      if (result.stdout) {
        useEditorStore.getState().appendConsole({
          stream: 'stdout',
          text: `${td('r.console.full_prefix')} ${result.stdout}`,
        });
      }
      const values = kernelValuesToDataValues(result.values);
      if (result.ok) {
        ok = true;
        if (Object.keys(values).length > 0) useEditorStore.getState().setVariables(values);
        kernelValueBus.replace(result.values);
        outputs = values;
      } else {
        const msg = result.error ?? 'run failed';
        useEditorStore.getState().setError(msg);
        useEditorStore.getState().appendConsole({ stream: 'stderr', text: msg });
      }
    } else {
      const irResult = await runViaIR(code, language);
      ok = irResult.ok;
      outputs = irResult.outputs;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    useEditorStore.getState().setError(msg);
    useEditorStore.getState().appendConsole({ stream: 'stderr', text: msg });
    return { ok: false, outputs, error: msg };
  } finally {
    useEditorStore.getState().setRunning(false);
    void useExperimentStore.getState().recordRun({
      source: 'code',
      ...(opts.label ? { label: opts.label } : {}),
      params: { codeChars: code.length, language },
      inputsHash: hashString(`${language}:${code}`),
      metrics: numericMetrics(outputs),
      durationMs: Date.now() - startedAt,
      failed: !ok,
    }).catch((err) => {
      logger.warn('code-run', `failed to record run: ${String(err)}`);
    });
  }
  return { ok, outputs };
}

/** Interrupt a running kernel without touching the live editor buffer. */
export async function interruptCodeRun(language: CodeLanguage): Promise<void> {
  if (language === 'r' && fullRAdapter()) {
    // Route a full-R restart through the session-wide warm-up so progress,
    // single-flight and fallback state stay in sync with CodeEditor.
    await warmRRuntime({ restart: true });
  } else {
    const adapter = getKernelAdapter(language === 'r' ? 'r' : 'python');
    if (adapter.capabilities.interrupt) await adapter.interrupt();
  }
  useEditorStore.getState().setRunning(false);
}
