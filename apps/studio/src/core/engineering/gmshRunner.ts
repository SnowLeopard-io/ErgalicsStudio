// ==========================================================================
// Injectable Gmsh runners (no Electron or DOM import at runtime)
// ==========================================================================
//
// Two concrete strategies implement the GmshRunner contract from ./gmshGeneration:
//
//   * createDesktopGmshRunner: forwards a `.geo` script over an injected IPC
//     bridge. The desktop main process owns the Gmsh binary and the channel
//     whitelist; this module only narrows the untyped IPC payloads.
//   * createUploadGmshRunner: browser-only workflow where the user generates
//     the `.msh` outside the app and provides its text (or an async provider).
//
// Neither strategy bundles or downloads a GPL binary.
// ==========================================================================

import type {
  GmshDetection,
  GmshDetectOptions,
  GmshRunner,
  GmshRunOptions,
  GmshRunResult,
} from './gmshGeneration';
import { GmshMeshError } from './gmshGeneration';

/** Minimal shape of Electron's `ipcRenderer.invoke`, intentionally untyped. */
export interface GmshIpcBridge {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
}

export const GMSH_IPC_CHANNELS = {
  run: 'gmsh:run',
  detect: 'gmsh:detect',
} as const;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function parseRunResult(raw: unknown): GmshRunResult {
  const record = asRecord(raw);
  if (!record) throw new GmshMeshError('gmsh:run IPC returned a non-object payload');
  if (record['ok'] === false) {
    const detail = typeof record['error'] === 'string' ? record['error'] : 'unknown IPC error';
    throw new GmshMeshError(`gmsh:run failed: ${detail}`);
  }
  if (typeof record['msh'] !== 'string' || typeof record['log'] !== 'string') {
    throw new GmshMeshError('gmsh:run IPC payload must contain string "msh" and "log" fields');
  }
  return { msh: record['msh'], log: record['log'] };
}

function parseDetection(raw: unknown, fallbackExecutable: string): GmshDetection {
  if (typeof raw === 'boolean') {
    return {
      available: raw,
      status: raw ? 'available' : 'unavailable',
      executable: fallbackExecutable,
      message: `gmsh:detect reported ${raw ? 'available' : 'unavailable'}`,
    };
  }
  const record = asRecord(raw);
  if (!record || typeof record['available'] !== 'boolean') {
    throw new GmshMeshError('gmsh:detect IPC payload must contain a boolean "available" field');
  }
  const status = record['status'] === 'available' || record['status'] === 'unavailable' || record['status'] === 'unknown'
    ? record['status']
    : record['available'] ? 'available' : 'unavailable';
  return {
    available: record['available'],
    status,
    ...(typeof record['executable'] === 'string' ? { executable: record['executable'] } : { executable: fallbackExecutable }),
    ...(typeof record['version'] === 'string' ? { version: record['version'] } : {}),
    message: typeof record['message'] === 'string' ? record['message'] : `gmsh:detect reported ${status}`,
  };
}

/** Desktop runner backed by an injected IPC bridge (the binary stays native). */
export function createDesktopGmshRunner(ipcBridge: GmshIpcBridge): GmshRunner {
  return {
    async run(geo: string, options: GmshRunOptions = {}): Promise<GmshRunResult> {
      const payload = {
        geo,
        ...(options.executable ? { executable: options.executable } : {}),
        ...(options.cwd ? { cwd: options.cwd } : {}),
        ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      };
      return parseRunResult(await ipcBridge.invoke(GMSH_IPC_CHANNELS.run, payload));
    },
    async detect(options: GmshDetectOptions = {}): Promise<GmshDetection> {
      const executable = options.executable ?? 'gmsh';
      return parseDetection(await ipcBridge.invoke(GMSH_IPC_CHANNELS.detect, { executable }), executable);
    },
  };
}

/** Browser-side runner that consumes a `.msh` produced outside the app. */
export interface UploadGmshRunner extends GmshRunner {
  /** Store the text of a user-supplied ASCII `.msh` file. */
  provideMsh(msh: string): void;
  /** Optional async provider (e.g. `<input type="file">` + `File.text()`). */
  setMshProvider(provider: () => Promise<string> | string): void;
  readonly hasMsh: boolean;
}

export function createUploadGmshRunner(initialMsh = ''): UploadGmshRunner {
  let stored = initialMsh;
  let provider: (() => Promise<string> | string) | undefined;
  return {
    get hasMsh(): boolean {
      return stored.length > 0 || provider !== undefined;
    },
    provideMsh(msh: string): void {
      if (typeof msh !== 'string' || msh.length === 0) {
        throw new GmshMeshError('provideMsh: expected non-empty .msh text');
      }
      stored = msh;
      provider = undefined;
    },
    setMshProvider(next: () => Promise<string> | string): void {
      provider = next;
    },
    async run(): Promise<GmshRunResult> {
      const msh = provider ? await provider() : stored;
      if (typeof msh !== 'string' || msh.length === 0) {
        throw new GmshMeshError('no .msh supplied; call provideMsh() or setMshProvider() first');
      }
      return {
        msh,
        log: 'browser upload runner: the .geo script is generated for reference only; no Gmsh binary was invoked.',
      };
    },
    async detect(): Promise<GmshDetection> {
      return {
        available: false,
        status: 'unavailable',
        message: 'browser upload runner has no local Gmsh binary; the user supplies a pre-generated .msh',
      };
    },
  };
}
