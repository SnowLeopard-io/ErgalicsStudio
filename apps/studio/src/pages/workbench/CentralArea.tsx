import { Button } from '@ergalics/ui';
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import { lazyRetry } from '@/core/lazyRetry';
import { td, useT, useLocale } from '@/i18n';
import { usePluginStore, setHostContainers, rerenderActivePlugin } from '@/stores/pluginStore';
import { useProjectStore, getProjectRepoPath } from '@/stores/projectStore';
import { useAppStore, fileTabKey, editorTabKey, type CanvasTab } from '@/stores/appStore';
import { useEditorStore } from '@/stores/editorStore';
import type { CodeLanguage } from '@/types/editor';
import { flushEditorFile } from '@/stores/editorFlush';
import {
  CloseIcon,
  ToolIcon,
  SettingsIcon,
  PlusIcon,
  FolderOpenIcon,
  DatabaseIcon,
  LayersIcon,
  PluginIcon,
  TableIcon,
  ClockIcon,
} from '@/components/icons';
import { syncSurfaceTabSession } from '@/components/editor/fileEditors/openInMode';
import { DragGhost, dragGhost, hideNativeDragImage, TAB_DRAG_MIME, type DragGhostHandle } from '@/components/editor/DragGhost';
import { fileIcon } from '@/components/FilePicker';
import { HandoffBanner } from '@/components/HandoffUI';
import { EditorBreadcrumb } from '@/components/EditorBreadcrumb';
// Settings embedded in a canvas tab — lazy chunk, same rationale as scene3d.
const LazySettingsPage = lazyRetry(() => import('@/pages/settings/SettingsPage'));
// File editor tabs (design doc P2-P4): Monaco code / Blockly block / flow DAG.
// Each lazy so the editors (and their heavy runtimes) load on first use.
const LazyCodeFileEditor = lazyRetry(() =>
  import('@/components/editor/fileEditors/CodeFileEditor').then((m) => ({ default: m.CodeFileEditor })),
);
const LazyBlockFileEditor = lazyRetry(() =>
  import('@/components/editor/fileEditors/BlockFileEditor').then((m) => ({ default: m.BlockFileEditor })),
);
const LazyFlowFileEditor = lazyRetry(() =>
  import('@/components/editor/fileEditors/FlowFileEditor').then((m) => ({ default: m.FlowFileEditor })),
);
const LazyDiffFileEditor = lazyRetry(() =>
  import('@/components/editor/fileEditors/DiffFileEditor').then((m) => ({ default: m.DiffFileEditor })),
);
// The three editing surfaces are canvas tabs too (never full-page swaps):
// flow DAG, Blockly workspace and the Monaco/Pyodide code editor.
const LazyFlowSurface = lazyRetry(() =>
  import('@/components/blocks/BlockWorkbench').then((m) => ({ default: m.BlockWorkbench })),
);
const LazyBlockSurface = lazyRetry(() =>
  import('@/components/editor/BlockEditor').then((m) => ({ default: m.BlockEditor })),
);
const LazyCodeSurface = lazyRetry(() =>
  import('@/components/editor/CodeEditor').then((m) => ({ default: m.CodeEditor })),
);
import { Modal } from '@/components/Modal';
import { logger } from '@ergalics/plugin-sdk';
import { getTool } from '@/pages/research/toolRegistry';
import { getVfs } from '@/core/vfs';
import {
  openProjectEditorTab,
  openProjectFile as openProjectFileByPath,
  openProjectPreview,
  toProjectPath,
} from '@/core/workspace/open-file';
import { vfsBasename } from '@/core/vfs/path';
import { codeLanguageForFile, editorKindForFile } from '@/components/editor/fileEditors/shared';
import {
  PreviewOverlay,
  PreviewLoading,
} from './FilePreviewOverlay';
import { EmbeddedToolView, PluginExportMenu } from './CanvasOverlays';
import { useViewport2dGestures } from './useViewport2dGestures';
import { useTabAnimations } from './useTabAnimations';
// B1: three (~400KB) must stay out of the first-screen bundle. The scene3d
// module is dynamically imported on first 3-D demand; the created handle is
// still cached in `scene3dRef` and exposed synchronously via `getThree`, while
// `ensureThree` lets the plugin-activation path await the handle's existence.
let scene3dModule: Promise<typeof import('@/core/scene3d')> | null = null;
const loadScene3dModule = () => (scene3dModule ??= import('@/core/scene3d'));
import {
  wrapCanvas2d,
  clearCanvas2dInViewport,
} from '@/core/viewport2d';
import type { Scene3DHandle } from '@ergalics/plugin-sdk';

import { FileRouterDialog } from '../plugin-dialog/FileRouterDialog';
import { PluginDialog } from '../plugin-dialog/PluginDialog';
import { DataDialog } from './DataDialog';
import { RightPanel } from './RightPanel';
import { ScienceOutputStrip } from '@/components/ScienceOutputStrip';
import { DataEditorDock } from '@/components/data-editor/DataEditorHost';
import { useFileRouting } from './useFileRouting';
import { ModeIcon } from '@/components/WorkbenchModes';


/** Damping for dragging the split divider (exponential half-life + settle). */
const SPLIT_DRAG_HALF_LIFE_MS = 45;
const SPLIT_DRAG_EPSILON = 0.0005;

/** Virtual editor-file path for a code sample rendered in a split pane.
 *  `sample:` marks it as session-backed (never written to the project tree);
 *  the suffix follows the session language so Monaco / the run pipeline pick
 *  Python, R or JavaScript for sample buffers alike. */
const SAMPLE_BUFFER_PREFIX = 'sample:';
function splitSampleBufferPath(sessionId: string, language: CodeLanguage): string {
  const ext = language === 'r' ? '.r' : language === 'js' ? '.js' : '.py';
  return `${SAMPLE_BUFFER_PREFIX}${sessionId}${ext}`;
}

/** Buffer path for a code surface that can render as CodeFileEditor in split
 *  mode — either a real workspace file or a session-backed code sample.
 *  Flow/Blockly surfaces and unbound code mode share one global session and
 *  cannot split. */
function splitSurfaceBufferPath(tab: CanvasTab | undefined): string | null {
  if (!tab || tab.kind !== 'surface' || tab.mode !== 'code') return null;
  if (tab.path && codeLanguageForFile(vfsBasename(tab.path))) return tab.path;
  if (tab.sessionId && !tab.path) {
    const language = useEditorStore.getState().sessions.find((s) => s.id === tab.sessionId)?.language ?? 'python';
    return splitSampleBufferPath(tab.sessionId, language);
  }
  return null;
}

function isSplittableTab(tab: CanvasTab | undefined): boolean {
  if (!tab) return false;
  if (tab.kind === 'file' || tab.kind === 'editor') return true;
  return splitSurfaceBufferPath(tab) !== null;
}

