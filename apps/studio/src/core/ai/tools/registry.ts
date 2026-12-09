// ==========================================================================
// Ergalics Studio — assistant tool registry
//
// Holds every tool the agent may call. The registry is deliberately
// transport-agnostic: host tools are registered here today, an external MCP
// server can register the same `RegisteredTool` shape later (see types.ts).
//
// Two guard rails matter for a tool that can *drive the app*:
//   1. `readOnly` tools run freely; mutating tools must be listed in the
//      turn's `allowed` set, which the panel derives from the user's
//      "allow the assistant to operate the app" toggle.
//   2. Arguments are validated against the tool's own JSON Schema (required
//      fields + primitive types) before the handler runs, so a hallucinated
//      call fails fast with a message the model can act on.
// ==========================================================================

import type { JsonSchema, RegisteredTool, ToolDefinition, ToolResult } from './types';
import { errorResult } from './types';
import { checkUnit } from '@/core/units/check';
import { CapabilityRegistry, capabilityRegistry } from '@/core/capabilities/registry';
import type { CapabilityDescriptor } from '@/core/capabilities/types';

/** Tools that only read state; safe to run without an explicit opt-in. */
const READ_ONLY_TOOLS = new Set([
  'list_plugins',
  'get_plugin_params',
  'get_plugin_data_schema',
  'get_canvas_snapshot',
  'list_data_files',
  'read_data_file',
  'get_science_outputs',
  'cas.simplify',
  'cas.solve',
  'cas.integrate',
  'cas.toLatex',
]);

export function isReadOnlyTool(name: string): boolean {
  return READ_ONLY_TOOLS.has(name);
}

/**
 * Tools whose effect a scientist should see in the transcript before it lands.
 * Kept as a list so the panel can mark them in the UI.
 */
const MUTATING_TOOLS = new Set([
  'activate_plugin',
  'set_plugin_params',
  'press_plugin_action',
  'set_plugin_data',
  'patch_plugin_data',
  'load_data_file_to_plugin',
  'write_data_file',
  'run_code',
  'notify_user',
]);

export function isMutatingTool(name: string): boolean {
  return MUTATING_TOOLS.has(name);
}

export interface ToolValidation {
  error: string | null;
  /** Non-fatal notes, e.g. a bare number used for a dimensioned parameter. */
  warnings: string[];
}

/**
 * Validate `args` against the published JSON Schema and R2.2 unit metadata.
 * A unit mismatch is fatal; a bare number is accepted but warned about, since
 * pre-v2.3 tools legitimately relied on dimensionless arguments.
 */
export function validateToolArgsDetailed(
  schema: JsonSchema,
  args: Record<string, unknown>,
): ToolValidation {
  const warnings: string[] = [];
  for (const key of schema.required ?? []) {
    const v = args[key];
    if (v === undefined || v === null || v === '') {
      return { error: `missing required argument "${key}"`, warnings };
    }
  }
  const props = schema.properties ?? {};
  for (const [key, value] of Object.entries(args)) {
    const sub = props[key];
    if (!sub) continue; // unknown keys are ignored, never rejected
    const problem = checkType(key, sub, value);
    if (problem) return { error: problem, warnings };
    if (!sub.unit) continue;
    if (typeof value === 'number') {
      // Agent-side convention: a bare number stays dimensionless (legacy
      // behaviour) but the transcript is warned. Kernel interfaces remain
      // strict — they use `checkUnit` directly.
      warnings.push(`${key} is a bare number; interpreted as ${sub.unit}`);
      continue;
    }
    const check = checkUnit({
      value: value as string | { value: number; unit?: string },
      expected: sub.unit,
      label: key,
    });
    if (!check.ok) return { error: check.error ?? `invalid unit for ${key}`, warnings };
    if (check.suggestion?.startsWith('converted')) warnings.push(check.suggestion);
  }
  return { error: null, warnings };
}

/** Validate `args` against the subset of JSON Schema the tools publish. */
export function validateToolArgs(
  schema: JsonSchema,
  args: Record<string, unknown>,
): string | null {
  return validateToolArgsDetailed(schema, args).error;
}

function checkType(key: string, schema: JsonSchema, value: unknown): string | null {
  if (value === null || value === undefined) return null;
  switch (schema.type) {
    case 'string':
      return typeof value === 'string' ? null : `"${key}" must be a string`;
    case 'number':
      if (typeof value === 'number' && Number.isFinite(value)) return null;
      // R2.2: a dimensioned value is an object carrying its own unit.
      if (schema.unit && typeof value === 'object' && !Array.isArray(value)
        && typeof (value as { value?: unknown }).value === 'number') return null;
      return `"${key}" must be a number`;
    case 'integer':
      return Number.isInteger(value) ? null : `"${key}" must be an integer`;
    case 'boolean':
      return typeof value === 'boolean' ? null : `"${key}" must be a boolean`;
    case 'array':
      return Array.isArray(value) ? null : `"${key}" must be an array`;
    case 'object':
      return typeof value === 'object' && !Array.isArray(value) ? null : `"${key}" must be an object`;
    default:
      return null;
  }
}

