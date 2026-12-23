import { Button } from '@ergalics/ui';
import { Suspense, useEffect, useState } from 'react';
import { useT } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore } from '@/stores/projectStore';
import { usePluginStore, rerenderActivePlugin } from '@/stores/pluginStore';
import { getTool } from '@/pages/research/toolRegistry';
import { EmptyProject } from '@/components/EmptyState';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ToolShell } from '@/components/ToolShell';
import { DownloadIcon, MaximizeIcon, MinimizeIcon } from '@/components/icons';
import { dataUrlToBlob } from '@ergalics/plugin-sdk/tools';
import { saveBinaryArtifact } from '@/core/workspace-artifacts';
import { logger } from '@ergalics/plugin-sdk';
import { downloadBlob } from '@/core/download';
import type { Scene3DHandle } from '@ergalics/plugin-sdk';

/**
 * Research suite embedded in the canvas area (opaque overlay, canvas stays
 * mounted underneath — same contract as PreviewOverlay). The tool page ships
 * its own ToolShell, which drops its header/status bar in embedded mode; the
 * canvas tab strip (see CentralArea) carries the title and close affordance,
 * so no per-suite header is rendered here.
 */
export function EmbeddedToolView({ toolId }: { toolId: string }) {
  const toolDef = getTool(toolId);
  // Project gate (mirrors the /studio route): project-bound tools must not
  // render their body without a project — several suites produce a blank
  // pane in that case instead of a usable empty state.
  const project = useProjectStore((s) => s.project);
  if (!toolDef) return null;
  if (toolDef.requireProject && !project) {
    return (
      <div className="central-tool-view">
        <div className="central-tool-view-body">
          <ToolShell toolId={toolId}>
            <EmptyProject />
          </ToolShell>
        </div>
      </div>
    );
  }
  const Page = toolDef.component;
  return (
    <div className="central-tool-view">
      <div className="central-tool-view-body">
        <Suspense
          fallback={
            <div className="central-tool-loading">
              <span className="spinner" />
            </div>
          }
        >
          {/* A broken tool module stays inside its own tab pane: the sidebar,
              other tabs, right panel and status bar must keep running. */}
          <ErrorBoundary key={toolId}>
            <Page />
          </ErrorBoundary>
        </Suspense>
      </div>
    </div>
  );
}

/**
 * Unified plugin-canvas export control (single consolidation point for the
 * former per-plugin "Snapshot PNG" buttons): captures the foreground canvas
 * (2-D bitmap or 3-D scene snapshot) and either downloads it or writes it
 * into the project workspace `figures/` dir. 3-D viewports additionally get
 * transparent-background variants.
 */
