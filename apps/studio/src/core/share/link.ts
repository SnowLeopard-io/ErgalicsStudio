// ==========================================================================
// Ergalics Studio — self-contained share links
//
// Legacy share links store the payload in the URL hash (no backend). The
// payload used to carry only name/data/params/scene and hard-coded
// `activePlugin: null`, so opening a link landed on an empty welcome page.
// This module owns the payload shape shared by the generator and the loader,
// and whitelists untrusted fields before they reach the project store.
// ==========================================================================

import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from 'lz-string';
import { DEFAULT_PROJECT_NAME, type Project } from '@/types/project';

export interface ShareOptions {
  data: boolean;
  params: boolean;
  scene: boolean;
}

export interface SharePayload {
  name: string;
  data?: Project['data'];
  params?: Project['state']['parameters'];
  scene?: Project['state']['scene'];
  activePlugin: string | null;
  results: NonNullable<Project['state']['results']>;
  figureSheets: NonNullable<Project['state']['figureSheets']>;
  notebook: Project['state']['notebook'];
  editorSessions: NonNullable<Project['state']['editorSessions']>;
  activeEditorSession: string | null;
  workbenchMode: Project['state']['workbenchMode'];
}

/** Hard ceiling on the decompressed share payload (strings + JSON), bytes. */
export const MAX_SHARE_PAYLOAD_BYTES = 8 * 1024 * 1024;

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export function buildSharePayload(project: Project, options: ShareOptions): SharePayload {
  return {
    name: project.name,
    data: options.data ? project.data : undefined,
    params: options.params ? project.state.parameters : undefined,
    scene: options.scene ? project.state.scene : undefined,
    // These make a shared link open the same *view*, not just the same data.
    activePlugin: project.state.activePlugin ?? null,
    results: project.state.results ?? [],
    figureSheets: project.state.figureSheets ?? [],
    notebook: project.state.notebook ?? null,
    editorSessions: project.state.editorSessions ?? [],
    activeEditorSession: project.state.activeEditorSession ?? null,
    workbenchMode: project.state.workbenchMode ?? 'standard',
  };
}

export function encodeSharePayload(payload: SharePayload): string {
  return compressToEncodedURIComponent(JSON.stringify(payload));
}

/**
 * Decode + sanitize a share payload. Returns null on any malformed input so
 * the caller can bail out instead of persisting attacker-controlled state.
 */
export function decodeSharePayload(
  encoded: string,
  maxBytes = MAX_SHARE_PAYLOAD_BYTES,
): SharePayload | null {
  try {
    const json = decompressFromEncodedURIComponent(encoded);
    if (!json || json.length > maxBytes) return null;
    const raw: unknown = JSON.parse(json);
    if (!isObject(raw)) return null;

    const data = isObject(raw.data) ? raw.data : {};
    const files = Array.isArray(data.files) ? data.files.filter(isObject) : [];
    const params = isObject(raw.params) ? raw.params : {};
    const name = typeof raw.name === 'string' && raw.name.trim()
      ? raw.name.slice(0, 200)
      : DEFAULT_PROJECT_NAME;

    const results = Array.isArray(raw.results) ? raw.results.filter(isObject) : [];
    const figureSheets = Array.isArray(raw.figureSheets) ? raw.figureSheets.filter(isObject) : [];
    const editorSessions = Array.isArray(raw.editorSessions) ? raw.editorSessions.filter(isObject) : [];
    const workbenchMode =
      raw.workbenchMode === 'standard' || raw.workbenchMode === 'flow' ||
      raw.workbenchMode === 'block' || raw.workbenchMode === 'code'
        ? raw.workbenchMode
        : 'standard';

    return {
      name,
      data: { files, processed: data.processed } as unknown as Project['data'],
      params: params as Project['state']['parameters'],
      scene: (isObject(raw.scene) ? raw.scene : null) as Project['state']['scene'],
      activePlugin: typeof raw.activePlugin === 'string' ? raw.activePlugin.slice(0, 200) : null,
      results: results as unknown as SharePayload['results'],
      figureSheets: figureSheets as unknown as SharePayload['figureSheets'],
      notebook: (isObject(raw.notebook) ? raw.notebook : null) as Project['state']['notebook'],
      editorSessions: editorSessions as unknown as SharePayload['editorSessions'],
      activeEditorSession:
        typeof raw.activeEditorSession === 'string' ? raw.activeEditorSession.slice(0, 200) : null,
      workbenchMode,
    };
  } catch {
    return null;
  }
}
