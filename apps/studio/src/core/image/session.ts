// ==========================================================================
// Ergalics Studio — per-project image editor session persistence
//
// The editor draft (base raster + undoable action log + annotations + tool
// parameters) is stored inside the project's own VFS workspace, so switching
// projects or reopening the editor restores exactly that project's state
// without leaking into another one. Hidden files under runs/ keep the draft
// out of the exported figures/ directory.
// ==========================================================================

import { getVfs, type Vfs } from '@/core/vfs';
import { joinVfsPath } from '@/core/vfs/path';
import { getProjectRepoPath } from '@/stores/projectStore';
import type { Project } from '@/types/project';
import type { AdjustParams, EditAction, FillMethod, Rect } from './edit';

export type ImageEditorToolId =
  | 'pan' | 'select' | 'brush' | 'eraser' | 'clone' | 'repair'
  | 'rect' | 'arrow' | 'text' | 'scalebar';
export type ImageEditorExportFormat = 'png' | 'jpeg' | 'webp';

export const SESSION_DIR = 'runs';
export const SESSION_META = '.image-editor-session.json';
export const SESSION_BASE = '.image-editor-base.png';

export interface ImageEditorSessionData {
  version: 1;
  sourceName: string;
  actions: EditAction[];
  cursor: number;
  selection: Rect | null;
  selectedAnnotationId: string | null;
  tool: ImageEditorToolId;
  brushSize: number;
  hardness: number;
  opacity: number;
  color: string;
  background: string;
  fill: FillMethod;
  adjust: AdjustParams;
  strokeWidth: number;
  label: string;
  fontSize: number;
  pxPerUnit: number;
  barLength: number;
  unitLabel: string;
  exportFormat: ImageEditorExportFormat;
  savedAt: number;
}

const TOOLS: readonly ImageEditorToolId[] = [
  'pan', 'select', 'brush', 'eraser', 'clone', 'repair', 'rect', 'arrow', 'text', 'scalebar',
];
const FILLS: readonly FillMethod[] = ['inpaint', 'background', 'shift'];
const FORMATS: readonly ImageEditorExportFormat[] = ['png', 'jpeg', 'webp'];

function sanitize(raw: unknown): ImageEditorSessionData | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Partial<ImageEditorSessionData>;
  if (d.version !== 1 || !Array.isArray(d.actions) || typeof d.cursor !== 'number') return null;
  const cursor = Math.max(0, Math.min(d.actions.length, Math.round(d.cursor)));
  const defaultAdjust: AdjustParams = {
    brightness: 0, contrast: 0, gamma: 1, grayscale: false, invert: false, threshold: null,
  };
  return {
    version: 1,
    sourceName: typeof d.sourceName === 'string' ? d.sourceName : 'image',
    actions: d.actions,
    cursor,
    selection: d.selection && typeof d.selection === 'object'
      ? { x: Number(d.selection.x) || 0, y: Number(d.selection.y) || 0,
          w: Math.max(0, Number(d.selection.w) || 0), h: Math.max(0, Number(d.selection.h) || 0) }
      : null,
    selectedAnnotationId: typeof d.selectedAnnotationId === 'string' ? d.selectedAnnotationId : null,
    tool: TOOLS.includes(d.tool as ImageEditorToolId) ? d.tool as ImageEditorToolId : 'select',
    brushSize: Number.isFinite(d.brushSize) ? Number(d.brushSize) : 24,
    hardness: Number.isFinite(d.hardness) ? Number(d.hardness) : 0.7,
    opacity: Number.isFinite(d.opacity) ? Number(d.opacity) : 1,
    color: typeof d.color === 'string' ? d.color : '#d62728',
    background: typeof d.background === 'string' ? d.background : '#ffffff',
    fill: FILLS.includes(d.fill as FillMethod) ? d.fill as FillMethod : 'inpaint',
    adjust: d.adjust && typeof d.adjust === 'object' ? { ...defaultAdjust, ...d.adjust } : defaultAdjust,
    strokeWidth: Number.isFinite(d.strokeWidth) ? Number(d.strokeWidth) : 3,
    label: typeof d.label === 'string' ? d.label : 'A',
    fontSize: Number.isFinite(d.fontSize) ? Number(d.fontSize) : 24,
    pxPerUnit: Number.isFinite(d.pxPerUnit) ? Number(d.pxPerUnit) : 10,
    barLength: Number.isFinite(d.barLength) ? Number(d.barLength) : 50,
    unitLabel: typeof d.unitLabel === 'string' ? d.unitLabel : 'µm',
    exportFormat: FORMATS.includes(d.exportFormat as ImageEditorExportFormat)
      ? d.exportFormat as ImageEditorExportFormat : 'png',
    savedAt: Number.isFinite(d.savedAt) ? Number(d.savedAt) : 0,
  };
}

function paths(project: Project) {
  const root = getProjectRepoPath(project);
  return {
    root,
    meta: joinVfsPath(SESSION_DIR, SESSION_META),
    base: joinVfsPath(SESSION_DIR, SESSION_BASE),
  };
}

/** Save the current draft for `project`. Best-effort: storage errors are surfaced to caller. */
export async function saveImageEditorSession(
  project: Project,
  data: ImageEditorSessionData,
  basePng: Uint8Array,
  vfs: Vfs = getVfs(),
): Promise<void> {
  const { root, meta, base } = paths(project);
  await vfs.writeFileBinary(root, base, basePng);
  await vfs.writeFile(root, meta, JSON.stringify(data));
}

/** Load the draft belonging to `project`, or null when none exists / is corrupt. */
export async function loadImageEditorSession(
  project: Project,
  vfs: Vfs = getVfs(),
): Promise<{ data: ImageEditorSessionData; basePng: Uint8Array } | null> {
  const { root, meta, base } = paths(project);
  try {
    const [metaText, basePng] = await Promise.all([
      vfs.readFile(root, meta),
      vfs.readFileBinary(root, base),
    ]);
    const data = sanitize(JSON.parse(metaText));
    if (!data || basePng.byteLength === 0) return null;
    return { data, basePng };
  } catch {
    return null;
  }
}

/** Drop a project's editor draft (e.g. when resetting the session). */
export async function clearImageEditorSession(
  project: Project,
  vfs: Vfs = getVfs(),
): Promise<void> {
  const { root, meta, base } = paths(project);
  await Promise.allSettled([
    vfs.deleteEntry(root, meta, false),
    vfs.deleteEntry(root, base, false),
  ]);
}
