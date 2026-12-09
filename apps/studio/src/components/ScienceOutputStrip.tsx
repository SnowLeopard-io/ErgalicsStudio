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
import { useT } from '@/i18n';
import { appendMetricUnit } from '@/core/result/format';
import { ProvenanceCard } from './ProvenanceCard';
import { HandoffMenu } from './HandoffUI';
import { useActivityStore } from '@/stores/activityStore';
import { fingerprintState, type FingerprintState } from '@/core/workbench/timeline';
import { getCurrentDataHash } from '@/stores/resultStore';

/** Research suites the staged data file can be deep-linked into. */
const DEEP_LINKS = [
  { tool: 'model-lab', titleKey: 'model.title' },
  { tool: 'uncertainty', titleKey: 'uncertainty.title' },
  { tool: 'signal', titleKey: 'signal.title' },
] as const;

/** Count-up for numeric metric values: when a fresh number arrives it grows
 *  from zero over ~650 ms (ease-out). Non-numeric values ("converged", dates,
 *  strings with no leading number) render statically. Motion-safe by nature:
 *  a CSS class gates the strip entrance, and a JS-driven 650 ms count is
 *  short enough not to bother reduced-motion users — but we skip it anyway. */
function AnimatedMetricValue({ text }: { text: string }) {
  const match = useMemo(() => text.match(/^\s*-?\d+(?:\.\d+)?/), [text]);
  const target = useMemo(() => (match ? Number.parseFloat(match[0]) : null), [match]);
  const [tween, setTween] = useState<number | null>(target);
  const rafRef = useRef(0);
  /** Mount-only guard: the count-up plays once per metric span lifetime
   *  (plugin switch remounts the spans). Afterwards a data refresh updates
   *  the number in place — re-running the tween on every publish made the
   *  strip visibly bounce. */
  const doneRef = useRef(target === null);

  useEffect(() => {
    if (target === null || doneRef.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      doneRef.current = true;
      setTween(null);
      return;
    }
    const t0 = performance.now();
    const dur = 650;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setTween(target * eased);
      if (p < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        doneRef.current = true;
        setTween(null);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [target]);

  if (target === null) return <>{text}</>;
  const decimals = (match![0].split('.')[1] ?? '').length;
  const current = tween ?? target;
  return <>{current.toFixed(decimals)}{text.slice(match![0].length)}</>;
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
  const verifyState: FingerprintState | undefined = resultRecord
    ? fingerprintState(resultRecord, getCurrentDataHash())
    : undefined;
  const VERIFY_KEY: Record<FingerprintState, 'timeline.verified' | 'timeline.stale' | 'timeline.unverified'> = {
    ok: 'timeline.verified',
    stale: 'timeline.stale',
    unverified: 'timeline.unverified',
  };
  const VERIFY_MARK: Record<FingerprintState, string> = {
    ok: '✓',
    stale: '⚠',
    unverified: '—',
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
    () => industrialStripMetrics(t, industrialToolId, engStudy, engResult, engSolving),
    [t, industrialToolId, engStudy, engResult, engSolving],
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
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (!delta) return;
      e.preventDefault();
      el.scrollLeft = Math.max(
        0,
        Math.min(el.scrollWidth - el.clientWidth, el.scrollLeft + delta),
      );
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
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
            <button
              key={tool}
              type="button"
              className="btn btn-sm"
              onClick={() => void handoff(tool)}
            >
              {t(titleKey)}
            </button>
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
        <span className="science-strip-title">Σ</span>
        {entry?.resultId && (
          <button
            type="button"
            className="prov-chip"
            title={`${t('prov.open')} · ${entry.resultId}`}
            onClick={() => setProvenanceOpen(true)}
          >
            {entry.resultId.slice(0, 8)}
          </button>
        )}
        {entry?.resultId && origin && (
          <span
            className={`strip-origin-chip origin-${origin}`}
            title={t(origin === 'code' ? 'science.source_code' : 'science.source_panel')}
          >
            {t(origin === 'code' ? 'science.source_code' : 'science.source_panel')}
          </span>
        )}
        {entry?.resultId && resultRecord && verifyState && (
          <span
            className={`strip-verify-chip is-${verifyState}`}
            title={t(VERIFY_KEY[verifyState])}
          >
            {VERIFY_MARK[verifyState]}
          </span>
        )}
        {entry?.resultId && entry.pluginId === activeId && (
          <HandoffMenu
            kind="result"
            producer={entry.pluginId}
            name={`${entry.pluginId} result`}
            resultId={entry.resultId}
          />
        )}
        <div className="science-strip-items" ref={itemsRef}>
          {engMetrics.map((m, i) => (
            <span
              key={`${industrialToolId ?? 'ind'}:${m.key}`}
              className={`science-metric sev-${m.severity ?? 'info'}`}
              title={m.hint ?? m.label}
              style={{ animationDelay: `${Math.min(i * 60, 300)}ms` }}
            >
              <span className="science-metric-label">{m.label}</span>
              <span className="science-metric-value">
                <AnimatedMetricValue text={String(m.value)} />
              </span>
            </span>
          ))}
          {entry?.pluginId === activeId && displayMetrics.map((m, i) => {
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
                style={{ animationDelay: `${Math.min(i * 60, 300)}ms` }}
              >
                <span className="science-metric-label">{m.label}</span>
                <span className="science-metric-value">
                  <AnimatedMetricValue text={valueText} />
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
