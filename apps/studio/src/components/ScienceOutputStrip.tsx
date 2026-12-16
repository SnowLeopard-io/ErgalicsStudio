import { Button } from '@ergalics/ui';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  getScienceOutputs,
  subscribeScienceOutputs,
} from '@ergalics/plugin-sdk/bridges';
import { resolveDataFile } from '@/core/dataFiles';
import { stageLabHandoff } from '@/core/labHandoff';
import { openToolEmbedded } from '@/pages/research/toolRegistry';
import { usePluginStore } from '@/stores/pluginStore';
import { useProjectStore } from '@/stores/projectStore';
import { useResultStore } from '@/stores/resultStore';
import { useEngineeringStore } from '@/stores/engineeringStore';
import { useAppStore } from '@/stores/appStore';
import { industrialStripMetrics } from '@/pages/industrial/labels';
import { td, useLocale, useT } from '@/i18n';
import { appendMetricUnit } from '@/core/result/format';
import { ProvenanceCard } from './ProvenanceCard';
import { displayMetricLabel } from './metric-label';
import { HandoffMenu } from './HandoffUI';
import {
  listResearchArtifacts,
  subscribeResearchArtifacts,
} from '@/core/researchArtifacts';
import { useActivityStore } from '@/stores/activityStore';
import { fingerprintState, type FingerprintState } from '@/core/workbench/timeline';
import { getCurrentDataHash } from '@/stores/resultStore';

/** Research suites the staged data file can be deep-linked into. */
const DEEP_LINKS = [
  { tool: 'model-lab', titleKey: 'model.title' },
  { tool: 'uncertainty', titleKey: 'uncertainty.title' },
  { tool: 'signal', titleKey: 'signal.title' },
] as const;

// Display the recorded string verbatim. Interpolated count-ups can show
// an invalid scientific reading while the attached uncertainty stays fixed.
function MetricValue({ text }: { text: string }) {
  const split = text.indexOf(' ± ');
  return split < 0 ? <>{text}</> : (
    <>{text.slice(0, split)}<span className="science-metric-uncertainty">{text.slice(split)}</span></>
  );
}

/**
 * Unified scientific-output strip rendered under the workbench viewport.
 * Shows the active plugin's published metrics (R², residuals, CIs,
 * convergence / conservation diagnostics…) so every plot is paired with its
 * numerical conclusions. When the plugin's data came from a project data
 * file, a "continue in a research suite" cluster stages that file through
 * the lab handoff and opens Model Lab / Uncertainty / Signal embedded —
 * the numbers on screen arrive next to their source data. Hidden entirely
 * when the active plugin has published nothing.
 */
