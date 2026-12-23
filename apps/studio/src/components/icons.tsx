// ==========================================================================
// Ergalics Studio — inline SVG icon library (single source of truth)
//
// All glyphs formerly scattered as Unicode characters (⚙ ? ☰ ▾ ✕ ◈ ❓ …)
// live here so stroke weight, size and a11y treatment stay consistent.
// Icons are decorative by default (aria-hidden); the owning button must
// carry its own aria-label/title. Set `label` to expose an accessible name.
// ==========================================================================

import type { SVGProps } from 'react';

type IconSize = 14 | 16 | 18 | 20 | 22 | 24;

interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  size?: IconSize | number;
  /** Accessible name. When omitted the icon is hidden from assistive tech. */
  label?: string;
  strokeWidth?: number;
}

function Svg({
  size = 16,
  label,
  strokeWidth = 1.7,
  children,
  ...rest
}: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

// ---- generic UI glyphs ----------------------------------------------------

export const ChevronDownIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="m6 9 6 6 6-6" />
  </Svg>
);

export const ChevronRightIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="m9 6 6 6-6 6" />
  </Svg>
);

export const ChevronLeftIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="m15 6-6 6 6 6" />
  </Svg>
);

export const CloseIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Svg>
);

export const ArrowLeftIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M19 12H5" />
    <path d="m11 6-6 6 6 6" />
  </Svg>
);

export const ArrowRightIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 12h14" />
    <path d="m13 6 6 6-6 6" />
  </Svg>
);

export const SearchIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </Svg>
);

/** Search option: match case (Aa). */
export const CaseSensitiveIcon = (p: IconProps) => (
  <Svg {...p} strokeWidth={0}>
    <text
      x="12"
      y="16.5"
      textAnchor="middle"
      fontSize="12"
      fontWeight="600"
      fontFamily="ui-sans-serif, system-ui, sans-serif"
      fill="currentColor"
      stroke="none"
    >
      Aa
    </text>
  </Svg>
);

/** Search option: whole word (ab with an underline). */
export const WholeWordIcon = (p: IconProps) => (
  <Svg {...p} strokeWidth={1.3}>
    <text
      x="12"
      y="15"
      textAnchor="middle"
      fontSize="11"
      fontWeight="600"
      fontFamily="ui-sans-serif, system-ui, sans-serif"
      fill="currentColor"
      stroke="none"
    >
      ab
    </text>
    <path d="M5 19h14" />
  </Svg>
);

/** Search option: regular expression (.*). */
export const RegexIcon = (p: IconProps) => (
  <Svg {...p} strokeWidth={0}>
    <text
      x="12"
      y="16.5"
      textAnchor="middle"
      fontSize="12.5"
      fontWeight="600"
      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
      fill="currentColor"
      stroke="none"
    >
      .*
    </text>
  </Svg>
);

/** Empty-result glyph: a document with a magnifier. */
export const FileSearchIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h6" />
    <path d="M14 3v5h5" />
    <circle cx="16" cy="16" r="3" />
    <path d="m18.5 18.5 2 2" />
  </Svg>
);

/** AI sparkles — used for the global AI-assistant toggle in the top bar. */
export const SparklesIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 4l1.6 4.4L18 10l-4.4 1.6L12 16l-1.6-4.4L6 10l4.4-1.6z" />
    <path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />
  </Svg>
);

export const HelpIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.5 9.2a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1 1-1.1 1.8" />
    <path d="M12 17h.01" />
  </Svg>
);

/** Bell — notification-center trigger in the top bar. */
export const BellIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M13.7 21a2 2 0 0 1-3.4 0" />
  </Svg>
);

export const SettingsIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1Z" />
  </Svg>
);

export const PlusIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);

/** New-file glyph (document with a plus) — explorer toolbar / context menu. */
export const FilePlusIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V8z" />
    <path d="M14 3v5h5" />
    <path d="M12 11v6M9 14h6" />
  </Svg>
);

