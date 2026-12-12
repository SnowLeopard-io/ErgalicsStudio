// ==========================================================================
// Ergalics Studio — KernelAdapter protocol (v2.5 R1.1)
//
// One host-facing contract for Pyodide / webR / Rust-WASM / WebGPU / Julia.
// The wire shape follows Jupyter messaging semantics (execute_request,
// stream, execute_result, error, status, execute_reply) without promising
// full Jupyter wire compatibility, so a gateway can be added later.
// ==========================================================================

export type KernelId = 'python' | 'r' | 'wasm' | 'gpu' | 'julia';
export type KernelExecutionState = 'stopped' | 'starting' | 'idle' | 'busy' | 'dead';

export interface KernelCapabilities {
  streaming: boolean;
  interrupt: boolean;
  tools: boolean;
  plots: boolean;
  tables: boolean;
}

export interface KernelHeader {
  msg_id: string;
  username: string;
  session: string;
  date: string;
  msg_type: string;
  version: string;
}

interface KernelEnvelopeBase {
  header: KernelHeader;
  parent_header: KernelHeader | null;
  metadata: Record<string, unknown>;
  content: Record<string, unknown>;
  channel: 'shell' | 'iopub';
}

export interface KernelExecuteRequestMessage extends KernelEnvelopeBase {
  header: KernelHeader & { msg_type: 'execute_request' };
  channel: 'shell';
  content: {
    code?: string;
    tool?: string;
    args?: Record<string, unknown>;
    silent?: boolean;
    store_history?: boolean;
    user_expressions?: Record<string, string>;
    allow_stdin?: boolean;
    stop_on_error?: boolean;
  };
}

export interface KernelStreamMessage extends KernelEnvelopeBase {
  header: KernelHeader & { msg_type: 'stream' };
  channel: 'iopub';
  content: { name: 'stdout' | 'stderr'; text: string };
}

export interface KernelExecuteResultMessage extends KernelEnvelopeBase {
  header: KernelHeader & { msg_type: 'execute_result' };
  channel: 'iopub';
  content: {
    execution_count: number;
    data: Record<string, unknown>;
    metadata: Record<string, unknown>;
    /** Kernel exchange values carried out-of-band (Arrow IPC / Quantity). */
    values?: KernelValue[];
  };
}

export interface KernelErrorMessage extends KernelEnvelopeBase {
  header: KernelHeader & { msg_type: 'error' };
  channel: 'iopub';
  content: { ename: string; evalue: string; traceback: string[] };
}

export interface KernelStatusMessage extends KernelEnvelopeBase {
  header: KernelHeader & { msg_type: 'status' };
  channel: 'iopub';
  content: { execution_state: KernelExecutionState };
}

export interface KernelProgressMessage extends KernelEnvelopeBase {
  header: KernelHeader & { msg_type: 'progress' };
  channel: 'iopub';
  content: { stage: string; percent?: number; text?: string };
}

export interface KernelExecuteReplyMessage extends KernelEnvelopeBase {
  header: KernelHeader & { msg_type: 'execute_reply' };
  channel: 'shell';
  content: {
    status: 'ok' | 'error' | 'abort';
    execution_count: number;
    user_expressions?: Record<string, unknown>;
  };
}

/** A Jupyter-flavoured message envelope used by every adapter. */
export type KernelMessage =
  | KernelExecuteRequestMessage
  | KernelStreamMessage
  | KernelExecuteResultMessage
  | KernelErrorMessage
  | KernelStatusMessage
  | KernelProgressMessage
  | KernelExecuteReplyMessage;

/** Arrow IPC table, platform Quantity, or a plain scalar. */
export type KernelValue =
  | {
      kind: 'arrow';
      name: string;
      /** Apache Arrow IPC stream bytes. */
      ipc: Uint8Array;
      rows: number;
      columns: string[];
      provenance?: string;
    }
  | {
      kind: 'quantity';
      name: string;
      /** Quantity.value plus its normalized unit expression. */
      value: number;
      unit: string;
      dims: number[];
      scale: number;
      expr: string;
    }
  | { kind: 'scalar'; name: string; value: string | number | boolean };

export interface KernelExecuteRequest {
  code?: string;
  /** Invoke a registered capability instead of evaluating source code. */
  tool?: string;
  args?: Record<string, unknown>;
  files?: Record<string, string>;
  params?: Record<string, unknown>;
  /** Arrow/Quantity values handed to this step by an upstream kernel. */
  inputs?: KernelValue[];
  signal?: AbortSignal;
  silent?: boolean;
}