export interface ToolInvokeOptions {
  /** Names the turn is allowed to call (mutating tools excluded when absent). */
  allowed?: ReadonlySet<string>;
}

export class ToolRegistry {
  /** The capability table is the source of truth; this facade is a view over
   *  its `invoke` facet. Tests may pass an isolated table to avoid sharing
   *  global state; call sites keep the original API unchanged. */
  private readonly capabilities: CapabilityRegistry;

  constructor(capabilities?: CapabilityRegistry) {
    this.capabilities = capabilities ?? new CapabilityRegistry();
  }

  register(tool: RegisteredTool): void {
    const name = tool.definition.name;
    if (!name) throw new Error('tool definition requires a name');
    const descriptor: CapabilityDescriptor = {
      id: name,
      name: tool.definition.title ?? name,
      titleKey: tool.definition.title,
      descriptionKey: tool.definition.description,
      source: tool.definition.source === 'mcp' ? 'plugin' : 'builtin',
      invoke: {
        params: tool.definition.inputSchema,
        returns: { type: 'object' },
        effect: isReadOnlyTool(name) ? 'read' : 'mutate',
        handler: tool.handler,
        description: tool.definition.description,
        title: tool.definition.title,
        origin: tool.definition.source ?? 'host',
      },
    };
    this.capabilities.register(descriptor);
  }

  registerAll(tools: readonly RegisteredTool[]): void {
    for (const tool of tools) this.register(tool);
  }

  unregister(name: string): void {
    this.capabilities.unregister(name);
  }

  /** Replace every tool sourced from `source` (used when an MCP server
   *  reconnects and republishes its tool list). */
  replaceSource(source: 'host' | 'mcp', tools: readonly RegisteredTool[]): void {
    for (const d of this.capabilities.filterInvoke()) {
      if ((d.invoke.origin ?? 'host') === source) this.capabilities.unregister(d.id);
    }
    this.registerAll(tools);
  }

  get(name: string): RegisteredTool | undefined {
    const d = this.capabilities.get(name);
    if (!d?.invoke?.handler) return undefined;
    return {
      definition: {
        name: d.id,
        description: d.invoke.description ?? d.descriptionKey ?? d.name,
        inputSchema: d.invoke.params,
        ...(d.invoke.title ? { title: d.invoke.title } : {}),
        source: d.invoke.origin ?? 'host',
      },
      handler: d.invoke.handler,
    };
  }

  size(): number {
    return this.capabilities.filterInvoke().length;
  }

  /** Descriptors for `tools/list` — what the model is told it can call. */
  list(): ToolDefinition[] {
    return this.capabilities.filterInvoke().map((d) => ({
      name: d.id,
      description: d.invoke.description ?? d.descriptionKey ?? d.name,
      inputSchema: d.invoke.params,
      ...(d.invoke.title ? { title: d.invoke.title } : {}),
      source: d.invoke.origin ?? 'host',
    }));
  }

  /**
   * Run one call. Every failure path returns a `ToolResult` instead of
   * throwing: a broken tool must not abort the whole agent turn, and the model
   * needs the message to recover.
   */
  async invoke(name: string, rawArgs: unknown, opts: ToolInvokeOptions = {}): Promise<ToolResult> {
    const descriptor = this.capabilities.get(name);
    const handler = descriptor?.invoke?.handler;
    if (!descriptor || !handler) return errorResult(`unknown tool "${name}"`);
    if (!isReadOnlyTool(name) && opts.allowed && !opts.allowed.has(name)) {
      return errorResult(`tool "${name}" is not enabled for this turn`);
    }
    const args = normalizeArgs(rawArgs);
    if (args === null) return errorResult('arguments must be a JSON object');
    const validation = validateToolArgsDetailed(descriptor.invoke!.params, args);
    if (validation.error) return errorResult(`invalid arguments for "${name}": ${validation.error}`);
    if (validation.warnings.length > 0) {
      // Surface the dimensional caveat to the user-visible transcript without
      // failing the call (pre-v2.3 tools used bare numbers by convention).
      return textResultWithWarnings(handler, args, validation.warnings);
    }
    try {
      return await handler(args);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return errorResult(`tool "${name}" failed: ${msg}`);
    }
  }
}

async function textResultWithWarnings(
  handler: NonNullable<CapabilityDescriptor['invoke']>['handler'],
  args: Record<string, unknown>,
  warnings: string[],
): Promise<ToolResult> {
  const result = await handler!(args);
  return {
    ...result,
    content: [{ type: 'text', text: `${warnings.join('; ')}\n` }, ...result.content],
  };
}

/** Models occasionally send `{}` as a string or omit arguments entirely. */
function normalizeArgs(raw: unknown): Record<string, unknown> | null {
  if (raw === undefined || raw === null || raw === '') return {};
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

/** The process-wide registry the assistant registers into — a view over the
 *  shared capability table, so suites and plugins gain agent tools by simply
 *  publishing an `invoke` facet. */
export const toolRegistry = new ToolRegistry(capabilityRegistry);

export { MUTATING_TOOLS, READ_ONLY_TOOLS };