/** New-folder glyph (folder with a plus) — explorer toolbar / context menu. */
export const FolderPlusIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 20a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2z" />
    <path d="M12 11v6M9 14h6" />
  </Svg>
);

/** Clip/glyph for copy & cut — explorer clipboard start/stop control. */
export const ClipboardIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
    <rect x="9" y="3" width="6" height="4" rx="1" />
  </Svg>
);

/** Download glyph (arrow into tray) — explorer supplement-pack export. */
export const DownloadIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 4v11" />
    <path d="m7 10 5 5 5-5" />
    <path d="M4 19h16" />
  </Svg>
);

/** Enter-immersive-fullscreen glyph (corners pointing out) — canvas toolbar. */
export const MaximizeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 3H5a2 2 0 0 0-2 2v3" />
    <path d="M16 3h3a2 2 0 0 1 2 2v3" />
    <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
    <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
  </Svg>
);

/** Exit-immersive-fullscreen glyph (corners pointing in) — canvas toolbar. */
export const MinimizeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 3v3a2 2 0 0 1-2 2H3" />
    <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
    <path d="M3 16h3a2 2 0 0 1 2 2v3" />
    <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
  </Svg>
);

/** Plain document glyph (file without a plus) — distinguishes single-file
    project open from folder import on the welcome CTA row. */
export const FileIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V8z" />
    <path d="M14 3v5h5" />
  </Svg>
);

export const FolderOpenIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 20a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v2" />
    <path d="m3 20 2.5-9h15L18 20z" />
  </Svg>
);

export const ClockIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3.5 2" />
  </Svg>
);

export const PlayIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7 5.5v13l11-6.5z" />
  </Svg>
);

/** Solid square — the "stop" state of the editor run button. */
export const StopIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor" stroke="none" />
  </Svg>
);

/** Open arc — spinning "busy" marker while a run is in flight. */
export const LoaderIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3a9 9 0 1 0 9 9" />
  </Svg>
);

/** Terminal window — empty-console placeholder. */
export const TerminalIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.5" y="4" width="19" height="16" rx="2" />
    <path d="m6.5 9 3.5 3-3.5 3" />
    <path d="M13 15.5h4.5" />
  </Svg>
);

/** Split a pane in two (vertical divider) — terminal split action. */
export const SplitIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="4.5" width="18" height="15" rx="2" />
    <path d="M12 4.5v15" />
  </Svg>
);

/** Keyboard — toggles the floating numeric/formula pad. */
export const KeyboardIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.5" y="6" width="19" height="12" rx="2" />
    <path d="M6 9.5h.01M9.5 9.5h.01M13 9.5h.01M16.5 9.5h.01M6 12.5h.01M9.5 12.5h.01M13 12.5h.01M16.5 12.5h.01" />
    <path d="M7.5 15.5h9" />
  </Svg>
);

/** Enter key — REPL submit action. */
export const CornerDownLeftIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M20 5v6a3 3 0 0 1-3 3H5" />
    <path d="m9 10-4 4 4 4" />
  </Svg>
);

// ---- variable-type glyphs (variable panel) --------------------------------

/** Grid — DataTable variables. */
export const TableIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3.5" y="5" width="17" height="14" rx="1.5" />
    <path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5V19" />
  </Svg>
);

/** Framed picture — rendered-view variables. */
export const ImageIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
    <circle cx="9" cy="9.5" r="1.4" />
    <path d="m4.5 17 5-5.5 4 4 3-2.5 3.5 4" />
  </Svg>
);

/** Hollow dot — unknown / opaque values. */
export const DotIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="5" />
  </Svg>
);

export const BookIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 19V5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z" />
    <path d="M4 19a2 2 0 0 0 2 2h13" />
    <path d="M8 7h7M8 10.5h7" />
  </Svg>
);

export const MoreIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none" />
  </Svg>
);

