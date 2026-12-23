// ==========================================================================
// Ergalics Studio — raster image editor & annotation toolkit
//
// Covers the bitmap half of the publication workflow that Figure Studio
// (vector charts) does not: crop / rotate / flip / resize, tone adjustments,
// brush / eraser / clone stamp, selection move & delete, local inpainting,
// and editable vector annotations (rectangle, arrow, text, scale bar).
// Everything runs through core/image/edit.ts; exports go to workspace
// figures/ alongside a deterministic provenance sidecar. Pointer events
// support mouse, pen and touch (pinch zoom, two-finger pan, space pan).
// ==========================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Input, Select, Slider } from '@ergalics/ui';
import { useT } from '@/i18n';
import { ToolShell } from '@/components/ToolShell';
import { PageHead } from '@/pages/research/ResearchPageHead';
import { useAppStore } from '@/stores/appStore';
import { getProjectRepoPath, useProjectStore } from '@/stores/projectStore';
import { getVfs } from '@/core/vfs';
import { downloadBlob } from '@/core/download';
import { safeArtifactStem, saveBinaryArtifact, saveTextArtifact } from '@/core/workspace-artifacts';
import { imageMime, listWorkspaceImages, type WorkspaceImage } from '@/core/workspace/images';
import {
  loadImageEditorSession,
  saveImageEditorSession,
  type ImageEditorExportFormat,
  type ImageEditorSessionData,
  type ImageEditorToolId,
} from '@/core/image/session';
import {
  applyCommand,
  buildEditSidecar,
  collectAnnotations,
  DEFAULT_ADJUST,
  emptyEditorState,
  hitTestAnnotation,
  moveAnnotation,
  normalizeRect,
  pushAction,
  redo,
  renderRaster,
  undo,
  type AdjustParams,
  type Annotation,
  type EditCommand,
  type EditorState,
  type FillMethod,
  type Point,
  type RasterImage,
  type Rect,
  type Rgb,
} from '@/core/image/edit';
import {
  canvasToBlob,
  composeCanvas,
  decodeToRaster,
  drawAnnotations,
  drawSelection,
} from './imageEditorCanvas';
import { ColorField } from './imageEditorColor';

type ToolId = ImageEditorToolId;
type ExportFormat = ImageEditorExportFormat;
type InspectorTab = 'tool' | 'tone' | 'annotations';

const EXPORT_EXT: Record<ExportFormat, string> = { png: 'png', jpeg: 'jpg', webp: 'webp' };
const EXPORT_MIME: Record<ExportFormat, string> = {
  png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp',
};

type Drag =
  | { kind: 'pan'; lastClient: Point }
  | { kind: 'select-rect'; start: Point; current: Point }
  | { kind: 'repair-rect'; start: Point; current: Point }
  | { kind: 'stroke'; points: Point[] }
  | { kind: 'move-pixels'; start: Point; last: Point; rect: Rect }
  | { kind: 'move-annotation'; start: Point; last: Point; id: string; original: Annotation[] }
  | { kind: 'draw-annotation'; start: Point; current: Point };

interface Gesture {
  distance: number;
  center: Point;
  zoom: number;
  scrollLeft: number;
  scrollTop: number;
}

const clampZoom = (v: number): number => Math.max(0.1, Math.min(4, v));

const hexToRgb = (hex: string): Rgb => ({
  r: parseInt(hex.slice(1, 3), 16) || 0,
  g: parseInt(hex.slice(3, 5), 16) || 0,
  b: parseInt(hex.slice(5, 7), 16) || 0,
  a: 255,
});

