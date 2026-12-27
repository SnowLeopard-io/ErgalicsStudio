import { Button } from '@ergalics/ui';
import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { td, useT } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { usePluginStore } from '@/stores/pluginStore';
import { useProjectStore } from '@/stores/projectStore';
import { useBlockStore } from '@/stores/blockStore';
import { getGpuBackend } from '@/core/gpu';
import { subscribeGpuActivity } from '@/core/compute';
import { formatCpuLabel } from '@/core/cpu-info';
import { useCpuInfo } from '@/hooks/useCpuInfo';
import { TaskCenter } from '@/components/TaskCenter';

export function StatusBar() {
  const t = useT();
  const status = useAppStore((s) => s.status);
  const perf = useAppStore(useShallow(({ perf }) => ({
    fps: perf.fps, gpuMs: perf.gpuMs, memoryMb: perf.memoryMb,
    deviceMemoryMb: perf.deviceMemoryMb, jsHeapMb: perf.jsHeapMb,
  })));
  const projectStatus = useProjectStore((s) => s.status);
  const activeId = usePluginStore((s) => s.activeId);
  const registry = usePluginStore((s) => s.registry);

  const gpu = getGpuBackend();
  const activePlugin = registry.find((e) => e.id === activeId);

  // CPU fallback has no GPU adapter to name, so probe the CPU itself
  // (architecture + logical cores) once and show a real descriptor instead
  // of the backend's default "Unknown".
  const cpuInfo = useCpuInfo();
  const cpuLabel = cpuInfo ? formatCpuLabel(cpuInfo) : '';

  // Transient "GPU is computing right now" pulse. Driven by real device
  // dispatches (subscribeGpuActivity), not by the reportGpuTime metric which
  // also fires for CPU fallback — so the chip lights up exactly when a kernel
  // is submitted to the device, even for sub-millisecond bursts.
  const [gpuActive, setGpuActive] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeGpuActivity(() => {
      setGpuActive(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setGpuActive(false), 1200);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Inline performance popover anchored above the center cluster.
  const [perfOpen, setPerfOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!perfOpen) return;
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Element;
      // The two status-bar chips are the triggers: let their own onClick
      // toggle the popover instead of closing it here and reopening it there.
      if (target.closest('[data-perf-trigger]')) return;
      if (popoverRef.current && !popoverRef.current.contains(target)) {
        setPerfOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPerfOpen(false);
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [perfOpen]);

  // Chromium throttles requestAnimationFrame to ~1 Hz in background / unfocused
  // tabs. That is a browser policy, not a product slowdown — do not surface it
  // as a scary "1 FPS" warning. Track visibility/focus and label it as idle.
  const [tabIdle, setTabIdle] = useState(
    () => document.visibilityState === 'hidden' || !document.hasFocus(),
  );
  useEffect(() => {
    const sync = () =>
      setTabIdle(document.visibilityState === 'hidden' || !document.hasFocus());
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('focus', sync);
    window.addEventListener('blur', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('focus', sync);
      window.removeEventListener('blur', sync);
    };
  }, []);

  const lowFps = !tabIdle && perf.fps > 0 && perf.fps < 30;

  // Local clock in the right corner — ticks every 15 s (minute precision is
  // enough for an ambient status readout; fewer timers than per-second).
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const highGpu = perf.gpuMs > 16;
  const highMemory =
    perf.deviceMemoryMb > 0 && perf.memoryMb > 0.85 * perf.deviceMemoryMb;
  const perfWarnings = (lowFps ? 1 : 0) + (highGpu ? 1 : 0) + (highMemory ? 1 : 0);

  const statusKey: Record<string, string> = {
    ready: 'status.ready',
    computing: 'status.computing',
    paused: 'status.paused',
    loading: 'status.loading',
    saving: 'status.saving',
    error: 'status.error',
  };

  const leftText =
    // EG3-111: a failed save used to fall through to the host status ("Ready"),
    // silently hiding data that only lives in memory. Render it explicitly.
    projectStatus === 'error'
      ? t('project.save_failed')
      : projectStatus === 'saved'
        ? t('project.saved')
        : projectStatus === 'saving'
          ? t('status.saving')
          : td(statusKey[status] ?? 'status.ready');

  // Long-running task indicator: visible while the host computes, loads or
  // saves. The cancel button is capability-aware: it only appears when the
  // plugin that started the in-flight computation registered an `api.onCancel`
  // handler (nbody, EM eigensolver, …). Plain loads/saves and computes in
  // plugins without cancellation support show the progress bar alone — an
  // unconditional button would promise a cancel that cannot happen.
  const canCancel = usePluginStore((s) => s.canCancelActive);
  const busy = status === 'computing' || status === 'loading' || projectStatus === 'saving';
  const busyLabel = projectStatus === 'saving'
    ? t('ux.progress.saving')
    : status === 'loading'
      ? t('ux.progress.loading')
      : t('ux.progress.computing');

  const cancelTask = () => {
    useBlockStore.getState().stop();
    usePluginStore.getState().cancelActiveTask?.();
  };

  return (
    <footer className="statusbar">
      <div className={`statusbar-left${projectStatus === 'error' ? ' statusbar-error' : ''}`}>{leftText}</div>
      {/* The progress strip runs *alongside* the perf chips, never instead of
          them: a long computation is exactly when the backend and frame rate
          have to stay readable (the previous exclusive branch blanked both). */}
      <div className="statusbar-center">
        {busy && (
          <div className="statusbar-progress" role="status" aria-label={busyLabel}>
            <span className="statusbar-progress-label">{busyLabel}</span>
            <span className="statusbar-progress-track">
              <span className="statusbar-progress-bar" />
            </span>
            {canCancel ? (
              <Button unstyled className="statusbar-progress-cancel" onClick={cancelTask}>
                {t('ux.progress.cancel')}
              </Button>
            ) : null}
          </div>
        )}
        <TaskCenter />
        <Button unstyled
          className={`gpu-chip statusbar-btn${gpuActive ? ' gpu-active' : ''}`}
          title={t('ux.perf.title')}
          aria-label={t('ux.perf.title')}
          aria-expanded={perfOpen}
          data-perf-trigger
          onClick={() => setPerfOpen((v) => !v)}
        >
          {gpu.available
            ? `${gpu.name} · WebGPU`
            : `CPU${cpuLabel ? ` · ${cpuLabel}` : ''}`}
          {gpuActive && perf.gpuMs > 0 ? ` · ${perf.gpuMs.toFixed(1)} ms` : ''}
        </Button>
        <Button unstyled
          className={`statusbar-btn statusbar-fps${lowFps ? ' is-warn' : ''}`}
          title={t('ux.perf.title')}
          aria-label={t('ux.perf.title')}
          aria-expanded={perfOpen}
          data-perf-trigger
          onClick={() => setPerfOpen((v) => !v)}
        >
          {tabIdle ? t('ux.perf.idle') : `${perf.fps} FPS`}
        </Button>
      </div>
      <div className="statusbar-right">
        {activePlugin ? <span>{activePlugin.name}</span> : <span>{t('workbench.right.no_plugin')}</span>}
        <span className="statusbar-clock" title={now.toLocaleDateString()}>{clock}</span>
      </div>

      <div
        className={`statusbar-popover${perfOpen ? ' is-open' : ''}`}
        ref={popoverRef}
        role="dialog"
        aria-label={t('ux.perf.title')}
        aria-hidden={!perfOpen}
      >
          <div className="statusbar-popover-title">{t('ux.perf.title')}</div>
          <dl className="statusbar-popover-grid">
            <dt>{t('ux.perf.fps')}</dt>
            <dd className={lowFps ? 'is-warn' : ''}>
              {tabIdle ? (
                <span className="statusbar-popover-warn">{t('ux.perf.idle_hint')}</span>
              ) : (
                <>
                  {perf.fps.toFixed(0)} <span className="statusbar-popover-unit">fps</span>
                  {lowFps && <span className="statusbar-popover-warn">{t('ux.perf.warn_fps')}</span>}
                </>
              )}
            </dd>
            <dt>{t('ux.perf.gpu')}</dt>
            <dd className={highGpu ? 'is-warn' : ''}>
              {perf.gpuMs.toFixed(1)} <span className="statusbar-popover-unit">ms</span>
              {highGpu && <span className="statusbar-popover-warn">{t('ux.perf.warn_compute')}</span>}
            </dd>
            <dt>{t('ux.perf.memory')}</dt>
            <dd className={highMemory ? 'is-warn' : ''}>
              {perf.memoryMb.toFixed(0)} <span className="statusbar-popover-unit">MB</span>
              {highMemory && <span className="statusbar-popover-warn">{t('ux.perf.warn_memory')}</span>}
            </dd>
            <dt>{t('ux.perf.jsheap')}</dt>
            <dd>
              {perf.jsHeapMb.toFixed(0)} <span className="statusbar-popover-unit">MB</span>
            </dd>
          </dl>
          {perfWarnings > 0 && (
            <div className="statusbar-popover-footer is-warn">
              {perfWarnings} {t('ux.perf.issues')}
            </div>
          )}
      </div>
    </footer>
  );
}