export const TrashIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 7h16" />
    <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    <path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13" />
    <path d="M10 11v6M14 11v6" />
  </Svg>
);

/** Compact gauge/diamond dot used for the collapsed performance entry. */
export const GaugeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 15a8 8 0 1 1 16 0" />
    <path d="m12 15 4-4" />
    <circle cx="12" cy="15" r="1.3" fill="currentColor" stroke="none" />
  </Svg>
);

export const FlaskIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 3h6" />
    <path d="M10 3v6L5.5 18a2 2 0 0 0 1.8 3h9.4a2 2 0 0 0 1.8-3L14 9V3" />
    <path d="M7.5 14h9" />
  </Svg>
);

export const LayersIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="m12 3 9 5-9 5-9-5z" />
    <path d="m3 13 9 5 9-5" />
  </Svg>
);

export const ToolboxIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="7" width="18" height="13" rx="2" />
    <path d="M8 7V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
    <path d="M3 12h18" />
    <path d="M12 10.5v3" />
  </Svg>
);

export const VariableIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 7c2 8 3 10 5 10s2-5 4-10" />
    <path d="M14 12c1 3 2 5 4 5 1.5 0 2-1.5 2-3" />
  </Svg>
);

/** Git branch glyph: two commits on a branch merging into a trunk. */
export const GitBranchIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="6" cy="5" r="2.2" />
    <circle cx="6" cy="19" r="2.2" />
    <circle cx="18" cy="8" r="2.2" />
    <path d="M6 7.2v9.6" />
    <path d="M18 10.2c0 3-2.5 4.3-5.5 4.6-2 .2-4 .8-4.8 2" />
  </Svg>
);

/** Refresh / reload glyph (circular arrow). */
export const RefreshIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M19 12a7 7 0 1 1-2-4.9" />
    <path d="M19 3v4h-4" />
  </Svg>
);

/** Horizontal swap arrows (convert between two sides). */
export const SwapIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 8h13" />
    <path d="m14 4.8 3 3.2-3 3.2" />
    <path d="M20 16H7" />
    <path d="m10 12.8-3 3.2 3 3.2" />
  </Svg>
);

export const DatabaseIcon = (p: IconProps) => (
  <Svg {...p}>
    <ellipse cx="12" cy="5.5" rx="8.5" ry="3.5" />
    <path d="M3.5 5.5v13c0 4.6 17 4.6 17 0v-13M3.5 12c0 4.6 17 4.6 17 0" />
  </Svg>
);

export const SaveIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM7 3v6h9V3M7 21v-8h10v8" />
  </Svg>
);

export const ShareIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="5" cy="12" r="3" />
    <circle cx="18" cy="5" r="3" />
    <circle cx="18" cy="19" r="3" />
    <path d="m8 10.5 7-4m-7 7 7 4" />
  </Svg>
);

export function ThemeIcon({ mode, ...props }: IconProps & { mode: 'dark' | 'light' | 'system' }) {
  return (
    <Svg {...props}>
      {mode === 'dark' ? (
        <path d="M21 13a9 9 0 1 1-10-10A7.2 7.2 0 0 0 21 13Z" />
      ) : mode === 'light' ? (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
        </>
      ) : (
        <>
          <circle cx="12" cy="12" r="9" />
          <path fill="currentColor" d="M12 3a9 9 0 0 1 0 18Z" />
        </>
      )}
    </Svg>
  );
}

