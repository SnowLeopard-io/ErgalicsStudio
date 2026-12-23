// ==========================================================================
// Ergalics Studio — built-in suite capability descriptors (v2.8 R1.1)
//
// Generated from the former research toolRegistry table. Every suite is a
// capability with a ui facet; the launcher, route table, command palette and
// agent are all views over the shared capabilityRegistry.
// ==========================================================================

import { lazyRetry } from '@/core/lazyRetry';
import type { ComponentType } from 'react';
import type { ToolIconKind } from '@/components/icons';
import type { Domain } from '@ergalics/plugin-sdk/types';
import type { ArtifactKind } from '@ergalics/plugin-sdk/types';
import { capabilityRegistry } from './registry';
import type {
  CapabilityDescriptor,
  CapabilityUi,
  ToolGroupId,
} from './types';

interface SuiteOptions {
  icon: ToolIconKind;
  titleKey: string;
  group: ToolGroupId;
  domains?: Domain[];
  kind?: CapabilityUi['kind'];
  rightPanel?: 'intro' | 'params' | 'engineering';
  inGrid?: boolean;
  requireProject?: boolean;
  legacyPath?: string;
  descKey?: string;
  /** Artifact kinds this suite can receive / produce. */
  accepts?: ArtifactKind[];
  emits?: ArtifactKind[];
}

/**
 * Artifact kinds each research suite can receive and produce.
 *
 * Declaring them here (instead of inline in every `suite()` call) keeps the
 * descriptor table readable and makes the handoff contract reviewable in one
 * place: it is the answer to "which tool can consume what I just computed".
 */
const SUITE_HANDOFF: Record<string, { accepts: ArtifactKind[]; emits: ArtifactKind[] }> = {
  // ---- measurement & modelling -------------------------------------------
  uncertainty: { accepts: ['table', 'csv', 'measurement', 'series'], emits: ['table', 'csv', 'result'] },
  profiler: { accepts: ['table', 'csv'], emits: ['table', 'csv', 'result'] },
  performance: { accepts: ['table', 'csv'], emits: ['table', 'result'] },
  'model-lab': { accepts: ['table', 'csv'], emits: ['model', 'diagnostics', 'series', 'table', 'csv'] },
  inference: { accepts: ['table', 'csv'], emits: ['model', 'diagnostics', 'series', 'table'] },
  'model-inference': { accepts: ['table', 'csv'], emits: ['result', 'table'] },
  'causal-lab': { accepts: ['table', 'csv'], emits: ['model', 'diagnostics', 'table'] },
  sweeps: { accepts: ['table', 'csv'], emits: ['table', 'series', 'result'] },
  // ---- data & lineage ------------------------------------------------------
  sql: { accepts: ['table', 'csv'], emits: ['table', 'csv', 'result'] },
  lineage: { accepts: [], emits: ['result'] },
  etl: { accepts: ['table', 'csv'], emits: ['table', 'csv', 'workflow'] },
  schema: { accepts: ['table', 'csv'], emits: ['table', 'result'] },
  synth: { accepts: [], emits: ['table', 'csv'] },
  figures: { accepts: ['series', 'figure', 'table', 'csv'], emits: ['figure'] },
  analysis: { accepts: ['table', 'csv', 'measurement'], emits: ['table', 'result', 'series'] },
  signal: { accepts: ['table', 'csv', 'series'], emits: ['table', 'csv', 'series'] },
  cleaning: { accepts: ['table', 'csv'], emits: ['table', 'csv'] },
  // ---- records & delivery --------------------------------------------------
  notebook: { accepts: ['table', 'csv', 'result'], emits: ['result', 'workflow'] },
  runs: { accepts: ['result'], emits: ['result'] },
  report: { accepts: ['figure', 'table', 'series', 'result', 'csv'], emits: ['result'] },
  reprolock: { accepts: ['result', 'table'], emits: ['result'] },
  supplement: { accepts: ['result', 'figure'], emits: ['result'] },
  course: { accepts: [], emits: ['result'] },
  gallery: { accepts: [], emits: ['result'] },
};