export function CentralArea() {
  const t = useT();
  const { locale } = useLocale();
  // Immersive fullscreen: the fullscreen element is the canvas wrap itself —
  // the LEFT sidebar stays behind (immersion), but the RIGHT panel is
  // portaled in so the parameters remain accessible alongside the canvas
  // (both instances share the same zustand state; the non-fullscreen one is
  // simply not displayed by the browser). The existing ResizeObserver
  // re-renders the plugin at the new size automatically.
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && document.fullscreenElement != null,
  );
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(document.fullscreenElement === wrapRef.current);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);
  const toggleFullscreen = () => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }
    const request =
      el.requestFullscreen ??
      (el as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> })
        .webkitRequestFullscreen;
    void request?.call(el).catch(() => undefined);
  };
  const activePlugin = usePluginStore(
    (s) => s.registry.find((e) => e.id === s.activeId)?.plugin ?? null,
  );
  const status = useAppStore((s) => s.status);
  // Plugin that started the in-flight computation (null = host-driven, e.g.
  // a project load). The overlay only masks the owning plugin's own viewport:
  // a background compute must never cover the plugin the user switched to.
  // `activeId` is selected further below (viewport-reset hook).
  const computingId = usePluginStore((s) => s.computingId);
  // Canvas tab strip (VS Code editor-area style): file previews opened from
  // the explorer and embedded research suites share one tab list. Every open
  // tab stays mounted — switching tabs only toggles visibility, so edit
  // buffers, scroll positions and tool state survive the switch.
  const canvasTabs = useAppStore((s) => s.canvasTabs);
  const activeTab = useAppStore((s) => s.activeTab);
  // Welcome screen: shown only when nothing is open — no plugin canvas and no
  // file/surface tab. Once a tab exists the welcome steps aside for it.
  // Closing the last tab restores the last plugin asynchronously; during that
  // gap activePlugin is null, so suppress welcome until the restore resolves
  // instead of flashing the empty state for one frame.
  const recentProjects = useProjectStore((s) => s.recent);
  const lastActivePluginId = useAppStore((s) => s.lastActivePluginId);
  const pluginRestorePending = usePluginStore(
    (s) =>
      !activePlugin &&
      !!lastActivePluginId &&
      s.registry.some((entry) => entry.id === lastActivePluginId),
  );
  const showWelcome = !activePlugin && !pluginRestorePending && canvasTabs.length === 0;
  const mode = useAppStore((s) => s.mode);
  const filePreviews = useAppStore((s) => s.filePreviews);
  // Mode surfaces opened from a file are labelled with that file: one file is
  // one tab ("coupler.py"), not a preview tab plus a generic "代码" tab.
  const boundFilePath = useEditorStore(
    (s) => s.sessions.find((session) => session.id === s.activeSessionId)?.filePath ?? null,
  );
  // The tab strip only needs each editor tab's name + dirty flag, NOT the
  // whole `editorFiles` map. Subscribing to the map made every debounced
  // buffer push (every 300 ms while typing in a code/flow/block file tab)
  // re-render this entire 2000-line central area — on top of the live editor
  // itself. A shallow-compared primitive list keeps this component quiet until
  // a label or dirty dot actually changes.
  const editorTabMetaList = useAppStore(
    useShallow((s) =>
      s.canvasTabs.flatMap((tab) =>
        tab.kind === 'editor'
          ? [
              `${tab.key}\u0000${s.editorFiles[tab.key]?.name ?? tab.path}\u0000${
                s.editorFiles[tab.key]?.dirty ? '1' : '0'
              }\u0000${s.editorFiles[tab.key]?.pinned ? '1' : '0'}\u0000${s.editorFiles[tab.key]?.externalChange ? '1' : '0'}`,
            ]
          : [],
      ),
    ),
  );
  const editorTabMeta = useMemo(() => {
    const map = new Map<string, { name: string; dirty: boolean; pinned: boolean; external: boolean }>();
    for (const entry of editorTabMetaList) {
      const parts = entry.split('\u0000');
      if (parts.length < 2) continue;
      map.set(parts[0]!, {
        name: parts[1]!,
        dirty: parts[2] === '1' || parts[4] === '1',
        pinned: parts[3] === '1',
        external: parts[4] === '1',
      });
    }
    return map;
  }, [editorTabMetaList]);

  // R5.2: pinned editor tabs sort to the front; their relative order follows
  // the user's manual tab order (reorderTabs rewrites canvasTabs).
  const sortedTabs = useMemo(() => {
    const pinnedKeys = new Set(
      [...editorTabMeta].filter(([, meta]) => meta.pinned).map(([key]) => key),
    );
    return [...canvasTabs].sort((a, b) => {
      const pa = pinnedKeys.has(a.key) ? 0 : 1;
      const pb = pinnedKeys.has(b.key) ? 0 : 1;
      return pa - pb;
    });
  }, [canvasTabs, editorTabMeta]);
  const tabBreadcrumbPath = (tab: CanvasTab | undefined): string => {
    if (!tab) return '';
    if (tab.kind === 'editor' || tab.kind === 'file') return tab.path;
    if (tab.kind === 'surface') return tab.path ?? '';
    return filePreviews[tab.key]?.path ?? '';
  };
  const breadcrumbPath = tabBreadcrumbPath(canvasTabs.find((t) => t.key === activeTab));
  const activateTab = useAppStore((s) => s.activateTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const {
    landedKey, closingKeys, setTabStripEl, captureTabPositions,
    markDropped, markLanded, closeTabAnimated,
  } = useTabAnimations({ tabs: sortedTabs, activeTab, closeTab });
  const reorderTabs = useAppStore((s) => s.reorderTabs);
  const saveEditorFile = useAppStore((s) => s.saveEditorFile);
  // Editor tab with unsaved edits pending a close confirmation (design doc
  // P5): key of the tab, null when no confirmation is active.
  const [confirmCloseKey, setConfirmCloseKey] = useState<string | null>(null);
  const [tabMenu, setTabMenu] = useState<{ key: string; x: number; y: number } | null>(null);

  // Dismiss the tab context menu on outside click / Escape.
  useEffect(() => {
    if (!tabMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement)?.closest?.('.gutter-menu')) setTabMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTabMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [tabMenu]);

  // Single tab close with the save/discard guard: push any debounced edit into
  // the store first, then route dirty editors through the confirmation dialog.
  // Shared by the × button and middle-click in both the main and split strips.
  const requestCloseTab = (tab: CanvasTab) => {
    const { key } = tab;
    if (tab.kind === 'editor') flushEditorFile(key);
    const nowDirty =
      tab.kind === 'editor'
        ? (useAppStore.getState().editorFiles[key]?.dirty ?? false)
        : false;
    if (nowDirty) setConfirmCloseKey(key);
    else closeTabAnimated(key);
  };

  // Close a batch of tabs, skipping dirty editors (they need the save/discard
  // prompt, which the animated close bypasses) and reporting how many were
  // kept. Uses the sorted order snapshot from when the menu was opened.
  const closeTabsInBatch = (keys: string[]) => {
    let skipped = 0;
    for (const key of keys) {
      if (editorTabMeta.get(key)?.dirty) {
        skipped += 1;
        continue;
      }
      closeTabAnimated(key);
    }
    if (skipped > 0) {
      useAppStore.getState().notify('warning', t('tab.unsaved_skipped', { count: skipped }));
    }
    setTabMenu(null);
  };
  // Tab drag-reorder: source key while a native drag is in flight (ref —
  // read in dragover without re-rendering), and the tab currently hovered
  // as a drop target (state — drives the drop-target highlight).
  const dragTabKey = useRef<string | null>(null);
  const [dragOverTabKey, setDragOverTabKey] = useState<string | null>(null);
  // Drag-to-edge canvas split: `splitDrag` marks an in-flight drag that could
  // form a split (a tab drag or an internal file-tree path drag), `splitZone`
  // is the edge band currently hovered. Both are cleared on drop/leave/end.
  const [splitDrag, setSplitDrag] = useState(false);
  const [splitZone, setSplitZone] = useState<'left' | 'right' | null>(null);
  const canvasSplit = useAppStore((s) => s.canvasSplit);
  const openSplit = useAppStore((s) => s.openSplit);
  const closeSplit = useAppStore((s) => s.closeSplit);
  const setSplitRatio = useAppStore((s) => s.setSplitRatio);
  const addSplitTab = useAppStore((s) => s.addSplitTab);
  const setSplitActive = useAppStore((s) => s.setSplitActive);
  const reorderSplitTabs = useAppStore((s) => s.reorderSplitTabs);
  const removeSplitTab = useAppStore((s) => s.removeSplitTab);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const splitDividerRef = useRef<{
    start: number;
    startRatio: number;
    size: number;
    sign: 1 | -1;
    target: number;
    current: number;
    last: number;
    active: boolean;
    raf: number | null;
  } | null>(null);
  // True while the dragged tab came from the secondary group's strip.
  const dragFromSplit = useRef(false);
  // Live drag ghost: a portalled, pointer-events-none card that follows the
  // pointer and plays enter/land/exit animations. Its handle is imperative so
  // the 60Hz dragover stream never re-renders this component.
  const dragGhostRef = useRef<DragGhostHandle>(null);
  const showPluginCanvas = useAppStore((s) => s.showPluginCanvas);
  // The plugin canvas is a single DOM/canvas host and cannot live inside a
  // split group, so opening it while split is refused (toast, bottom-right)
  // instead of showing a placeholder pane.
  const openPluginCanvas = () => {
    if (splitActive) {
      useAppStore.getState().notify('info', t('ux.split.plugin_blocked'));
      return;
    }
    showPluginCanvas();
  };
  // 插件画布标签：只要当前激活了插件、或本次会话曾激活过（切到文件/
  // 套件标签时插件会被自动停用以省资源），标签就常驻标签条，点击可
  // 恢复插件视图。真正卸载（uninstall）后 registry 中已无条目，标签消失。
  const activeId = usePluginStore((s) => s.activeId);
  const pluginTabId = activeId ?? lastActivePluginId;
  const pluginTabEntry = usePluginStore((s) =>
    pluginTabId ? (s.registry.find((e) => e.id === pluginTabId) ?? null) : null,
  );

  const domRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** Identity used to claim/release the shared plugin render host. */
  const hostOwnerRef = useRef({});
  const wrapperRef = useRef<HTMLDivElement>(null);
  const scene3dRef = useRef<Scene3DHandle | null>(null);
  const dragDepth = useRef(0);
  const [dragOver, setDragOver] = useState(false);
  const [pluginDialogOpen, setPluginDialogOpen] = useState(false);
  const [exampleDialogOpen, setExampleDialogOpen] = useState(false);
  const [newProjectBusy, setNewProjectBusy] = useState(false);
  // File ingestion (drop → sniff → scientific import / plugin routing) lives
  // in its own hook so this component stays focused on the viewport.
  const { chooser, routeFile, loadIntoPlugin, closeChooser } = useFileRouting();

  // 2D viewport gestures live in their own hook (pan / pinch / wheel / reset).
  const { vp2d, resetView, onPointerDown, onPointerMove, onPointerEnd, onDoubleClick } =
    useViewport2dGestures({ wrapperRef, domRef, canvasRef, scene3dRef, activeId });

  useEffect(() => {
    if (activeTab !== null) return;
    if (!domRef.current || !canvasRef.current) return;
    // Inject the 2D viewport transform into the shared canvas context before
    // any plugin draws into it.
    wrapCanvas2d(canvasRef.current);
    const ensureThree = async (): Promise<Scene3DHandle | undefined> => {
      if (!domRef.current) return scene3dRef.current ?? undefined;
      if (!scene3dRef.current) {
        const mod = await loadScene3dModule();
        // Re-check after the await: the component may have unmounted (or a
        // concurrent ensure may already have created the handle).
        if (!scene3dRef.current && domRef.current) {
          scene3dRef.current = mod.createScene3D(domRef.current);
        }
      }
      return scene3dRef.current ?? undefined;
    };
    setHostContainers({
      dom: domRef.current,
      canvas2d: canvasRef.current,
      reportDataScale: (n) => useAppStore.getState().setDataScale(n),
      // Lazily create the 3D scene on first demand; cached for the session.
      getThree: () => {
        if (!scene3dRef.current && domRef.current) {
          void ensureThree();
        }
        return scene3dRef.current ?? undefined;
      },
      ensureThree,
      setThreeVisible: (visible) => {
        if (scene3dRef.current) scene3dRef.current.setVisible(visible);
      },
      clearCanvas2d: () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        clearCanvas2dInViewport(canvas);
      },
    }, hostOwnerRef.current);
    // The owner the containers were registered with — the cleanup must hand
    // back the SAME owner, and `hostOwnerRef.current` may have changed by
    // then.
    const owner = hostOwnerRef.current;
    // If a plugin is still active (e.g. CentralArea just remounted after a
    // block-mode toggle), redraw it into the fresh container elements. The
    // canvas must carry its final CSS size *before* that first draw — during
    // mount the element can still be mid-layout, and a draw that samples a
    // transient clientWidth allocates a mismatched bitmap that shows as a
    // briefly squashed frame until the next pan/resize redraw.
    if (canvasRef.current) {
      canvasRef.current.style.width = '100%';
      canvasRef.current.style.height = '100%';
    }
    rerenderActivePlugin();
    // One more redraw once layout has fully settled (double rAF: style flush
    // + layout), so the first stable frame always matches the real box.
    let settle = 0;
    settle = requestAnimationFrame(() => {
      settle = requestAnimationFrame(() => rerenderActivePlugin());
    });
    return () => {
      cancelAnimationFrame(settle);
      // Capture the owner now: `hostOwnerRef.current` may point elsewhere by
      // the time the cleanup runs.
      setHostContainers(null, owner);
      scene3dRef.current?.dispose();
      scene3dRef.current = null;
    };
  }, [activeTab]);

  useEffect(() => {
    if (!canvasRef.current) return;
    // 面板拖拽 / 窗口缩放会改变宿主尺寸：2D 画布的 CSS 尺寸跟着变，但
    // 位图仍是旧尺寸——若不重绘，旧位图会被拉伸变形（横向压扁/拉宽）。
    // 触发活动插件重绘即可：插件每次绘制都以 `canvas.width = clientWidth`
    // 重新分配位图并从数据重画（rAF 合并同帧的多次 RO 回调）。
    let raf = 0;
    const obs = new ResizeObserver(() => {
      if (canvasRef.current) {
        canvasRef.current.style.width = '100%';
        canvasRef.current.style.height = '100%';
      }
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => rerenderActivePlugin());
    });
    obs.observe(canvasRef.current);
    return () => {
      obs.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  /** Resolve a dragged `text/plain` payload to an existing project file path
   *  (repo-relative), or null. Guards against editor text selections, which
   *  also arrive as text/plain but never match a workspace file. */
  const resolveProjectPath = async (text: string): Promise<string | null> => {
    const trimmed = text.trim();
    if (!trimmed || /[\r\n]/.test(trimmed) || trimmed.length > 512) return null;
    const rel = toProjectPath(trimmed);
    if (!rel || rel.endsWith('/')) return null;
    const project = useProjectStore.getState().project;
    if (!project) return null;
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    try {
      const entries = await getVfs().readDir(getProjectRepoPath(project), dir);
      return entries.some((en) => en.name === name && !en.isDir) ? rel : null;
    } catch {
      return null;
    }
  };

  // A split whose tabs all disappeared (closed by any route) must not linger:
  // a stale group would make new drops land in a group that isn't rendered.
  useEffect(() => {
    if (!canvasSplit) return;
    for (const key of canvasSplit.tabs) {
      if (!canvasTabs.some((tab) => tab.key === key)) removeSplitTab(key);
    }
  }, [canvasSplit, canvasTabs, removeSplitTab]);

  const clearSplitDrag = () => {
    setSplitDrag(false);
    setSplitZone(null);
    dragGhostRef.current?.overZone(false);
  };

  /** Shared drag-start: remember the key for the drop handlers and start the
   *  live ghost. `tabLabel` is declared below, so pass the already-resolved
   *  label/glyph from the JSX call site. */
  const beginTabDrag = (
    key: string,
    label: string,
    glyph: string,
    e: React.DragEvent,
  ) => {
    dragTabKey.current = key;
    dragFromSplit.current = false;
    e.currentTarget.classList.add('is-drag-source');
    // Custom MIME satisfies Firefox's dragstart requirement without exposing
    // the raw tab key as text/plain (Monaco would insert it on a missed drop).
    e.dataTransfer.setData(TAB_DRAG_MIME, key);
    e.dataTransfer.effectAllowed = 'move';
    hideNativeDragImage(e.dataTransfer);
    dragGhostRef.current?.start(label, glyph, e.clientX, e.clientY);
  };

  /** Drop on a half-canvas band: form (or replace) the canvas split. The
   *  secondary pane lands on the side that was dropped on. */
  const handleZoneDrop = async (e: React.DragEvent, side: 'left' | 'right') => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current = 0;
    setDragOver(false);
    clearSplitDrag();
    const fromTab = dragTabKey.current;
    dragTabKey.current = null;
    dragFromSplit.current = false;
    /** Resolved at every success/failure exit so the ghost never lingers. */
    const settle = (key?: string) => {
      if (key) {
        dragGhostRef.current?.land();
        markLanded(key);
      } else {
        dragGhostRef.current?.finish();
      }
    };
    // Which group actually sits on the dropped side: dropping on a group's own
    // half must land in that group, not always in the secondary one. With no
    // visible split (none yet, or a stale one) either half creates it.
    const leftIsSecondary = splitActive && canvasSplit?.side === 'left';
    const toSecondary = splitActive
      ? side === 'left'
        ? leftIsSecondary
        : !leftIsSecondary
      : true;
    if (fromTab) {
      const tab = useAppStore.getState().canvasTabs.find((t) => t.key === fromTab);
      if (!tab) {
        settle();
        return;
      }
      if (isSplittableTab(tab)) {
        if (toSecondary) {
          // Both groups must keep at least one tab, otherwise the split would
          // render an empty pane.
          const remaining = canvasTabs.filter(
            (other) => other.key !== fromTab && !splitKeys.includes(other.key),
          );
          if (remaining.length === 0) {
            useAppStore.getState().notify('info', t('ux.split.need_two'));
            settle();
            return;
          }
          openSplit(fromTab, side);
        } else {
          // Dropped on the main group's own half: park it back there.
          removeSplitTab(fromTab);
          useAppStore.getState().activateTab(fromTab);
        }
        settle(fromTab);
      } else {
        // Tool / suite / flow / block / settings tabs are singletons — their
        // content cannot mount twice.
        useAppStore.getState().notify('info', t('ux.split.unsupported'));
        settle();
      }
      return;
    }
    const rel = await resolveProjectPath(e.dataTransfer.getData('text/plain'));
    if (!rel) {
      settle();
      return;
    }
    const prevActive = useAppStore.getState().activeTab;
    // Dropping a source file into a split group must open an EDITABLE editor
    // tab, not a read-only text preview — otherwise one pane shows a <pre>
    // while the other has a real Monaco buffer.
    const editable = !!editorKindForFile(vfsBasename(rel));
    if (editable) await openProjectEditorTab(rel);
    else await openProjectPreview(rel);
    const key = editable ? editorTabKey(rel) : fileTabKey(rel);
    if (toSecondary) {
      // The split needs content on both sides; with nothing left in the main
      // group just open the file there instead of creating an empty pane.
      const remaining = useAppStore
        .getState()
        .canvasTabs.filter((other) => other.key !== key && !splitKeys.includes(other.key));
      if (remaining.length === 0) {
        removeSplitTab(key);
        useAppStore.getState().activateTab(key);
        settle(key);
        return;
      }
      openSplit(key, side);
      // The open activates the new tab; hand the primary pane back to whatever
      // was in front so only the secondary pane changes. Set activeTab directly
      // (not activateTab) so the split's focus stays on the drop target.
      if (prevActive && prevActive !== key) {
        useAppStore.setState({ activeTab: prevActive });
      }
    } else {
      // Main-group half: normal open, and pull it out of the split if it was
      // already parked there.
      removeSplitTab(key);
      useAppStore.getState().activateTab(key);
    }
    settle(key);
  };

  /** Exponential smoothing toward the pointer's target ratio, so resizing
   *  the split pans feels weighted (like the canvas pan damping) instead of
   *  snapping 1:1 to every pointermove. */
  const tickDivider = useCallback(() => {
    const drag = splitDividerRef.current;
    if (!drag) return;
    drag.raf = null;
    const now = performance.now();
    const dt = Math.min(100, Math.max(0, now - drag.last));
    drag.last = now;
    const alpha = 1 - Math.pow(0.5, dt / SPLIT_DRAG_HALF_LIFE_MS);
    drag.current += (drag.target - drag.current) * alpha;
    if (Math.abs(drag.target - drag.current) < SPLIT_DRAG_EPSILON) {
      drag.current = drag.target;
      setSplitRatio(drag.current);
      if (!drag.active) splitDividerRef.current = null;
      return;
    }
    setSplitRatio(drag.current);
    drag.raf = window.requestAnimationFrame(tickDivider);
  }, [setSplitRatio]);

  useEffect(
    () => () => {
      const drag = splitDividerRef.current;
      if (drag?.raf !== null && drag?.raf !== undefined) {
        window.cancelAnimationFrame(drag.raf);
      }
      splitDividerRef.current = null;
    },
    [],
  );

  const onDividerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !canvasSplit) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (splitDividerRef.current?.raf != null) {
      window.cancelAnimationFrame(splitDividerRef.current.raf);
    }
    splitDividerRef.current = {
      start: e.clientX,
      startRatio: canvasSplit.ratio,
      size: rect.width,
      // Secondary on the left: dragging right shrinks the primary pane.
      sign: canvasSplit.side === 'left' ? -1 : 1,
      target: canvasSplit.ratio,
      current: canvasSplit.ratio,
      last: performance.now(),
      active: true,
      raf: null,
    };
  };
  const onDividerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = splitDividerRef.current;
    if (!drag?.active || drag.size <= 0) return;
    const delta = (e.clientX - drag.start) * drag.sign;
    drag.target = Math.min(0.92, Math.max(0.08, drag.startRatio + delta / drag.size));
    if (drag.raf === null) drag.raf = window.requestAnimationFrame(tickDivider);
  };
  const onDividerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = splitDividerRef.current;
    if (drag) {
      drag.active = false;
      // Let the damping settle to the exact target; no rAF means no motion left.
      if (drag.raf === null) splitDividerRef.current = null;
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* capture may already be released */
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    // A workspace file drag reaches the canvas with a live ghost; a successful
    // drop should pop it at the cursor. Tab / OS-file drops own their own
    // ghost handling, and isActive() keeps those calls from doubling up.
    const settleGhost = dragGhost.isActive();
    dragDepth.current = 0;
    setDragOver(false);
    clearSplitDrag();
    // A tab dragged out of the secondary group lands back in the main group.
    const backToMain = dragFromSplit.current ? dragTabKey.current : null;
    dragFromSplit.current = false;
    if (backToMain) {
      dragTabKey.current = null;
      dragGhostRef.current?.land();
      markLanded(backToMain);
      removeSplitTab(backToMain);
      activateTab(backToMain);
      return;
    }
    // An internal tab drop that missed the split bands and tab strips: reject
    // cleanly rather than letting the editor treat it as a text drop.
    if (Array.from(e.dataTransfer.types).includes(TAB_DRAG_MIME)) {
      dragTabKey.current = null;
      dragFromSplit.current = false;
      if (settleGhost) dragGhost.finish();
      return;
    }
    const files = Array.from(e.dataTransfer.files);
    let opened = false;
    for (const file of files) {
      await routeFile(file);
      opened = true;
    }
    if (files.length === 0) {
      // Internal drag from the file explorer: tree nodes carry their
      // repo-relative path as text/plain. Only treat it as a project file
      // when it really exists — text selections dragged out of the editor
      // also set text/plain and must be ignored silently.
      const rel = await resolveProjectPath(e.dataTransfer.getData('text/plain'));
      if (rel) {
        await openProjectFileByPath(rel);
        opened = true;
      }
    }
    if (settleGhost) {
      // The explorer's dragend also calls finish(), but land() marks the ghost
      // busy first, so the release animation cannot override a successful drop.
      if (opened) dragGhost.land();
      else dragGhost.finish();
    }
  };

  const openProjectFile = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.clproj,application/json';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (f) {
        // An unparseable .clproj rejects inside openFromFile; without this the
        // failure was an unhandled rejection with no user-visible feedback
        // (every other open entry point already reports it).
        void useProjectStore
          .getState()
          .openFromFile(f)
          .catch((err: unknown) => {
            logger.error('project', 'open from file failed', err);
            useAppStore.getState().notify('error', t('project.open_failed'));
          });
      }
    };
    input.click();
  };

  // Welcome screen actions: start a blank project, or jump straight into a
  // recently saved one.
  const startNewProject = async () => {
    if (newProjectBusy) return;
    setNewProjectBusy(true);
    try {
      await useProjectStore.getState().createProject('');
    } catch (err: unknown) {
      logger.error('project', 'create from welcome failed', err);
      useAppStore.getState().notify('error', t('project.create_failed'));
    } finally {
      setNewProjectBusy(false);
    }
  };

  const openRecentProject = async (id: string) => {
    try {
      await useProjectStore.getState().openProject(id);
    } catch (err: unknown) {
      logger.error('project', 'open recent from welcome failed', err);
      useAppStore.getState().notify('error', t('project.open_failed'));
    }
  };

  // The welcome list is filled once per mount so "open a project" always has
  // fresh entries even if the sidebar never loaded them this session.
  useEffect(() => {
    if (showWelcome) void useProjectStore.getState().loadRecent();
  }, [showWelcome]);

  /** Human label for a canvas tab (shared by the strip and the split header). */
  const tabLabel = (tab: CanvasTab): string => {
    if (tab.kind === 'tool') {
      const def = getTool(tab.id);
      return def ? td(def.titleKey) : tab.id;
    }
    if (tab.kind === 'settings') return t('settings.title');
    if (tab.kind === 'editor') return editorTabMeta.get(tab.key)?.name ?? tab.path;
    if (tab.kind === 'surface') {
      return (
        tab.label ??
        (tab.path?.split('/').pop() ??
          (boundFilePath && tab.mode === mode
            ? boundFilePath.split('/').pop()!
            : td(`workbench.mode.${tab.mode}`)))
      );
    }
    return filePreviews[tab.key]?.name ?? tab.path;
  };

  /** Content of one canvas tab pane. `activeKey` is the tab the pane layer
   *  should treat as focused (the primary pane uses `primaryActive`, not the
   *  raw `activeTab`, so activating the split tab never blanks the primary);
   *  `forceMount` renders an editor even when not active — used by the split's
   *  secondary pane, whose tab is excluded from the primary, so no two Monaco
   *  instances ever bind the same file. */
  const renderTabPane = (
    tab: CanvasTab,
    activeKey: string | null,
    forceMount = false,
  ): JSX.Element | null => {
    if (tab.kind === 'tool') return <EmbeddedToolView toolId={tab.id} />;
    if (tab.kind === 'settings')
      return (
        <Suspense fallback={null}>
          <LazySettingsPage embedded />
        </Suspense>
      );
    if (tab.kind === 'editor') {
      // Only the focused file editor stays mounted. Monaco and
      // Blockly are expensive (workers, DOM, completion
      // providers), so keeping every open file alive made a
      // multi-file workspace crawl. Buffers live in
      // appStore.editorFiles and each editor flushes on unmount,
      // so switching tabs loses nothing but scroll position.
      if (!forceMount && tab.key !== activeKey) return null;
      const Cmp =
        tab.editor === 'code'
          ? LazyCodeFileEditor
          : tab.editor === 'block'
            ? LazyBlockFileEditor
            : tab.editor === 'diff'
              ? LazyDiffFileEditor
              : LazyFlowFileEditor;
      return (
        <Suspense fallback={<PreviewLoading />}>
          <Cmp path={tab.path} />
        </Suspense>
      );
    }
    if (tab.kind === 'surface') {
      // Only the focused surface stays mounted: Blockly/Monaco
      // each own an editor session, so keeping hidden surfaces
      // alive would let them fight over the active IR.
      if (!forceMount && tab.key !== activeKey) return null;
      // In split mode every code surface (file-bound or code sample) renders
      // as the same CodeFileEditor so both panes are editable and look
      // identical without competing for the shared editor session or portal
      // a second run toolbar into the right sidebar. The buffer is bridged
      // back to the editor session on split close.
      const bufferPath = renderSplit ? splitSurfaceBufferPath(tab) : null;
      if (bufferPath) {
        return (
          <Suspense fallback={<PreviewLoading />}>
            <LazyCodeFileEditor
              path={bufferPath}
              breadcrumbPath={tab.path ?? ''}
            />
          </Suspense>
        );
      }
      const Cmp =
        tab.mode === 'flow'
          ? LazyFlowSurface
          : tab.mode === 'block'
            ? LazyBlockSurface
            : LazyCodeSurface;
      return (
        <Suspense fallback={<PreviewLoading />}>
          <Cmp />
        </Suspense>
      );
    }
    const preview = filePreviews[tab.key];
    return preview ? <PreviewOverlay preview={preview} /> : null;
  };
  // Two editor groups over one tab list: `canvasSplit.tabs` owns the keys that
  // belong to the secondary group (in strip order); everything else is the
  // main group. Each group has its own front tab.
  const splitKeys = canvasSplit?.tabs ?? [];
  const splitTabsList = splitKeys
    .map((key) => canvasTabs.find((tab) => tab.key === key))
    .filter((tab): tab is CanvasTab => !!tab);
  const mainTabs = canvasSplit
    ? canvasTabs.filter((tab) => !splitKeys.includes(tab.key))
    : canvasTabs;
  const splitActive = splitTabsList.length > 0;
  // Render-side only: during the collapse frame canvasSplit is still set but
  // the main group has no tabs, so treat it as single-pane to avoid a flash.
  const renderSplit = splitActive && mainTabs.length > 0;
  // Both split panes use the same plain file editor (CodeFileEditor) so the
  // two sides stay symmetrical. Code surfaces share one global
  // `activeSessionId` and cannot coexist in two panes, so file-bound code
  // surfaces AND code samples borrow an appStore.editorFiles buffer for the
  // duration of the split; the final buffer is written back to its session on
  // split close.
  const splitSurfaceBuffers = useMemo(() => {
    const sessions = useEditorStore.getState().sessions;
    const out: { path: string; sessionId: string; name: string }[] = [];
    for (const tab of canvasTabs) {
      const path = splitSurfaceBufferPath(tab);
      if (!path) continue;
      const isSample = path.startsWith(SAMPLE_BUFFER_PREFIX);
      const session = isSample
        ? sessions.find((s) => s.id === (tab.kind === 'surface' ? tab.sessionId : undefined))
        : sessions.find((s) => s.filePath === path);
      if (!session) continue;
      out.push({
        path,
        sessionId: session.id,
        name: isSample && tab.kind === 'surface' ? (tab.label ?? path) : vfsBasename(path),
      });
    }
    return out;
  }, [canvasTabs]);
  const splitSurfacePathsKey = splitSurfaceBuffers
    .map((b) => `${b.path}\0${b.sessionId}`)
    .join('\0');
  const splitActiveKey =
    canvasSplit?.active && splitKeys.includes(canvasSplit.active)
      ? canvasSplit.active
      : (splitTabsList[0]?.key ?? null);
  // If the active tab belongs to the secondary group, the main group keeps
  // showing its own front tab instead of going blank.
  const primaryActive =
    canvasSplit && activeTab && splitKeys.includes(activeTab)
      ? (mainTabs[0]?.key ?? null)
      : activeTab;
  // During the collapse frame the secondary tab must not vanish from the
  // single strip: treat every split key as a normal tab and the live active
  // tab as focused until the layout actually switches to single-pane.
  const renderSplitKeys = renderSplit ? splitKeys : [];
  const renderPrimaryActive = renderSplit ? primaryActive : activeTab;
  // Each split group keeps its own VS Code-style breadcrumb (file path +
  // enclosing symbols) directly under its tab strip, matching single-pane mode.
  const primaryBreadcrumbPath = tabBreadcrumbPath(
    mainTabs.find((t) => t.key === primaryActive),
  );
  const secondaryBreadcrumbPath = tabBreadcrumbPath(
    splitTabsList.find((t) => t.key === splitActiveKey),
  );
  // Peer-group layout: while split is active the main strip shrinks to the
  // primary column and the secondary group's strip sits in the same top row.
  const primaryPct = canvasSplit ? Math.round(canvasSplit.ratio * 100) : 50;
  // Drop-zone boundary follows the real divider: the left band ends where the
  // primary pane ends (or where the secondary begins, when it sits left).
  const splitEdgePct =
    canvasSplit && canvasSplit.side === 'left' ? 100 - primaryPct : primaryPct;

  useLayoutEffect(() => {
    if (!renderSplit) return;
    const app = useAppStore.getState();
    const editor = useEditorStore.getState();
    const buffers = { ...app.editorFiles };
    let changed = false;
    for (const b of splitSurfaceBuffers) {
      const key = editorTabKey(b.path);
      if (buffers[key]) continue;
      const session = editor.sessions.find((s) => s.id === b.sessionId);
      buffers[key] = {
        name: b.name,
        path: b.path,
        editor: 'code',
        payload: session?.lastCode ?? '',
        dirty: false,
      };
      changed = true;
    }
    if (changed) useAppStore.setState({ editorFiles: buffers });
    return () => {
      const editorNow = useEditorStore.getState();
      const virtualKeys: string[] = [];
      for (const b of splitSurfaceBuffers) {
        const key = editorTabKey(b.path);
        // Flush pending 300ms debounces before reading the final buffer.
        flushEditorFile(key);
        if (b.path.startsWith(SAMPLE_BUFFER_PREFIX)) virtualKeys.push(key);
        const payload = useAppStore.getState().editorFiles[key]?.payload;
        if (payload === undefined) continue;
        const session = editorNow.sessions.find((s) => s.id === b.sessionId);
        if (!session || session.lastCode === payload) continue;
        const language = codeLanguageForFile(b.path);
        if (language) editorNow.applyLanguageWithCode(session.id, language, payload);
      }
      // Virtual sample buffers are transient split state; drop them when the
      // split ends so they never accumulate in editorFiles.
      if (virtualKeys.length > 0) {
        useAppStore.setState((s) => {
          const next = { ...s.editorFiles };
          for (const key of virtualKeys) delete next[key];
          return { editorFiles: next };
        });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- splitSurfaceBuffers changes are tracked by its stable joined key
  }, [renderSplit, splitSurfacePathsKey]);

  // Split mode never leaves the plugin canvas in front (one host only). If
  // the main group runs out of tabs — e.g. the user closed the last one —
  // promote the secondary group's front tab back into the main group so the
  // remaining file expands to full width instead of showing a bare canvas.
  useEffect(() => {
    if (!splitActive) return;
    if (mainTabs.length === 0) {
      const promote = splitTabsList[0];
      if (promote) {
        removeSplitTab(promote.key);
        activateTab(promote.key);
      }
      return;
    }
    if (activeTab !== null) return;
    const fallback = mainTabs[0];
    if (fallback) activateTab(fallback.key);
  }, [splitActive, activeTab, mainTabs, splitTabsList, removeSplitTab, activateTab]);

  /** Unified icon for both split tab strips: code files use the code-mode
   *  glyph, other files use their file-kind glyph. */
  const splitTabIcon = (tab: CanvasTab, label: string): JSX.Element | string => {
    if (tab.kind === 'surface') return <ModeIcon kind={tab.mode} />;
    const path = 'path' in tab ? tab.path : '';
    if (path && codeLanguageForFile(vfsBasename(path))) return <ModeIcon kind="code" />;
    return fileIcon(label);
  };

  /** Roving-tabindex navigation shared by both split tab strips. Enter/Space
   *  activation lives on each tab so a keyboard user can reach every tab. */
  const handleTabListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const tabs = Array.from(
      e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]'),
    );
    const i = tabs.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next >= 0) {
      e.preventDefault();
      tabs[next]?.focus();
      tabs[next]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };

  const primaryTabRow = (
    <div className="central-tab-row">
    <div
      ref={setTabStripEl}
      className="central-tool-tabs"
      role="tablist"
      aria-label={t('suite.tabs')}
      onKeyDown={handleTabListKeyDown}
    >
      {/* 插件画布标签：点击回到插件视图（不关闭其他标签）。插件被
          自动停用时标签仍然显示——点击会重新激活它。 */}
      {pluginTabEntry && (
        <div
          role="tab"
          aria-selected={activeTab === null && pluginTabEntry.id === activeId}
          tabIndex={activeTab === null && pluginTabEntry.id === activeId ? 0 : -1}
          className={`central-tool-tab plugin-tab${
            activeTab === null && pluginTabEntry.id === activeId ? ' active' : ''
          }`}
          title={pluginTabEntry.name}
          onClick={openPluginCanvas}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openPluginCanvas();
            }
          }}
        >
          <span className="central-tool-tab-icon" aria-hidden="true">
            <PluginIcon id={pluginTabEntry.id} fallback={pluginTabEntry.icon} />
          </span>
          <span className="central-tool-tab-name">{pluginTabEntry.name}</span>
        </div>
      )}
      {sortedTabs
        .filter((tab) => !renderSplitKeys.includes(tab.key))
        .map((tab) => {
        const active = tab.key === renderPrimaryActive;
        const label = tabLabel(tab);
        // Editor tabs surface unsaved edits with a dirty dot, and their
        // close button routes through the save/discard confirmation.
        const dirty = tab.kind === 'editor' && (editorTabMeta.get(tab.key)?.dirty ?? false);
        // Shared by the × button and middle-click close.
        const requestClose = () => requestCloseTab(tab);
        return (
          <div
            key={tab.key}
            data-tab-key={tab.key}
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            className={`central-tool-tab${active ? ' active' : ''}${
              tab.kind === 'file' ? ' file-tab' : ''
            }${tab.kind === 'editor' ? ' editor-tab' : ''}${
              editorTabMeta.get(tab.key)?.external ? ' tab-external' : ''
            }${
              dragOverTabKey === tab.key && dragTabKey.current !== tab.key ? ' drop-target' : ''
            }${landedKey === tab.key ? ' is-landed' : ''}${
              closingKeys.has(tab.key) ? ' is-closing' : ''
            }`}
            title={label}
            onClick={() => {
              activateTab(tab.key);
              // File-bound code surfaces share one mounted editor: move
              // the active session to this tab's own file session.
              syncSurfaceTabSession(tab);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              // Snapshot the visible tab order so "close to the right"
              // is stable even though closing mutates canvasTabs.
              setTabMenu({ key: tab.key, x: e.clientX, y: e.clientY });
            }}
            onAuxClick={(e) => {
              // VS Code convention: middle-click closes the tab without
              // activating it first.
              if (e.button === 1) {
                e.preventDefault();
                requestClose();
              }
            }}
            draggable
            onDragStart={(e) => {
              beginTabDrag(
                tab.key,
                label,
                tab.kind === 'file' || tab.kind === 'editor' ? fileIcon(label) : '◫',
                e,
              );
            }}
            onDragEnd={(e) => {
              e.currentTarget.classList.remove('is-drag-source');
              dragTabKey.current = null;
              dragFromSplit.current = false;
              setDragOverTabKey(null);
              clearSplitDrag();
              // A drop already called land(), whose animation owns the
              // teardown; finish() is a no-op there.
              dragGhostRef.current?.finish();
            }}
            onDragOver={(e) => {
              if (!dragTabKey.current) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dragOverTabKey !== tab.key) setDragOverTabKey(tab.key);
            }}
            onDragLeave={(e) => {
              // Child elements (icon/name spans) fire dragleave while
              // crossing; only clear when actually leaving the tab.
              if (!e.currentTarget.contains(e.relatedTarget as Node) && dragOverTabKey === tab.key) {
                setDragOverTabKey(null);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              const from = dragTabKey.current;
              const fromSplit = dragFromSplit.current;
              dragTabKey.current = null;
              dragFromSplit.current = false;
              setDragOverTabKey(null);
              if (from && from !== tab.key) {
                dragGhostRef.current?.land();
                markLanded(from);
                if (fromSplit) {
                  // Dragged out of the secondary group: back to this one.
                  removeSplitTab(from);
                  activateTab(from);
                } else {
                  captureTabPositions();
                  markDropped(from);
                  reorderTabs(from, tab.key);
                }
              }
            }}
            onKeyDown={(e) => {
              // The tablist handler already handles arrows; here we only
              // forward Enter/Space so the focused tab can be activated
              // without a pointer (Space/Enter do not fire onClick on a
              // non-button element).
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                activateTab(tab.key);
                syncSurfaceTabSession(tab);
              }
            }}
          >
            {tab.kind === 'tool' &&
              (() => {
                const def = getTool(tab.id);
                return def ? (
                  <span className="central-tool-tab-icon" aria-hidden="true">
                    <ToolIcon kind={def.icon} size={12} />
                  </span>
                ) : null;
              })()}
            {tab.kind === 'settings' && (
              <span className="central-tool-tab-icon" aria-hidden="true">
                <SettingsIcon size={12} />
              </span>
            )}
            {renderSplit && (tab.kind === 'editor' || tab.kind === 'surface') && (
              <span className="central-tool-tab-icon" aria-hidden="true">
                {splitTabIcon(tab, label)}
              </span>
            )}
            {!renderSplit && tab.kind === 'surface' && (
              <span className="central-tool-tab-icon" aria-hidden="true">
                <ModeIcon kind={tab.mode} />
              </span>
            )}
            {dirty && (
              <Button unstyled
                className="central-editor-dirty-dot"
                aria-label={t('suite.close')}
                title={t('suite.close')}
                onClick={(e) => { e.stopPropagation(); requestClose(); }}
              />
            )}
            <span className="central-tool-tab-name">{label}</span>
            {editorTabMeta.get(tab.key)?.pinned && (
              <span className="tab-pin" title={t('tab.pin')}>■</span>
            )}
            {!editorTabMeta.get(tab.key)?.pinned && (
            <Button unstyled
              className="central-tool-tab-close"
              aria-label={t('suite.close')}
              title={t('suite.close')}
              onClick={(e) => {
                e.stopPropagation();
                requestClose();
              }}
            >
              <CloseIcon size={10} />
            </Button>
            )}
          </div>
        );
      })}
      {tabMenu && (() => {
        const visible = sortedTabs.filter((tab) => !renderSplitKeys.includes(tab.key));
        const idx = visible.findIndex((tab) => tab.key === tabMenu.key);
        const others = visible.filter((tab) => tab.key !== tabMenu.key).map((tab) => tab.key);
        const right = idx >= 0 ? visible.slice(idx + 1).map((tab) => tab.key) : [];
        const isEditor = tabMenu.key.startsWith('editor:');
        const path = isEditor ? tabMenu.key.slice(7) : '';
        return (
          <div className="gutter-menu" style={{ left: tabMenu.x, top: tabMenu.y }} role="menu">
            {isEditor && (
              <Button unstyled
                role="menuitem"
                onClick={() => {
                  if (path) useAppStore.getState().toggleTabPin(path);
                  setTabMenu(null);
                }}
              >
                {editorTabMeta.get(tabMenu.key)?.pinned ? t('tab.unpin') : t('tab.pin')}
              </Button>
            )}
            {others.length > 0 && (
              <Button unstyled role="menuitem" onClick={() => closeTabsInBatch(others)}>
                {t('tab.close_others')}
              </Button>
            )}
            {right.length > 0 && (
              <Button unstyled role="menuitem" onClick={() => closeTabsInBatch(right)}>
                {t('tab.close_right')}
              </Button>
            )}
          </div>
        );
      })()}
    </div>
      {/* Keep controls outside the bitmap and the tablist, at the right
          end of the primary tab row (same row as the tabs). */}
      {activeTab === null && activePlugin && (
        <PluginExportMenu
          canvasRef={canvasRef}
          scene3dRef={scene3dRef}
          fullscreen={isFullscreen}
          onToggleFullscreen={toggleFullscreen}
        />
      )}
    </div>
  );

  /** Validate a drop that would move a tab into the secondary group. */
  const canAddSplitTab = (from: string): boolean => {
    const draggedTab = useAppStore.getState().canvasTabs.find((x) => x.key === from);
    if (!isSplittableTab(draggedTab)) {
      useAppStore.getState().notify('info', t('ux.split.unsupported'));
      return false;
    }
    // Do not strip the main group of its last tab.
    if (mainTabs.length <= 1) {
      useAppStore.getState().notify('info', t('ux.split.need_two'));
      return false;
    }
    return true;
  };

  const secondaryTabStrip = (
        <div
          className="central-tool-tabs canvas-split-tabs"
          role="tablist"
          aria-label={t('suite.tabs')}
          onKeyDown={handleTabListKeyDown}
          onDragOver={(e) => {
            if (!dragTabKey.current) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }}
          onDrop={(e) => {
            const from = dragTabKey.current;
            if (!from || !canvasSplit) return;
            e.preventDefault();
            dragTabKey.current = null;
            clearSplitDrag();
            if (dragFromSplit.current) {
              dragFromSplit.current = false;
              return;
            }
            if (!canAddSplitTab(from)) {
              dragGhostRef.current?.finish();
              return;
            }
            dragGhostRef.current?.land();
            markLanded(from);
            addSplitTab(from);
            setSplitActive(from);
          }}
        >
          {splitTabsList.map((tab) => {
            const isActive = tab.key === splitActiveKey;
            const label = tabLabel(tab);
            const dirty = tab.kind === 'editor' && (editorTabMeta.get(tab.key)?.dirty ?? false);
            return (
              <div
                key={tab.key}
                data-tab-key={tab.key}
                className={`central-tool-tab canvas-split-tab${isActive ? ' active' : ''}${
                  tab.kind === 'file' ? ' file-tab' : ''
                }${tab.kind === 'editor' ? ' editor-tab' : ''}${
                  editorTabMeta.get(tab.key)?.external ? ' tab-external' : ''
                }${
                  landedKey === tab.key ? ' is-landed' : ''
                }${closingKeys.has(tab.key) ? ' is-closing' : ''}`}
                title={label}
                role="tab"
                aria-selected={isActive}
                tabIndex={isActive ? 0 : -1}
                draggable
                onClick={() => {
                  // Group-local focus: the main group keeps its own front
                  // tab, so switching here never disturbs it.
                  setSplitActive(tab.key);
                  syncSurfaceTabSession(tab);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSplitActive(tab.key);
                    syncSurfaceTabSession(tab);
                  }
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    requestCloseTab(tab);
                  }
                }}
                onDragStart={(e) => {
                  beginTabDrag(
                    tab.key,
                    label,
                    tab.kind === 'file' || tab.kind === 'editor' ? fileIcon(label) : '◫',
                    e,
                  );
                  // Override the main-group default: this tab came from
                  // the secondary group.
                  dragFromSplit.current = true;
                }}
                onDragEnd={() => {
                  dragTabKey.current = null;
                  dragFromSplit.current = false;
                  clearSplitDrag();
                  setDragOverTabKey(null);
                  dragGhostRef.current?.finish();
                }}
                onDragOver={(e) => {
                  if (!dragTabKey.current) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverTabKey !== tab.key) setDragOverTabKey(tab.key);
                }}
                onDrop={(e) => {
                  const from = dragTabKey.current;
                  if (!from || from === tab.key) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const fromSplit = dragFromSplit.current;
                  if (!fromSplit && !canAddSplitTab(from)) {
                    dragTabKey.current = null;
                    dragFromSplit.current = false;
                    clearSplitDrag();
                    setDragOverTabKey(null);
                    dragGhostRef.current?.finish();
                    return;
                  }
                  dragTabKey.current = null;
                  dragFromSplit.current = false;
                  clearSplitDrag();
                  setDragOverTabKey(null);
                  dragGhostRef.current?.land();
                  markLanded(from);
                  if (fromSplit) reorderSplitTabs(from, tab.key);
                  else addSplitTab(from);
                }}
              >
                <span className="central-tool-tab-icon" aria-hidden="true">
                  {splitTabIcon(tab, label)}
                </span>
                {dirty && (
                  <Button unstyled
                    className="central-editor-dirty-dot"
                    aria-label={t('suite.close')}
                    title={t('suite.close')}
                    onClick={(e) => { e.stopPropagation(); requestCloseTab(tab); }}
                  />
                )}
                <span className="central-tool-tab-name">{label}</span>
                <Button unstyled
                  className="central-tool-tab-close"
                  aria-label={t('suite.close')}
                  title={t('suite.close')}
                  onClick={(e) => {
                    e.stopPropagation();
                    requestCloseTab(tab);
                  }}
                >
                  <CloseIcon size={10} />
                </Button>
              </div>
            );
          })}
          <Button unstyled
            className="split-unsplit-btn"
            aria-label={t('ux.split.close')}
            title={t('ux.split.close')}
            onClick={closeSplit}
          >
            ⧉
          </Button>
        </div>
  );

  return (
    <div className="central-wrap" ref={wrapRef}>
      <div
        className="central"
      onDragEnter={(e) => {
        e.preventDefault();
        dragDepth.current += 1;
        setDragOver(true);
        // Re-entering the canvas mid-drag restores the ghost after an exit.
        // Explorer file drags use the ghost too, so key off its active state
        // rather than only off a tab drag.
        if (dragGhost.isActive()) dragGhost.resume();
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        dragDepth.current -= 1;
        if (dragDepth.current <= 0) {
          dragDepth.current = 0;
          setDragOver(false);
          clearSplitDrag();
          // Tab / explorer drag leaving the canvas shrinks to its file glyph
          // and fades, so a workspace grab reads the same as a tab drag.
          if (dragGhost.isActive()) dragGhost.exit();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        // Show the half-canvas bands only for drags that can actually form a
        // split: file/editor tabs (tool / suite / settings / plugin tabs are
        // single instances and never split) or an explorer path drag.
        if (canvasTabs.length === 0) return;
        const dragKey = dragTabKey.current;
        const draggedTab = dragKey ? canvasTabs.find((tab) => tab.key === dragKey) : null;
        const splittable = draggedTab
          ? isSplittableTab(draggedTab)
          : dragKey === null &&
            e.dataTransfer.files.length === 0 &&
            Array.from(e.dataTransfer.types).includes('text/plain');
        if (splittable !== splitDrag) setSplitDrag(splittable);
      }}
      onDrop={handleDrop}
    >
      <div
        ref={wrapperRef}
        className="central-plugin-host"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onDoubleClick={onDoubleClick}
      >
        <div ref={domRef} className="central-dom-host" />
        <canvas ref={canvasRef} className="central-canvas" />
        {(status === 'computing' || status === 'loading') && activePlugin && (computingId === null || computingId === activeId) && (
          <div className="central-progress">
            <span className="spinner" />
            <span>{td(`status.${status}`)}</span>
          </div>
        )}
        {(vp2d.x !== 0 || vp2d.y !== 0 || vp2d.scale !== 1) && (
          <Button unstyled
            className="central-zoom-badge"
            title={t('ux.view.reset')}
            aria-label={t('ux.view.reset')}
            onClick={resetView}
          >
            <span aria-hidden="true" className="central-zoom-badge-icon">⟲</span>
            <span>{t('ux.view.reset_button')}</span>
            <span className="central-zoom-badge-value">{Math.round(vp2d.scale * 100)}%</span>
          </Button>
        )}
        {/* Immersive fullscreen: second instance of the right panel so it
            can extend over the canvas (state is shared with the docked one). */}
        {isFullscreen && wrapRef.current && createPortal(<RightPanel />, wrapRef.current)}
      </div>
      {/* 画布标签体系（VS Code 编辑区风格）：插件画布本身是第一个"标签"，
          文件预览与内嵌套件跟在后面。所有已打开的标签保持挂载，切换仅改
          可见性——编辑缓冲、滚动位置与套件状态在切换过程中全部保留。
          activeTab 为 null 即插件画布处于前台。 */}
      {(canvasTabs.length > 0 || pluginTabEntry) && (
        <div className="central-overlay-stack">
          {/* 工具标签保持挂载（display 切换），关闭标签才会卸载并回收其
              blob URL；文件/表面编辑器只挂载当前标签——Monaco/Blockly
              实例太重，多文件同时存活是卡顿的主因，缓冲区在 store 里。 */}
          {/* Skip the split layout during the collapse frame where the main
              group has run out of tabs. Otherwise the last secondary file is
              painted at half width for one frame, then jumps to full width
              when the promotion effect clears canvasSplit — a visible flash.
              Rendering the single pane directly keeps the transition steady. */}
          {renderSplit && canvasSplit ? (
            <div
              ref={splitContainerRef}
              className={`canvas-split side-${canvasSplit.side}`}
            >
              <div
                className="canvas-split-primary"
                style={{ flex: `0 1 ${primaryPct}%` }}
              >
                {primaryTabRow}
                {primaryBreadcrumbPath && <EditorBreadcrumb path={primaryBreadcrumbPath} />}
                {mainTabs.map((tab) => (
                  <div
                    key={tab.key}
                    className={`central-tab-pane${
                      tab.key === primaryActive
                        ? ` is-active${closingKeys.has(tab.key) ? ' is-pane-closing' : ''}`
                        : ' tab-hidden'
                    }`}
                  >
                    {renderTabPane(tab, primaryActive)}
                  </div>
                ))}
              </div>
              <div
                className="split-divider"
                role="separator"
                aria-orientation="vertical"
                onPointerDown={onDividerDown}
                onPointerMove={onDividerMove}
                onPointerUp={onDividerUp}
                onPointerCancel={onDividerUp}
              />
              {/* Secondary group: its own tab bar directly above its panes.
                  Dropping a main-group tab here moves it into this group. */}
              <div
                className="canvas-split-secondary"
                onDragOver={(e) => {
                  if (!dragTabKey.current) return;
                  const t0 = useAppStore.getState().canvasTabs.find((x) => x.key === dragTabKey.current);
                  if (!isSplittableTab(t0)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  e.stopPropagation();
                }}
                onDrop={(e) => {
                  const from = dragTabKey.current;
                  if (!from) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const t0 = useAppStore.getState().canvasTabs.find((x) => x.key === from);
                  if (!isSplittableTab(t0)) {
                    useAppStore.getState().notify('info', t('ux.split.unsupported'));
                    dragGhostRef.current?.finish();
                    return;
                  }
                  dragTabKey.current = null;
                  clearSplitDrag();
                  if (dragFromSplit.current) return;
                  if (mainTabs.length <= 1) {
                    useAppStore.getState().notify('info', t('ux.split.need_two'));
                    dragGhostRef.current?.finish();
                    return;
                  }
                  dragGhostRef.current?.land();
                  markLanded(from);
                  addSplitTab(from);
                }}
              >
                {secondaryTabStrip}
                {secondaryBreadcrumbPath && <EditorBreadcrumb path={secondaryBreadcrumbPath} />}
                {splitTabsList.map((tab) => (
                  <div
                    key={tab.key}
                    className={`central-tab-pane${tab.key === splitActiveKey ? ` is-active${closingKeys.has(tab.key) ? ' is-pane-closing' : ''}` : ' tab-hidden'}`}
                  >
                    {renderTabPane(tab, splitActiveKey)}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <>
              {primaryTabRow}
              {breadcrumbPath && <EditorBreadcrumb path={breadcrumbPath} />}
              {canvasTabs.map((tab) => (
                <div
                  key={tab.key}
                  className={`central-tab-pane${
                    tab.key === activeTab
                      ? ` is-active${closingKeys.has(tab.key) ? ' is-pane-closing' : ''}`
                      : ' tab-hidden'
                  }`}
                >
                  {renderTabPane(tab, activeTab)}
                </div>
              ))}
            </>
          )}
        </div>
      )}
      {/* Edge drop bands for drag-to-split: shown only while a splittable
          drag (tab or file-tree path) is over the canvas, below the tab strip
          so tab reordering keeps working. */}
      {/* Drop invitation: pulsing frame + label while a file drag (OS file or
          explorer node) hovers the workbench. Fades back when a split band
          takes over, so the two hints never fight. This is the only full-canvas
          invitation — the legacy text hint was removed to stop them stacking. */}
      {dragOver && !dragTabKey.current && (
        <div
          className={`central-drop-hint${splitZone ? ' is-dimmed' : ''}`}
          aria-hidden="true"
        >
          <span className="central-drop-hint-frame" />
          <span className="central-drop-hint-label">{t('ux.drop.open')}</span>
        </div>
      )}
      {splitDrag && canvasTabs.length > 0 && (
        <div className="central-split-zones" aria-hidden="true">
          {(['left', 'right'] as const).map((zone) => {
            // Label the band by the group it will actually receive the tab.
            const toSecondary = splitActive
              ? zone === 'left'
                ? canvasSplit!.side === 'left'
                : canvasSplit!.side !== 'left'
              : true;
            return (
              <div
                key={zone}
                className={`central-split-zone zone-${zone}${splitZone === zone ? ' is-active' : ''}`}
                style={zone === 'left' ? { width: `${splitEdgePct}%` } : { left: `${splitEdgePct}%` }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (splitZone !== zone) setSplitZone(zone);
                  // Grow the ghost while a valid landing band is hovered.
                  // Workspace file drags share the ghost with tab drags.
                  if (dragGhost.isActive()) dragGhost.overZone(true);
                }}
                onDragLeave={(e) => {
                  // Child label fires dragleave while crossing; only clear the
                  // ghost highlight when leaving the band itself.
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    dragGhostRef.current?.overZone(false);
                  }
                }}
                onDrop={(e) => void handleZoneDrop(e, zone)}
              >
                <span className="central-split-zone-label">
                  {toSecondary
                    ? zone === 'left'
                      ? t('ux.split.left')
                      : t('ux.split.right')
                    : zone === 'left'
                      ? t('ux.split.open_left')
                      : t('ux.split.open_right')}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {showWelcome && (
        <div className="central-empty welcome-cover">
          <div className="welcome-cover-scroll">
            <div className="welcome-cover-inner">
              <header className="welcome-cover-hero">
                <div className="welcome-cover-illustration" aria-hidden="true">
                  <TableIcon size={32} strokeWidth={1.35} />
                  <svg viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                    <path d="M5 5v34q0 4 4 4h34" />
                    <path d="M13 33q6-21 12-12t16-11" />
                  </svg>
                  <PluginIcon id="example.scatter" />
                </div>
                <h2 className="central-empty-title">{t('workbench.empty.title')}</h2>
                <p className="central-empty-subtitle">{t('workbench.empty.guidance')}</p>
                <div className="welcome-cover-actions">
                  <Button variant="primary" onClick={() => setExampleDialogOpen(true)}>
                    <DatabaseIcon size={16} /> {t('workbench.empty.example_data')}
                  </Button>
                  <Button onClick={() => setPluginDialogOpen(true)}>
                    <LayersIcon size={16} /> {t('workbench.empty.load_plugin')}
                  </Button>
                </div>
              </header>

              <div className="welcome-cover-grid">
                <section className="welcome-cover-section">
                  <h3 className="welcome-cover-heading">{t('workbench.empty.start')}</h3>
                  <ul className="welcome-cover-list">
                    <li>
                      <Button unstyled
                        className="welcome-cover-row"
                        onClick={() => void startNewProject()}
                        disabled={newProjectBusy}
                      >
                        <PlusIcon size={16} />
                        <span className="welcome-cover-row-label">{t('project.new')}</span>
                      </Button>
                    </li>
                    <li>
                      <Button unstyled className="welcome-cover-row" onClick={openProjectFile}>
                        <FolderOpenIcon size={16} />
                        <span className="welcome-cover-row-label">
                          {t('workbench.empty.open_project')}
                        </span>
                      </Button>
                    </li>
                  </ul>
                </section>

                <section className="welcome-cover-section">
                  <h3 className="welcome-cover-heading">{t('workbench.project.recent')}</h3>
                  {recentProjects.length > 0 ? (
                    <ul className="welcome-cover-list">
                      {recentProjects.slice(0, 6).map((p) => (
                        <li key={p.id}>
                          <Button unstyled
                            className="welcome-cover-row"
                            title={p.name}
                            onClick={() => void openRecentProject(p.id)}
                          >
                            <ClockIcon size={16} />
                            <span className="welcome-cover-row-label">{p.name}</span>
                            <span className="welcome-cover-row-meta">
                              {new Date(p.updatedAt).toLocaleDateString(locale)}
                            </span>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="welcome-cover-empty">{t('workbench.project.recent_empty')}</p>
                  )}
                </section>
              </div>

              <footer className="welcome-cover-footer">
                <p className="central-empty-tip">
                  <kbd>Ctrl</kbd>+<kbd>S</kbd> {t('workbench.empty.tip_save')}
                </p>
              </footer>
            </div>
          </div>
        </div>
      )}

      <FileRouterDialog
        open={chooser.open}
        file={chooser.file}
        pluginIds={chooser.pluginIds}
        onClose={closeChooser}
        onPick={async (id) => {
          const file = chooser.file;
          if (file) await loadIntoPlugin(id, file);
          closeChooser();
        }}
      />

      <PluginDialog open={pluginDialogOpen} onClose={() => setPluginDialogOpen(false)} />
      <DataDialog open={exampleDialogOpen} onClose={() => setExampleDialogOpen(false)} />

      {/* Dirty editor close confirmation (design doc P5): save & close,
          discard, or cancel. Stays open if the save fails so nothing is lost. */}
      <Modal
        open={confirmCloseKey !== null}
        title={t('workbench.editor.dirty_title')}
        onClose={() => setConfirmCloseKey(null)}
        width={420}
        footer={
          <>
            <Button onClick={() => setConfirmCloseKey(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              onClick={() => {
                if (confirmCloseKey) closeTabAnimated(confirmCloseKey);
                setConfirmCloseKey(null);
              }}
            >
              {t('workbench.editor.discard')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (!confirmCloseKey) return;
                const path = confirmCloseKey.slice('editor:'.length);
                void saveEditorFile(path).then((ok) => {
                  // Only close on a successful write — a failed save keeps
                  // the tab (and its buffer) intact.
                  if (ok) closeTabAnimated(confirmCloseKey);
                  setConfirmCloseKey(null);
                });
              }}
            >
              {t('workbench.editor.save_and_close')}
            </Button>
          </>
        }
      >
        <p className="modal-message">{t('workbench.editor.dirty_message')}</p>
      </Modal>
      </div>
      {/* Science readout sits BELOW the viewfinder, in normal flow — the
          plugin host itself is position:absolute (out of flow), so keeping
          the strip inside `.central` made it the only flex child and it
          floated over the canvas (vertically centered, full-bleed). */}
      <HandoffBanner />
      <ScienceOutputStrip />
      <DataEditorDock />
      {/* Live drag pointer preview — portalled to <body>, pointer-events:none,
          so it never covers content or changes a drop target's hit region. */}
      <DragGhost ref={dragGhostRef} />
    </div>
  );
}
