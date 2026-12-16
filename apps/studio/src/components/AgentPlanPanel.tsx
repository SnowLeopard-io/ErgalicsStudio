// ==========================================================================
// Agent plan preview / control surface (v2.6 R1.1)
// ==========================================================================

import { Button, Input, Textarea } from '@ergalics/ui';
import { useState } from 'react';
import { td, useT } from '@/i18n';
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
      <div className="ai-plan-meta">{td(statusKey(step.status))} · {step.attempts}× · {step.expectedOutput}</div>
      {step.error && <pre className="ai-plan-error">{step.error}</pre>}
      {step.resultFingerprint && <div className="ai-plan-meta">#{step.resultFingerprint}</div>}
      {step.status === 'pending' && (
        <>
          {editing ? (
            <div className="ai-plan-edit">
              <Textarea
                aria-label={`${step.title} ${t('workbench.right.params')} (JSON)`}
                rows={4}
                value={params}
                onChange={(e) => setParams(e.target.value)}
              />
              <Button size="sm" variant="primary" onClick={save}>{t('agent.plan.save')}</Button>
            </div>
          ) : (
            <Button size="sm" onClick={() => setEditing(true)}>{t('agent.plan.edit')}</Button>
          )}
          <div className="ai-plan-edit">
            <Input
              placeholder={t('agent.plan.result_placeholder')}
              value={manual}
              onChange={(e) => setManual(e.target.value)}
            />
            <Button
              size="sm"
              onClick={() => { takeover(step.id, parseManual(manual)); setManual(''); }}
            >
              {t('agent.plan.takeover')}
            </Button>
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
            {td(statusKey(plan.status))} · {t('agent.plan.budget', { used: plan.usedToolCalls, max: plan.budget.maxToolCalls })}
          </div>
        </div>
        <Button size="sm" onClick={clear}>×</Button>
      </div>

      <div className="ai-plan-actions">
        {plan.status === 'draft' && (
          <Button size="sm" variant="primary" disabled={busy} onClick={() => void run()}>
            {t('agent.plan.confirm')}
          </Button>
        )}
        {plan.status === 'running' && (
          <Button size="sm" onClick={pause}>{t('agent.plan.pause')}</Button>
        )}
        {plan.status === 'paused' && (
          <Button size="sm" variant="primary" onClick={resume}>{t('agent.plan.resume')}</Button>
        )}
        {(plan.status === 'running' || plan.status === 'paused') && (
          <Button size="sm" variant="danger" onClick={abort}>{t('agent.plan.abort')}</Button>
        )}
        {plan.status === 'failed' && (
          <Button size="sm" onClick={() => void run()}>{t('agent.plan.retry')}</Button>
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