// Built-in plots use the same glyph in the navigator and the canvas tab.
// Leave custom plugin artwork intact.
const plotGlyphs: Record<string, string> = {
  scatter: 'M3 3v18h18M7 15h.8M13 12h.8M8 8h.8M16 7h.8M18 15h.8',
  timeseries: 'M3 3v18h18M6 15l5-6 4 3 6-7',
  histogram: 'M3 3v18h18M7 17v-5m5 5V5m5 12V9',
  boxplot: 'M3 3v18h18M8 4v3m0 7v3M6 7h4v7H6zM17 6v3m0 6v2M15 9h4v6h-4z',
  heatmap: 'M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18',
  contour: 'M3 13C3 2 21-1 21 9c0 7-9 13-13 12-4-1-5-4-5-8Zm4 0c0-6 11-9 10-3s-10 10-10 3Zm5-1h.4',
  errorband: 'M3 3v18h18M6 16l5-6 4 3 6-8M9 5h4m-2 0v10m-2 0h4M17 3h4m-2 0v8m-2 0h4',
  qqplot: 'M3 3v18h18M6 18 20 4M6 13h.5m5-5h.5m1 6h.5m3-4h.5',
  bar_chart: 'M3 3v18h18M7 17v-5h3v5zM14 17V5h3v12z',
  parallel: 'M4 3v18M12 3v18M20 3v18M4 7l8 9 8-8M4 14l8-7 8 10',
  treemap: 'M3 3h18v18H3zM12 3v18M3 11h9m0 4h9m-4-12v12',
  network: 'M12 3h4v4h-4zM3 17h5v4H3zm13 0h5v4h-5zM14 7v5H5.5v5m13 0v-5H14',
  polar: 'M12 2v20M2 12h20M12 3l8 11-11 6-5-9zM12 8l4 5-6 3-2-5z',
  bubble: 'M3 3v18h18M13 10a3 3 0 1 1 6 0 3 3 0 0 1-6 0M6 14a2 2 0 1 1 4 0 2 2 0 0 1-4 0M15 17h1',
  'astro-transit': 'M8 3a10 10 0 0 0-4 14m12 4a10 10 0 0 0 4-14M9 12a3 3 0 1 0 6 0 3 3 0 0 0-6 0M12 3h1M11 21h1',
};

export function PluginIcon({ id, fallback }: { id: string; fallback?: string }) {
  const path = id.startsWith('example.') ? plotGlyphs[id.slice(8)] : undefined;
  if (typeof path !== 'string') return <span aria-hidden="true">{fallback ?? '◈'}</span>;
  return <Svg size={17} strokeWidth={1.5}><path d={path} /></Svg>;
}

// ---- research tool glyphs -------------------------------------------------

export type ToolIconKind =
  | 'runs'
  | 'analysis'
  | 'uncertainty'
  | 'model-lab'
  | 'inference'
  | 'profiler'
  | 'reprolock'
  | 'signal'
  | 'sweeps'
  | 'report'
  | 'sql'
  | 'lineage'
  | 'figures'
  | 'notebook'
  | 'supplement'
  | 'model-inference'
  | 'causal'
  | 'performance'
  | 'course'
  | 'cleaning'
  | 'gallery'
  | 'files'
  | 'units'
  | 'calc'
  | 'convert'
  | 'sigfig'
  | 'molar'
  | 'quickstats'
  | 'base'
  | 'periodic'
  | 'worldclock'
  | 'image-editor'
  | 'latex'
  | 'citation'
  | 'collab'
  | 'preprint'
  | 'industrial'
  | 'geometry'
  | 'mesh'
  | 'material'
  | 'cases'
  | 'solver'
  | 'post'
  | 'doe'
  | 'fluid'
  | 'fingerprint'
  | 'industrial-report';