export function PluginExportMenu({
  canvasRef,
  scene3dRef,
  fullscreen,
  onToggleFullscreen,
}: {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  scene3dRef: React.RefObject<Scene3DHandle | null>;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
}) {
  const t = useT();
  const notify = useAppStore((s) => s.notify);
  const project = useProjectStore((s) => s.project);
  const activePluginName = usePluginStore(
    (s) => s.registry.find((e) => e.id === s.activeId)?.plugin?.manifest.name ?? null,
  );
  const [open, setOpen] = useState(false);
  // Probed when the menu opens: transparent variants exist only for a 3-D
  // viewport (`Scene3DHandle.snapshot({ transparent })` drops background +
  // reference furniture; the 2-D bitmap always carries its painted backdrop).
  const [is3d, setIs3d] = useState(false);

  // Close on outside click / Escape (same contract as the explorer menu).
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  /** `<plugin-name>-20260101-120000` — collision-free, filesystem-safe. */
  const baseName = (): string => {
    const safe = (activePluginName ?? 'canvas').replace(/[^\w.-]+/g, '_').slice(0, 40);
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${safe}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  };

  /** Current frame as a PNG data URL: 3-D snapshot handle first, else the 2-D
   *  bitmap. `transparent` only affects the 3-D path. */
  const snapshotDataUrl = (transparent: boolean): string | null => {
    const three = scene3dRef.current;
    if (three?.isVisible()) {
      try {
        return three.snapshot(transparent ? { transparent: true } : undefined);
      } catch {
        return null;
      }
    }
    const canvas = canvasRef.current;
    if (!canvas) return null;
    try {
      return canvas.toDataURL('image/png');
    } catch {
      return null;
    }
  };

  const grabPng = (transparent: boolean): Blob | null => {
    const url = snapshotDataUrl(transparent);
    return url ? dataUrlToBlob(url) : null;
  };

  const doDownload = (transparent: boolean) => {
    const blob = grabPng(transparent);
    if (!blob) {
      notify('warning', t('workbench.export.no_canvas'));
      return;
    }
    downloadBlob(`${baseName()}.png`, blob, 'image/png');
  };

  const doSaveWorkspace = async (transparent: boolean) => {
    if (!project) {
      notify('warning', t('workbench.export.no_project'));
      return;
    }
    try {
      const blob = grabPng(transparent);
      if (!blob) {
        notify('warning', t('workbench.export.no_canvas'));
        return;
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const path = await saveBinaryArtifact(project, 'figures', `${baseName()}.png`, bytes);
      notify('success', t('workbench.export.saved', { path }));
    } catch (err) {
      logger.error('workbench', 'plugin canvas export failed', err);
      notify('error', t('workbench.export.failed'));
    }
  };

  /** True 1920×1080 re-render, independent of the on-screen viewport size.
   *  3-D: the scene handle re-renders off-size via its sized snapshot. 2-D:
   *  temporarily stretch the live canvas to 1920×1080 CSS px (plugins size
   *  their bitmap from clientWidth at draw start), force one synchronous
   *  re-render, let two frames flush, snapshot, then restore and re-render. */
  const grabPng1080 = async (): Promise<Blob | null> => {
    const three = scene3dRef.current;
    if (three?.isVisible()) {
      try {
        return dataUrlToBlob(three.snapshot({ width: 1920, height: 1080 }));
      } catch {
        return null;
      }
    }
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const prevStyle = canvas.getAttribute('style') ?? '';
    canvas.style.width = '1920px';
    canvas.style.height = '1080px';
    try {
      rerenderActivePlugin();
      // Two rAFs: first flushes layout + plugin draw, second guarantees the
      // bitmap blit is committed before toDataURL reads it back.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return dataUrlToBlob(canvas.toDataURL('image/png'));
    } catch {
      return null;
    } finally {
      canvas.setAttribute('style', prevStyle);
      rerenderActivePlugin();
    }
  };

  const doDownload1080 = async () => {
    const blob = await grabPng1080();
    if (!blob) {
      notify('warning', t('workbench.export.no_canvas'));
      return;
    }
    downloadBlob(`${baseName()}-1080p.png`, blob, 'image/png');
  };

  /** Encode the active 3-D scene as a downloadable model file. */
  const exportModel = async (format: 'glb' | 'stl', toWorkspace: boolean) => {
    const three = scene3dRef.current;
    if (!three?.isVisible()) {
      notify('warning', t('workbench.export.no_canvas'));
      return;
    }
    try {
      const bytes = new Uint8Array(await three.exportModel(format));
      const name = `${baseName()}.${format}`;
      if (toWorkspace) {
        if (!project) {
          notify('warning', t('workbench.export.no_project'));
          return;
        }
        const path = await saveBinaryArtifact(project, 'data', name, bytes);
        notify('success', t('workbench.export.saved', { path }));
      } else {
        const mime = format === 'glb' ? 'model/gltf-binary' : 'model/stl';
        downloadBlob(name, new Blob([bytes], { type: mime }), mime);
      }
    } catch (err) {
      logger.error('workbench', `3D model export (${format}) failed`, err);
      notify('error', t('workbench.export.failed'));
    }
  };

  const runAndClose = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  const menuBtn = (label: string, onClick: () => void, key: string) => (
    <Button unstyled key={key} role="menuitem" className="central-export-item" onClick={onClick}>
      {label}
    </Button>
  );

  return (
    <div className="central-export" onMouseDown={(e) => e.stopPropagation()}>
      <Button unstyled
        className="central-export-btn"
        title={fullscreen ? t('workbench.export.fullscreen_exit') : t('workbench.export.fullscreen')}
        aria-label={fullscreen ? t('workbench.export.fullscreen_exit') : t('workbench.export.fullscreen')}
        aria-pressed={fullscreen}
        onClick={onToggleFullscreen}
      >
        {fullscreen ? <MinimizeIcon size={13} /> : <MaximizeIcon size={13} />}
        <span>{fullscreen ? t('workbench.export.fullscreen_exit') : t('workbench.export.fullscreen')}</span>
      </Button>
      <Button unstyled
        className="central-export-btn"
        title={t('workbench.export.menu')}
        aria-label={t('workbench.export.menu')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (!open) setIs3d(!!scene3dRef.current?.isVisible());
          setOpen((o) => !o);
        }}
      >
        <DownloadIcon size={13} />
        <span>{t('workbench.export.menu')}</span>
      </Button>
      {open && (
        <div className="central-export-menu" role="menu">
          {menuBtn(t('workbench.export.download_png'), runAndClose(() => doDownload(false)), 'dl')}
          {menuBtn(
            t('workbench.export.download_png_1080p'),
            runAndClose(() => void doDownload1080()),
            'dl1080',
          )}
          {menuBtn(
            t('workbench.export.save_workspace'),
            runAndClose(() => void doSaveWorkspace(false)),
            'ws',
          )}
          {is3d && (
            <>
              {menuBtn(
                t('workbench.export.download_png_transparent'),
                runAndClose(() => doDownload(true)),
                'dlt',
              )}
              {menuBtn(
                t('workbench.export.save_workspace_transparent'),
                runAndClose(() => void doSaveWorkspace(true)),
                'wst',
              )}
              {menuBtn(
                t('workbench.export.download_glb'),
                runAndClose(() => void exportModel('glb', false)),
                'glb',
              )}
              {menuBtn(
                t('workbench.export.download_stl'),
                runAndClose(() => void exportModel('stl', false)),
                'stl',
              )}
              {menuBtn(
                t('workbench.export.save_model'),
                runAndClose(() => void exportModel('glb', true)),
                'gws',
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
