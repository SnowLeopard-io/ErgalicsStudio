// ==========================================================================
// Ergalics Studio — multiphysics coupling wizard ().
//
// Three-step guided flow:
//   1. pick the step chain (static → modal / steady heat → structural),
//   2. configure the coupling channels and load factor,
//   3. run the chain and inspect the dependency DAG plus per-step outputs.
// The graph validation and execution live in core/engineering/coupling.
// ==========================================================================

import { useMemo, useState } from 'react';
import { useT } from '@/i18n';
import { Page, PageHead, NoStudy } from './shared';
import { useEngineeringStore } from '@/stores/engineeringStore';
import {
  buildStepDependencyGraph,
  solveCoupledChain,
  solvePrestressedModal,
  validateStepGraph,
  type CoupledStep,
} from '@/core/engineering/coupling';

type WizardStep = 1 | 2 | 3;

const CHAIN_PRESETS = [
  {
    id: 'static-modal',
    labelKey: 'industrial.v2.wizard.preset.static_modal',
    descKey: 'industrial.v2.wizard.preset.static_modal.desc',
    steps: ['static-structural', 'modal'],
  },
  {
    id: 'thermal-structural',
    labelKey: 'industrial.v2.wizard.preset.thermal_structural',
    descKey: 'industrial.v2.wizard.preset.thermal_structural.desc',
    steps: ['steady-heat', 'static-structural'],
  },
  {
    id: 'custom',
    labelKey: 'industrial.v2.wizard.preset.custom',
    descKey: 'industrial.v2.wizard.preset.custom.desc',
    steps: [],
  },
] as const;