export function ToolIcon({ kind, ...rest }: IconProps & { kind: ToolIconKind }) {
  switch (kind) {
    case 'runs': // clipboard with list lines
      return (
        <Svg {...rest}>
          <path d="M9 4.5H6.5A1.5 1.5 0 0 0 5 6v13.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H15" />
          <rect x="9" y="3" width="6" height="3" rx="1" />
          <path d="M8.5 11h7M8.5 15h4.5" />
        </Svg>
      );
    case 'uncertainty': // bell curve
      return (
        <Svg {...rest}>
          <path d="M2.5 19c3.5 0 4-14 9.5-14s6 14 9.5 14" />
          <path d="M2.5 19h19" />
        </Svg>
      );
    case 'model-lab': // scatter with regression line
      return (
        <Svg {...rest}>
          <path d="M4 20V4" />
          <path d="M4 20h16" />
          <circle cx="8.5" cy="14.5" r="1.2" />
          <circle cx="12" cy="10.5" r="1.2" />
          <circle cx="16" cy="7" r="1.2" />
          <path d="M6 16.5 18 5.5" />
        </Svg>
      );
    case 'inference': // branching priors → posterior
      return (
        <Svg {...rest}>
          <circle cx="6" cy="5" r="2.2" />
          <circle cx="6" cy="19" r="2.2" />
          <circle cx="17" cy="12" r="2.2" />
          <path d="M8 6.2c3 1.5 5 3.4 7 4.6" />
          <path d="M8 17.8c3-1.5 5-3.4 7-4.6" />
        </Svg>
      );
    case 'model-inference': // neural net (input → hidden → output)
      return (
        <Svg {...rest}>
          <circle cx="5" cy="7" r="1.8" />
          <circle cx="5" cy="17" r="1.8" />
          <circle cx="12" cy="5" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="12" cy="19" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
          <path d="M6.6 6.4 10.4 5.2M6.6 7.6 10.4 11.4M6.6 16.4 10.4 12.6M6.6 17.6 10.4 18.8M13.8 5.6 17.6 11M13.8 12h3.4M13.8 18.4 17.6 13" />
        </Svg>
      );
    case 'profiler': // magnifier over bars
      return (
        <Svg {...rest}>
          <path d="M4 20v-5M9 20v-9M14 20v-3" />
          <circle cx="17" cy="7" r="4" />
          <path d="m20 10 2 2" />
        </Svg>
      );
    case 'reprolock': // lock with check
      return (
        <Svg {...rest}>
          <rect x="5" y="10.5" width="14" height="10" rx="2" />
          <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
          <path d="m9 15.5 2 2 4-4" />
        </Svg>
      );
    case 'signal': // waveform
      return (
        <Svg {...rest}>
          <path d="M2 12.5h3.5L8 6l4.5 12 3-8.5 1.5 3H22" />
        </Svg>
      );
    case 'sweeps': // parameter grid
      return (
        <Svg {...rest}>
          <rect x="3.5" y="3.5" width="7" height="7" rx="1" />
          <rect x="13.5" y="3.5" width="7" height="7" rx="1" />
          <rect x="3.5" y="13.5" width="7" height="7" rx="1" />
          <rect x="13.5" y="13.5" width="7" height="7" rx="1" />
        </Svg>
      );
    case 'report': // document
      return (
        <Svg {...rest}>
          <path d="M6 3h8.5L19 7.5V21H6z" />
          <path d="M14.5 3v4.5H19" />
          <path d="M9 12.5h6M9 16.5h6" />
        </Svg>
      );
    case 'sql': // database
      return (
        <Svg {...rest}>
          <ellipse cx="12" cy="5.5" rx="7.5" ry="2.5" />
          <path d="M4.5 5.5v13c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-13" />
          <path d="M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5" />
        </Svg>
      );
    case 'lineage': // fork graph
      return (
        <Svg {...rest}>
          <circle cx="6" cy="5" r="2.2" />
          <circle cx="6" cy="19" r="2.2" />
          <circle cx="18" cy="12" r="2.2" />
          <path d="M6 7.2v9.6" />
          <path d="M6 12h7a3 3 0 0 0 3-3" />
        </Svg>
      );
    case 'figures': // composed chart
      return (
        <Svg {...rest}>
          <path d="M4 4v16h16" />
          <path d="M8 16v-4M12 16V8M16 16v-6" />
        </Svg>
      );
    case 'notebook': // notebook
      return (
        <Svg {...rest}>
          <rect x="5" y="3.5" width="14" height="17" rx="1.5" />
          <path d="M5 8h14M8.5 3.5v17" strokeDasharray="2 2" />
          <path d="M11 12h5M11 15.5h5" />
        </Svg>
      );
    case 'supplement': // package
      return (
        <Svg {...rest}>
          <path d="m12 3 8.5 4.5v9L12 21l-8.5-4.5v-9z" />
          <path d="m3.5 7.5 8.5 4.5 8.5-4.5" />
          <path d="M12 12v9" />
        </Svg>
      );
    case 'analysis': // sigma
      return (
        <Svg {...rest}>
          <path d="M18 5H7l5 7-5 7h11" />
        </Svg>
      );
    case 'course': // graduation cap
      return (
        <Svg {...rest}>
          <path d="m12 4 9.5 4.5L12 13 2.5 8.5z" />
          <path d="M6.5 10.8V16c0 1.6 2.5 3 5.5 3s5.5-1.4 5.5-3v-5.2" />
          <path d="M21.5 8.5V14" />
        </Svg>
      );
    case 'cleaning': // broom
      return (
        <Svg {...rest}>
          <path d="M14.5 3.5 20 9" />
          <path d="m13 8 3.5-3.5a1.5 1.5 0 0 1 2.1 0l1.9 1.9a1.5 1.5 0 0 1 0 2.1L17 12" />
          <path d="M13 8 4.5 16.5c-.6.6-.8 1.5-.5 2.3l1 2.6c.2.6.9.9 1.5.7l2.6-1c.8-.3 1.3.1 1.9-.5L17 12" />
          <path d="m7 15 2 2M10 12.5l2 2" />
        </Svg>
      );
    case 'gallery': // framed picture with mountain
      return (
        <Svg {...rest}>
          <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
          <circle cx="9" cy="9.5" r="1.4" />
          <path d="m4.5 17 5-5.5 4 4 3-2.5 3.5 4" />
        </Svg>
      );
    case 'files': // open folder with a document
      return (
        <Svg {...rest}>
          <path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5V18A1.5 1.5 0 0 1 19 19.5H5A1.5 1.5 0 0 1 3.5 18Z" />
          <path d="M9.5 12h5M9.5 15h3.5" />
        </Svg>
      );
    case 'units': // ruler with tick marks
      return (
        <Svg {...rest}>
          <rect x="2.5" y="8.5" width="19" height="7" rx="1.5" transform="rotate(-8 12 12)" />
          <path d="M6 11.2v3M10 10.6v2M14 10v3M18 9.4v2" />
        </Svg>
      );
    case 'calc': // calculator keypad
      return (
        <Svg {...rest}>
          <rect x="5" y="3" width="14" height="18" rx="2" />
          <path d="M8.5 7h7" />
          <path d="M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 15.5h.01M12 15.5h.01M15.5 15.5h.01" />
        </Svg>
      );
    case 'convert': // two documents with swap arrows
      return (
        <Svg {...rest}>
          <path d="M14 3h4.5L21 5.5V10" />
          <path d="M18.5 3v2.5H21" />
          <path d="M10 21H5.5L3 18.5V14" />
          <path d="M5.5 21v-2.5H3" />
          <path d="M9 7h5M16 17h-5" />
          <path d="m12 4.8 2 2.2-2 2.2M12 19.2 10 17l2-2.2" />
        </Svg>
      );
    case 'sigfig': // approx sign (rounding)
      return (
        <Svg {...rest}>
          <path d="M4 9.5c2.5-2.4 4.5 2.4 8 0s5.5-2.4 8 0" />
          <path d="M4 15.5c2.5-2.4 4.5 2.4 8 0s5.5-2.4 8 0" />
        </Svg>
      );
    case 'molar': // benzene ring with center atom
      return (
        <Svg {...rest}>
          <path d="m12 3 7.8 4.5v9L12 21l-7.8-4.5v-9z" />
          <circle cx="12" cy="12" r="2.4" />
        </Svg>
      );
    case 'quickstats': // sigma over bars
      return (
        <Svg {...rest}>
          <path d="M16.5 4H8.5l4 5-4 5h8" />
          <path d="M4 20v-3M9 20v-5M14 20v-2M19 20v-6" />
        </Svg>
      );
    case 'base': // 1010 in a rounded frame
      return (
        <Svg {...rest}>
          <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
          <path d="M7.5 9v6M7.5 9l-1.8 1.5M13 9h4M13 15h4M13 9l-1.5 3 1.5 3" />
          <path d="M18.5 9l-4 6" opacity={0.4} />
        </Svg>
      );
    case 'periodic': // tiled element card
      return (
        <Svg {...rest}>
          <rect x="3.5" y="3.5" width="7.5" height="7.5" rx="1.2" />
          <rect x="13.5" y="3.5" width="7" height="7.5" rx="1.2" opacity={0.45} />
          <rect x="3.5" y="13.5" width="7.5" height="7" rx="1.2" opacity={0.45} />
          <rect x="13.5" y="13.5" width="7" height="7" rx="1.2" />
          <path d="M6 7.5h2.5" />
        </Svg>
      );
    case 'worldclock': // globe with meridian + hands
      return (
        <Svg {...rest}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 3.5v17M3.5 12h17M5.5 7c2 1.6 11 1.6 13 0M5.5 17c2-1.6 11-1.6 13 0" />
          <path d="M12 12l2.5-2" />
        </Svg>
      );
    case 'image-editor': // brush over a framed canvas
      return (
        <Svg {...rest}>
          <rect x="3.5" y="4" width="17" height="16" rx="2" />
          <path d="M14.5 7.5l3 3-5.5 5.5-3.5.5.5-3.5 5.5-5.5z" />
          <path d="M6.5 17.5h3" />
        </Svg>
      );
    case 'latex': // document with a typeset formula
      return (
        <Svg {...rest}>
          <path d="M6 3h8.5L19 7.5V21H6z" />
          <path d="M14.5 3v4.5H19" />
          <path d="M8.5 12h2l1.5 3 1.5-6 1.5 3h1.5" />
        </Svg>
      );
    case 'citation': // quotation marks with a link
      return (
        <Svg {...rest}>
          <path d="M9 6H5.5A1.5 1.5 0 0 0 4 7.5V12h4.5V9" />
          <path d="M18 6h-3.5A1.5 1.5 0 0 0 13 7.5V12h4.5V9" />
          <path d="M6 15.5c0 2 1 3 3 3.5M15 15.5c0 2 1 3 3 3.5" />
        </Svg>
      );
    case 'collab': // two people / shared edit
      return (
        <Svg {...rest}>
          <circle cx="8.5" cy="8" r="2.6" />
          <circle cx="16" cy="9.5" r="2.2" />
          <path d="M4 19c0-2.6 2-4.2 4.5-4.2S13 16.4 13 19" />
          <path d="M14.5 18.5c.3-2 1.6-3.2 3.3-3.2 1.4 0 2.5.8 3 2.2" />
        </Svg>
      );
    case 'preprint': // paper plane over a document
      return (
        <Svg {...rest}>
          <path d="M4 5.5 20 3l-4 12-5-3.5z" />
          <path d="m11 11.5 4-4" />
          <path d="M6 15v5h12v-4" />
        </Svg>
      );
    case 'causal': // three nodes joined by directed arrows
      return (
        <Svg {...rest}>
          <circle cx="5" cy="6" r="2" />
          <circle cx="19" cy="6" r="2" />
          <circle cx="12" cy="18" r="2" />
          <path d="M7 6h10M6 8l5 8M18 8l-5 8" />
          <path d="m14.5 4.5 2.5 1.5-2.5 1.5M10 15.5 7.8 13l2.9-.8M14 14.2l2.2-1.2-2.9-.8" />
        </Svg>
      );
    case 'performance': // stopwatch with a rising bar
      return (
        <Svg {...rest}>
          <circle cx="12" cy="13" r="7.5" />
          <path d="M9 3h6M12 5.5V3M12 9v4.5l3 2" />
          <path d="M6 19 4 21M18 19l2 2" />
        </Svg>
      );
    case 'industrial': // factory with a chimney
      return (
        <Svg {...rest}>
          <path d="M3 20h18M5 20V9l5 3V9l5 3V6h4v14" />
          <path d="M8 20v-3h2v3M14 20v-3h2v3" />
        </Svg>
      );
    case 'geometry': // compass over a line
      return (
        <Svg {...rest}>
          <path d="M12 4v3M5 20l7-13 7 13" />
          <circle cx="12" cy="3.5" r="1.3" />
          <path d="M8.5 15h7" />
        </Svg>
      );
    case 'mesh': // triangulated patch
      return (
        <Svg {...rest}>
          <path d="M3 18 8 5l7 12zM8 5l9 3-2 9M15 8l4 2-2 7M13 20H3M17 10l3 3-2 5" />
        </Svg>
      );
    case 'material': // layered specimen
      return (
        <Svg {...rest}>
          <path d="M12 3 21 8l-9 5-9-5z" />
          <path d="m3 12 9 5 9-5M3 16l9 5 9-5" />
        </Svg>
      );
    case 'cases': // clipboard with a slider
      return (
        <Svg {...rest}>
          <rect x="5" y="4" width="14" height="17" rx="2" />
          <path d="M9 4V3h6v1M8 10h8M8 14h8M8 18h5" />
          <circle cx="14" cy="18" r="1.4" />
        </Svg>
      );
    case 'solver': // play with a gear
      return (
        <Svg {...rest}>
          <path d="M4 5.5v9l7-4.5z" />
          <circle cx="16" cy="15" r="3.2" />
          <path d="M16 9.8v1.4M16 18.8v1.4M20.2 15h1.2M10.6 15h1.2M19 12l.9-.9M12.1 18.9l.9-.9M19 18l.9.9M12.1 11.1l.9.9" />
        </Svg>
      );
    case 'post': // contour plot
      return (
        <Svg {...rest}>
          <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
          <path d="M4 15c3 0 3-5 6-5s3 6 6 6 4-3 4-3M4 10c3 0 3-3 6-3s3 4 6 4 4-2 4-2" />
        </Svg>
      );
    case 'doe': // design-point grid
      return (
        <Svg {...rest}>
          <path d="M4 20V4M4 20h16" />
          <circle cx="8" cy="16" r="1.2" />
          <circle cx="12" cy="12" r="1.2" />
          <circle cx="16" cy="8" r="1.2" />
          <path d="m6 18 4-4M10 14l4-4" strokeDasharray="2 2" />
        </Svg>
      );
    case 'fluid': // droplet with flow lines
      return (
        <Svg {...rest}>
          <path d="M12 3c3.5 4.2 5.5 7 5.5 9.6A5.5 5.5 0 0 1 12 18a5.5 5.5 0 0 1-5.5-5.4C6.5 10 8.5 7.2 12 3z" />
          <path d="M4 21c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0" />
        </Svg>
      );
    case 'fingerprint': // concentric ridges
      return (
        <Svg {...rest}>
          <path d="M12 3a9 9 0 0 0-9 9M21 12a9 9 0 0 0-9-9" />
          <path d="M6 12a6 6 0 0 1 12 0v4M9 12a3 3 0 0 1 6 0v6M12 12v9M6 16v3M18 18v2" />
        </Svg>
      );
    case 'industrial-report': // document with a factory mark
      return (
        <Svg {...rest}>
          <path d="M6 3h8.5L19 7.5V21H6z" />
          <path d="M14.5 3v4.5H19" />
          <path d="M9 17v-4l2.5 1.5V13l2.5 1.5V11h2v6" />
        </Svg>
      );
  }
}
