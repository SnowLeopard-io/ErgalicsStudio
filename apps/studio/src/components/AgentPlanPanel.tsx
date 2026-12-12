// ==========================================================================
// Agent plan preview / control surface (v2.6 R1.1)
// ==========================================================================

import { useState } from 'react';
import { useT } from '@/i18n';
import { usePlanStore } from '@/stores/planStore';
import type { AgentPlanStep } from '@/core/ai/plan';

function statusKey(status: string): string {
  return `agent.plan.status_${status}`;
}

function parseManual(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function StepCard({ step, index }: { step: AgentPlanStep; index: number }) {
  const t = useT();
  const takeover = usePlanStore((s) => s.takeover);
  const updateStep = usePlanStore((s) => s.updateStep);
  const [manual, setManual] = useState('');
  const [editing, setEditing] = useState(false);
  const [params, setParams] = useState(JSON.stringify(step.params, null, 2));

  const save = () => {
    try {
      const parsed = JSON.parse(params) as Record<string, unknown>;
      updateStep(step.id, { params: parsed, tool: typeof parsed.tool === 'string' ? parsed.tool : step.tool });
      setEditing(false);
    } catch {
      // Keep the editor open on invalid JSON rather than silently dropping edits.
    }
  };

  return (
    <div className={`ai-plan-step is-${step.status}`}>
      <div className="ai-plan-step-head">
        <strong>{index + 1}. {step.title}</strong>
        <span className="ai-plan-kind">{step.kind}{step.tool ? ` · ${step.tool}` : ''}</span>
      </div>
      <div className="ai-plan-meta">{t(statusKey(step.status))} · {step.attempts}× · {step.expectedOutput}</div>
      {step.error && <pre className="ai-plan-error">{step.error}</pre>}
      {step.resultFingerprint && <div className="ai-plan-meta">#{step.resultFingerprint}</div>}
      {step.status === 'pending' && (
        <>
          {editing ? (
            <div className="ai-plan-edit">
              <textarea className="input" rows={4} value={params} onChange={(e) => setParams(e.target.value)} />
              <button type="button" className="btn btn-sm btn-primary" onClick={save}>{t('agent.plan.save')}</button>
            </div>
          ) : (
            <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>{t('agent.plan.edit')}</button>
          )}
          <div className="ai-plan-edit">
            <input
              className="input"
              placeholder={t('agent.plan.result_placeholder')}
              value={manual}
              onChange={(e) => setManual(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => { takeover(step.id, parseManual(manual)); setManual(''); }}
            >
              {t('agent.plan.takeover')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function AgentPlanPanel() {
  const t = useT();
  const plan = usePlanStore((s) => s.plan);
  const events = usePlanStore((s) => s.events);
  const confirm = usePlanStore((s) => s.confirm);
  const pause = usePlanStore((s) => s.pause);
  const resume = usePlanStore((s) => s.resume);
  const abort = usePlanStore((s) => s.abort);
  const clear = usePlanStore((s) => s.clear);
  const [busy, setBusy] = useState(false);

  if (!plan) return <div className="ai-plan-empty">{t('agent.plan.empty')}</div>;

  const run = async () => {
    setBusy(true);
    try {
      await confirm();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ai-plan">
      <div className="ai-plan-head">
        <div>
          <strong>{plan.prompt}</strong>
          <div className="ai-plan-meta">
            {t(statusKey(plan.status))} · {t('agent.plan.budget', { used: plan.usedToolCalls, max: plan.budget.maxToolCalls })}
          </div>
        </div>
        <button type="button" className="btn btn-sm" onClick={clear}>×</button>
      </div>

      <div className="ai-plan-actions">
        {plan.status === 'draft' && (
          <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void run()}>
            {t('agent.plan.confirm')}
          </button>
        )}
        {plan.status === 'running' && (
          <button type="button" className="btn btn-sm" onClick={pause}>{t('agent.plan.pause')}</button>
        )}
        {plan.status === 'paused' && (
          <button type="button" className="btn btn-sm btn-primary" onClick={resume}>{t('agent.plan.resume')}</button>
        )}
        {(plan.status === 'running' || plan.status === 'paused') && (
          <button type="button" className="btn btn-sm btn-danger" onClick={abort}>{t('agent.plan.abort')}</button>
        )}
        {plan.status === 'failed' && (
          <button type="button" className="btn btn-sm" onClick={() => void run()}>{t('agent.plan.retry')}</button>
        )}
      </div>

      {plan.steps.map((step, index) => <StepCard key={step.id} step={step} index={index} />)}

      {events.length > 0 && (
        <details className="ai-plan-events">
          <summary>Events ({events.length})</summary>
          {events.map((event, index) => <div key={index}>{event}</div>)}
        </details>
      )}
    </div>
  );
}
