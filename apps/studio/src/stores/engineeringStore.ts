// ==========================================================================
// Ergalics Studio — industrial engineering store
//
// Owns the active EngineeringStudy (mesh + materials + BCs + cases), the
// last solve result, and the design scan. Every mutation is mirrored into
// `project.state.engineering` so the study survives save/reopen, and marks
// the project dirty. The store is intentionally UI-agnostic: tool pages read
// it, the right panel summarises it.
// ==========================================================================

import { create } from 'zustand';
import { logger } from '@ergalics/plugin-sdk';
import {
  cloneStudy,
  engineeringFingerprint,
  fromStudySnapshot,
  toStudySnapshot,
  type EngineeringFingerprint,
  type StudySnapshot,
} from '@/core/engineering/study';
import {
  fromResultSnapshot,
  runUniaxialBenchmark,
  solveEngineeringStudy,
  toResultSnapshot,
  SOLVER_NAME,
  type BenchmarkResult,
} from '@/core/engineering/solve';
// Dynamic import below (inside solve) avoids a module-init cycle:
// engineeringStore → experimentStore → projectStore → blockStore → engineeringStore.
import {
  applyDesignPoint,
  defaultCase,
  ensureCase,
  expandDesign,
  makeStep,
  normalizeStep,
  validateDesignParameters,
  type DesignParameterIssue,
} from '@/core/engineering/cases';
import {
  materialFromTemplate,
  makeMaterial,
  resolveMaterial,
} from '@/core/engineering/materials';
import { geometryToStudy } from '@/core/engineering/geometry';
import {
  isEngineeringExtension,
  isGeometryExtension,
  parseEngineeringFile,
  meshSummary,
} from '@/core/engineering';
import { buildEngineeringReport, type EngineeringReport } from '@/core/engineering/report';
import { parseEngineeringFileAsync } from '@/core/engineering/parse-async';
import {
  runEngineeringBuild,
  clearEngineeringBuildCache,
  type EngineeringBuild,
} from '@/core/engineering/build';
import {
  cancelEngineeringSolve,
  setEngineeringSolveProgressListener,
} from '@/core/engineering/solveAsync';
import type { BuildStats } from '@/core/build/engine';
import type {
  BoundaryCondition,
  EngineeringCase,
  EngineeringMaterial,
  EngineeringSolveResult,
  EngineeringStep,
  EngineeringStepKind,
  EngineeringStudy,
} from '@/core/engineering/types';
import type {
  EngineeringProjectState,
  EngineeringScanRow,
} from '@/core/engineering/projectState';
import { ENGINEERING_STUDY_PATH } from '@/core/engineering/projectState';
import { on } from '@ergalics/plugin-sdk';
import { useActivityStore } from './activityStore';
import { useProjectStore, getProjectRepoPath, getProjectSession } from './projectStore';
import { useAppStore } from './appStore';
import { getVfs } from '@/core/vfs';
import { t, getLocale } from '@/i18n';

/**
 * Localize solve failures at the UI boundary. The FEM / engineering kernel
 * reports English, language-neutral diagnostics; surfacing them verbatim in
 * a Chinese UI is unhelpful. Unmapped messages keep their detail behind a
 * localized "solve failed" prefix.
 */