function suite(
  id: string,
  loader: () => Promise<{ default: ComponentType }>,
  opts: SuiteOptions,
): CapabilityDescriptor {
  const declared = SUITE_HANDOFF[id];
  const accepts = opts.accepts ?? declared?.accepts ?? [];
  const emits = opts.emits ?? declared?.emits ?? [];
  const handoff = {
    ...(accepts.length ? { accepts: [...accepts] } : {}),
    ...(emits.length ? { emits: [...emits] } : {}),
  };
  return {
    id,
    name: opts.titleKey,
    titleKey: opts.titleKey,
    descKey: opts.descKey ?? `tool.${id}.desc`,
    legacyPath: opts.legacyPath ?? `/${id}`,
    icon: opts.icon,
    source: 'suite',
    domains: opts.domains ?? ['research'],
    ...(Object.keys(handoff).length ? { handoff } : {}),
    ui: {
      loader: lazyRetry(loader),
      path: `/studio/${id}`,
      group: opts.group,
      inGrid: opts.inGrid ?? true,
      requireProject: opts.requireProject ?? false,
      ...(opts.kind ? { kind: opts.kind } : {}),
      ...(opts.rightPanel ? { rightPanel: opts.rightPanel } : {}),
    },
  };
}

export const SUITE_CAPABILITIES: CapabilityDescriptor[] =
[
  suite('uncertainty', () => import('@/pages/labs/UncertaintyPage'), {
    icon: 'uncertainty', titleKey: 'uncertainty.title', group: 'measure',
  }),
  suite('profiler', () => import('@/pages/labs/ProfilerPage'), {
    icon: 'profiler', titleKey: 'profile.title', group: 'measure',
  }),
  suite('performance', () => import('@/pages/labs/PerformancePage'), {
    icon: 'performance', titleKey: 'tool.performance.title', group: 'measure',
  }),
  suite('model-lab', () => import('@/pages/labs/ModelLabPage'), {
    icon: 'model-lab', titleKey: 'model.title', group: 'model',
  }),
  suite('inference', () => import('@/pages/labs/InferenceForgePage'), {
    icon: 'inference', titleKey: 'inference.title', group: 'model',
  }),
  suite('model-inference', () => import('@/pages/labs/InferencePage'), {
    icon: 'model-inference', titleKey: 'tool.model-inference.title', group: 'model',
  }),
  suite('causal-lab', () => import('@/pages/labs/CausalLabPage'), {
    icon: 'causal', titleKey: 'tool.causal-lab.title', group: 'model',
  }),
  suite('sweeps', () => import('@/pages/sweeps/SweepsPage'), {
    icon: 'sweeps', titleKey: 'sweep.title', group: 'model', requireProject: true,
  }),
  suite('sql', () => import('@/pages/sql/SqlWorkbenchPage'), {
    icon: 'sql', titleKey: 'sql.title', group: 'data', requireProject: true,
  }),
  suite('lineage', () => import('@/pages/labs/LineagePage'), {
    icon: 'lineage', titleKey: 'lineage.title', group: 'data',
  }),
  suite('etl', () => import('@/pages/labs/EtlPage'), {
    icon: 'cleaning', titleKey: 'tool.etl.title', group: 'data',
  }),
  suite('schema', () => import('@/pages/labs/SchemaPage'), {
    icon: 'profiler', titleKey: 'tool.schema.title', group: 'data',
  }),
  suite('synth', () => import('@/pages/labs/SynthPage'), {
    icon: 'uncertainty', titleKey: 'tool.synth.title', group: 'data',
  }),
  suite('figures', () => import('@/pages/figures/FigureStudioPage'), {
    icon: 'figures', titleKey: 'figure.title', group: 'data', requireProject: true,
  }),
  suite('pipeline', () => import('@/pages/labs/PipelineWorkbenchPage'), {
    icon: 'lineage', titleKey: 'tool.pipeline.title', group: 'data',
  }),
  suite('analysis', () => import('@/pages/labs/AnalysisPage'), {
    icon: 'analysis', titleKey: 'analysis.title', group: 'data', inGrid: false,
  }),
  suite('signal', () => import('@/pages/signal/SignalLabPage'), {
    icon: 'signal', titleKey: 'signal.title', group: 'signal', requireProject: true,
  }),
  suite('notebook', () => import('@/pages/notebook/NotebookPage'), {
    icon: 'notebook', titleKey: 'notebook.title', group: 'signal', requireProject: true,
  }),
  suite('runs', () => import('@/pages/labs/RunsPage'), {
    icon: 'runs', titleKey: 'research.runs.title', group: 'signal',
  }),
  suite('report', () => import('@/pages/report/ReportBuilderPage'), {
    icon: 'report', titleKey: 'report.title', group: 'deliver', requireProject: true,
  }),
  suite('reprolock', () => import('@/pages/labs/ReproLockPage'), {
    icon: 'reprolock', titleKey: 'reprolock.title', group: 'deliver',
  }),
  suite('supplement', () => import('@/pages/labs/SupplementPage'), {
    icon: 'supplement', titleKey: 'supplement.title', group: 'deliver',
  }),
  suite('course', () => import('@/pages/labs/CoursePage'), {
    icon: 'course', titleKey: 'tool.course.title', group: 'deliver', requireProject: true,
  }),
  suite('cleaning', () => import('@/pages/labs/CleaningWizardPage'), {
    icon: 'cleaning', titleKey: 'tool.cleaning.title', group: 'data', requireProject: true,
  }),
  suite('gallery', () => import('@/pages/gallery/GalleryPage'), {
    icon: 'gallery', titleKey: 'tool.gallery.title', group: 'deliver',
  }),
  // ---- research writing & publication --------------------------------------
  suite('latex-editor', () => import('@/pages/publish/LatexEditorPage'), {
    icon: 'latex',
    titleKey: 'tool.latex-editor.title',
    descKey: 'tool.latex-editor.desc',
    group: 'publish',
    requireProject: true,
  }),
  suite('citation-manager', () => import('@/pages/publish/CitationManagerPage'), {
    icon: 'citation',
    titleKey: 'tool.citation-manager.title',
    descKey: 'tool.citation-manager.desc',
    group: 'publish',
    requireProject: true,
  }),
  suite('collab-notebook', () => import('@/pages/publish/CollabNotebookPage'), {
    icon: 'collab',
    titleKey: 'tool.collab-notebook.title',
    descKey: 'tool.collab-notebook.desc',
    group: 'publish',
    requireProject: true,
  }),
  suite('preprint', () => import('@/pages/publish/PreprintPage'), {
    icon: 'preprint',
    titleKey: 'tool.preprint.title',
    descKey: 'tool.preprint.desc',
    group: 'publish',
    requireProject: true,
  }),
  // ---- utility toolkit (no project required) ------------------------------
  suite('unit-convert', () => import('@/pages/utils/UnitConvertPage'), {
    icon: 'units', titleKey: 'tool.unit-convert.title', group: 'utils',
  }),
  suite('calc', () => import('@/pages/utils/CalcPage'), {
    icon: 'calc', titleKey: 'tool.calc.title', group: 'utils',
  }),
  suite('format-convert', () => import('@/pages/utils/FormatConvertPage'), {
    icon: 'convert', titleKey: 'tool.format-convert.title', group: 'utils',
  }),
  suite('sigfig', () => import('@/pages/utils/SigFigPage'), {
    icon: 'sigfig', titleKey: 'tool.sigfig.title', group: 'utils',
  }),
  suite('molar-mass', () => import('@/pages/utils/MolarMassPage'), {
    icon: 'molar', titleKey: 'tool.molar-mass.title', group: 'utils',
  }),
  suite('quick-stats', () => import('@/pages/utils/QuickStatsPage'), {
    icon: 'quickstats', titleKey: 'tool.quick-stats.title', group: 'utils',
  }),
  suite('base-convert', () => import('@/pages/utils/BaseConvertPage'), {
    icon: 'base', titleKey: 'tool.base-convert.title', group: 'utils',
  }),
  suite('periodic-table', () => import('@/pages/utils/PeriodicTablePage'), {
    icon: 'periodic', titleKey: 'tool.periodic-table.title', group: 'utils',
  }),
  suite('world-clock', () => import('@/pages/utils/WorldClockPage'), {
    icon: 'worldclock', titleKey: 'tool.world-clock.title', group: 'utils',
  }),
  suite('image-editor', () => import('@/pages/utils/ImageEditorPage').then((m) => ({ default: m.ImageEditorPage })), {
    icon: 'image-editor', titleKey: 'tool.image-editor.title',
    descKey: 'tool.image-editor.desc', group: 'utils',
  }),
  // ---- industrial workbench (P1): geometry → mesh → material → case →
  //      solve → post. Same registry, filtered by the `industrial` domain. ---
  suite('geometry-import', () => import('@/pages/industrial').then((m) => ({ default: m.GeometryPage })), {
    icon: 'geometry', titleKey: 'tool.geometry-import.title', group: 'geometry',
    domains: ['industrial'], kind: 'editor', rightPanel: 'engineering', requireProject: true,
  }),
  suite('mesh-viewer', () => import('@/pages/industrial').then((m) => ({ default: m.MeshViewerPage })), {
    icon: 'mesh', titleKey: 'tool.mesh-viewer.title', group: 'mesh',
    domains: ['industrial'], kind: 'viewer', rightPanel: 'engineering', requireProject: true,
  }),
  suite('material-library', () => import('@/pages/industrial').then((m) => ({ default: m.MaterialsPage })), {
    icon: 'material', titleKey: 'tool.material-library.title', group: 'materials',
    domains: ['industrial'], kind: 'editor', rightPanel: 'engineering', requireProject: true,
  }),
  suite('load-cases', () => import('@/pages/industrial').then((m) => ({ default: m.CasesPage })), {
    icon: 'cases', titleKey: 'tool.load-cases.title', group: 'cases',
    domains: ['industrial'], kind: 'editor', rightPanel: 'engineering', requireProject: true,
  }),
  suite('fea-solver', () => import('@/pages/industrial').then((m) => ({ default: m.SolvePage })), {
    icon: 'solver', titleKey: 'tool.fea-solver.title', group: 'solve',
    domains: ['industrial'], kind: 'solver', rightPanel: 'engineering', requireProject: true,
  }),
  suite('post-processing', () => import('@/pages/industrial').then((m) => ({ default: m.PostPage })), {
    icon: 'post', titleKey: 'tool.post-processing.title', group: 'post',
    domains: ['industrial'], kind: 'viewer', rightPanel: 'engineering', requireProject: true,
  }),
  suite('design-scan', () => import('@/pages/industrial').then((m) => ({ default: m.DesignScanPage })), {
    icon: 'doe', titleKey: 'tool.design-scan.title', group: 'solve',
    domains: ['industrial'], kind: 'solver', rightPanel: 'engineering', requireProject: true,
  }),
  suite('quick-fluid', () => import('@/pages/industrial').then((m) => ({ default: m.FluidPage })), {
    icon: 'fluid', titleKey: 'tool.quick-fluid.title', group: 'solve',
    domains: ['industrial'], kind: 'solver', rightPanel: 'engineering', requireProject: true,
  }),
  suite('repro-fingerprint', () => import('@/pages/industrial').then((m) => ({ default: m.FingerprintPage })), {
    icon: 'fingerprint', titleKey: 'tool.repro-fingerprint.title', group: 'post',
    domains: ['industrial'], kind: 'viewer', rightPanel: 'engineering', requireProject: true,
  }),
  suite('industrial-report', () => import('@/pages/industrial').then((m) => ({ default: m.IndustrialReportPage })), {
    icon: 'industrial-report', titleKey: 'tool.industrial-report.title', group: 'post',
    domains: ['industrial'], kind: 'viewer', rightPanel: 'engineering', requireProject: true,
  }),
  // Mesh-free quick calculators (pipe Δp, thermal stacks, …) — usable with
  // no study loaded, hence no project requirement.
  suite('engineering-calc', () => import('@/pages/industrial/calculators').then((m) => ({ default: m.CalculatorsPage })), {
    icon: 'calc', titleKey: 'tool.engineering-calc.title', group: 'post',
    domains: ['industrial'], kind: 'viewer', rightPanel: 'engineering',
  }),
  // Analysis chain: coupled steps, DOE comparison and verification reports.
  // They use the same tool route/launcher contract as the rest of the
  // workbench so no second navigation system is introduced.
  suite('coupling-wizard', () => import('@/pages/industrial/CouplingWizardPage').then((m) => ({ default: m.CouplingWizardPage })), {
    icon: 'solver', titleKey: 'tool.coupling-wizard.title', group: 'solve',
    domains: ['industrial'], kind: 'solver', rightPanel: 'engineering', requireProject: true,
  }),
  suite('doe-compare', () => import('@/pages/industrial/DoeComparePage').then((m) => ({ default: m.DoeComparePage })), {
    icon: 'doe', titleKey: 'tool.doe-compare.title', group: 'solve',
    domains: ['industrial'], kind: 'viewer', rightPanel: 'engineering', requireProject: true,
  }),
  suite('verification-report', () => import('@/pages/industrial/VerificationReportPage').then((m) => ({ default: m.VerificationReportPage })), {
    icon: 'report', titleKey: 'tool.verification-report.title', group: 'post',
    domains: ['industrial'], kind: 'viewer', rightPanel: 'engineering', requireProject: true,
  }),
];

let registered = false;

/** Idempotently publish every built-in suite descriptor into the table. */
export function ensureBuiltinCapabilities(): void {
  if (registered) return;
  registered = true;
  capabilityRegistry.registerAll(SUITE_CAPABILITIES);
}
