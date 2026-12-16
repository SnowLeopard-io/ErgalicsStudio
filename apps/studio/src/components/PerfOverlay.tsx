import { useEffect, useState } from 'react';
import { td, useT, useLocale } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { usePluginStore } from '@/stores/pluginStore';
import { getGpuBackend, subscribeGpu, type GpuBackend } from '@/core/gpu';
import { kernelExecutions, type KernelExecutionSample } from '@/core/perf';
import { formatCpuLabel } from '@/core/cpu-info';
import { useCpuInfo } from '@/hooks/useCpuInfo';

function formatBytesMiB(mb: number): string {
  if (mb <= 0) return '—';
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GiB`;
  return `${mb} MB`;
}

function formatUptime(sec: number): string {
  if (sec <= 0) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function PerfOverlay() {
  const t = useT();
  const { locale } = useLocale();
  const perf = useAppStore((s) => s.perf);
  const mode = useAppStore((s) => s.mode);
  const activeId = usePluginStore((s) => s.activeId);
  const registry = usePluginStore((s) => s.registry);
  const [gpu, setGpu] = useState<GpuBackend>(() => getGpuBackend());
  const [kernels, setKernels] = useState<KernelExecutionSample[]>(() => kernelExecutions());

  // Reflect late GPU init (device request resolves after the dialog opens).
  useEffect(() => subscribeGpu(() => setGpu(getGpuBackend())), []);

  // Kernel samples live in a non-reactive ring buffer; poll while the panel
  // is open so the "recent kernels" list tracks new compute runs.
  useEffect(() => {
    const timer = setInterval(() => setKernels(kernelExecutions()), 1000);
    return () => clearInterval(timer);
  }, []);

  // CPU fallback has no adapter to name — show the probed CPU descriptor
  // (architecture + logical cores) on the Device row instead of a dash.
  const cpuInfo = useCpuInfo();
  const cpuLabel = cpuInfo ? formatCpuLabel(cpuInfo) : '';

  const {
    fps,
    frameMs,
    gpuMs,
    memoryMb,
    dataScale,
    jsHeapMb,
    deviceMemoryMb,
    totalFrames,
    avgFps,
    maxFrameMs,
    uptimeSec,
    warnings,
  } = perf;

  const warningsList = [
    warnings.fps && t('perf.warning.fps'),
    warnings.memory && t('perf.warning.memory'),
    warnings.compute && t('perf.warning.compute'),
  ].filter(Boolean) as string[];

  const activeEntry = registry.find((e) => e.id === activeId) ?? null;
  const activeName = activeEntry?.nameI18n?.[locale] ?? activeEntry?.name;
  const gpuBackendLabel = gpu.available
    ? gpu.backend === 'wasm'
      ? 'WASM'
      : 'WebGPU'
    : gpu.fallback
      ? 'CPU'
      : '—';
  const gpuName = gpu.available
    ? gpu.name || '—'
    : gpu.fallback
      ? cpuLabel || 'CPU'
      : '—';

  return (
    <div className="perf-overlay" aria-label={t('workbench.perf.title')}>
      <div className="perf-grid">
        <section className="perf-section">
          <h4 className="perf-section-title">{t('workbench.perf.section.perf')}</h4>
          <div className="perf-row">
            <span>{t('workbench.perf.fps')}</span>
            <strong className={warnings.fps && fps > 0 ? 'perf-warn' : ''}>{fps}</strong>
          </div>
          <div className="perf-row">
            <span>{t('workbench.perf.avg_fps')}</span>
            <strong>{avgFps}</strong>
          </div>
          <div className="perf-row">
            <span>{t('workbench.perf.frame')}</span>
            <strong>{frameMs} ms</strong>
          </div>
          <div className="perf-row">
            <span>{t('workbench.perf.max_frame')}</span>
            <strong>{maxFrameMs} ms</strong>
          </div>
          <div className="perf-row">
            <span>{t('workbench.perf.total_frames')}</span>
            <strong>{totalFrames.toLocaleString()}</strong>
          </div>
        </section>

        <section className="perf-section">
          <h4 className="perf-section-title">{t('workbench.perf.section.gpu')}</h4>
          <div className="perf-row">
            <span>{t('workbench.perf.backend')}</span>
            <strong>{gpuBackendLabel}</strong>
          </div>
          <div className="perf-row">
            <span>{t('workbench.perf.device')}</span>
            <strong className="perf-value-ellipsis" title={gpuName}>{gpuName}</strong>
          </div>
          <div className="perf-row">
            <span>{t('workbench.perf.gpu')}</span>
            <strong className={warnings.compute ? 'perf-warn' : ''}>{gpuMs} ms</strong>
          </div>
          <div className="perf-row">
            <span>{t('workbench.perf.memory')}</span>
            <strong className={warnings.memory ? 'perf-warn' : ''}>
              {memoryMb > 0 ? formatBytesMiB(memoryMb) : '—'}
            </strong>
          </div>
        </section>

        <section className="perf-section">
          <h4 className="perf-section-title">{t('workbench.perf.section.memory')}</h4>
          <div className="perf-row">
            <span>{t('workbench.perf.js_heap')}</span>
            <strong>{jsHeapMb > 0 ? formatBytesMiB(jsHeapMb) : '—'}</strong>
          </div>
          <div className="perf-row">
            <span>{t('workbench.perf.device_ram')}</span>
            <strong>{deviceMemoryMb > 0 ? formatBytesMiB(deviceMemoryMb) : '—'}</strong>
          </div>
        </section>

        <section className="perf-section">
          <h4 className="perf-section-title">{t('workbench.perf.section.runtime')}</h4>
          <div className="perf-row">
            <span>{t('workbench.perf.uptime')}</span>
            <strong>{formatUptime(uptimeSec)}</strong>
          </div>
          <div className="perf-row">
            <span>{t('workbench.perf.data')}</span>
            <strong>{dataScale.toLocaleString()}</strong>
          </div>
          <div className="perf-row">
            <span>{t('workbench.perf.active_plugin')}</span>
            <strong className="perf-value-ellipsis" title={activeName ?? ''}>
              {activeName ?? t('workbench.perf.no_plugin')}
            </strong>
          </div>
          <div className="perf-row">
            <span>{t('workbench.perf.mode')}</span>
            <strong className="perf-value-cap">{td(`workbench.mode.${mode}`)}</strong>
          </div>
        </section>

        <section className="perf-section perf-section-wide">
          <h4 className="perf-section-title">{t('workbench.perf.section.kernels')}</h4>
          {kernels.length === 0 ? (
            <div className="perf-kernel-empty">{t('workbench.perf.kernel_empty')}</div>
          ) : (
            <div className="perf-kernel-list">
              {[...kernels]
                .reverse()
                .slice(0, 8)
                .map((sample, i) => (
                  <div className="perf-kernel-row" key={`${sample.kernel}-${i}`}>
                    <span className="perf-kernel-name">{sample.kernel}</span>
                    <span
                      className={`perf-kernel-engine perf-kernel-engine-${sample.engine}`}
                      title={
                        sample.engine === 'gpu'
                          ? t('workbench.perf.kernel_engine_gpu')
                          : t('workbench.perf.kernel_engine_cpu')
                      }
                    >
                      {sample.engine === 'gpu'
                        ? t('workbench.perf.kernel_engine_gpu')
                        : t('workbench.perf.kernel_engine_cpu')}
                    </span>
                    <strong className="perf-kernel-ms">{sample.durationMs.toFixed(2)} ms</strong>
                  </div>
                ))}
            </div>
          )}
        </section>
      </div>

      {warningsList.length > 0 && (
        <div className="perf-warnings">
          {warningsList.map((w) => (
            <div key={w} className="perf-warning-badge">
              ⚠ {w}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