const SOLVE_ERROR_RULES: Array<{ pattern: RegExp; key: string }> = [
  { pattern: /no displacement constraint/i, key: 'industrial.err_no_displacement' },
  { pattern: /no temperature boundary condition/i, key: 'industrial.err_no_temperature' },
  { pattern: /not planarly solvable|requires tet4 elements/i, key: 'industrial.err_not_planar' },
  { pattern: /degenerate element|zero or non-finite area/i, key: 'industrial.err_degenerate' },
  { pattern: /non-finite values/i, key: 'industrial.err_non_finite' },
  { pattern: /boundary condition "(.+)" matches no boundary edges/i, key: 'industrial.err_bc_no_edges' },
  { pattern: /boundary condition "(.+)" has a non-finite value/i, key: 'industrial.err_bc_non_finite' },
  { pattern: /boundary condition "(.+)" .*already has prescribed/i, key: 'industrial.err_bc_conflict' },
  { pattern: /tolerance must be a positive finite number/i, key: 'industrial.err_tolerance' },
  { pattern: /maxIterations must be an integer/i, key: 'industrial.err_iterations' },
  { pattern: /potential flow needs/i, key: 'industrial.err_potential_bc' },
  { pattern: /unsupported step kind/i, key: 'industrial.err_unsupported_step' },
  { pattern: /thickness/i, key: 'industrial.err_thickness' },
  { pattern: /Young's modulus|modulus of elasticity/i, key: 'industrial.err_modulus' },
  { pattern: /Poisson ratio/i, key: 'industrial.err_poisson' },
  { pattern: /conductivity/i, key: 'industrial.err_conductivity' },
  { pattern: /heat capacity/i, key: 'industrial.err_heat_capacity' },
  { pattern: /initial temperature/i, key: 'industrial.err_initial_temperature' },
  { pattern: /θ-scheme|theta|time step/i, key: 'industrial.err_time_step' },
  { pattern: /source must be finite/i, key: 'industrial.err_source' },
  { pattern: /did not converge|not converge/i, key: 'industrial.err_not_converged' },
];

function localizedSolveError(message: string): string {
  for (const rule of SOLVE_ERROR_RULES) {
    const match = rule.pattern.exec(message);
    if (match) return t(rule.key, { name: match[1] ?? '' });
  }
  return t('industrial.err_detail', { detail: message });
}

/** Cooperative cancel flag consulted by the in-flight solve's CG iterations. */
let solveCancelRequested = false;

interface EngineeringStore {
  study: EngineeringStudy | null;
  result: EngineeringSolveResult | null;
  scan: EngineeringScanRow[];
  /** Last scan validation failure, shown on the design-scan page. */
  scanError: DesignParameterIssue | null;
  activeStepId: string | null;
  benchmark: BenchmarkResult | null;
  solving: boolean;
  /** Live CG convergence of the in-flight solve (null when idle). */
  solveProgress: { iteration: number; relativeResidual: number } | null;
  error: string | null;
  /** Content-addressed build report of the last solve (hits / recompute). */
  buildStats: BuildStats | null;
  /** True when the last solve came from the cache. */
  buildCached: boolean;

  /** Parse a text payload and make it the active study. Also mirrors the
   *  original file into the workspace (`mesh/` or `geometry/`). `parsed` lets
   *  the async import path hand over a worker-parsed study instead of
   *  re-parsing the text on the main thread. */
  importText: (
    text: string,
    name: string,
    sourcePath?: string,
    parsed?: EngineeringStudy,
  ) => EngineeringStudy | null;
  /** Import from a File (drop / file picker); mirrors binary-safe text. */
  importFile: (file: File) => Promise<EngineeringStudy | null>;
  setStudy: (study: EngineeringStudy | null) => void;
  /** Project lifecycle: load the study stored in `.clproj`. */
  loadFromProject: (project: { state: { engineering?: EngineeringProjectState | null } } | null) => void;
  clear: () => void;

  addMaterial: (templateId?: string, name?: string) => void;
  updateMaterialProperty: (materialName: string, property: string, value: number) => void;
  removeMaterial: (materialName: string) => void;
  assignMaterialTag: (tag: number, materialName: string) => void;

  addBoundaryCondition: (condition: BoundaryCondition) => void;
  updateBoundaryCondition: (index: number, patch: Partial<BoundaryCondition>) => void;
  removeBoundaryCondition: (index: number) => void;

  activeCase: () => EngineeringCase | null;
  addStep: (kind: EngineeringStepKind, name?: string) => void;
  updateStep: (stepId: string, patch: Partial<EngineeringStep>) => void;
  removeStep: (stepId: string) => void;
  selectStep: (stepId: string) => void;
  updateCaseDesign: (design: EngineeringCase['design']) => void;

  /** Solve through the shared content-addressed build engine (cache + proof). */
  solve: (stepId?: string) => Promise<EngineeringSolveResult | null>;
  /** Abort the in-flight solve (terminates the worker / flags cancellation). */
  cancelSolve: () => void;
  /** Clear cached engineering solves. */
  clearBuildCache: () => void;
  runBenchmark: () => BenchmarkResult;
  runScan: (points?: number) => Promise<EngineeringScanRow[]>;
  fingerprint: () => EngineeringFingerprint | null;
  buildReport: () => EngineeringReport | null;
  /** Persist the study JSON into the workspace (`study/engineering.json`). */
  saveStudyJson: () => Promise<boolean>;
  /** Compact summary for the right panel / status surfaces. */
  summary: () => string;
}

/** Fill defaults the editors and solver rely on. */
function ensureDefaults(study: EngineeringStudy): EngineeringStudy {
  const next = cloneStudy(study);
  if (next.materials.length === 0) {
    const steel = materialFromTemplate('steel-q235');
    if (steel) next.materials.push(steel);
  }
  if (!next.cases || next.cases.length === 0) next.cases = [defaultCase()];
  next.cases = next.cases.map((studyCase) => ({
    ...studyCase,
    steps: studyCase.steps.map(normalizeStep),
    design: studyCase.design ?? { parameters: [], points: [] },
  }));
  if (!next.materialAssignment) {
    const first = next.materials[0]?.name;
    if (first) {
      next.materialAssignment = {};
      const tags = new Set(
        next.mesh.elements
          .map((element) => element.group)
          .filter((tag): tag is number => typeof tag === 'number' && tag !== 0),
      );
      for (const tag of tags) next.materialAssignment[String(tag)] = first;
    }
  }
  return next;
}

function persistState(state: EngineeringProjectState): void {
  const project = useProjectStore.getState().project;
  if (!project) return;
  useProjectStore.setState({
    project: {
      ...project,
      updatedAt: Date.now(),
      state: { ...project.state, engineering: state },
    },
  });
  // Route through the store action: a raw `dirty: true` bypassed editRevision
  // (breaking save-change detection) and the 2s dirty-flush debounce.
  useProjectStore.getState().setDirty(true);
}

/**
 * Debounce window for `.clproj` engineering writes. Text inputs (material
 * properties, solver tolerances) fire on every keystroke; snapshotting the
 * whole study that often is wasted work, especially once a solve made the
 * study hold full field arrays.
 */
const PERSIST_DEBOUNCE_MS = 300;

interface PendingPersist {
  study: EngineeringStudy | null;
  result: EngineeringSolveResult | null;
  scan: EngineeringScanRow[];
  activeStepId: string | null;
  /** Project identity captured at schedule time: a flush queued for a project
   *  that has since been closed/switched must never land in the new one. */
  session: number;
  projectId: string | undefined;
}

let saveFlushHooked = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPersist: PendingPersist | null = null;

/**
 * `projectStore.save()` flips its status to 'saving' synchronously and only
 * then collects the project snapshot. Flushing on that transition guarantees
 * a save never omits an edit still sitting in the persist debounce window.
 *
 * Installed lazily (not at module init): projectStore ↔ engineeringStore form
 * an import cycle, so subscribing while this module is still evaluating would
 * touch a not-yet-initialised store binding.
 */
function ensureSaveFlushHook(): void {
  if (saveFlushHooked) return;
  saveFlushHooked = true;
  useProjectStore.subscribe((state, previous) => {
    if (state.status === 'saving' && previous.status !== 'saving') {
      flushEngineeringPersist();
    }
  });
}

function buildProjectState(pending: PendingPersist): EngineeringProjectState {
  return {
    // Fields live in the result snapshot; storing them here too would double
    // the project file and the per-save re-serialization cost.
    study: pending.study ? toStudySnapshot(pending.study, { includeFields: false }) : null,
    result: pending.result ? toResultSnapshot(pending.result) : null,
    scan: pending.scan,
    activeStepId: pending.activeStepId,
    updatedAt: Date.now(),
  };
}

function cancelScheduledPersist(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  pendingPersist = null;
}

/** Write any debounced engineering state to `project.state` right now.
 *  Called internally at every point where a stale project would be wrong
 *  (solve, clear, load, import) and on the projectStore save transition. */
export function flushEngineeringPersist(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  const pending = pendingPersist;
  pendingPersist = null;
  if (!pending) return;
  if (
    getProjectSession() !== pending.session ||
    useProjectStore.getState().project?.id !== pending.projectId
  ) {
    return;
  }
  persistState(buildProjectState(pending));
}

// projectStore emits this at the start of applyOpenedProject, while the OLD
// project/session is still current: the pending write therefore passes the
// session/project check above and lands in the project it belongs to instead
// of being dropped by loadFromProject's cancelScheduledPersist(). Module-level
// for the app lifetime; events.ts is a leaf module, so no import cycle.
on('host:engineering:flush', () => flushEngineeringPersist());

/** Schedule the trailing write for edit actions (the snapshot itself is built
 *  at flush time, so a burst of keystrokes materialises the study once). */
function persistStudy(
  study: EngineeringStudy | null,
  result: EngineeringSolveResult | null,
  scan: EngineeringScanRow[],
  activeStepId: string | null,
): void {
  ensureSaveFlushHook();
  pendingPersist = {
    study,
    result,
    scan,
    activeStepId,
    session: getProjectSession(),
    projectId: useProjectStore.getState().project?.id,
  };
  if (persistTimer !== null) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    flushEngineeringPersist();
  }, PERSIST_DEBOUNCE_MS);
}