export interface KernelExecution {
  requestId: string;
  ok: boolean;
  executionCount: number;
  messages: KernelMessage[];
  values: KernelValue[];
  files?: Record<string, string>;
  binaryFiles?: Record<string, string>;
  stdout: string;
  stderr: string;
  error?: string;
  durationMs: number;
  engine: string;
}

export type KernelListener = (message: KernelMessage) => void;

/** Lifecycle + execution + streaming + interrupt + status, one interface. */
export interface KernelAdapter {
  readonly id: KernelId;
  readonly name: string;
  readonly capabilities: KernelCapabilities;
  start(): Promise<void>;
  restart(): Promise<void>;
  dispose(): Promise<void>;
  interrupt(): Promise<void>;
  status(): KernelExecutionState;
  version(): string;
  execute(request: KernelExecuteRequest): Promise<KernelExecution>;
  subscribe(listener: KernelListener): () => void;
  /** REPL/eval helpers exposed by interpreters that support them. */
  repl?(code: string): Promise<{ ok: boolean; text: string; error?: string }>;
  install?(pkg: string): Promise<void>;
  readonly isFullRuntime?: boolean;
}

let sequence = 0;

export function kernelHeader(msgType: string, session = 'ergalics'): KernelHeader {
  sequence += 1;
  return {
    msg_id: `kernel-${Date.now().toString(36)}-${sequence.toString(36)}`,
    username: 'user',
    session,
    date: new Date().toISOString(),
    msg_type: msgType,
    version: '5.3',
  };
}

function envelope<T extends KernelMessage['header']['msg_type'], C extends Record<string, unknown>>(
  type: T,
  parent: KernelHeader | null,
  content: C,
  channel: 'shell' | 'iopub' = 'iopub',
): KernelMessage & { header: KernelHeader & { msg_type: T }; content: C; channel: typeof channel } {
  return {
    header: kernelHeader(type),
    parent_header: parent,
    metadata: {},
    content,
    channel,
  } as KernelMessage & { header: KernelHeader & { msg_type: T }; content: C; channel: typeof channel };
}

export function isStreamMessage(message: KernelMessage): message is KernelStreamMessage {
  return message.header.msg_type === 'stream';
}

export const makeStreamMessage = (
  name: 'stdout' | 'stderr',
  text: string,
  parent: KernelHeader | null = null,
): KernelStreamMessage => envelope('stream', parent, { name, text }) as KernelStreamMessage;

export const makeStatusMessage = (
  execution_state: KernelExecutionState,
  parent: KernelHeader | null = null,
): KernelStatusMessage => envelope('status', parent, { execution_state }) as KernelStatusMessage;

export const makeProgressMessage = (
  content: KernelProgressMessage['content'],
  parent: KernelHeader | null = null,
): KernelProgressMessage => envelope('progress', parent, content) as KernelProgressMessage;

export const makeExecuteResultMessage = (
  content: KernelExecuteResultMessage['content'],
  parent: KernelHeader | null = null,
): KernelExecuteResultMessage => envelope('execute_result', parent, content) as KernelExecuteResultMessage;

export const makeErrorMessage = (
  content: KernelErrorMessage['content'],
  parent: KernelHeader | null = null,
): KernelErrorMessage => envelope('error', parent, content) as KernelErrorMessage;

export const makeExecuteReplyMessage = (
  content: KernelExecuteReplyMessage['content'],
  parent: KernelHeader | null = null,
): KernelExecuteReplyMessage => envelope('execute_reply', parent, content, 'shell') as KernelExecuteReplyMessage;

export function executionRequestMessage(
  request: KernelExecuteRequest,
  parent: KernelHeader | null,
): KernelExecuteRequestMessage {
  return {
    header: { ...kernelHeader('execute_request'), msg_type: 'execute_request' as const },
    parent_header: parent,
    metadata: {},
    channel: 'shell',
    content: {
      ...(request.code !== undefined ? { code: request.code } : {}),
      ...(request.tool !== undefined ? { tool: request.tool } : {}),
      ...(request.args !== undefined ? { args: request.args } : {}),
      ...(request.silent !== undefined ? { silent: request.silent } : {}),
      store_history: true,
      user_expressions: {},
      allow_stdin: false,
      stop_on_error: true,
    },
  };
}
