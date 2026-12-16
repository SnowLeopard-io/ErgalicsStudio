import { IconButton } from '@ergalics/ui';
import { useT } from '@/i18n';

interface PanelHeadingProps {
  side: 'left' | 'right';
  title: string;
  onCollapse: () => void;
}

/** Keep the panel control within its heading, clear of chart axes and ticks. */
export function PanelHeading({ side, title, onCollapse }: PanelHeadingProps) {
  const t = useT();
  const label = side === 'left' ? t('ux.panel.collapse_sidebar') : t('ux.panel.collapse_right');
  return (
    <div className="panel-heading">
      <h3 className="panel-title">{title}</h3>
      <IconButton title={label} aria-label={label} onClick={onCollapse}>
        <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor"
          strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="2" y="3" width="16" height="14" rx="2" />
          <path d={side === 'left' ? 'M7 3v14m6-10-3 3 3 3' : 'M13 3v14M7 7l3 3-3 3'} />
        </svg>
      </IconButton>
    </div>
  );
}