export function ScienceOutputStrip() {
  const t = useT();
  const zh = useLocale().locale === 'zh-CN';
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const activeId = usePluginStore((s) => s.activeId);
  const runHistory = usePluginStore((s) => s.runHistory);
  const projectFiles = useProjectStore((s) => s.project?.data.files);
  // Read the external bus during render, not from a useState copy updated in
  // an effect. A plugin switch could otherwise render once with the new
  // activeId but the previous plugin's output snapshot, briefly showing the
  // outgoing plugin's metrics.
  const outputs = useSyncExternalStore(
    subscribeScienceOutputs,
    getScienceOutputs,
    getScienceOutputs,
  );
  // The research artifacts published by the active plugin. They carry the
  // column roles, parameters and provenance, so the "send to…" menu can pick
  // genuinely compatible targets instead of a coarse kind.
  const artifacts = useSyncExternalStore(
    subscribeResearchArtifacts,
    listResearchArtifacts,
    listResearchArtifacts,
  );
  const activeArtifact = useMemo(
    () => artifacts.find((a) => a.provenance.producerId === activeId),
    [artifacts, activeId],
  );

  // Deep-link source: the active plugin's latest data-import run record, but
  // only when that file actually lives in the project's data-file registry —
  // the research suites resolve tables by name through that registry (binary
  // imports that bypass the registry cannot be handed off).
  const sourceFile = useMemo(() => {
    if (!activeId) return null;
    const imports = runHistory.filter(
      (r) => r.pluginId === activeId && r.kind === 'data-import',
    );
    const name = imports[imports.length - 1]?.label;
    if (!name) return null;
    return projectFiles?.some((f) => f.name === name) ? name : null;
  }, [activeId, runHistory, projectFiles]);

  const entry = activeId ? outputs[activeId] : undefined;
  const resultRecord = useResultStore((s) =>
    entry?.resultId ? s.records.find((r) => r.resultId === entry.resultId) : undefined,
  );
  // Unified activity record (v2.8 R5): the originating surface (code vs panel)
  // of a result is authoritative here, so the badge agrees with the notification
  // centre and lineage graph rather than guessing from the plugin id.
  const origin = useActivityStore((s) =>
    entry?.resultId
      ? s.activities.find((a) => a.resultId === entry.resultId)?.source
      : undefined,
  );
  const currentHash = resultRecord ? getCurrentDataHash() : undefined;
  const verifyState: FingerprintState | undefined = resultRecord
    ? fingerprintState(resultRecord, currentHash)
    : undefined;
  // A saved hash alone cannot verify the dataset currently in view.
  const fingerprintStatus = verifyState === 'ok' && !currentHash ? 'recorded' : verifyState;
  const verifyLabels = {
    ok: '✓ ' + t('timeline.verified'),
    recorded: t('science.input_fingerprint_recorded'),
    stale: resultRecord?.benchmarks?.some((b) => !b.passed)
      ? (t('science.benchmark_failed'))
      : '⚠ ' + t('timeline.stale'),
    unverified: t('science.input_fingerprint_not_recorded'),
  };
  // The strip renders the record's numbers, not a second copy held by the
  // plugin or the bus (FR-2). The bus entry only supplies the resultId.
  const displayMetrics: import('@/core/result/types').ResultMetric[] =
    resultRecord?.metrics ??
    entry?.metrics.map((m) => ({ ...m, display: m.value })) ??
    [];

  // Industrial study facts switch with the active canvas tab: each industrial
  // suite publishes the parameters that matter to it (geometry → entities /
  // layers, solver → step / iterations, fingerprint → hash …). Non-industrial
  // tabs (research plugins, files) contribute no facts and the strip falls
  // back to the active plugin's metrics only.
  const activeTab = useAppStore((s) => s.activeTab);
  const industrialToolId = activeTab?.startsWith('tool:') ? activeTab.slice(5) : null;
  const engStudy = useEngineeringStore((s) => s.study);
  const engResult = useEngineeringStore((s) => s.result);
  const engSolving = useEngineeringStore((s) => s.solving);
  const engMetrics = useMemo(
    () => industrialStripMetrics(td, industrialToolId, engStudy, engResult, engSolving),
    [industrialToolId, engStudy, engResult, engSolving],
  );

  // Metrics row: mouse-wheel scrolls it horizontally (deltaY → scrollLeft) so
  // overflowing metrics stay reachable without a visible scrollbar or drag.
  // Native listener with passive:false — React's wheel handler can't
  // preventDefault (passive by default). Hooks stay above the conditional
  // return (metrics appearing/disappearing must not change hook order); the
  // effect no-ops while the strip isn't rendered.
  const itemsRef = useRef<HTMLDivElement>(null);
  const hasEntry = !!(entry?.pluginId === activeId && displayMetrics.length > 0);
  // Deep-link popover above the strip: opens on mouse hover (desktop) and on
  // tap (touch — pointerType-aware so a mouse click never toggles it). Close
  // is delayed briefly so the pointer can cross the card/strip gap (the CSS
  // ::after bridge usually covers it; this is the second line of defense).
  const [actionsOpen, setActionsOpen] = useState(false);
  const [provenanceOpen, setProvenanceOpen] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const openActions = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setActionsOpen(true);
  };
  const scheduleClose = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setActionsOpen(false);
    }, 140);
  };
  useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    },
    [],
  );
  useEffect(() => {
    const el = itemsRef.current;
    if (!el) return;
    // Damped wheel scrolling: the raw notch (~100-120px) is scaled down and
    // glided toward its target with a short rAF ease, so one wheel tick moves
    // the metrics row a small, readable distance instead of flying off.
    const WHEEL_DAMPING = 0.35;
    let target = el.scrollLeft;
    let raf = 0;
    const glide = () => {
      const distance = target - el.scrollLeft;
      if (Math.abs(distance) < 0.5) {
        el.scrollLeft = target;
        raf = 0;
        return;
      }
      el.scrollLeft += distance * 0.25;
      raf = requestAnimationFrame(glide);
    };
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      const raw = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (!raw) return;
      e.preventDefault();
      if (!raf) target = el.scrollLeft;
      const max = el.scrollWidth - el.clientWidth;
      target = Math.max(0, Math.min(max, target + raw * WHEEL_DAMPING));
      if (!raf) raf = requestAnimationFrame(glide);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [hasEntry, engMetrics.length]);

  if ((!entry || entry.pluginId !== activeId || displayMetrics.length === 0) && engMetrics.length === 0) return null;

  // Metrics row mouse-wheel binding lives above (hooks-before-return).

  const handoff = async (tool: (typeof DEEP_LINKS)[number]['tool']) => {
    if (!sourceFile) return;
    // Immersive fullscreen must give way: research suites open as embedded
    // canvas tabs in the standard workbench layout, so drop out of fullscreen
    // before navigating.
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
    const text = await resolveDataFile(sourceFile);
    if (text === undefined) return;
    setActionsOpen(false);
    stageLabHandoff({ name: sourceFile, csv: text, target: tool });
    openToolEmbedded(navigate, tool, pathname);
  };

  return (
    <div
      className="science-strip-zone"
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') openActions();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') scheduleClose();
      }}
    >
      {sourceFile && (
        <div className={`science-strip-popover${actionsOpen ? ' open' : ''}`}>
          <span className="science-strip-hint">{t('science.deep_link')}</span>
          {DEEP_LINKS.map(({ tool, titleKey }) => (
            <Button
              key={tool}
              size="sm"
              onClick={() => void handoff(tool)}
            >
              {td(titleKey)}
            </Button>
          ))}
        </div>
      )}
      <div
        className="science-strip"
        role="status"
        onPointerUp={(e) => {
          if (e.pointerType !== 'mouse') setActionsOpen((v) => !v);
        }}
      >
        {entry?.resultId && <span className="science-strip-title" aria-hidden="true">Σ</span>}
        {entry?.resultId && (
          <Button unstyled
            className="prov-chip"
            title={`${t('prov.open')} · ${entry.resultId}`}
            onClick={() => setProvenanceOpen(true)}
          >
            {entry.resultId.slice(0, 8)}
          </Button>
        )}
        {entry?.resultId && origin && (
          <span
            className={`strip-origin-chip origin-${origin}`}
            title={td(origin === 'code' ? 'science.source_code' : 'science.source_panel')}
          >
            {td(origin === 'code' ? 'science.source_code' : 'science.source_panel')}
          </span>
        )}
        {entry?.resultId && resultRecord && fingerprintStatus && (
          <span
            className={`strip-verify-chip is-${fingerprintStatus}`}
            title={verifyLabels[fingerprintStatus]}
          >
            {verifyLabels[fingerprintStatus]}
          </span>
        )}
        {entry?.resultId && entry.pluginId === activeId && (
          <HandoffMenu
            kind={activeArtifact?.kind ?? 'result'}
            producer={entry.pluginId}
            name={`${entry.pluginId} result`}
            resultId={entry.resultId}
            {...(activeArtifact ? { artifact: activeArtifact } : {})}
          />
        )}
        <div
          className="science-strip-items"
          ref={itemsRef}
          role="region"
          aria-label={t('science.results')}
          tabIndex={0}
        >
          {engMetrics.map((m) => (
            <span
              key={`${industrialToolId ?? 'ind'}:${m.key}`}
              className={`science-metric sev-${m.severity ?? 'info'}`}
              title={m.hint ?? m.label}
            >
              <span className="science-metric-label">{m.label}</span>
              <span className="science-metric-value">
                <MetricValue text={String(m.value)} />
              </span>
            </span>
          ))}
          {entry?.pluginId === activeId && displayMetrics.map((m) => {
            const valueText = m.display ?? String(m.value);
            // Some plugins already bake the unit into their formatted value
            // (e.g. "3.3 ms"). The append rule lives in core/result/format —
            // derive the styled suffix from it so all surfaces agree.
            const withUnit = appendMetricUnit(valueText, m.unit);
            const unitSuffix = withUnit !== valueText ? m.unit : undefined;
            return (
              <span
                key={`${activeId}:${m.key}`}
                className={`science-metric sev-${m.severity ?? 'info'}`}
                title={m.hint ?? m.label}
              >
                <span className="science-metric-label">{displayMetricLabel(entry.pluginId, m.key, m.label, zh)}</span>
                <span className="science-metric-value">
                  <MetricValue text={valueText} />
                  {unitSuffix ? <span className="science-metric-unit"> {unitSuffix}</span> : null}
                </span>
              </span>
            );
          })}
        </div>
      </div>
      {provenanceOpen && entry?.resultId && (
        <ProvenanceCard resultId={entry.resultId} onClose={() => setProvenanceOpen(false)} />
      )}
    </div>
  );
}
