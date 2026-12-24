// ==========================================================================
// Ergalics Studio — session-wide warm-up for the full R runtime (webR)
//
// Mirrors `warmPythonRuntime` in core/pyodide/code-runtime.ts:
//   • delayed background preload at workbench start, so the first seconds
//     belong to the app shell rather than a ~47 MB WASM download;
//   • single-flight boot shared by every surface (code mode, workbench
//     warm-up, retry), with the adapter cached for the whole session;
//   • progress broadcast to all subscribers, explicit timeout and failure,
//     and a restart path for retries / post-interrupt recovery.
//
// Built-in IR stays available as a synchronous fallback if webR is missing or
// fails to boot — R never becomes unusable because of a failed download.
// ==========================================================================

import { logger } from '@ergalics/plugin-sdk';
import { getKernelAdapter } from '@/core/kernels/registry';

const BOOT_TIMEOUT_MS = 60_000;

export interface WarmROptions {
  /** Tear down the live adapter and boot a fresh instance (retry / restart). */
  restart?: boolean;
  /** Receive boot progress (0–100); all concurrent subscribers get updates. */
  onProgress?: (percent: number) => void;
}

let boot: Promise<boolean> | null = null;
let bootSeq = 0;
let lastError: string | null = null;
const progressListeners = new Set<(percent: number) => void>();

export function rRuntimeLastError(): string | null {
  return lastError;
}

/** Warm (or return the already-booted) full R runtime. Never rejects. */
export function warmRRuntime(opts: WarmROptions = {}): Promise<boolean> {
  // A restart must not dispose the adapter while an earlier boot is still
  // writing to it: wait for that boot to settle, then tear down cleanly.
  const previousBoot = opts.restart ? boot : null;
  if (opts.restart) {
    bootSeq += 1;
    boot = null;
  }
  const adapter = getKernelAdapter('r');
  if (!opts.restart && adapter.version() === 'webr') {
    lastError = null;
    opts.onProgress?.(100);
    return Promise.resolve(true);
  }
  const listener = opts.onProgress;
  if (listener) progressListeners.add(listener);
  const settle = () => {
    if (listener) progressListeners.delete(listener);
  };
  if (boot) return boot.finally(settle);
  const seq = ++bootSeq;
  lastError = null;
  const task = (async () => {
    let timer: number | null = null;
    try {
      if (previousBoot) await previousBoot.catch(() => false);
      if (opts.restart) await adapter.dispose();
      const timeout = new Promise<never>((_, reject) => {
        timer = window.setTimeout(
          () => reject(new Error(`webR boot timed out after ${BOOT_TIMEOUT_MS / 1000}s`)),
          BOOT_TIMEOUT_MS,
        );
      });
      await Promise.race([
        adapter.start((percent) => {
          // Ignore stale progress from a superseded boot.
          if (seq === bootSeq) {
            for (const l of progressListeners) l(percent);
          }
        }),
        timeout,
      ]);
      if (seq !== bootSeq) return false;
      if (adapter.version() !== 'webr') {
        throw new Error('webR bundle is unavailable; running on the built-in IR engine');
      }
      return true;
    } catch (err) {
      if (seq !== bootSeq) return false;
      lastError = err instanceof Error ? err.message : String(err);
      logger.warn('r-runtime', `webR boot failed: ${lastError}`);
      return false;
    } finally {
      if (timer !== null) window.clearTimeout(timer);
      // Clear the single-flight on settle so a failed boot can be retried.
      if (seq === bootSeq) boot = null;
    }
  })();
  boot = task;
  return task.finally(settle);
}
