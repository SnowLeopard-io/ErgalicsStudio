// ==========================================================================
// Ergalics Studio — single-file project exchange (v2.6 R3.1 / R3.2)
//
// `.ergalics` is a supplement archive plus the portable parts of a project:
// plugin manifest, notebook cells, a deterministic replay sequence and review
// annotations. Everything is re-digested under one manifest, so a reviewer can
// verify the whole package before opening any of it.
// ==========================================================================

import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import type { Project } from '@/types/project';
import type { KernelId } from '@/core/kernels/protocol';
import { sha256Text } from '@/core/result/hash';
import { hashValue } from '@/core/build/hash';
import {
  buildSupplement,
  verifySupplementBundle,
  type SupplementManifest,
  type SupplementOptions,
  type SupplementVerification,
} from './supplement';

export const ERGALICS_FORMAT = 'ergalics/1';
export const ERGALICS_EXTENSION = '.ergalics';

export interface ErgPluginEntry {
  id: string;
  version: string;
  enabled: boolean;
}

export interface ErgAnnotation {
  id: string;
  /** Notebook cell id or figure id the note is attached to. */
  target: { kind: 'cell' | 'figure'; id: string };
  author: string;
  text: string;
  createdAt: string;
}

export interface ErgReplayStep {
  cellId: string;
  kernel: KernelId | 'auto';
  source: string;
  /** Expected fingerprint of the recorded output, when one was captured. */
  fingerprint?: string;
}

export interface ErgManifest extends SupplementManifest {
  format: string;
  plugins: ErgPluginEntry[];
  notebook: Array<Record<string, unknown>>;
  annotations: ErgAnnotation[];
  replay: ErgReplayStep[];
  /** Review packages open read-only and carry annotations. */
  review: boolean;
}

export interface ErgFileOptions extends SupplementOptions {
  plugins?: readonly ErgPluginEntry[];
  annotations?: readonly ErgAnnotation[];
  /** Build a read-only review package (R3.2). */
  review?: boolean;
  /** Override the replay steps; defaults to the notebook's code cells. */
  replay?: readonly ErgReplayStep[];
}

function replayFromProject(project: Project): ErgReplayStep[] {
  const cells = project.state.notebook?.cells ?? [];
  return cells
    .filter((cell) => cell.type === 'code' && cell.source.trim())
    .map((cell) => {
      const outputs = cell.outputs
        .map((o) => ('text' in o ? o.text : o.entries.map((e) => `${e.name}=${e.preview}`).join('\n')))
        .join('');
      return {
        cellId: cell.id,
        kernel: cell.kernel ?? 'auto',
        source: cell.source,
        ...(outputs ? { fingerprint: sha256Text(outputs) } : {}),
      };
    });
}

