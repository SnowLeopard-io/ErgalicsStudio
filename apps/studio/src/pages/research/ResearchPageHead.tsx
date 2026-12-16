// ==========================================================================
// Ergalics Studio — research page head
//
// The canonical page-head visual language lives in the research suite: the
// registry icon + title on the left, an optional meta slot on the right.
// Every research tool opens its body with one head, and the industrial suite
// will migrate to this same chrome later — so this component is the source
// of truth, not a copy. Styling (res-page-head-*) uses research tokens only.
// The title comes from the shared capability registry — one source of truth
// with the top bar, command palette and launcher — so a renamed tool stays in
// sync everywhere.
// ==========================================================================

import type { ReactNode } from 'react';
import { td, useLocale } from '@/i18n';
import { ToolIcon } from '@/components/icons';
import { getTool } from './toolRegistry';

interface ResearchPageHeadProps {
  /** Registry id (same value passed to ToolShell). */
  toolId: string;
  /** Override the resolved registry title when a page needs a narrower label. */
  title?: string;
  /** Right-aligned meta (file name, column count, status tags…). */
  children?: ReactNode;
}

export function ResearchPageHead({ toolId, title, children }: ResearchPageHeadProps) {
  useLocale(); // re-render when the locale changes; td() reads the active locale
  const tool = getTool(toolId);
  return (
    <header className="res-page-head">
      <h2 className="res-page-head-title">
        {tool && (
          <span className="res-page-head-icon" aria-hidden="true">
            <ToolIcon kind={tool.icon} size={16} />
          </span>
        )}
        {title ?? (tool ? td(tool.titleKey) : toolId)}
      </h2>
      {children && <div className="res-page-head-meta">{children}</div>}
    </header>
  );
}

/** Suite-neutral alias. The page-head chrome is the shared visual language
 *  across research, industrial and the utility toolkit — only the scoped CSS
 *  container differs, so consumers outside the research suite use this name. */
export { ResearchPageHead as PageHead };
