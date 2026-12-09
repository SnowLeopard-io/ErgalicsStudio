// ==========================================================================
// VS Code-style editor breadcrumb: file path + enclosing-symbol chain.
//
// The file segments come from the active tab's path; the symbol tail is
// resolved from the workspace symbol index at the cursor line reported by the
// focused Monaco instance (see breadcrumbStore). Icons: "{}" for the file
// segment, "<>" for code symbols — matching VS Code's breadcrumb glyphs.
// Clicking any segment navigates: folders/files open in the project, symbols
// jump the editor cursor via the existing revealTarget mechanism.
// ==========================================================================

import { useMemo } from 'react';
import { useT } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { useBreadcrumbStore } from '@/stores/breadcrumbStore';
import { getWorkspaceSymbolIndex } from '@/core/monaco/symbolProviders';
import { symbolPathAtLine } from '@/core/workbench/symbolIndex';

export function EditorBreadcrumb({ path }: { path: string }) {
  const t = useT();
  const cursorPath = useBreadcrumbStore((s) => s.activePath);
  const cursorLine = useBreadcrumbStore((s) => s.line);
  const fileOpsVersion = useAppStore((s) => s.fileOpsVersion);
  const setRevealTarget = useAppStore((s) => s.setRevealTarget);

  const segments = path.split('/').filter(Boolean);
  // Symbols follow the cursor only when it belongs to this file. Index rebuilds
  // (file saves) bump fileOpsVersion, so the chain stays in sync with edits.
  const symbols = useMemo(() => {
    if (cursorPath !== path) return [];
    const index = getWorkspaceSymbolIndex();
    return symbolPathAtLine(index.symbols, path, cursorLine);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursorPath, path, cursorLine, fileOpsVersion]);

  const sep = <span className="v27-breadcrumb-sep">{t('breadcrumb.separator')}</span>;
  const openPath = (target: string) => {
    void import('@/core/workspace/open-file').then((m) =>
      m.openProjectFile(target).catch(() => undefined),
    );
  };

  return (
    <nav className="v27-breadcrumb" aria-label={t('breadcrumb.label')}>
      {segments.map((part, i) => {
        const full = segments.slice(0, i + 1).join('/');
        const isFile = i === segments.length - 1;
        return (
          <span className="v27-breadcrumb-segment" key={`${full}-${i}`}>
            {i > 0 && sep}
            <button
              type="button"
              className="v27-breadcrumb-crumb"
              title={full}
              onClick={() => openPath(full)}
            >
              {isFile && <span className="v27-breadcrumb-icon">{'{}'}</span>}
              <span>{part}</span>
            </button>
          </span>
        );
      })}
      {symbols.map((symbol, i) => (
        <span className="v27-breadcrumb-segment" key={`${symbol.name}-${symbol.line}-${i}`}>
          {sep}
          <button
            type="button"
            className="v27-breadcrumb-crumb v27-breadcrumb-symbol"
            title={`${symbol.signature} — ${symbol.path}:${symbol.line}`}
            onClick={() => setRevealTarget(path, symbol.line, symbol.column)}
          >
            <span className="v27-breadcrumb-icon">{'<>'}</span>
            <span>{symbol.name}</span>
          </button>
        </span>
      ))}
    </nav>
  );
}
