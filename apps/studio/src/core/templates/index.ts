// ==========================================================================
// FR-01 — Subject template library: public API
//
// `loadTemplate(id)` builds the template's project (deterministic example
// data, see ./data.ts), persists + applies it through the project store, and
// arms the guided-tour overlay. Returns the workbench route to navigate to.
// ==========================================================================

import { serializeProject } from '@/types/project';
import { useProjectStore } from '@/stores/projectStore';
import { useTemplateTourStore } from '@/stores/templateTourStore';
import { requestOpenFile } from '@/core/handoffFileOpen';
import { isSupportedDataFileName } from '@/core/fileFormat';
import { getTemplate } from './catalog';

export type {
  LocalizedText,
  SubjectTemplate,
  TemplateDifficulty,
  TemplateStep,
  TemplateSubject,
} from './catalog';
export { SUBJECT_TEMPLATES, getTemplate, pickLocale, GALLERY_ID_TO_TEMPLATE } from './catalog';

export interface TemplateLoadSuccess {
  ok: true;
  templateId: string;
  projectId: string;
  /** Route to land on (first concrete tool step, else the workbench). */
  route: string;
}

export interface TemplateLoadFailure {
  ok: false;
  templateId: string;
  error: string;
}

export type LoadResult = TemplateLoadSuccess | TemplateLoadFailure;

/** Create + open the template's project and arm the guided tour. */
export async function loadTemplate(id: string): Promise<LoadResult> {
  const tpl = getTemplate(id);
  if (!tpl) return { ok: false, templateId: id, error: 'unknown_template' };
  try {
    const project = tpl.buildProject();
    await useProjectStore.getState().loadProjectFromText(serializeProject(project));
    // loadProjectFromText() persists the project but may skip applyOpenedProject()
    // when a concurrent open/create/import bumped the store's openSeq while its
    // save was in flight. In that case the project exists on disk but is NOT the
    // active one: navigating now would show the new tour over the *old* canvas
    // (stale plugin figure / data). Retry an explicit switch and only arm the
    // tour once the store actually owns this project.
    if (useProjectStore.getState().project?.id !== project.id) {
      await useProjectStore.getState().openProject(project.id);
    }
    if (useProjectStore.getState().project?.id !== project.id) {
      return { ok: false, templateId: id, error: 'project_switch_conflict' };
    }
    useTemplateTourStore.getState().start(tpl.id);
    const route =
      tpl.steps.find((s) => s.toolRoute && s.toolRoute !== '/workbench')?.toolRoute ?? '/workbench';
    // The template ships its dataset inside the project, but a tool page starts
    // with an empty file picker. Hand the dataset to the destination suite via
    // the same auto-open channel handoffs use, so the file is actually selected
    // and charted when the user arrives — otherwise the tour's "open the data"
    // step lands on an empty picker showing only built-in example charts.
    const firstDataFile = project.data.files.find((f) => isSupportedDataFileName(f.name));
    const targetTool = route.startsWith('/studio/') ? route.slice('/studio/'.length) : null;
    if (firstDataFile && targetTool) requestOpenFile(firstDataFile.name, targetTool);
    return { ok: true, templateId: tpl.id, projectId: project.id, route };
  } catch (err) {
    return { ok: false, templateId: id, error: String(err) };
  }
}
