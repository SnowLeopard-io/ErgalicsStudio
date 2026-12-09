// ==========================================================================
// Ergalics Studio — host API shared by all three kernels (v2.8 R3.1)
//
// `studio.invoke(id, params)` is a thin, schema-checked facade over the
// capability table. JavaScript cells, Pyodide and webR call the same
// function through their respective bridges so capability behaviour can
// never drift between kernels.
// ==========================================================================

import { validateToolArgsDetailed } from '@/core/ai/tools/registry';
import { capabilityRegistry } from '@/core/capabilities/registry';
import { ensureSuiteCapabilities } from '@/core/capabilities/suites';
import { assertAuthorized } from '@/core/capabilities/authorization';
import { useActivityStore } from '@/stores/activityStore';
import type { CapabilityEffect } from '@/core/capabilities/types';

export interface InvokeResult {
  value: unknown;
  resultId?: string;
  warnings: string[];
}

export interface InvokeOptions {
  signal?: AbortSignal;
  /** Caller timeout; the capability's own timeout is the hard upper bound. */
  timeout?: number;
}

export interface ToolSummary {
  id: string;
  name: string;
  effect: CapabilityEffect;
  description?: string;
  params: Record<string, unknown>;
}

export interface ArtifactHandle {
  /** Refs stay symbolic: no inline payload ever crosses a kernel boundary. */
  ref: string;
  kind: 'vfsPath' | 'resultId';
  toString(): string;
}

const MAX_TIMEOUT_MS = 120_000;

function resultIdOf(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const candidate = (value as { resultId?: unknown }).resultId;
  return typeof candidate === 'string' ? candidate : undefined;
}

/** Validate + dispatch one capability call with cancellation and timeout. */
export async function invokeCapability(
  id: string,
  params: Record<string, unknown> = {},
  options: InvokeOptions = {},
): Promise<InvokeResult> {
  ensureSuiteCapabilities();
  const descriptor = capabilityRegistry.get(id);
  if (!descriptor?.invoke?.call) {
    throw new Error(`unknown capability "${id}" (or it is not callable from code)`);
  }
  if (descriptor.disabled) throw new Error(`capability "${id}" is disabled`);
  assertAuthorized(id);

  const validation = validateToolArgsDetailed(descriptor.invoke.params, params);
  if (validation.error) throw new Error(`invalid arguments for "${id}": ${validation.error}`);

  const activityId = useActivityStore.getState().start({
    capabilityId: id,
    source: 'code',
    label: descriptor.name,
    params,
  });
  const signal = options.signal;
  if (signal?.aborted) {
    useActivityStore.getState().cancel(activityId);
    throw new Error(`capability "${id}" cancelled`);
  }
  const limit = Math.min(
    options.timeout ?? descriptor.invoke.timeout ?? MAX_TIMEOUT_MS,
    descriptor.invoke.timeout ?? MAX_TIMEOUT_MS,
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const guard = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(new Error(`capability "${id}" cancelled`));
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => reject(new Error(`capability "${id}" timed out after ${limit} ms`)), limit);
  });

  try {
    const value = await Promise.race([Promise.resolve(descriptor.invoke.call(params)), guard]);
    const warnings = [...validation.warnings];
    if (value && typeof value === 'object' && Array.isArray((value as { warnings?: unknown }).warnings)) {
      warnings.push(...(value as { warnings: string[] }).warnings);
    }
    const resultId = resultIdOf(value);
    useActivityStore.getState().finish(activityId, resultId);
    return {
      value: value && typeof value === 'object' && 'value' in value
        ? (value as { value: unknown }).value
        : value,
      ...(resultId ? { resultId } : {}),
      warnings,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/cancelled/i.test(message)) useActivityStore.getState().cancel(activityId);
    else useActivityStore.getState().fail(activityId, message);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  }
}

/** Runtime discovery for `studio.listTools()` and completion providers. */
export function listCapabilities(): ToolSummary[] {
  ensureSuiteCapabilities();
  return capabilityRegistry.filterInvoke().map((d) => ({
    id: d.id,
    name: d.name,
    effect: d.invoke.effect,
    ...(d.invoke.description ? { description: d.invoke.description } : {}),
    params: d.invoke.params as unknown as Record<string, unknown>,
  }));
}

/**
 * `studio.artifact(ref)` — a result id or a VFS path. The handle is a symbol,
 * not the bytes, so large products stay in the project/record store.
 */
export function artifactHandle(ref: string): ArtifactHandle {
  const value = String(ref);
  const kind = value.startsWith('result:')
    ? 'resultId'
    : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) || value.startsWith('rr-')
      ? 'resultId'
      : 'vfsPath';
  return {
    ref: kind === 'resultId' && value.startsWith('result:') ? value.slice(7) : value,
    kind,
    toString: () => value,
  };
}
