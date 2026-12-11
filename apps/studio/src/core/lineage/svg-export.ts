// ==========================================================================
// Ergalics Studio — standalone SVG export for lineage drawings
//
// The on-page SVG paints itself through app CSS (design tokens, class rules),
// which a saved .svg file cannot resolve: the exported file used to open as a
// solid black box. This clones the live node, bakes every computed paint and
// font value into inline presentation attributes, and paints the canvas
// background so the drawing stays readable in any viewer.
// ==========================================================================

const INLINE_PROPS = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-opacity',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'font-size',
  'font-family',
  'font-weight',
  'text-anchor',
  'opacity',
] as const;

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Serialize a live lineage <svg> into a self-contained document.
 * `background` is painted as a full-size rect so dark-theme drawings do not
 * vanish on white viewers (and vice versa).
 */
export function standaloneLineageSvg(svg: SVGSVGElement, background: string): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const sources = [svg, ...svg.querySelectorAll<SVGElement>('*')];
  const targets = [clone, ...clone.querySelectorAll<SVGElement>('*')];

  sources.forEach((source, index) => {
    const target = targets[index];
    if (!target) return;
    const computed = getComputedStyle(source);
    for (const prop of INLINE_PROPS) {
      const value = computed.getPropertyValue(prop);
      if (value && value !== 'none' && value !== 'normal') {
        target.style.setProperty(prop, value);
      }
    }
  });

  clone.setAttribute('xmlns', SVG_NS);
  clone.removeAttribute('class');

  // The live SVG is resized to the current zoom level; export at the layout's
  // intrinsic size instead so the saved file is not tied to the on-screen zoom.
  const viewBox = (clone.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  if (viewBox.length === 4 && viewBox.every((n) => Number.isFinite(n))) {
    clone.setAttribute('width', String(viewBox[2]));
    clone.setAttribute('height', String(viewBox[3]));
  }

  const rect = document.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('width', '100%');
  rect.setAttribute('height', '100%');
  rect.setAttribute('fill', background);
  clone.insertBefore(rect, clone.firstChild);

  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}`;
}

/** Current canvas background token, for painting the exported SVG. */
export function lineageExportBackground(): string {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue('--color-bg-secondary')
    .trim();
  return value || '#ffffff';
}
