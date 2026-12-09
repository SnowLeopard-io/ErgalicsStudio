// ==========================================================================
// R3.1 — Monaco display options shared by every editor surface.
// ==========================================================================

import type { SettingsState } from '@/core/settings';

export function monacoDisplayOptions(
  settings: Pick<SettingsState, 'editorMinimap' | 'editorStickyScroll' | 'editorBracketColorization'>,
) {
  return {
    minimap: { enabled: settings.editorMinimap },
    stickyScroll: { enabled: settings.editorStickyScroll },
    bracketPairColorization: { enabled: settings.editorBracketColorization },
  };
}
