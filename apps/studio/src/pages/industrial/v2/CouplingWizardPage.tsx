// ==========================================================================
// Ergalics Studio — multiphysics coupling wizard (V2 / R3.1).
//
// Three-step guided flow:
//   1. pick the step chain (static → modal / steady heat → structural),
//   2. configure the coupling channels and load factor,
//   3. run the chain and inspect the dependency DAG plus per-step outputs.
// The graph validation and execution live in core/engineering/v2/coupling.
// ==========================================================================

import { useMemo, useState } from 'react';
import { Page, PageHead, NoStudy } from '../shared';
import { useEngineeringStore } from '@/stores/engineeringStore';
import {
  buildStepDependencyGraph,
  solveCoupledChain,
  solvePrestressedModal,
  validateStepGraph,
  type CoupledStep,
  type CouplingLink,
} from '@/core/engineering/v2/coupling';

type WizardStep = 1 | 2 | 3;

const CHAIN_PRESETS = [
  { id: 'static-modal', label: 'Static → prestressed modal', steps: ['static-structural', 'modal'] },
  { id: 'thermal-structural', label: 'Steady heat → structural', steps: ['steady-heat', 'static-structural'] },
  { id: 'custom', label: 'Custom chain', steps: [] },
] as const;

export function CouplingWizardPage() {
  const study = useEngineeringStore((s) => s.study);
  const activeCase = useEngineeringStore((s) => s.activeCase());
  const [wizardStep, setWizardStep] = useState<WizardStep>(1);
  const [presetId, setPresetId] = useState<string>('static-modal');
  const [loadFactor, setLoadFactor] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [chain, setChain] = useState<ReturnType<typeof solveCoupledChain> | null>(null);
  const [prestress, setPrestress] = useState<ReturnType<typeof solvePrestressedModal> | null>(null);

  const steps = useMemo(() => activeCase?.steps ?? [], [activeCase]);
  const graph = useMemo(() => buildStepDependencyGraph(steps), [steps]);
  const validation = useMemo(() => validateStepGraph(graph), [graph]);

  const linkedSteps = useMemo<CoupledStep[]>(() => {
    if (presetId === 'custom') return steps;
    const preset = CHAIN_PRESETS.find((candidate) => candidate.id === presetId);
    if (!preset) return steps;
    return steps.map((step, index) => ({
      ...step,
      dependsOn: index > 0 ? [steps[index - 1]!.id] : undefined,
    }));
  }, [steps, presetId]);

  const runChain = () => {
    setError(null);
    if (!study || !activeCase) return;
    try {
      const analysisCase = { ...activeCase, steps: linkedSteps };
      const links: CouplingLink[] = linkedSteps
        .flatMap((step) => ((step as CoupledStep).dependsOn ?? []).map((from) => ({
          fromStepId: from,
          toStepId: step.id,
          channel: 'displacement' as const,
        })));
      setChain(solveCoupledChain(study, analysisCase, links));
      const displacement = chain?.steps.find((entry) => entry.result.kind === 'static-structural')
        ?.result.fields.find((field) => field.name === 'displacement');
      if (displacement) {
        setPrestress(solvePrestressedModal(study, { displacement, loadFactor }));
      }
      setWizardStep(3);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  if (!study || !activeCase) {
    return (
      <Page toolId="coupling-wizard">
        <PageHead toolId="coupling-wizard" />
        <NoStudy toolId="coupling-wizard" />
      </Page>
    );
  }

  return (
    <Page toolId="coupling-wizard">
      <PageHead toolId="coupling-wizard" />
      <ol className="ind-steps">
        <li className={wizardStep === 1 ? 'active' : ''}>Chain</li>
        <li className={wizardStep === 2 ? 'active' : ''}>Coupling</li>
        <li className={wizardStep === 3 ? 'active' : ''}>Results</li>
      </ol>

      {wizardStep === 1 && (
        <section className="ind-section">
          <h3>1 · Choose the step chain</h3>
          <label className="ind-field">
            <span>Preset</span>
            <select className="input input-sm" value={presetId} onChange={(e) => setPresetId(e.target.value)}>
              {CHAIN_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
            </select>
          </label>
          <ul className="ind-list">
            {steps.map((step) => (
              <li key={step.id}>
                <span className="tag">{step.kind}</span>
                {step.name}
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setWizardStep(2)}>
            Next
          </button>
        </section>
      )}

      {wizardStep === 2 && (
        <section className="ind-section">
          <h3>2 · Configure the coupling</h3>
          <p className="muted">
            The chain runs in dependency order. Each step receives the fields of its producers as inputs.
          </p>
          <label className="ind-field">
            <span>Pre-stress load factor (0 = unstressed)</span>
            <input
              className="input input-sm"
              type="number"
              step="any"
              value={loadFactor}
              onChange={(e) => setLoadFactor(Number(e.target.value) || 0)}
            />
          </label>
          <div className="callout">
            {validation.ok ? 'Graph valid.' : validation.issues.map((issue) => issue.message).join('; ')}
          </div>
          <div className="ind-toolbar analysis-row">
            <button type="button" className="btn btn-sm" onClick={() => setWizardStep(1)}>Back</button>
            <button type="button" className="btn btn-sm btn-primary" onClick={runChain} disabled={!validation.ok}>
              Run chain
            </button>
          </div>
          {error && <div className="callout error">{error}</div>}
        </section>
      )}

      {wizardStep === 3 && (
        <section className="ind-section">
          <h3>3 · Chain result</h3>
          {chain ? (
            <>
              <p className="muted">Dependency order: {chain.order.join(' → ')}</p>
              <table className="ind-table">
                <caption>Step results</caption>
                <thead><tr><th>step</th><th>kind</th><th>iterations</th><th>residual</th><th>inputs</th></tr></thead>
                <tbody>
                  {chain.steps.map((entry) => (
                    <tr key={entry.stepId}>
                      <td>{entry.result.stepName}</td>
                      <td>{entry.result.kind}</td>
                      <td>{entry.result.iterations}</td>
                      <td>{entry.result.residual.toPrecision(6)}</td>
                      <td>{Object.keys(entry.inputs).join(', ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {prestress && (
                <table className="ind-table">
                  <caption>Prestressed modal frequencies (Hz)</caption>
                  <thead><tr><th>mode</th><th>frequency</th></tr></thead>
                  <tbody>
                    {prestress.frequenciesHz.map((frequency, index) => (
                      <tr key={index}><td>{index + 1}</td><td>{frequency.toPrecision(6)}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          ) : (
            <p className="muted">Nothing solved yet.</p>
          )}
          <button type="button" className="btn btn-sm" onClick={() => setWizardStep(1)}>Restart</button>
        </section>
      )}
    </Page>
  );
}

export default CouplingWizardPage;