const rgbToHex = (c: Rgb): string =>
  `#${[c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Date.now());

function ToolGlyph({ id }: { id: ToolId }) {
  const common = {
    width: 15, height: 15, viewBox: '0 0 20 20', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const, 'aria-hidden': true,
  };
  switch (id) {
    case 'pan': return <svg {...common}><path d="M7 9V5.5a1.5 1.5 0 0 1 3 0V9m0-1.5a1.5 1.5 0 0 1 3 0V10m0-1a1.5 1.5 0 0 1 3 0v4a4 4 0 0 1-4 4H9a4 4 0 0 1-3.5-2L4 12.5a1.4 1.4 0 0 1 2.3-1.6L7 12" /></svg>;
    case 'select': return <svg {...common}><rect x="3" y="3" width="14" height="14" strokeDasharray="3 2" /></svg>;
    case 'brush': return <svg {...common}><path d="M14.5 3.5l2 2-7 7-3 1 1-3 7-7zM6 14c-1.5 0-2 1.5-2 3h3c1.5 0 2-1.5 2-3" /></svg>;
    case 'eraser': return <svg {...common}><path d="M4 13l7-7 5 5-5 5H7l-3-3zM10 16h7" /></svg>;
    case 'clone': return <svg {...common}><circle cx="7" cy="7" r="3" /><circle cx="13" cy="13" r="3" /><path d="M7 10v3m3-6h3" /></svg>;
    case 'repair': return <svg {...common}><path d="M3 10h4l2-4 3 8 2-4h3" /></svg>;
    case 'rect': return <svg {...common}><rect x="3" y="4" width="14" height="12" /></svg>;
    case 'arrow': return <svg {...common}><path d="M3 16L16 4m0 0h-5m5 0v5" /></svg>;
    case 'text': return <svg {...common}><path d="M4 5h12M10 5v11M7 16h6" /></svg>;
    case 'scalebar': return <svg {...common}><path d="M3 13h14M3 10v6M17 10v6M4 7h6" /></svg>;
  }
}

export function ImageEditorPage() {
  const tt = useT();
  const project = useProjectStore((s) => s.project);
  const notify = useAppStore((s) => s.notify);

  const [base, setBase] = useState<RasterImage | null>(null);
  const [state, setState] = useState<EditorState>(emptyEditorState);
  const [selection, setSelection] = useState<Rect | null>(null);
  const [tool, setTool] = useState<ToolId>('select');
  const [zoom, setZoom] = useState(0); // 0 = auto-fit viewport
  const [fitZoom, setFitZoom] = useState(1);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('tool');

  const [brushSize, setBrushSize] = useState(24);
  const [hardness, setHardness] = useState(0.7);
  const [opacity, setOpacity] = useState(1);
  const [color, setColor] = useState('#d62728');
  const [background, setBackground] = useState('#ffffff');
  const [fill, setFill] = useState<FillMethod>('inpaint');

  const [adjust, setAdjust] = useState<AdjustParams>(DEFAULT_ADJUST);
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [label, setLabel] = useState('A');
  const [fontSize, setFontSize] = useState(24);
  const [pxPerUnit, setPxPerUnit] = useState(10);
  const [barLength, setBarLength] = useState(50);
  const [unitLabel, setUnitLabel] = useState('µm');
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);

  const [exportFormat, setExportFormat] = useState<ExportFormat>('png');
  const [sourceName, setSourceName] = useState('image');
  const [workspaceImages, setWorkspaceImages] = useState<WorkspaceImage[]>([]);
  const [workspacePath, setWorkspacePath] = useState('');
  const [showWorkspacePicker, setShowWorkspacePicker] = useState(false);

  const [draftCommand, setDraftCommand] = useState<EditCommand | null>(null);
  const [draftAnnotations, setDraftAnnotations] = useState<Annotation[] | null>(null);
  const [draftSelection, setDraftSelection] = useState<Rect | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const cloneSourceRef = useRef<Point | null>(null);
  const activePointersRef = useRef(new Map<number, Point>());
  const gestureRef = useRef<Gesture | null>(null);
  const spaceHeldRef = useRef(false);
  const baseBytesRef = useRef<Uint8Array | null>(null);
  const sessionReadyRef = useRef(false);

  const raster = useMemo(() => (base ? renderRaster(base, state) : null), [base, state]);
  const displayRaster = useMemo(
    () => (raster && draftCommand ? applyCommand(raster, draftCommand) : raster),
    [raster, draftCommand],
  );
  const annotations = useMemo(() => collectAnnotations(state), [state]);
  const visibleAnnotations = draftAnnotations ?? annotations;
  const effectiveZoom = zoom > 0 ? zoom : fitZoom;

  // Auto-fit whenever the image or viewport size changes.
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || !displayRaster) return;
    const recalc = () => {
      const z = Math.min(1, (vp.clientWidth - 32) / displayRaster.width, (vp.clientHeight - 32) / displayRaster.height);
      setFitZoom(clampZoom(z));
    };
    recalc();
    const ro = new ResizeObserver(recalc);
    ro.observe(vp);
    return () => ro.disconnect();
  }, [displayRaster]);

  const refreshWorkspaceImages = useCallback(async () => {
    if (!project) { setWorkspaceImages([]); return; }
    try {
      const all = await listWorkspaceImages(getProjectRepoPath(project));
      setWorkspaceImages(all.filter((f) => {
        const mime = imageMime(f.path);
        return mime !== null && mime !== 'image/svg+xml';
      }));
    } catch (err) {
      notify('error', tt('ie.load_failed', { message: err instanceof Error ? err.message : String(err) }));
    }
  }, [project, notify, tt]);

  useEffect(() => { void refreshWorkspaceImages(); }, [refreshWorkspaceImages]);

  // Per-project session restore: the VFS workspace is already root-scoped by
  // project, so switching projects loads (or starts) an isolated draft.
  useEffect(() => {
    let cancelled = false;
    sessionReadyRef.current = false;
    const clear = () => {
      setBase(null);
      setState(emptyEditorState());
      setSelection(null);
      setSelectedAnnotationId(null);
      setSourceName('image');
      baseBytesRef.current = null;
    };
    if (!project) { clear(); return; }
    void loadImageEditorSession(project).then(async (saved) => {
      if (cancelled) return;
      if (saved) {
        const { raster: img } = await decodeToRaster(saved.basePng, 'image/png');
        if (cancelled) return;
        const d = saved.data;
        baseBytesRef.current = saved.basePng;
        setBase(img);
        setState({ actions: d.actions, cursor: d.cursor });
        setSelection(d.selection);
        setSelectedAnnotationId(d.selectedAnnotationId);
        setSourceName(d.sourceName);
        setTool(d.tool);
        setBrushSize(d.brushSize);
        setHardness(d.hardness);
        setOpacity(d.opacity);
        setColor(d.color);
        setBackground(d.background);
        setFill(d.fill);
        setAdjust(d.adjust);
        setStrokeWidth(d.strokeWidth);
        setLabel(d.label);
        setFontSize(d.fontSize);
        setPxPerUnit(d.pxPerUnit);
        setBarLength(d.barLength);
        setUnitLabel(d.unitLabel);
        setExportFormat(d.exportFormat);
        setZoom(0);
      } else {
        clear();
      }
      sessionReadyRef.current = true;
    }).catch(() => {
      if (!cancelled) { clear(); sessionReadyRef.current = true; }
    });
    return () => { cancelled = true; };
  }, [project]);

  const loadRaster = useCallback((img: RasterImage, name: string, downscaled: boolean) => {
    setBase(img);
    setState(emptyEditorState());
    setSelection(null);
    setDraftCommand(null);
    setDraftAnnotations(null);
    setDraftSelection(null);
    setSelectedAnnotationId(null);
    cloneSourceRef.current = null;
    baseBytesRef.current = null;
    setSourceName(name);
    setZoom(0);
    if (downscaled) notify('error', tt('ie.dimensions', { w: img.width, h: img.height }));
  }, [notify, tt]);

  const openLocal = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { raster: img, downscaled } = await decodeToRaster(file);
      loadRaster(img, file.name, downscaled);
      notify('success', tt('ie.loaded', { path: file.name }));
    } catch (err) {
      notify('error', tt('ie.load_failed', { message: err instanceof Error ? err.message : String(err) }));
    }
  };

  const openWorkspaceImage = async (path: string) => {
    if (!project || !path) return;
    try {
      const bytes = await getVfs().readFileBinary(getProjectRepoPath(project), path);
      const { raster: img, downscaled } = await decodeToRaster(bytes, imageMime(path) ?? undefined);
      loadRaster(img, path.split('/').pop() ?? path, downscaled);
      notify('success', tt('ie.loaded', { path }));
    } catch (err) {
      notify('error', tt('ie.load_failed', { message: err instanceof Error ? err.message : String(err) }));
    }
  };

  const commitCommand = useCallback((command: EditCommand) => {
    setState((s) => pushAction(s, { kind: 'command', command }));
  }, []);

  const commitAnnotations = useCallback((next: Annotation[]) => {
    setState((s) => pushAction(s, { kind: 'annotations', annotations: next }));
  }, []);

  // Debounced autosave into the active project's workspace.
  useEffect(() => {
    if (!project || !sessionReadyRef.current || !base) return;
    const timer = setTimeout(() => {
      void (async () => {
        let bytes = baseBytesRef.current;
        if (!bytes) {
          const blob = await canvasToBlob(composeCanvas(base, []), 'png');
          bytes = new Uint8Array(await blob.arrayBuffer());
          baseBytesRef.current = bytes;
        }
        const data: ImageEditorSessionData = {
          version: 1,
          sourceName,
          actions: state.actions,
          cursor: state.cursor,
          selection,
          selectedAnnotationId,
          tool,
          brushSize,
          hardness,
          opacity,
          color,
          background,
          fill,
          adjust,
          strokeWidth,
          label,
          fontSize,
          pxPerUnit,
          barLength,
          unitLabel,
          exportFormat,
          savedAt: Date.now(),
        };
        try {
          await saveImageEditorSession(project, data, bytes);
        } catch {
          /* Best-effort draft persistence: quota/private-mode errors do not block editing. */
        }
      })();
    }, 300);
    return () => clearTimeout(timer);
  }, [project, base, state, selection, selectedAnnotationId, sourceName, tool,
    brushSize, hardness, opacity, color, background, fill, adjust, strokeWidth,
    label, fontSize, pxPerUnit, barLength, unitLabel, exportFormat]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !displayRaster) return;
    canvas.width = displayRaster.width;
    canvas.height = displayRaster.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(
      new ImageData(displayRaster.data, displayRaster.width, displayRaster.height),
      0, 0,
    );
    drawAnnotations(ctx, visibleAnnotations, selectedAnnotationId);
    drawSelection(ctx, draftSelection ?? selection, effectiveZoom);
  }, [displayRaster, visibleAnnotations, selectedAnnotationId, draftSelection, selection, effectiveZoom]);

  const toImagePoint = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / effectiveZoom,
      y: (e.clientY - rect.top) / effectiveZoom,
    };
  };

  const strokeDraft = (points: Point[]): EditCommand | null => {
    const first = points[0];
    if (!first) return null;
    if (tool === 'clone') {
      return {
        kind: 'clone',
        stroke: {
          points, source: cloneSourceRef.current ?? first,
          size: brushSize, hardness, opacity,
          clip: selection ?? undefined,
        },
      };
    }
    return {
      kind: 'brush',
      stroke: {
        tool: tool === 'eraser' ? 'eraser' : 'brush',
        points, size: brushSize, hardness, opacity,
        color: tool === 'eraser' ? { r: 0, g: 0, b: 0, a: 0 } : hexToRgb(color),
      },
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!raster) return;
    const pointers = activePointersRef.current;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);

    if (pointers.size === 2) {
      dragRef.current = null;
      setDraftCommand(null);
      setDraftAnnotations(null);
      setDraftSelection(null);
      const [p1, p2] = Array.from(pointers.values());
      const vp = viewportRef.current;
      if (p1 && p2 && vp) {
        gestureRef.current = {
          distance: Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
          center: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 },
          zoom: effectiveZoom,
          scrollLeft: vp.scrollLeft,
          scrollTop: vp.scrollTop,
        };
      }
      return;
    }
    if (pointers.size > 2) return;

    if (tool === 'pan' || spaceHeldRef.current) {
      dragRef.current = { kind: 'pan', lastClient: { x: e.clientX, y: e.clientY } };
      return;
    }

    const p = toImagePoint(e);
    const tolerance = (e.pointerType === 'touch' ? 18 : 8) / effectiveZoom;
    const inSelection = (r: Rect | null) => !!r
      && p.x >= r.x && p.x <= r.x + r.w
      && p.y >= r.y && p.y <= r.y + r.h;

    // Clicking empty canvas always dismisses an existing selection.
    if (selection && !inSelection(selection)) setSelection(null);

    if (tool === 'clone' && (e.altKey || !cloneSourceRef.current)) {
      cloneSourceRef.current = p;
      return;
    }

    if (tool === 'select') {
      const hit = hitTestAnnotation(annotations, p, tolerance);
      if (hit) {
        setSelectedAnnotationId(hit.id);
        dragRef.current = { kind: 'move-annotation', start: p, last: p, id: hit.id, original: annotations };
        return;
      }
      setSelectedAnnotationId(null);
      if (selection && inSelection(selection)) {
        dragRef.current = { kind: 'move-pixels', start: p, last: p, rect: selection };
        return;
      }
      dragRef.current = { kind: 'select-rect', start: p, current: p };
      setDraftSelection({ x: p.x, y: p.y, w: 0, h: 0 });
      return;
    }

    if (tool === 'repair') {
      if (selection && inSelection(selection)) {
        commitCommand({ kind: 'repair', rect: selection, method: fill, background: hexToRgb(background) });
        return;
      }
      dragRef.current = { kind: 'repair-rect', start: p, current: p };
      setDraftSelection({ x: p.x, y: p.y, w: 0, h: 0 });
      return;
    }

    if (tool === 'brush' || tool === 'eraser' || tool === 'clone') {
      if (tool === 'clone' && !cloneSourceRef.current) return;
      dragRef.current = { kind: 'stroke', points: [p] };
      setDraftCommand(strokeDraft([p]));
      return;
    }

    if (tool === 'text' || tool === 'scalebar') {
      const common = { id: newId(), color: hexToRgb(color), strokeWidth };
      const annotation: Annotation = tool === 'text'
        ? { ...common, kind: 'text', at: p, text: label, size: fontSize }
        : { ...common, kind: 'scalebar', at: p, pxPerUnit: Math.max(0.01, pxPerUnit), length: barLength, unitLabel };
      commitAnnotations([...annotations, annotation]);
      setSelectedAnnotationId(annotation.id);
      return;
    }

    dragRef.current = { kind: 'draw-annotation', start: p, current: p };
    setDraftSelection({ x: p.x, y: p.y, w: 0, h: 0 });
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pointers = activePointersRef.current;
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size >= 2) {
      const g = gestureRef.current;
      const vp = viewportRef.current;
      if (!g || !vp) return;
      const [p1, p2] = Array.from(pointers.values());
      if (!p1 || !p2) return;
      const distance = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const center = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      const rect = vp.getBoundingClientRect();
      const imgX = (g.center.x - rect.left + g.scrollLeft) / g.zoom;
      const imgY = (g.center.y - rect.top + g.scrollTop) / g.zoom;
      const next = clampZoom(g.zoom * distance / g.distance);
      setZoom(next);
      requestAnimationFrame(() => {
        vp.scrollLeft = imgX * next - (center.x - rect.left);
        vp.scrollTop = imgY * next - (center.y - rect.top);
      });
      return;
    }

    const drag = dragRef.current;
    if (!drag) return;
    if (drag.kind === 'pan') {
      const vp = viewportRef.current;
      if (vp) {
        vp.scrollLeft -= e.clientX - drag.lastClient.x;
        vp.scrollTop -= e.clientY - drag.lastClient.y;
      }
      drag.lastClient = { x: e.clientX, y: e.clientY };
      return;
    }

    const p = toImagePoint(e);
    if (drag.kind === 'stroke') {
      const last = drag.points[drag.points.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 0.75) {
        drag.points.push(p);
        setDraftCommand(strokeDraft(drag.points));
      }
    } else if (drag.kind === 'select-rect' || drag.kind === 'repair-rect') {
      drag.current = p;
      setDraftSelection(normalizeRect(drag.start, p));
    } else if (drag.kind === 'move-pixels') {
      drag.last = p;
      const dx = Math.round(p.x - drag.start.x);
      const dy = Math.round(p.y - drag.start.y);
      setDraftCommand({ kind: 'move', rect: drag.rect, dx, dy, fill, background: hexToRgb(background) });
    } else if (drag.kind === 'move-annotation') {
      drag.last = p;
      const dx = p.x - drag.start.x;
      const dy = p.y - drag.start.y;
      setDraftAnnotations(drag.original.map((a) => (a.id === drag.id ? moveAnnotation(a, dx, dy) : a)));
    } else if (drag.kind === 'draw-annotation') {
      drag.current = p;
      setDraftSelection(normalizeRect(drag.start, p));
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) gestureRef.current = null;
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;

    if (drag.kind === 'pan') {
      // Scroll was applied incrementally during pointermove.
    } else if (drag.kind === 'stroke') {
      const command = strokeDraft(drag.points);
      if (command) commitCommand(command);
    } else if (drag.kind === 'select-rect') {
      const r = normalizeRect(drag.start, drag.current);
      setSelection(r.w >= 2 && r.h >= 2 ? r : null);
    } else if (drag.kind === 'repair-rect') {
      const r = normalizeRect(drag.start, drag.current);
      if (r.w >= 2 && r.h >= 2) {
        commitCommand({ kind: 'repair', rect: r, method: fill, background: hexToRgb(background) });
        setSelection(r);
      }
    } else if (drag.kind === 'move-pixels') {
      const dx = Math.round(drag.last.x - drag.start.x);
      const dy = Math.round(drag.last.y - drag.start.y);
      if (dx || dy) {
        commitCommand({ kind: 'move', rect: drag.rect, dx, dy, fill, background: hexToRgb(background) });
        setSelection({ ...drag.rect, x: drag.rect.x + dx, y: drag.rect.y + dy });
      }
    } else if (drag.kind === 'move-annotation') {
      const dx = drag.last.x - drag.start.x;
      const dy = drag.last.y - drag.start.y;
      if (dx || dy) {
        commitAnnotations(drag.original.map((a) => (a.id === drag.id ? moveAnnotation(a, dx, dy) : a)));
      }
    } else if (drag.kind === 'draw-annotation') {
      const r = normalizeRect(drag.start, drag.current);
      if (r.w >= 2 && r.h >= 2) {
        const common = { id: newId(), color: hexToRgb(color), strokeWidth };
        const annotation: Annotation = tool === 'rect'
          ? { ...common, kind: 'rect', rect: r, label: label || undefined }
          : { ...common, kind: 'arrow', from: drag.start, to: drag.current };
        commitAnnotations([...annotations, annotation]);
        setSelectedAnnotationId(annotation.id);
      }
    }
    setDraftCommand(null);
    setDraftAnnotations(null);
    setDraftSelection(null);
  };

  // Wheel zoom anchored at the cursor (non-passive listener so page does not scroll).
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || !displayRaster) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      const imgX = (e.clientX - rect.left + vp.scrollLeft) / effectiveZoom;
      const imgY = (e.clientY - rect.top + vp.scrollTop) / effectiveZoom;
      const next = clampZoom(effectiveZoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12));
      setZoom(next);
      requestAnimationFrame(() => {
        vp.scrollLeft = imgX * next - (e.clientX - rect.left);
        vp.scrollTop = imgY * next - (e.clientY - rect.top);
      });
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, [displayRaster, effectiveZoom]);

  const deleteSelection = useCallback(() => {
    if (!selection) return;
    commitCommand({ kind: 'repair', rect: selection, method: fill, background: hexToRgb(background) });
  }, [selection, fill, background, commitCommand]);

  const deleteSelectedAnnotation = useCallback(() => {
    if (!selectedAnnotationId) return;
    commitAnnotations(annotations.filter((a) => a.id !== selectedAnnotationId));
    setSelectedAnnotationId(null);
  }, [selectedAnnotationId, annotations, commitAnnotations]);

  // Undo / redo / delete shortcuts, ignoring text inputs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (e.code === 'Space') {
        spaceHeldRef.current = true;
        e.preventDefault();
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setState((s) => (e.shiftKey ? redo(s) : undo(s)));
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        setState(redo);
      } else if (e.key === 'Escape') {
        setSelection(null);
        setSelectedAnnotationId(null);
        setDraftSelection(null);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedAnnotationId) { e.preventDefault(); deleteSelectedAnnotation(); }
        else if (selection) { e.preventDefault(); deleteSelection(); }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceHeldRef.current = false;
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [selectedAnnotationId, selection, deleteSelectedAnnotation, deleteSelection]);

  const fitToViewport = () => {
    setZoom(0);
    requestAnimationFrame(() => {
      const vp = viewportRef.current;
      if (vp) { vp.scrollLeft = 0; vp.scrollTop = 0; }
    });
  };

  const zoomBy = (factor: number) => {
    const vp = viewportRef.current;
    if (!vp) return;
    const cx = vp.clientWidth / 2;
    const cy = vp.clientHeight / 2;
    const imgX = (vp.scrollLeft + cx) / effectiveZoom;
    const imgY = (vp.scrollTop + cy) / effectiveZoom;
    const next = clampZoom(effectiveZoom * factor);
    setZoom(next);
    requestAnimationFrame(() => {
      vp.scrollLeft = imgX * next - cx;
      vp.scrollTop = imgY * next - cy;
    });
  };

  const makeExportBlob = async (): Promise<Blob> => {
    if (!displayRaster) throw new Error('no image');
    return canvasToBlob(composeCanvas(displayRaster, annotations), exportFormat);
  };

  const filename = `${safeArtifactStem(sourceName.replace(/\.[^.]+$/, ''), 'image')}-edited.${EXPORT_EXT[exportFormat]}`;

  const saveToWorkspace = async () => {
    if (!project) { notify('error', tt('ie.need_project')); return; }
    try {
      const blob = await makeExportBlob();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const path = await saveBinaryArtifact(project, 'figures', filename, bytes);
      await saveTextArtifact(project, 'figures', `${filename}.edit.json`, buildEditSidecar(sourceName, state));
      notify('success', tt('ie.saved', { path }));
    } catch (err) {
      notify('error', tt('ie.save_failed', { message: err instanceof Error ? err.message : String(err) }));
    }
  };

  const downloadImage = async () => {
    try {
      await downloadBlob(filename, await makeExportBlob(), EXPORT_MIME[exportFormat]);
    } catch (err) {
      notify('error', tt('ie.save_failed', { message: err instanceof Error ? err.message : String(err) }));
    }
  };

  const applyGeometry = (command: EditCommand) => {
    commitCommand(command);
    setSelection(null);
    setSelectedAnnotationId(null);
  };

  const chooseTool = (id: ToolId) => {
    setTool(id);
    setInspectorTab('tool');
  };

  const toolButton = (id: ToolId, labelKey: Parameters<ReturnType<typeof useT>>[0]) => (
    <Button key={id} size="sm" className="ie-tool-btn"
      active={tool === id} aria-pressed={tool === id} onClick={() => chooseTool(id)}>
      <ToolGlyph id={id} />
      <span>{tt(labelKey)}</span>
    </Button>
  );

  const isPaintTool = tool === 'brush' || tool === 'eraser' || tool === 'clone';
  const isAnnotationTool = tool === 'rect' || tool === 'arrow' || tool === 'text' || tool === 'scalebar';
  const hint = tool === 'clone' ? tt('ie.clone_hint')
    : isAnnotationTool ? tt('ie.annotation_hint')
      : selection ? tt('ie.selection.hint') : tt('ie.touch_hint');

  return (
    <ToolShell
      toolId="image-editor"
      headerExtra={
        <>
          <Button size="sm" onClick={() => fileInputRef.current?.click()}>{tt('ie.open_local')}</Button>
          <Button size="sm" onClick={() => { setShowWorkspacePicker((v) => !v); void refreshWorkspaceImages(); }}>
            {tt('ie.open_workspace')}
          </Button>
          <Button size="sm" variant="primary" disabled={!displayRaster} onClick={() => void saveToWorkspace()}>
            {tt('ie.save_workspace')}
          </Button>
          <Button size="sm" disabled={!displayRaster} onClick={() => void downloadImage()}>
            {tt('ie.download')}
          </Button>
        </>
      }
    >
      <div className="ie-page">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        aria-label="Open image file"
        hidden
        onChange={(e) => { void openLocal(e.target.files?.[0]); e.target.value = ''; }}
      />
      <PageHead toolId="image-editor">
        <span className="ie-source-name" title={sourceName}>{sourceName}</span>
      </PageHead>

      {showWorkspacePicker && (
        <div className="ie-workspace-picker">
          <Select value={workspacePath} onChange={(e) => setWorkspacePath(e.target.value)}>
            <option value="">{workspaceImages.length ? tt('ie.open_workspace') : tt('ie.no_workspace_images')}</option>
            {workspaceImages.map((img) => (
              <option key={img.path} value={img.path}>{img.path}</option>
            ))}
          </Select>
          <Button size="sm" disabled={!workspacePath} onClick={() => void openWorkspaceImage(workspacePath)}>
            {tt('ie.open_workspace')}
          </Button>
        </div>
      )}

      {!displayRaster ? (
        <div className="ie-empty">{tt('ie.no_image')}</div>
      ) : (
        <div className="ie-layout">
          <aside className="ie-sidebar">
            <div className="ie-group">
              <div className="ie-group-title">{tt('ie.group.select')}</div>
              <div className="ie-tool-grid">
                {toolButton('pan', 'ie.tool.pan')}
                {toolButton('select', 'ie.tool.select')}
              </div>
            </div>
            <div className="ie-group">
              <div className="ie-group-title">{tt('ie.group.paint')}</div>
              <div className="ie-tool-grid">
                {toolButton('brush', 'ie.tool.brush')}
                {toolButton('eraser', 'ie.tool.eraser')}
                {toolButton('clone', 'ie.tool.clone')}
                {toolButton('repair', 'ie.tool.repair')}
              </div>
            </div>
            <div className="ie-group">
              <div className="ie-group-title">{tt('ie.group.geometry')}</div>
              <div className="ie-tool-grid">
                <Button size="sm" disabled={!selection} onClick={() => applyGeometry({ kind: 'crop', rect: selection! })}>
                  {tt('ie.params.crop')}
                </Button>
                <Button size="sm" onClick={() => applyGeometry({ kind: 'rotate' })}>{tt('ie.params.rotate')}</Button>
                <Button size="sm" onClick={() => applyGeometry({ kind: 'flip', axis: 'x' })}>{tt('ie.params.flip_x')}</Button>
                <Button size="sm" onClick={() => applyGeometry({ kind: 'flip', axis: 'y' })}>{tt('ie.params.flip_y')}</Button>
                <Button size="sm" onClick={() => applyGeometry({
                  kind: 'resize',
                  width: Math.round(displayRaster.width * 0.5),
                  height: Math.round(displayRaster.height * 0.5),
                })}>
                  {tt('ie.params.resize')} 50%
                </Button>
                <Button size="sm" onClick={() => applyGeometry({
                  kind: 'resize',
                  width: Math.round(displayRaster.width * 2),
                  height: Math.round(displayRaster.height * 2),
                })}>
                  {tt('ie.params.resize')} 200%
                </Button>
              </div>
            </div>
            <div className="ie-group">
              <div className="ie-group-title">{tt('ie.group.annotate')}</div>
              <div className="ie-tool-grid">
                {toolButton('rect', 'ie.tool.rect')}
                {toolButton('arrow', 'ie.tool.arrow')}
                {toolButton('text', 'ie.tool.text')}
                {toolButton('scalebar', 'ie.tool.scalebar')}
              </div>
            </div>
          </aside>

          <div className="ie-center">
            <div className="ie-toolbar">
              <Button size="sm" disabled={state.cursor === 0} onClick={() => setState(undo)}>{tt('ie.undo')}</Button>
              <Button size="sm" disabled={state.cursor === state.actions.length} onClick={() => setState(redo)}>
                {tt('ie.redo')}
              </Button>
              <Button size="sm" disabled={!selection} onClick={() => setSelection(null)}>{tt('ie.selection.clear')}</Button>
              <Button size="sm" disabled={!selection} onClick={deleteSelection}>{tt('ie.selection.delete')}</Button>
              <Button size="sm" disabled={!selectedAnnotationId} onClick={deleteSelectedAnnotation}>
                {tt('ie.annotations.delete')}
              </Button>
              <span className="ie-spacer" />
              <span className="ie-meta">{tt('ie.dimensions', { w: displayRaster.width, h: displayRaster.height })}</span>
              <Button size="sm" onClick={() => zoomBy(1 / 1.25)} aria-label={tt('ie.zoom_out')}>−</Button>
              <label className="ie-inline-field">
                {tt('ie.zoom')}
                <Slider min={0.1} max={4} step={0.05} value={effectiveZoom}
                  onChange={(e) => setZoom(Number(e.target.value))} />
                <span className="ie-meta">{Math.round(effectiveZoom * 100)}%</span>
              </label>
              <Button size="sm" onClick={() => zoomBy(1.25)} aria-label={tt('ie.zoom_in')}>+</Button>
              <Button size="sm" onClick={fitToViewport}>{tt('ie.fit')}</Button>
              <Button size="sm" onClick={() => {
                setState(emptyEditorState()); setSelection(null); setSelectedAnnotationId(null);
              }}>{tt('ie.reset')}</Button>
              <label className="ie-inline-field">
                {tt('ie.format')}
                <Select value={exportFormat} onChange={(e) => setExportFormat(e.target.value as ExportFormat)}>
                  <option value="png">PNG</option>
                  <option value="jpeg">JPEG</option>
                  <option value="webp">WebP</option>
                </Select>
              </label>
            </div>
            <div className="ie-hint">{hint}</div>
            <div
              className="ie-viewport"
              ref={viewportRef}
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  setSelection(null);
                  setSelectedAnnotationId(null);
                }
              }}
            >
              <canvas
                ref={canvasRef}
                className="ie-canvas"
                style={{ width: displayRaster.width * effectiveZoom, height: displayRaster.height * effectiveZoom }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
              />
            </div>
          </div>

          <aside className="ie-inspector">
            <div className="ie-tabs" role="tablist">
              <Button size="xs" active={inspectorTab === 'tool'} onClick={() => setInspectorTab('tool')}>
                {tt('ie.tab.tool')}
              </Button>
              <Button size="xs" active={inspectorTab === 'tone'} onClick={() => setInspectorTab('tone')}>
                {tt('ie.tab.tone')}
              </Button>
              <Button size="xs" active={inspectorTab === 'annotations'} onClick={() => setInspectorTab('annotations')}>
                {tt('ie.tab.annotations')} ({annotations.length})
              </Button>
            </div>

            {inspectorTab === 'tool' && (
              <>
                {(isPaintTool || isAnnotationTool || tool === 'select' || tool === 'repair') && (
                  <div className="ie-group">
                    <div className="ie-group-title">{tt('ie.params.color')}</div>
                    <div className="ie-color-row">
                      <ColorField value={rgbToHex(hexToRgb(color))} onChange={setColor} />
                    </div>
                    {isAnnotationTool && (
                      <label className="ie-field">
                        {tt('ie.params.stroke_width')}
                        <Slider min={1} max={20} value={strokeWidth}
                          onChange={(e) => setStrokeWidth(Number(e.target.value))} />
                      </label>
                    )}
                  </div>
                )}

                {isPaintTool && (
                  <div className="ie-group">
                    <div className="ie-group-title">{tt('ie.group.paint')}</div>
                    <label className="ie-field">{tt('ie.params.size')}
                      <Slider min={1} max={200} value={brushSize}
                        onChange={(e) => setBrushSize(Number(e.target.value))} />
                    </label>
                    <label className="ie-field">{tt('ie.params.hardness')}
                      <Slider min={0} max={1} step={0.05} value={hardness}
                        onChange={(e) => setHardness(Number(e.target.value))} />
                    </label>
                    <label className="ie-field">{tt('ie.params.opacity')}
                      <Slider min={0.05} max={1} step={0.05} value={opacity}
                        onChange={(e) => setOpacity(Number(e.target.value))} />
                    </label>
                  </div>
                )}

                {(tool === 'select' || tool === 'repair') && (
                  <div className="ie-group">
                    <div className="ie-group-title">{tt('ie.params.fill')}</div>
                    <Select value={fill} onChange={(e) => setFill(e.target.value as FillMethod)}>
                      <option value="inpaint">{tt('ie.params.fill.inpaint')}</option>
                      <option value="background">{tt('ie.params.fill.background')}</option>
                      <option value="shift">{tt('ie.params.fill.shift')}</option>
                    </Select>
                    <div className="ie-field">
                      <span>{tt('ie.params.background')}</span>
                      <ColorField value={background} onChange={setBackground} />
                    </div>
                    {selection && <p className="ie-meta">
                      {tt('ie.selection')}: {selection.x},{selection.y} {selection.w}×{selection.h}
                    </p>}
                  </div>
                )}

                {(tool === 'rect' || tool === 'text') && (
                  <label className="ie-field">{tt('ie.params.text')}
                    <Input value={label} onChange={(e) => setLabel(e.target.value)} />
                  </label>
                )}
                {tool === 'text' && (
                  <label className="ie-field">{tt('ie.params.font_size')}
                    <Slider min={8} max={96} value={fontSize}
                      onChange={(e) => setFontSize(Number(e.target.value))} />
                  </label>
                )}
                {tool === 'scalebar' && (
                  <div className="ie-group">
                    <label className="ie-field">{tt('ie.params.px_per_unit')}
                      <Input type="number" min={0.01} step={0.1} value={pxPerUnit}
                        onChange={(e) => setPxPerUnit(Number(e.target.value) || 1)} />
                    </label>
                    <label className="ie-field">{tt('ie.params.bar_length')}
                      <Input type="number" min={1} value={barLength}
                        onChange={(e) => setBarLength(Number(e.target.value) || 1)} />
                    </label>
                    <label className="ie-field">{tt('ie.params.unit')}
                      <Input value={unitLabel} onChange={(e) => setUnitLabel(e.target.value)} />
                    </label>
                  </div>
                )}
                {tool === 'pan' && <p className="ie-meta">{tt('ie.touch_hint')}</p>}
              </>
            )}

            {inspectorTab === 'tone' && (
              <div className="ie-group">
                <label className="ie-field">{tt('ie.params.brightness')}
                  <Slider min={-100} max={100} value={adjust.brightness}
                    onChange={(e) => setAdjust({ ...adjust, brightness: Number(e.target.value) })} />
                </label>
                <label className="ie-field">{tt('ie.params.contrast')}
                  <Slider min={-100} max={100} value={adjust.contrast}
                    onChange={(e) => setAdjust({ ...adjust, contrast: Number(e.target.value) })} />
                </label>
                <label className="ie-field">{tt('ie.params.gamma')}
                  <Slider min={0.2} max={4} step={0.05} value={adjust.gamma}
                    onChange={(e) => setAdjust({ ...adjust, gamma: Number(e.target.value) })} />
                </label>
                <label className="ie-field">{tt('ie.params.threshold')}
                  <Slider min={0} max={255} value={adjust.threshold ?? 255}
                    onChange={(e) => setAdjust({ ...adjust, threshold: Number(e.target.value) })} />
                </label>
                <label className="ie-check">
                  <Checkbox checked={adjust.grayscale}
                    onChange={(e) => setAdjust({ ...adjust, grayscale: e.target.checked })} />
                  <span className="ie-meta">{tt('ie.params.grayscale')}</span>
                </label>
                <label className="ie-check">
                  <Checkbox checked={adjust.invert}
                    onChange={(e) => setAdjust({ ...adjust, invert: e.target.checked })} />
                  <span className="ie-meta">{tt('ie.params.invert')}</span>
                </label>
                <Button size="sm" onClick={() => commitCommand({ kind: 'adjust', params: { ...adjust } })}>
                  {tt('ie.params.apply')}
                </Button>
              </div>
            )}

            {inspectorTab === 'annotations' && (
              <div className="ie-group">
                {annotations.length === 0 ? <p className="ie-meta">{tt('ie.annotations.empty')}</p> : (
                  annotations.map((a) => (
                    <Button key={a.id} size="sm" active={selectedAnnotationId === a.id}
                      onClick={() => setSelectedAnnotationId(a.id)}>
                      {a.kind === 'text' ? a.text : a.kind === 'scalebar'
                        ? `${a.length} ${a.unitLabel}`
                        : tt(a.kind === 'rect' ? 'ie.tool.rect' : 'ie.tool.arrow')}
                    </Button>
                  ))
                )}
              </div>
            )}
          </aside>
        </div>
      )}
      </div>
    </ToolShell>
  );
}
