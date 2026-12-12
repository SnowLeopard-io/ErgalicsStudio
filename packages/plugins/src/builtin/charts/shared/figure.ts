// ==========================================================================
// Shared Figure Studio handoff for built-in visualisation plugins
// ==========================================================================
//
// The canvas-level export menu owns raster snapshots. This bridge is the
// vector path: a plugin turns its *data* into a PlotSpec, then pushes one
// standard 336×252 panel into a new Figure Studio sheet. Keeping the button
// and the handoff in one place makes the action uniform across the chart
// family and keeps every plugin free of host-store imports.
// ==========================================================================

import type { PluginApi } from '@ergalics/plugin-sdk';
import type { PlotSpec } from '@ergalics/plugin-sdk/plot';
import { actionButton, actionFired } from '@ergalics/plugin-sdk/tools';
import {
  FIGURE_PANEL_HEIGHT,
  FIGURE_PANEL_WIDTH,
  panelPlace,
  panelTag,
  pushPanelsToFigure,
  type Bilingual,
} from '@ergalics/plugin-sdk/bridges';

/** Action key shared by every chart plugin's "Send to Figure Studio" button. */
export const FIGURE_ACTION = 'sendToFigure';

/** Standard button definition — append at the end of `getParams()`. */
export function figureActionButton() {
  return actionButton(FIGURE_ACTION, 'Send to Figure Studio', '发送到 Figure Studio');
}

/** Host button payload is `{ key: { action: key } }`; tests also use `true`. */
export function figureActionFired(params: Record<string, unknown>): boolean {
  return actionFired(params, FIGURE_ACTION);
}

/**
 * Push one chart panel into a new Figure Studio sheet. The spec is normalised
 * to the shared panel geometry so charts created by different plugins land at
 * the same physical size as research-suite panels.
 */
export async function sendChartToFigure(
  api: PluginApi,
  spec: PlotSpec,
  title: Bilingual,
  caption: Bilingual,
): Promise<boolean> {
  return pushPanelsToFigure(api, title, caption, [{
    ...panelPlace(0),
    tag: panelTag(0),
    spec: { ...spec, width: FIGURE_PANEL_WIDTH, height: FIGURE_PANEL_HEIGHT, ticks: spec.ticks ?? 4 },
  }]);
}