/** Bypass the debounce (imports, solves, clears). */
function persistStudyNow(
  study: EngineeringStudy | null,
  result: EngineeringSolveResult | null,
  scan: EngineeringScanRow[],
  activeStepId: string | null,
): void {
  ensureSaveFlushHook();
  cancelScheduledPersist();
  persistState(buildProjectState({
    study,
    result,
    scan,
    activeStepId,
    session: getProjectSession(),
    projectId: useProjectStore.getState().project?.id,
  }));
}

export const useEngineeringStore = create<EngineeringStore>((set, get) => ({
  study: null,
  result: null,
  scan: [],
  scanError: null,
  activeStepId: null,
  benchmark: null,
  solving: false,
  solveProgress: null,
  error: null,
  buildStats: null,
  buildCached: false,

  importText: (text, name, sourcePath, parsedStudy) => {
    try {
      if (!isEngineeringExtension(name)) {
        set({ error: `unsupported engineering file: ${name}` });
        return null;
      }
      if (!parsedStudy && text.trim() === '') {
        set({ error: t('industrial.empty_file', { name }) });
        return null;
      }
      const parsed = parsedStudy ?? parseEngineeringFile(text, name);
      const study = ensureDefaults(parsed);
      const step = ensureCase(study.cases)[0]!.steps[0]!;
      set({
        study,
        result: null,
        scan: [],
        scanError: null,
        activeStepId: step.id,
        error: null,
        benchmark: null,
        solving: false,
        buildStats: null,
        buildCached: false,
      });
      persistStudyNow(study, null, [], step.id);
      // Mirror the source into the industrial workspace folders. Failures are
      // non-fatal (a study can be edited without a project open).
      const project = useProjectStore.getState().project;
      if (project && project.domain !== 'industrial') {
        // Importing engineering data promotes the project to the industrial
        // capability list so its VFS/UI defaults follow the study.
        useProjectStore.setState({
          project: { ...project, domain: 'industrial', updatedAt: Date.now() },
          dirty: true,
        });
      }
      if (project) {
        const folder = isGeometryExtension(name) ? 'geometry' : 'mesh';
        const relative = sourcePath && sourcePath.includes('/')
          ? sourcePath
          : `${folder}/${name}`;
        void getVfs()
          .writeFile(getProjectRepoPath(project), relative, text)
          .then(() => useAppStore.getState().bumpFileOps())
          .catch((err) => logger.warn('engineering', 'workspace mirror failed', err));
      }
      return study;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn('engineering', 'import failed', err);
      set({ error: message });
      return null;
    }
  },

  importFile: async (file) => {
    try {
      if (file.size === 0) {
        set({ error: t('industrial.empty_file', { name: file.name }) });
        return null;
      }
      const text = await file.text();
      // Large decks are parsed in a worker so the UI keeps painting; small
      // files stay synchronous (worker startup would dominate the parse).
      const parsed = await parseEngineeringFileAsync(text, file.name);
      return get().importText(text, file.name, undefined, parsed);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  setStudy: (study) => {
    const next = study ? ensureDefaults(study) : null;
    const step = next ? ensureCase(next.cases)[0]!.steps[0]! : null;
    if (next) {
      const project = useProjectStore.getState().project;
      if (project && project.domain !== 'industrial') {
        useProjectStore.setState({
          project: { ...project, domain: 'industrial', updatedAt: Date.now() },
          dirty: true,
        });
      }
    }
    set({
      study: next,
      activeStepId: step?.id ?? null,
      result: null,
      scan: [],
      scanError: null,
      error: null,
    });
    persistStudyNow(next, null, [], step?.id ?? null);
  },

  loadFromProject: (project) => {
    // Pending edits belong to the project being left; they must not bleed
    // into the project we are about to install.
    cancelScheduledPersist();
    const stored = project?.state.engineering;
    const study = stored?.study ? fromStudySnapshot(stored.study) : null;
    if (!study) {
      set({
        study: null,
        result: null,
        scan: [],
        scanError: null,
        activeStepId: null,
        error: null,
        solving: false,
        buildStats: null,
        buildCached: false,
      });
      return;
    }
    const normalized = ensureDefaults(study);
    const restoredResult = stored?.result ? fromResultSnapshot(stored.result) : null;
    // Persisted study snapshots omit fields (they are stored once, in the
    // result snapshot); restore them so the viewers still render after reload.
    if (normalized.fields.length === 0 && restoredResult && restoredResult.fields.length > 0) {
      normalized.fields = restoredResult.fields;
    }
    const stepId =
      stored?.activeStepId &&
      ensureCase(normalized.cases).some((studyCase) =>
        studyCase.steps.some((step) => step.id === stored.activeStepId),
      )
        ? stored.activeStepId
        : ensureCase(normalized.cases)[0]!.steps[0]!.id;
    set({
      study: normalized,
      result: restoredResult,
      scan: stored?.scan ?? [],
      scanError: null,
      activeStepId: stepId,
      error: null,
      solving: false,
      buildStats: null,
      buildCached: false,
    });
  },

  clear: () => {
    set({
      study: null,
      result: null,
      scan: [],
      scanError: null,
      activeStepId: null,
      error: null,
      benchmark: null,
      solving: false,
      buildStats: null,
      buildCached: false,
    });
    persistStudyNow(null, null, [], null);
  },

  addMaterial: (templateId, name) => {
    const study = get().study;
    if (!study) return;
    const next = cloneStudy(study);
    const material = templateId
      ? materialFromTemplate(templateId, name)
      : makeMaterial(name ?? `Material ${next.materials.length + 1}`, { E: 2.1e11, nu: 0.3, rho: 7850 });
    if (!material) return;
    // Material names key the update/remove lookups and the fingerprint's
    // materialHashes Record: a duplicate name would let the fingerprint
    // overwrite the first material while the solver still reads the first,
    // making the cache key disagree with the actual inputs. Deduplicate.
    const taken = new Set(next.materials.map((item) => item.name));
    if (taken.has(material.name)) {
      let suffix = 2;
      while (taken.has(`${material.name} (${suffix})`)) suffix += 1;
      material.name = `${material.name} (${suffix})`;
    }
    next.materials.push(material);
    // Any study mutation invalidates results/scan: keeping solve metrics
    // computed from an older model would be silently misleading.
    set({ study: next, result: null, scan: [], scanError: null });
    persistStudy(next, null, [], get().activeStepId);
  },

  updateMaterialProperty: (materialName, property, value) => {
    const study = get().study;
    if (!study) return;
    const index = study.materials.findIndex((item) => item.name === materialName);
    if (index === -1) return;
    // Targeted immutable update: mesh/fields/cases are never mutated in place
    // (solvers only read them), so sharing them avoids a per-keystroke deep
    // clone of the whole study while keeping the update immutable.
    const materials = study.materials.slice();
    materials[index] = {
      ...study.materials[index]!,
      properties: { ...study.materials[index]!.properties, [property]: value },
    };
    const next: EngineeringStudy = { ...study, materials };
    // Any study mutation invalidates results/scan: keeping solve metrics
    // computed from an older model would be silently misleading.
    set({ study: next, result: null, scan: [], scanError: null });
    persistStudy(next, null, [], get().activeStepId);
  },

  removeMaterial: (materialName) => {
    const study = get().study;
    if (!study) return;
    const next = cloneStudy(study);
    next.materials = next.materials.filter((item) => item.name !== materialName);
    if (next.materialAssignment) {
      next.materialAssignment = Object.fromEntries(
        Object.entries(next.materialAssignment).filter(([, name]) => name !== materialName),
      );
    }
    // Any study mutation invalidates results/scan: keeping solve metrics
    // computed from an older model would be silently misleading.
    set({ study: next, result: null, scan: [], scanError: null });
    persistStudy(next, null, [], get().activeStepId);
  },

  assignMaterialTag: (tag, materialName) => {
    const study = get().study;
    if (!study) return;
    const next = cloneStudy(study);
    next.materialAssignment = { ...(next.materialAssignment ?? {}), [String(tag)]: materialName };
    // Any study mutation invalidates results/scan: keeping solve metrics
    // computed from an older model would be silently misleading.
    set({ study: next, result: null, scan: [], scanError: null });
    persistStudy(next, null, [], get().activeStepId);
  },

  addBoundaryCondition: (condition) => {
    const study = get().study;
    if (!study) return;
    const next = cloneStudy(study);
    next.boundaryConditions.push(condition);
    // Any study mutation invalidates results/scan: keeping solve metrics
    // computed from an older model would be silently misleading.
    set({ study: next, result: null, scan: [], scanError: null });
    persistStudy(next, null, [], get().activeStepId);
  },

  updateBoundaryCondition: (index, patch) => {
    const study = get().study;
    if (!study || !study.boundaryConditions[index]) return;
    // Shallow array copy: only this entry changes, the rest is shared safely.
    const boundaryConditions = study.boundaryConditions.slice();
    boundaryConditions[index] = { ...study.boundaryConditions[index]!, ...patch };
    const next: EngineeringStudy = { ...study, boundaryConditions };
    // Any study mutation invalidates results/scan: keeping solve metrics
    // computed from an older model would be silently misleading.
    set({ study: next, result: null, scan: [], scanError: null });
    persistStudy(next, null, [], get().activeStepId);
  },

  removeBoundaryCondition: (index) => {
    const study = get().study;
    if (!study) return;
    const next = cloneStudy(study);
    next.boundaryConditions.splice(index, 1);
    // Any study mutation invalidates results/scan: keeping solve metrics
    // computed from an older model would be silently misleading.
    set({ study: next, result: null, scan: [], scanError: null });
    persistStudy(next, null, [], get().activeStepId);
  },

  activeCase: () => {
    const study = get().study;
    if (!study) return null;
    return ensureCase(study.cases)[0] ?? null;
  },

  addStep: (kind, name) => {
    const study = get().study;
    if (!study) return;
    const next = cloneStudy(study);
    const cases = ensureCase(next.cases);
    const step = makeStep(name ?? defaultStepName(kind), kind);
    cases[0]!.steps.push(step);
    next.cases = cases;
    set({ study: next, activeStepId: step.id, result: null, scan: [], scanError: null });
    persistStudy(next, null, [], step.id);
  },

  updateStep: (stepId, patch) => {
    const study = get().study;
    if (!study) return;
    // Only the touched case/step objects are rebuilt; sibling steps and all
    // other study arrays are shared (they are never mutated in place).
    const cases = ensureCase(study.cases).map((studyCase) => {
      if (!studyCase.steps.some((candidate) => candidate.id === stepId)) return studyCase;
      return {
        ...studyCase,
        steps: studyCase.steps.map((step) => {
          if (step.id !== stepId) return step;
          // Merge solver before the spread overwrites it with a partial patch.
          const mergedSolver = patch.solver ? { ...step.solver, ...patch.solver } : undefined;
          const updated: EngineeringStep = { ...step, ...patch };
          if (mergedSolver) updated.solver = mergedSolver;
          return updated;
        }),
      };
    });
    const next: EngineeringStudy = { ...study, cases };
    // Any study mutation invalidates results/scan: keeping solve metrics
    // computed from an older model would be silently misleading.
    set({ study: next, result: null, scan: [], scanError: null });
    persistStudy(next, null, [], get().activeStepId);
  },

  removeStep: (stepId) => {
    const study = get().study;
    if (!study) return;
    const next = cloneStudy(study);
    for (const studyCase of ensureCase(next.cases)) {
      if (studyCase.steps.length <= 1) continue;
      studyCase.steps = studyCase.steps.filter((step) => step.id !== stepId);
    }
    next.cases = ensureCase(next.cases);
    const active =
      get().activeStepId === stepId ? next.cases[0]!.steps[0]!.id : get().activeStepId;
    set({ study: next, activeStepId: active, result: null, scan: [], scanError: null });
    persistStudy(next, null, [], active);
  },

  selectStep: (stepId) => {
    set({ activeStepId: stepId });
    const study = get().study;
    if (study) persistStudy(study, get().result, get().scan, stepId);
  },

  updateCaseDesign: (design) => {
    const study = get().study;
    if (!study) return;
    const next = cloneStudy(study);
    const cases = ensureCase(next.cases);
    cases[0]!.design = design;
    next.cases = cases;
    // Any study mutation invalidates results/scan: keeping solve metrics
    // computed from an older model would be silently misleading. The scan
    // validation message is stale as soon as the design space changes.
    set({ study: next, result: null, scan: [], scanError: null });
    persistStudy(next, null, [], get().activeStepId);
  },

  solve: async (stepId) => {
    if (get().solving) return null;
    // Land any debounced edit first: the project state must describe the same
    // inputs the solver is about to read.
    flushEngineeringPersist();
    const study = get().study;
    if (!study) return null;
    const step =
      ensureCase(study.cases)
        .flatMap((studyCase) => studyCase.steps)
        .find((candidate) => candidate.id === (stepId ?? get().activeStepId)) ??
      ensureCase(study.cases)[0]!.steps[0]!;
    // Capture the session + study reference BEFORE the await: edits during the
    // solve replace the study object and a project switch changes the session.
    // Resolving against either stale target would roll the user's edits back
    // or persist this study into another project.
    const session = getProjectSession();
    const projectId = useProjectStore.getState().project?.id;
    set({ solving: true, error: null, solveProgress: null });
    const activityId = useActivityStore.getState().start({
      capabilityId: 'fem.solve',
      source: 'panel',
      label: `${study.name} · ${step.name}`,
      params: { stepId: step.id, stepKind: step.kind },
    });
    solveCancelRequested = false;
    // Live convergence: worker solves stream progress messages through the
    // solveAsync sink; inline solves call onProgress directly. Throttled so a
    // 20k-iteration solve does not re-render the page per iteration.
    const reportProgress = (iteration: number, relativeResidual: number): void => {
      if (!get().solving) return;
      set({ solveProgress: { iteration, relativeResidual } });
      useActivityStore.getState().update(activityId, {
        progress: { iteration, detail: relativeResidual.toExponential(2) },
      });
    };
    let lastProgressAt = 0;
    const throttled = (iteration: number, relativeResidual: number): void => {
      const now = performance.now();
      if (now - lastProgressAt < 80) return;
      lastProgressAt = now;
      reportProgress(iteration, relativeResidual);
    };
    setEngineeringSolveProgressListener(throttled);
    try {
      const built: EngineeringBuild = await runEngineeringBuild(study, {
        step,
        shouldCancel: () => solveCancelRequested,
        onProgress: throttled,
      });
      const project = useProjectStore.getState().project;
      if (getProjectSession() !== session || project?.id !== projectId) {
        // Project switched mid-solve: drop the result. The switch reset
        // `solving`; a newer solve may own the flag now — don't touch it.
        return null;
      }
      if (get().study !== study) {
        // Edited mid-solve (same project): keep the edits, discard the result.
        set({ solving: false });
        return null;
      }
      const result = built.result;
      // v2.8 R2.2: every panel solve lands in the shared result chain, so
      // `studio.invoke('fem.solve')` and this button produce the same record.
      // Lazy import avoids a module-init cycle: projectStore → session-restore
      // → open-file → engineeringStore → femRecord → resultStore → projectStore.
      const { publishFemResult } = await import('@/core/result/femRecord');
      const recorded = publishFemResult(result, study, step);
      useActivityStore.getState().finish(activityId, recorded.resultId);
      // Shallow copy + fresh solver arrays: nothing on the pre-solve study is
      // mutated, and a deep clone here would re-materialise the previous
      // fields for nothing.
      const next: EngineeringStudy = { ...study, fields: result.fields };
      set({
        study: next,
        result,
        solving: false,
        solveProgress: null,
        activeStepId: step.id,
        buildStats: built.stats,
        buildCached: built.cached,
      });
      persistStudyNow(next, result, get().scan, step.id);
      // Make the solve visible in /studio/runs, lineage and auto-commit, just
      // like a Flow run — with its build breakdown and attestation digest.
      const stats = built.stats;
      const ran = stats.cached + stats.computed;
      // Fire-and-forget: never block the solve on the run recorder, and load
      // lazily to avoid the store import cycle at module init.
      void import('./experimentStore').then(({ useExperimentStore }) =>
        useExperimentStore.getState().recordRun({
        source: 'industrial',
        label: `${study.name} · ${step.name}`,
        params: { stepId: step.id, stepKind: step.kind, solver: SOLVER_NAME },
        inputsHash: built.attestation.planHash,
        metrics: Object.fromEntries(
          Object.entries(result.metrics).filter(([, value]) => typeof value === 'number' && Number.isFinite(value)),
        ),
        durationMs: stats.durationMs,
        build: {
          total: stats.total,
          computed: stats.computed,
          cached: stats.cached,
          blocked: stats.blocked,
          failed: stats.failed,
          durationMs: stats.durationMs,
          planHash: stats.planHash,
          environment: stats.environment,
          cacheHitRate: ran > 0 ? stats.cached / ran : 0,
          attestationDigest: built.attestation.digest,
        },
        }),
      );
      return result;
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      // Cancellation is user control flow, not a failure: no error surface.
      if (/cancelled/i.test(raw)) {
        useActivityStore.getState().cancel(activityId);
        if (getProjectSession() === session) set({ solving: false, solveProgress: null });
        return null;
      }
      const message = localizedSolveError(raw);
      useActivityStore.getState().fail(activityId, message);
      logger.warn('engineering', 'solve failed', err);
      // Same staleness guard as the success path: after a project switch the
      // flag/error surface belongs to the new project's state.
      if (
        getProjectSession() === session &&
        useProjectStore.getState().project?.id === projectId
      ) {
        set({ solving: false, solveProgress: null, error: message });
        useAppStore.getState().notify('error', message);
      }
      return null;
    } finally {
      setEngineeringSolveProgressListener(null);
    }
  },

  cancelSolve: () => {
    if (!get().solving) return;
    solveCancelRequested = true;
    cancelEngineeringSolve();
    set({ solving: false, solveProgress: null });
    useAppStore.getState().notify('info', t('industrial.solve_cancelled'));
  },

  clearBuildCache: () => {
    clearEngineeringBuildCache();
    set({ buildStats: null, buildCached: false });
  },

  runBenchmark: () => {
    const benchmark = runUniaxialBenchmark();
    set({ benchmark });
    return benchmark;
  },

  runScan: async (points) => {
    const study = get().study;
    if (!study) return [];
    const studyCase = ensureCase(study.cases)[0]!;
    // applyDesignPoint silently skips unknown paths, so a renamed entity would
    // make every scan row identical. Validate up front and surface the misses.
    const designIssues = validateDesignParameters({
      parameters: studyCase.design.parameters,
      materials: study.materials,
      steps: studyCase.steps,
      boundaryConditions: study.boundaryConditions,
    });
    if (designIssues.length > 0) {
      set({ scanError: designIssues[0]! });
      return [];
    }
    set({ scanError: null });
    const designPoints = expandDesign(studyCase.design, { samples: points });
    if (designPoints.length === 0) return [];
    const stepId = get().activeStepId;
    // The batches below yield to the event loop, so the study/project can
    // change mid-scan. Capture the targets now and re-validate before
    // persisting so a stale scan never lands in another project/state.
    const session = getProjectSession();
    const projectId = useProjectStore.getState().project?.id;
    const rows: EngineeringScanRow[] = [];
    const cap = 2048;
    const batchSize = 64;
    const limited = designPoints.slice(0, cap);
    for (let index = 0; index < limited.length; index += 1) {
      const point = limited[index]!;
      const variant = cloneStudy(study);
      const variantSteps = ensureCase(variant.cases)[0]!.steps;
      const warnings = applyDesignPoint({
        point,
        materials: variant.materials,
        steps: variantSteps,
        boundaryConditions: variant.boundaryConditions,
      });
      if (warnings.length > 0) logger.debug('engineering', 'scan warnings', warnings);
      // Resolve the step from the MUTATED variant: step.<id>.* design knobs
      // only take effect when read after applyDesignPoint.
      const step = variantSteps.find((candidate) => candidate.id === stepId) ?? variantSteps[0]!;
      try {
        const result = solveEngineeringStudy(variant, { step });
        rows.push({
          id: point.id,
          name: point.name,
          params: point.params,
          metrics: result.metrics,
        });
      } catch (err) {
        rows.push({
          id: point.id,
          name: point.name,
          params: point.params,
          metrics: { error: 1 },
        });
        logger.debug('engineering', 'scan point failed', err);
      }
      // Yield between batches: keeps the busy spinner painting and the main
      // thread responsive across a full-cap scan.
      if (index % batchSize === batchSize - 1 && index < limited.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    if (
      getProjectSession() !== session ||
      useProjectStore.getState().project?.id !== projectId ||
      get().study !== study
    ) {
      // Stale scan (edit or project switch mid-run): rows stay local.
      return rows;
    }
    set({ scan: rows });
    persistStudy(study, get().result, rows, get().activeStepId);
    return rows;
  },

  fingerprint: () => {
    const study = get().study;
    return study ? engineeringFingerprint(study) : null;
  },

  buildReport: () => {
    const { study, result, benchmark } = get();
    if (!study) return null;
    return buildEngineeringReport({
      study,
      result,
      locale: getLocale().startsWith('zh') ? 'zh' : 'en',
      benchmark: benchmark
        ? {
            name: benchmark.name,
            relativeError: benchmark.relativeError,
            order: benchmark.order,
          }
        : null,
    });
  },

  saveStudyJson: async () => {
    const study = get().study;
    const project = useProjectStore.getState().project;
    if (!study || !project) return false;
    try {
      const payload: StudySnapshot & { fingerprint?: EngineeringFingerprint } = {
        ...toStudySnapshot(study),
        fingerprint: engineeringFingerprint(study),
      };
      await getVfs().writeFile(
        getProjectRepoPath(project),
        ENGINEERING_STUDY_PATH,
        JSON.stringify(payload, null, 2),
      );
      useAppStore.getState().bumpFileOps();
      useAppStore.getState().notify('success', t('industrial.saved_study'));
      return true;
    } catch (err) {
      logger.warn('engineering', 'study export failed', err);
      useAppStore.getState().notify('error', t('industrial.save_failed'));
      return false;
    }
  },

  summary: () => {
    const study = get().study;
    if (!study) return '';
    const material = resolveMaterial(study.materials, study.materialAssignment, 0);
    return `${meshSummary(study.mesh)} · ${material?.name ?? '—'}`;
  },
}));

function defaultStepName(kind: EngineeringStepKind): string {
  switch (kind) {
    case 'static-structural': return 'Static structural';
    case 'modal': return 'Modal analysis';
    case 'steady-heat': return 'Steady heat';
    case 'transient-heat': return 'Transient heat';
    case 'potential-flow': return 'Potential flow';
    default: return 'Step';
  }
}

/** Convenience: default case of a study (used by pages). */
export function caseOf(study: EngineeringStudy): EngineeringCase {
  return ensureCase(study.cases)[0]!;
}

/** Convenience: material currently used by the study. */
export function primaryMaterial(study: EngineeringStudy): EngineeringMaterial | undefined {
  return resolveMaterial(study.materials, study.materialAssignment, 0);
}

export { geometryToStudy };