/** Build the portable single file. All members are covered by one digest. */
export async function buildErgalicsFile(
  project: Project,
  opts: ErgFileOptions = {},
): Promise<Uint8Array> {
  const base = await buildSupplement(project, {
    ...opts,
    includeProject: true,
    integrity: false,
  });
  const entries = unzipSync(base);
  const raw = entries['manifest.json'];
  if (!raw) throw new Error('supplement base has no manifest');
  const baseManifest = JSON.parse(strFromU8(raw)) as SupplementManifest;

  const replay = (opts.replay ? [...opts.replay] : replayFromProject(project));
  const annotations = opts.annotations ? [...opts.annotations] : [];
  const plugins = opts.plugins ? [...opts.plugins] : [];

  const manifest: ErgManifest = {
    ...baseManifest,
    format: ERGALICS_FORMAT,
    plugins,
    notebook: (project.state.notebook?.cells ?? []) as unknown as Array<Record<string, unknown>>,
    annotations,
    replay,
    review: opts.review === true,
  };

  entries['plugins.json'] = strToU8(JSON.stringify(plugins, null, 2));
  entries['notebook.json'] = strToU8(JSON.stringify(manifest.notebook, null, 2));
  entries['annotations.json'] = strToU8(JSON.stringify(annotations, null, 2));
  entries['replay.json'] = strToU8(JSON.stringify(replay, null, 2));
  for (const path of ['plugins.json', 'notebook.json', 'annotations.json', 'replay.json']) {
    manifest.contents.files.push(path);
  }

  const files = Object.entries(entries)
    .filter(([path]) => path !== 'manifest.json')
    .map(([path, bytes]) => ({ path, bytes: bytes.byteLength, digest: hashValue(strFromU8(bytes)) }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  manifest.integrity = {
    files,
    digest: hashValue({ generator: manifest.generator, projectId: manifest.project.id, files }),
  };
  entries['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  return zipSync(entries, { level: 6 });
}

export interface ErgReadResult {
  manifest: ErgManifest | null;
  issue?: string;
}

/** Parse a `.ergalics` archive without verifying it. */
export function readErgalicsFile(bytes: Uint8Array): ErgReadResult {
  try {
    const entries = unzipSync(bytes);
    const raw = entries['manifest.json'];
    if (!raw) return { manifest: null, issue: 'missing manifest.json' };
    const manifest = JSON.parse(strFromU8(raw)) as ErgManifest;
    if (manifest.format !== ERGALICS_FORMAT) {
      return { manifest: null, issue: `unsupported format: ${String(manifest.format)}` };
    }
    return { manifest };
  } catch (err) {
    return { manifest: null, issue: err instanceof Error ? err.message : String(err) };
  }
}

export interface ErgImport {
  manifest: ErgManifest;
  /** `project.clproj` payload — feed to `loadProjectFromText`. */
  projectText: string;
  /** Workspace-relative files to restore into the imported project. */
  files: Array<{ path: string; content: string }>;
}

/** Open an archive for import. Verification is the caller's responsibility. */
export function importErgalicsFile(bytes: Uint8Array): ErgImport {
  const read = readErgalicsFile(bytes);
  if (!read.manifest) throw new Error(read.issue ?? 'invalid .ergalics file');
  const entries = unzipSync(bytes);
  const project = entries['project.clproj'];
  if (!project) throw new Error('archive has no project.clproj');
  const manifest = read.manifest;
  const files: Array<{ path: string; content: string }> = [];
  for (const path of [...manifest.contents.data, ...manifest.contents.code, ...manifest.contents.files]) {
    const bytesForPath = entries[path];
    if (bytesForPath && path !== 'project.clproj') {
      files.push({ path, content: strFromU8(bytesForPath) });
    }
  }
  return { manifest, projectText: strFromU8(project), files };
}

export interface ErgVerification extends SupplementVerification {
  manifest: ErgManifest | null;
}

/** Verify integrity, embedded audit chain, plan and the portable members. */
export function verifyErgalicsFile(bytes: Uint8Array): ErgVerification {
  const read = readErgalicsFile(bytes);
  if (!read.manifest) {
    return { ok: false, issues: [read.issue ?? 'invalid .ergalics file'], manifest: null, verified: [] };
  }
  const result = verifySupplementBundle(bytes);
  const manifest = result.manifest as ErgManifest | null;
  if (!manifest) return { ...result, manifest: null };
  if (manifest.format !== ERGALICS_FORMAT) result.issues.push('format mismatch');
  if (!Array.isArray(manifest.plugins)) result.issues.push('missing plugin inventory');
  if (!Array.isArray(manifest.notebook)) result.issues.push('missing notebook snapshot');
  if (!Array.isArray(manifest.annotations)) result.issues.push('missing annotations');
  if (!Array.isArray(manifest.replay)) result.issues.push('missing replay sequence');
  for (const step of manifest.replay ?? []) {
    if (typeof step.cellId !== 'string' || typeof step.source !== 'string') {
      result.issues.push('invalid replay step');
    }
  }
  return { ...result, ok: result.issues.length === 0, manifest };
}
