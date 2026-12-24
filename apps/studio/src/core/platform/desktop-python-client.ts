// ==========================================================================
// Desktop Python client — real CPython over IPC, PyodideClient-compatible.
// ==========================================================================
// Mirrors the PyodideClient public surface (constructor options, runPython,
// repl, interrupt, dispose) so code mode's createCodeRuntime can swap
// runtimes based on platform without touching its call sites. Interrupt
// semantics are identical: kill + fresh interpreter.

import { logger } from '@ergalics/plugin-sdk';
import type { VariableSnapshot } from '../pyodide/protocol';
import { parsePackageSpec } from '../pyodide/python-packages';
import { desktopBridge, type DesktopPythonApi } from './index';

interface DesktopPythonClientOptions {
  loadPackages?: string[];
  onStdout?: (text: string) => void;
  onStderr?: (text: string) => void;
  onNotify?: (kind: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

interface DesktopPythonRunResult {
  ok: boolean;
  variables: Record<string, VariableSnapshot>;
  /** Present for parity with Pyodide; the desktop channel does not collect
   *  workspace outputs yet, so it stays undefined. */
  files?: Record<string, string>;
  /** Present for parity with Pyodide; desktop CPython writes real files. */
  binaryFiles?: Record<string, string>;
  error?: string;
  durationMs: number;
}

export class DesktopPythonClient {
  private readonly options: DesktopPythonClientOptions;
  private readonly api: DesktopPythonApi;
  private sessionId: string | null = null;
  private readonly unsubscribers: (() => void)[] = [];
  private readonly pendingInterrupt = new Set<Promise<unknown>>();

  constructor(options: DesktopPythonClientOptions = {}) {
    this.options = options;
    this.api = desktopBridge().python;
    this.unsubscribers.push(
      this.api.onEvent((payload) => {
        const kind = payload['type'];
        if (kind === 'stdout') this.options.onStdout?.(String(payload['text'] ?? ''));
        else if (kind === 'stderr') this.options.onStderr?.(String(payload['text'] ?? ''));
        else if (kind === 'notify') {
          this.options.onNotify?.(
            (payload['kind'] as 'info' | 'success' | 'warning' | 'error') ?? 'info',
            String(payload['message'] ?? ''),
          );
        }
      }),
    );
  }

  private async ensureSession(): Promise<string> {
    if (!this.sessionId) {
      const { sessionId } = await this.api.sessionStart();
      this.sessionId = sessionId;
    }
    return this.sessionId;
  }

  async runPython(
    code: string,
    files: Record<string, string> = {},
    params: Record<string, unknown> = {},
  ): Promise<DesktopPythonRunResult> {
    const sessionId = await this.ensureSession();
    try {
      const res = await this.api.run({
        sessionId,
        code,
        files,
        params,
        loadPackages: this.options.loadPackages,
      });
      return {
        ok: res.ok,
        variables: res.variables as Record<string, VariableSnapshot>,
        error: res.error,
        durationMs: res.durationMs,
      };
    } catch (err) {
      // Session died (interrupt or crash): drop it so the next run is fresh —
      // same behavior as the Pyodide client's worker respawn.
      this.sessionId = null;
      throw err;
    }
  }

  // `preloadSource` is Pyodide-specific (it scans the script for imports to
  // auto-load wheels); desktop CPython already has the scientific stack.
  async repl(
    code: string,
    _preloadSource?: string,
  ): Promise<{ ok: boolean; text: string; error?: string }> {
    const sessionId = await this.ensureSession();
    try {
      return await this.api.repl(sessionId, code);
    } catch (err) {
      this.sessionId = null;
      throw err;
    }
  }

  /**
   * Desktop edition: the interpreter runs against the real project tree, so
   * there is nothing to mount — the browser (Pyodide) build is the one that
   * needs the workspace materialised in the virtual FS.
   */
  async mountWorkspace(
    _files: Record<string, string>,
    _dataFiles?: Record<string, string>,
  ): Promise<{ ok: boolean; error?: string }> {
    return { ok: true };
  }

  /**
   * Desktop edition: run the real interpreter's `python -m pip install` in a
   * subprocess so terminal `pip install` and the settings panel work against
   * the local CPython environment, not a virtual Pyodide wheel list.
   */
  async installPackages(packages: string[]): Promise<{
    ok: boolean;
    loaded: string[];
    versions?: Record<string, string>;
    error?: string;
  }> {
    const specs = packages
      .map(parsePackageSpec)
      .filter((s): s is NonNullable<typeof s> => s !== null);
    if (specs.length !== packages.length || specs.length === 0) {
      return { ok: false, loaded: [], error: 'invalid package spec' };
    }
    const sessionId = await this.ensureSession();
    const code = [
      'import json as _json, subprocess as _sp, sys as _sys',
      `_r = _sp.run([_sys.executable, '-m', 'pip', 'install', *${JSON.stringify(specs.map((s) => s.spec))}], capture_output=True, text=True)`,
      `print('__ERGALICS_PIP__' + _json.dumps({'ok': _r.returncode == 0, 'out': _r.stdout[-4000:], 'err': _r.stderr[-4000:]}))`,
    ].join('\n');
    try {
      const res = await this.api.repl(sessionId, code);
      const line = res.text.split('\n').find((l) => l.includes('__ERGALICS_PIP__'));
      if (!line) {
        return { ok: false, loaded: [], error: res.error || 'pip install produced no result' };
      }
      const json = line.slice(line.indexOf('__ERGALICS_PIP__') + '__ERGALICS_PIP__'.length);
      const payload = JSON.parse(json) as { ok: boolean; out?: string; err?: string };
      if (!payload.ok) {
        return { ok: false, loaded: [], error: (payload.err || payload.out || 'pip install failed').trim() };
      }
      const versions = await this.listPackages();
      return {
        ok: true,
        loaded: specs.map((s) => s.name),
        versions: versions.packages,
      };
    } catch (err) {
      this.sessionId = null;
      return { ok: false, loaded: [], error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Desktop edition: real CPython imports straight from site-packages. */
  async listPackages(): Promise<{ ok: boolean; packages: Record<string, string>; error?: string }> {
    const sessionId = await this.ensureSession();
    const code = [
      'import json as _json, re as _re',
      'from importlib import metadata as _md',
      `print('__ERGALICS_PKGS__' + _json.dumps({_re.sub(r'[-_.]+', '-', d.metadata['Name'].lower()): d.version for d in _md.distributions() if d.metadata.get('Name')}))`,
    ].join('\n');
    try {
      const res = await this.api.repl(sessionId, code);
      const line = res.text.split('\n').find((l) => l.includes('__ERGALICS_PKGS__'));
      if (!line) return { ok: false, packages: {}, error: res.error || 'package list unavailable' };
      const json = line.slice(line.indexOf('__ERGALICS_PKGS__') + '__ERGALICS_PKGS__'.length);
      return { ok: true, packages: JSON.parse(json) as Record<string, string> };
    } catch (err) {
      this.sessionId = null;
      return { ok: false, packages: {}, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Desktop edition: a fresh CPython session is the cleanest reset. */
  async resetNamespace(): Promise<boolean> {
    this.sessionId = null;
    return true;
  }

  /** Desktop edition: the interpreter writes straight into the project tree,
   *  so there is nothing to collect back. */
  async collectWorkspaceFiles(): Promise<{
    ok: boolean;
    files: Record<string, string>;
    binaryFiles?: Record<string, string>;
    error?: string;
  }> {
    return { ok: true, files: {}, binaryFiles: {} };
  }

  interrupt(): void {
    if (!this.sessionId) return;
    const sessionId = this.sessionId;
    this.pendingInterrupt.add(this.api.interrupt(sessionId).catch(() => {}));
    this.sessionId = null;
  }

  dispose(): void {
    void (async () => {
      for (const p of this.pendingInterrupt) {
        try { await p; } catch { /* ignore */ }
      }
      if (this.sessionId) {
        try { await this.api.sessionEnd(this.sessionId); } catch { /* already gone */ }
      }
      for (const unsub of this.unsubscribers) unsub();
    })();
    void logger;
  }
}