export function CouplingWizardPage() {
  const t = useT();
  const study = useEngineeringStore((s) => s.study);
  // `activeCase()` builds a fresh object when the study has no cases. Using
  // it directly as a zustand selector returns a new reference on every store
  // check and sends useSyncExternalStore into an infinite render loop. Read
  // it imperatively and memoize on the stable study reference instead.
  const activeCase = useMemo(() => {
    void study; // the memo exists to recompute when the study reference flips
    return useEngineeringStore.getState().activeCase();
  }, [study]);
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

  const stepName = (id: string) => steps.find((step) => step.id === id)?.name ?? id;

  const runChain = () => {
    setError(null);
    if (!study || !activeCase) return;
    try {
      const analysisCase = { ...activeCase, steps: linkedSteps };
      // Let the graph infer each channel from the producing step kind
      // (heat → temperature, structural → displacement) instead of forcing
      // every link to displacement.
      const solved = solveCoupledChain(study, analysisCase);
      setChain(solved);
      const displacement = solved.steps
        .find((entry) => entry.result.kind === 'static-structural')
        ?.result.fields.find((field) => field.name === 'displacement');
      if (displacement) {
        setPrestress(solvePrestressedModal(study, { displacement, loadFactor }));
      } else {
        setPrestress(null);
      }
      setWizardStep(3);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const restart = () => {
    setChain(null);
    setPrestress(null);
    setError(null);
    setWizardStep(1);
  };

  if (!study || !activeCase) {
    return (
      <Page toolId="coupling-wizard">
        <PageHead toolId="coupling-wizard" />
        <NoStudy toolId="coupling-wizard" />
      </Page>
    );
  }

  const frequencies = prestress?.frequenciesHz ?? [];
  const maxFrequency = Math.max(...frequencies, 1);
  const bestResidual = chain ? Math.min(...chain.steps.map((entry) => entry.result.residual)) : 0;
  const totalIterations = chain?.steps.reduce((sum, entry) => sum + entry.result.iterations, 0) ?? 0;

  return (
    <Page toolId="coupling-wizard">
      <div className="ind-page ind-eng-page">
        <PageHead toolId="coupling-wizard" />

        <ol className="ind-steps" aria-label={t('industrial.v2.wizard.results')}>
          {([
            [1, 'industrial.v2.wizard.chain'],
            [2, 'industrial.v2.wizard.coupling'],
            [3, 'industrial.v2.wizard.results'],
          ] as const).map(([index, labelKey]) => (
            <li
              key={index}
              className={wizardStep === index ? 'is-active' : wizardStep > index ? 'is-done' : ''}
              aria-current={wizardStep === index ? 'step' : undefined}
            >
              {t(labelKey)}
            </li>
          ))}
        </ol>

        {wizardStep === 1 && (
          <section className="ind-section">
            <div className="ind-eng-section-head">
              <div>
                <span className="ind-eng-eyebrow">01 / {t('industrial.v2.wizard.chain')}</span>
                <h3>{t('industrial.v2.wizard.chain.title')}</h3>
                <p className="ind-eng-section-desc">{t('industrial.v2.wizard.chain.desc')}</p>
              </div>
            </div>

            <span className="ind-eng-field">
              <span>{t('industrial.v2.wizard.preset')}</span>
            </span>
            <div className="ind-eng-preset-grid" role="radiogroup" aria-label={t('industrial.v2.wizard.preset')}>
              {CHAIN_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  role="radio"
                  aria-checked={presetId === preset.id}
                  className={`ind-eng-preset${presetId === preset.id ? ' is-active' : ''}`}
                  onClick={() => setPresetId(preset.id)}
                >
                  <strong>{t(preset.labelKey)}</strong>
                  <span>{t(preset.descKey)}</span>
                  {preset.steps.length > 0 && (
                    <span className="ind-eng-preset-path">{preset.steps.join(' → ')}</span>
                  )}
                </button>
              ))}
            </div>

            <div>
              <span className="ind-eng-field"><span>{t('industrial.v2.wizard.available_steps')}</span></span>
              <ul className="ind-eng-chain" style={{ marginTop: 8 }}>
                {linkedSteps.map((step, index) => (
                  <li key={step.id}>
                    <span className="ind-eng-step-node">
                      <span className="ind-eng-index">{String(index + 1).padStart(2, '0')}</span>
                      {step.name}
                      <span className="ind-eng-tag">{step.kind}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="ind-eng-actions">
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setWizardStep(2)}>
                {t('industrial.v2.next')}
              </button>
            </div>
          </section>
        )}

        {wizardStep === 2 && (
          <section className="ind-section">
            <div className="ind-eng-section-head">
              <div>
                <span className="ind-eng-eyebrow">02 / {t('industrial.v2.wizard.coupling')}</span>
                <h3>{t('industrial.v2.wizard.coupling.title')}</h3>
                <p className="ind-eng-section-desc">{t('industrial.v2.wizard.coupling.desc')}</p>
              </div>
            </div>

            <div className="ind-eng-row">
              <label className="ind-eng-field">
                <span>{t('industrial.v2.wizard.load_factor')}</span>
                <input
                  className="input input-sm"
                  type="number"
                  step="any"
                  value={loadFactor}
                  onChange={(e) => setLoadFactor(Number(e.target.value) || 0)}
                />
              </label>
              <p className="muted" style={{ flex: '1 1 260px', margin: 0 }}>
                {t('industrial.v2.wizard.load_factor_hint')}
              </p>
            </div>

            <div>
              <span className="ind-eng-field"><span>{t('industrial.v2.wizard.graph')}</span></span>
              <div className="ind-eng-graph" style={{ marginTop: 8 }}>
                {linkedSteps.map((step, index) => {
                  const producers = step.dependsOn ?? [];
                  return (
                    <div className="ind-eng-graph-node" key={step.id}>
                      <div className="ind-eng-graph-node-head">
                        <span>{String(index + 1).padStart(2, '0')} · {step.name}</span>
                        <span className="ind-eng-tag is-accent">{step.kind}</span>
                      </div>
                      <div className="ind-eng-graph-link">
                        {producers.length > 0
                          ? producers.map((id) => `${stepName(id)} → displacement`).join('\n')
                          : 'input: —'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className={`callout${validation.ok ? ' success' : ' error'}`}>
              {validation.ok
                ? t('industrial.v2.wizard.graph.valid')
                : validation.issues.map((issue) => issue.message).join('; ')}
            </div>

            <div className="ind-eng-actions">
              <button type="button" className="btn btn-sm" onClick={() => setWizardStep(1)}>
                {t('industrial.v2.back')}
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={runChain} disabled={!validation.ok}>
                {t('industrial.v2.run')}
              </button>
            </div>
            {error && <div className="callout error"><strong>{t('industrial.v2.wizard.error')}:</strong> {error}</div>}
          </section>
        )}

        {wizardStep === 3 && (
          <>
            <section className="ind-section">
              <div className="ind-eng-section-head">
                <div>
                  <span className="ind-eng-eyebrow">03 / {t('industrial.v2.wizard.results')}</span>
                  <h3>{t('industrial.v2.wizard.results.title')}</h3>
                  <p className="ind-eng-section-desc">{t('industrial.v2.wizard.results.desc')}</p>
                </div>
                <button type="button" className="btn btn-sm" onClick={restart}>
                  {t('industrial.v2.restart')}
                </button>
              </div>

              {chain ? (
                <>
                  <div className="ind-eng-metrics">
                    <div className="ind-eng-metric">
                      <span>{t('industrial.v2.wizard.results.steps')}</span>
                      <strong>{chain.steps.length}</strong>
                    </div>
                    <div className="ind-eng-metric">
                      <span>{t('industrial.v2.wizard.results.total_iterations')}</span>
                      <strong>{totalIterations}</strong>
                    </div>
                    <div className="ind-eng-metric">
                      <span>{t('industrial.v2.wizard.results.best_residual')}</span>
                      <strong>{bestResidual.toExponential(2)}</strong>
                    </div>
                  </div>

                  <div>
                    <span className="ind-eng-field"><span>{t('industrial.v2.wizard.results.order')}</span></span>
                    <ul className="ind-eng-chain" style={{ marginTop: 8 }}>
                      {chain.order.map((id, index) => (
                        <li key={id}>
                          <span className="ind-eng-step-node">
                            <span className="ind-eng-index">{String(index + 1).padStart(2, '0')}</span>
                            {stepName(id)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="ind-table-wrap">
                    <table className="ind-table">
                      <caption>{t('industrial.v2.wizard.results.title')}</caption>
                      <thead>
                        <tr>
                          <th>{t('industrial.v2.step')}</th>
                          <th>{t('industrial.v2.kind')}</th>
                          <th>{t('industrial.v2.iterations')}</th>
                          <th>{t('industrial.v2.residual')}</th>
                          <th>{t('industrial.v2.inputs')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {chain.steps.map((entry) => (
                          <tr key={entry.stepId}>
                            <td>{entry.result.stepName}</td>
                            <td><span className="ind-eng-tag is-success">{entry.result.kind}</span></td>
                            <td>{entry.result.iterations}</td>
                            <td>{entry.result.residual.toPrecision(6)}</td>
                            <td>{Object.keys(entry.inputs).join(', ') || t('industrial.v2.none')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="callout">{t('industrial.v2.wizard.results.empty')}</div>
              )}
            </section>

            {prestress && (
              <section className="ind-section">
                <div className="ind-eng-section-head">
                  <div>
                    <span className="ind-eng-eyebrow">03B / MODAL</span>
                    <h3>{t('industrial.v2.wizard.modal.title')}</h3>
                  </div>
                  <span className="ind-eng-tag is-accent">{frequencies.length} {t('industrial.v2.wizard.modal.mode')}</span>
                </div>
                <div className="ind-eng-bars">
                  {frequencies.map((frequency, index) => (
                    <div className="ind-eng-bar" key={index}>
                      <span>#{index + 1}</span>
                      <span className="ind-eng-bar-track">
                        <span className="ind-eng-bar-fill" style={{ width: `${(frequency / maxFrequency) * 100}%` }} />
                      </span>
                      <strong>{frequency.toPrecision(6)} Hz</strong>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </Page>
  );
}

export default CouplingWizardPage;
