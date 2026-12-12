// ==========================================================================
// Ergalics Studio — manuscript PDF export
//
// The LaTeX preview is already rendered to semantic HTML. There is no TeX
// distribution in the browser, so this module lays that rendered content out
// with jsPDF's text API. The layout follows the selected journal template
// (two-column IEEE/ACM/Nature/Science, single-column APA/Chicago, their body
// sizes and leading) so the exported PDF resembles the live preview.
//
// Figures are rasterized from their SVG at print resolution before embedding:
// this keeps the exact rendering of the live preview (Greek labels, bar
// geometry, CJK) instead of relying on svg2pdf's built-in-font fallbacks.
//
// jsPDF is imported lazily so it never enters the Standard-mode initial
// bundle, mirroring `@/core/plot/export`.
// ==========================================================================

import {
  getLatexTemplate,
  latexPreviewBody,
  type LatexPreviewOptions,
  type LatexTemplateId,
} from './latex';
import { notebookToMarkdown, type CollabNote } from './collab';
import { CJK_FONT_FAMILY, NON_LATIN1, registerFont, winAnsiSafe } from '../pdf/font';
import { fitSvgBox, svgAspectRatio } from '../pdf/svg';
import { rasterizePNG } from '@ergalics/plugin-sdk/plot';

interface FlowSeg {
  text: string;
  cjk: boolean;
}

/** Split text into runs that share one script, so each run can be drawn with
 *  its own font (jsPDF cannot mix Latin into a CID/CJK font run reliably). */
function scriptRuns(text: string): FlowSeg[] {
  const runs: { text: string; cjk: boolean }[] = [];
  for (const char of text) {
    const cjk = NON_LATIN1.test(char);
    const last = runs[runs.length - 1];
    if (last && last.cjk === cjk) last.text += char;
    else runs.push({ text: char, cjk });
  }
  return runs;
}

interface JsPdfDoc {
  setFont(family: string, style?: string): void;
  setFontSize(size: number): void;
  setTextColor(r: number, g: number, b: number): void;
  text(
    text: string,
    x: number,
    y: number,
    options?: { align?: 'left' | 'center' | 'right'; baseline?: string },
  ): void;
  setFillColor(r: number, g: number, b: number): void;
  setDrawColor(r: number, g: number, b: number): void;
  rect(x: number, y: number, w: number, h: number, style?: string): void;
  getTextWidth(text: string): number;
  splitTextToSize(text: string, maxWidth: number): string[];
  addPage(): void;
  addImage(
    imageData: string,
    format: string,
    x: number,
    y: number,
    width: number,
    height: number,
  ): void;
  addFileToVFS(filename: string, data: string): void;
  addFont(filename: string, family: string, style?: string): void;
  setDrawColor(r: number, g: number, b: number): void;
  setFillColor(r: number, g: number, b: number): void;
  setLineWidth(width: number): void;
  line(x1: number, y1: number, x2: number, y2: number): void;
  roundedRect(
    x: number,
    y: number,
    width: number,
    height: number,
    rx: number,
    ry: number,
    style?: string,
  ): void;
  internal: {
    pageSize: {
      getWidth(): number;
      getHeight(): number;
    };
  };
  output(type: 'arraybuffer'): ArrayBuffer;
}

interface JsPdfModule {
  jsPDF: new (opts: {
    orientation?: 'portrait' | 'landscape';
    unit?: string;
    format?: string;
  }) => JsPdfDoc;
}

const MARGIN_MM = 18;
/** Points → millimetres (1 pt = 1/72 inch). */
const PT_TO_MM = 25.4 / 72;
const TEXT_COLOR: [number, number, number] = [28, 30, 34];
const MUTED_COLOR: [number, number, number] = [95, 99, 104];
const RULE_COLOR: [number, number, number] = [223, 225, 229];
const PANEL_COLOR: [number, number, number] = [247, 248, 250];

function cleanText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/** Base64 data URL for a rasterized figure. */
function pngDataUrl(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return `data:image/png;base64,${btoa(binary)}`;
}

/**
 * Decode an inlined workspace image and normalize it to PNG, which every
 * jsPDF build can embed. Returns intrinsic dimensions so the figure keeps its
 * aspect ratio in the two-column flow. Unloadable images resolve to null and
 * are reported as a placeholder instead of aborting the whole PDF.
 */
function decodeRasterImage(
  src: string,
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: { dataUrl: string; width: number; height: number } | null) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    try {
      const image = new Image();
      image.onload = () => {
        try {
          const width = image.naturalWidth || image.width;
          const height = image.naturalHeight || image.height;
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx || width === 0 || height === 0) {
            finish(null);
            return;
          }
          ctx.drawImage(image, 0, 0);
          finish({ dataUrl: canvas.toDataURL('image/png'), width, height });
        } catch {
          finish(null);
        }
      };
      image.onerror = () => finish(null);
      image.src = src;
    } catch {
      finish(null);
    }
  });
}

// --------------------------------------------------------------------------
// Template typography
// --------------------------------------------------------------------------

interface TemplateMetrics {
  columns: 1 | 2;
  font: 'times' | 'helvetica';
  bodyPt: number;
  titlePt: number;
  authorPt: number;
  headingPt: { h2: number; h3: number; h4: number };
  captionPt: number;
  lineFactor: number;
  margin: { top: number; right: number; bottom: number; left: number };
  columnGap: number;
  abstractPt: number;
}

/**
 * Typography distilled from `.lp-tpl-*` in `latex.ts`. The preview sets sizes
 * in CSS px at 96 dpi, so 1 px = 0.75 pt; matching those numbers keeps the
 * exported PDF visually identical to the live A4 preview (body copy, headings,
 * leading, paper padding and the two-column gutter all line up).
 */
function templateMetrics(id: LatexTemplateId | undefined): TemplateMetrics {
  const columns = getLatexTemplate(id).columns;
  const headingPt = { h2: 14.25, h3: 12, h4: 11.25 };
  // `.lp-paper` padding is 18mm top/bottom and 16mm left/right.
  const paper = { top: 18, right: 16, bottom: 18, left: 16 };
  // Two-column gutter is 26px at 96 dpi.
  const columnGap = 26 * 0.75 * (25.4 / 72);
  switch (id) {
    case 'acm':
      return {
        columns, font: 'helvetica', bodyPt: 12, titlePt: 20.25, authorPt: 10.5,
        headingPt, captionPt: 9.75, lineFactor: 1.65,
        margin: paper, columnGap, abstractPt: 12,
      };
    case 'nature':
    case 'science':
      return {
        columns, font: 'times', bodyPt: 11.25, titlePt: 22.5, authorPt: 10.5,
        headingPt, captionPt: 9.75, lineFactor: 1.65,
        margin: paper, columnGap, abstractPt: 11.25,
      };
    case 'apa':
    case 'chicago':
      return {
        columns, font: 'times', bodyPt: 12.75, titlePt: 20.25, authorPt: 10.5,
        headingPt, captionPt: 9.75, lineFactor: 1.9,
        margin: paper, columnGap: 0, abstractPt: 12.75,
      };
    case 'ieee':
    default:
      return {
        columns, font: 'times', bodyPt: 12, titlePt: 20.25, authorPt: 10.5,
        headingPt, captionPt: 9.75, lineFactor: 1.65,
        margin: paper, columnGap, abstractPt: 12,
      };
  }
}

// --------------------------------------------------------------------------
// Inline markup → styled runs
// --------------------------------------------------------------------------

interface InlineStyle {
  bold: boolean;
  italic: boolean;
  code: boolean;
  sup: boolean;
  sub: boolean;
}

interface InlineRun extends InlineStyle {
  text: string;
}

const BASE_INLINE_STYLE: InlineStyle = {
  bold: false,
  italic: false,
  code: false,
  sup: false,
  sub: false,
};

/**
 * Flatten a rendered HTML fragment into styled text runs. Handles the inline
 * markup the preview emits (`strong`, `em`, `code`, `sup`/`sub`, links and
 * KaTeX) so bold keywords and maths do not collapse into uniform body text.
 */
function collectInlineRuns(root: Node, base: InlineStyle = BASE_INLINE_STYLE): InlineRun[] {
  const runs: InlineRun[] = [];
  const push = (text: string, style: InlineStyle) => {
    if (text) runs.push({ text, ...style });
  };
  const walk = (node: Node, style: InlineStyle) => {
    if (node.nodeType === 3 /* TEXT_NODE */) {
      push(node.nodeValue ?? '', style);
      return;
    }
    if (node.nodeType !== 1 /* ELEMENT_NODE */) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (tag === 'br') {
      push('\n', style);
      return;
    }
    if (tag === 'svg' || tag === 'script' || tag === 'style') return;
    if (el.classList.contains('katex-mathml')) return;
    const next: InlineStyle = {
      bold: style.bold || tag === 'strong' || tag === 'b' || el.classList.contains('katex'),
      italic: style.italic || tag === 'em' || tag === 'i' || el.classList.contains('katex'),
      code: style.code || tag === 'code',
      sup: style.sup || tag === 'sup',
      sub: style.sub || tag === 'sub',
    };
    // KaTeX's visual HTML nests many spans; its textContent is the formula.
    if (el.classList.contains('katex')) {
      push(el.textContent ?? '', next);
      return;
    }
    el.childNodes.forEach((child) => walk(child, next));
  };
  walk(root, base);
  return runs;
}

interface InlineToken {
  text: string;
  style: InlineRun;
  space: boolean;
}

export type ManuscriptPdfOptions = LatexPreviewOptions;

/**
 * Render a `.tex` source into PDF bytes.
 *
 * Browser-only: the preview parser needs a DOM (DOMParser), figures are
 * rasterized through a canvas, and jsPDF needs a document for its output
 * blob lifecycle.
 */
export async function buildManuscriptPdf(
  source: string,
  options: ManuscriptPdfOptions = {},
): Promise<Uint8Array> {
  if (typeof document === 'undefined') {
    throw new Error('buildManuscriptPdf is only available in a browser environment');
  }
  const fragment = latexPreviewBody(source, options);
  const parsed = new DOMParser().parseFromString(`<div>${fragment}</div>`, 'text/html');
  const container = parsed.body.firstElementChild;
  if (!container) throw new Error('empty manuscript');
  // KaTeX emits the same maths twice (semantic MathML + visual HTML). Keep the
  // visible one so equations are not duplicated in the extracted text.
  container.querySelectorAll('.katex-mathml').forEach((el) => el.remove());

  const layout = templateMetrics(options.templateId);
  const jspdfMod = (await import('jspdf' as any)) as JsPdfModule;
  const doc = new jspdfMod.jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const needsCjk = NON_LATIN1.test(container.textContent ?? '');
  const cjkReady = await registerFont(doc, needsCjk);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - layout.margin.left - layout.margin.right;
  const columnWidth =
    layout.columns === 2
      ? (contentWidth - layout.columnGap * (layout.columns - 1)) / layout.columns
      : contentWidth;
  const bottom = pageHeight - layout.margin.bottom;
  const colX = (index: number) =>
    layout.margin.left + index * (columnWidth + layout.columnGap);

  let y = layout.margin.top;
  /** Header (title/authors) spans the page; body flows in template columns. */
  let mode: 'full' | 'body' = 'full';
  let col = 0;
  let bodyTop = layout.margin.top;

  const flowX = () => (mode === 'full' ? layout.margin.left : colX(col));
  const flowWidth = () => (mode === 'full' ? contentWidth : columnWidth);

  const advanceFlow = () => {
    if (mode === 'body' && layout.columns === 2 && col === 0) {
      col = 1;
      y = bodyTop;
      return;
    }
    doc.addPage();
    col = 0;
    y = layout.margin.top;
  };

  const ensureSpace = (height: number) => {
    if (y + height <= bottom) return;
    advanceFlow();
  };

  const applyFont = (run: InlineRun, sizePt: number) => {
    const cjk = cjkReady && NON_LATIN1.test(run.text);
    const family = cjk ? CJK_FONT_FAMILY : run.code ? 'courier' : layout.font;
    const style = cjk
      ? 'normal'
      : run.bold && run.italic
        ? 'bolditalic'
        : run.bold
          ? 'bold'
          : run.italic
            ? 'italic'
            : 'normal';
    doc.setFont(family, style);
    doc.setFontSize(run.sup || run.sub ? sizePt * 0.72 : sizePt);
    return { cjk, bold: cjk && run.bold };
  };

  const measureToken = (token: InlineToken, sizePt: number): number => {
    applyFont(token.style, sizePt);
    return doc.getTextWidth(token.text);
  };

  const tokenize = (runs: InlineRun[]): InlineToken[] => {
    const tokens: InlineToken[] = [];
    for (const run of runs) {
      // If the Unicode font could not be loaded, degrade unsupported glyphs to
      // `?` instead of letting jsPDF truncate them into mojibake.
      const normalized = (cjkReady ? run.text : winAnsiSafe(run.text)).replace(/\s+/g, ' ');
      for (const part of normalized.split(/(\s+)/)) {
        if (!part) continue;
        if (/^\s+$/.test(part)) {
          tokens.push({ text: ' ', style: run, space: true });
          continue;
        }
        // CJK has no word spaces; allow a line break between characters.
        if (NON_LATIN1.test(part) || run.code) {
          for (const char of part) {
            tokens.push({ text: char, style: run, space: false });
          }
        } else {
          tokens.push({ text: part, style: run, space: false });
        }
      }
    }
    return tokens;
  };

  const wrapTokens = (
    tokens: InlineToken[],
    sizePt: number,
    available: number,
  ): InlineToken[][] => {
    const lines: InlineToken[][] = [];
    let line: InlineToken[] = [];
    let lineWidth = 0;
    for (const token of tokens) {
      const width = measureToken(token, sizePt);
      if (token.space) {
        if (line.length > 0) {
          line.push(token);
          lineWidth += width;
        }
        continue;
      }
      if (lineWidth + width > available && line.some((t) => !t.space)) {
        while (line.length > 0 && line[line.length - 1]!.space) line.pop();
        lines.push(line);
        line = [];
        lineWidth = 0;
      }
      line.push(token);
      lineWidth += width;
    }
    if (line.length > 0) {
      while (line.length > 0 && line[line.length - 1]!.space) line.pop();
      lines.push(line);
    }
    return lines;
  };

  const writeRuns = (
    runs: InlineRun[],
    sizePt: number,
    opts: {
      indentMm?: number;
      align?: 'left' | 'center';
      color?: [number, number, number];
      /** Hanging bullet/number drawn in the indentation of the first line. */
      marker?: string;
      justify?: boolean;
      lineFactor?: number;
      /** Total width to lay out into, overriding the current column width. */
      maxWidthMm?: number;
    } = {},
  ) => {
    const indentMm = opts.indentMm ?? 0;
    const lineHeight = sizePt * PT_TO_MM * (opts.lineFactor ?? layout.lineFactor);
    const tokens = tokenize(runs);
    if (tokens.length === 0) return 0;

    const available = (opts.maxWidthMm ?? flowWidth()) - indentMm;
    const lines = wrapTokens(tokens, sizePt, available);

    doc.setTextColor(...(opts.color ?? TEXT_COLOR));
    let firstLine = true;
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const current = lines[lineIndex]!;
      ensureSpace(lineHeight);
      if (firstLine && opts.marker) {
        const markerCjk = cjkReady && NON_LATIN1.test(opts.marker);
        doc.setFont(markerCjk ? CJK_FONT_FAMILY : layout.font, 'normal');
        doc.setFontSize(sizePt);
        doc.text(opts.marker, flowX() + Math.max(0, indentMm - 4.5), y);
        firstLine = false;
      }
      const widths = current.map((token) => measureToken(token, sizePt));
      const total = widths.reduce((sum, width) => sum + width, 0);
      const isLast = lineIndex === lines.length - 1;
      const spaces = current.filter((token) => token.space).length;
      const extraSpace =
        opts.justify && !isLast && spaces > 0
          ? Math.max(0, available - total) / spaces
          : 0;
      let x =
        opts.align === 'center'
          ? flowX() + indentMm + Math.max(0, (available - total) / 2)
          : flowX() + indentMm;
      for (let i = 0; i < current.length; i += 1) {
        const token = current[i]!;
        const { bold } = applyFont(token.style, sizePt);
        const shift = token.style.sup
          ? -sizePt * PT_TO_MM * 0.35
          : token.style.sub
            ? sizePt * PT_TO_MM * 0.18
            : 0;
        doc.text(token.text, x, y + shift);
        if (bold) doc.text(token.text, x + sizePt * PT_TO_MM * 0.03, y + shift);
        x += (widths[i] ?? 0) + (token.space ? extraSpace : 0);
      }
      y += lineHeight;
    }
    return lines.length;
  };

  const writeRich = (
    node: Node,
    sizePt: number,
    opts: {
      indentMm?: number;
      align?: 'left' | 'center';
      color?: [number, number, number];
      marker?: string;
      justify?: boolean;
      lineFactor?: number;
      maxWidthMm?: number;
    } = {},
    base: InlineStyle = BASE_INLINE_STYLE,
  ) => {
    return writeRuns(collectInlineRuns(node, base), sizePt, opts);
  };

  const write = (
    value: string,
    sizePt: number,
    style: 'normal' | 'bold' | 'italic' = 'normal',
    indentMm = 0,
    opts: {
      align?: 'left' | 'center';
      color?: [number, number, number];
      justify?: boolean;
      lineFactor?: number;
      maxWidthMm?: number;
    } = {},
  ) => {
    const text = cleanText(value);
    if (!text) return 0;
    const runs: InlineRun[] = [
      { text, ...BASE_INLINE_STYLE, bold: style === 'bold', italic: style === 'italic' },
    ];
    return writeRuns(runs, sizePt, { indentMm, ...opts });
  };

  const writeCode = (value: string) => {
    const sizePt = 8;
    const lineHeight = sizePt * PT_TO_MM * 1.35;
    doc.setTextColor(45, 48, 54);
    for (const rawLine of value.split(/\r?\n/)) {
      const cjk = cjkReady && NON_LATIN1.test(rawLine);
      doc.setFont(cjk ? CJK_FONT_FAMILY : 'courier', 'normal');
      doc.setFontSize(sizePt);
      const lines = doc.splitTextToSize(
        (cjkReady ? rawLine : winAnsiSafe(rawLine)).replace(/\t/g, '  ') || ' ',
        flowWidth() - 3,
      );
      for (const line of lines) {
        ensureSpace(lineHeight);
        doc.text(line, flowX() + 3, y);
        y += lineHeight;
      }
    }
  };

  const writeTable = (table: Element) => {
    const rows = Array.from(table.querySelectorAll('tr')).map((row) =>
      Array.from(row.querySelectorAll('td, th'))
        .map((cell) => cleanText(cell.textContent))
        .join('  |  '),
    );
    for (const row of rows) {
      if (row) write(row, layout.captionPt, 'normal', 0, { lineFactor: 1.3 });
    }
  };

  for (const node of Array.from(container.children)) {
    const tag = node.tagName.toLowerCase();
    if (tag === 'header') {
      write(node.querySelector('h1')?.textContent ?? '', layout.titlePt, 'bold', 0, {
        align: 'center',
        lineFactor: 1.25,
      });
      const authors = Array.from(node.querySelectorAll('.lp-author'))
        .map((el) => cleanText(el.textContent))
        .filter(Boolean)
        .join(' · ');
      if (authors) {
        y += 2.65;
        write(authors, layout.authorPt, 'normal', 0, {
          align: 'center',
          color: MUTED_COLOR,
          lineFactor: 1.25,
        });
      }
      // `.lp-head` padding-bottom 18px + margin-bottom 26px, with a hairline
      // rule between them.
      y += 4.76;
      doc.setDrawColor(...RULE_COLOR);
      doc.setLineWidth(0.2);
      doc.line(layout.margin.left, y, pageWidth - layout.margin.right, y);
      y += 6.88;
      bodyTop = y;
      mode = 'body';
      col = 0;
      continue;
    }
    if (node.classList.contains('lp-abstract')) {
      // In two-column templates the abstract spans both columns (as in the
      // preview); it also gets the preview's light panel and border.
      const fullSpan = layout.columns === 2 && mode === 'body' && col === 0;
      if (fullSpan) {
        mode = 'full';
        col = 0;
      }
      const padX = 4.23;
      const padY = 3.18;
      const boxWidth = fullSpan ? contentWidth : flowWidth();
      const size = layout.abstractPt;
      const headingLine = size * PT_TO_MM * 1.25;
      const lineHeight = size * PT_TO_MM * layout.lineFactor;
      const paragraph = node.querySelector('p');
      const lineCount = paragraph
        ? wrapTokens(
            tokenize(collectInlineRuns(paragraph)),
            size,
            boxWidth - padX * 2,
          ).length
        : 0;
      const boxHeight = padY * 2 + headingLine + 1.6 + lineCount * lineHeight;
      y += 4.76;
      if (y + boxHeight > bottom) advanceFlow();
      const boxTop = y;
      doc.setFillColor(...PANEL_COLOR);
      doc.setDrawColor(...RULE_COLOR);
      doc.setLineWidth(0.2);
      doc.roundedRect(flowX(), boxTop, boxWidth, boxHeight, 1.5, 1.5, 'FD');
      y = boxTop + padY + headingLine * 0.78;
      write('Abstract', size, 'bold', padX, {
        lineFactor: 1.25,
        maxWidthMm: boxWidth - padX,
      });
      y += 1.6;
      if (paragraph) {
        writeRich(paragraph, size, {
          indentMm: padX,
          maxWidthMm: boxWidth - padX,
          color: MUTED_COLOR,
          justify: true,
          lineFactor: layout.lineFactor,
        });
      }
      y = boxTop + boxHeight + 4.76;
      if (fullSpan) {
        mode = 'body';
        bodyTop = y;
        col = 0;
      }
      continue;
    }
    if (tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5') {
      const size =
        tag === 'h2'
          ? layout.headingPt.h2
          : tag === 'h3'
            ? layout.headingPt.h3
            : layout.headingPt.h4;
      // `.lp-heading` margin: 28px top, 10px bottom.
      y += 7.41;
      write(node.textContent ?? '', size, 'bold', 0, { lineFactor: 1.3 });
      y += 2.65;
      continue;
    }
    if (tag === 'ul' || tag === 'ol') {
      const ordered = tag === 'ol';
      // `.lp-bib` is 13.5px; ordinary lists inherit the body size.
      const listPt = node.classList.contains('lp-bib') ? 10.125 : layout.bodyPt;
      Array.from(node.querySelectorAll(':scope > li')).forEach((li, index) => {
        // A hyphen keeps the marker inside WinAnsi when no Unicode font is
        // embedded; the pipeline otherwise renders it as `?`.
        const marker = ordered ? `${index + 1}.` : cjkReady ? '•' : '-';
        writeRich(li, listPt, {
          indentMm: 5.82,
          marker,
          justify: true,
          lineFactor: layout.lineFactor,
        });
        y += 0.5;
      });
      y += 1.5;
      continue;
    }
    if (tag === 'figure') {
      y += 5.29;
      const caption = node.querySelector('figcaption');
      const art = node.querySelector('.lp-figure-art svg, .lp-figure-art img');
      const maxHeight = bottom - layout.margin.top - 12;
      if (art?.tagName.toLowerCase() === 'img') {
        // Workspace images arrive as data URLs from the preview resolver.
        // Decode to a PNG so jsPDF does not need WebP/GIF/AVIF support.
        const decoded = await decodeRasterImage(art.getAttribute('src') ?? '');
        if (decoded) {
          const box = fitSvgBox(decoded.width / decoded.height, flowWidth(), maxHeight);
          if (y + box.height + 10 > bottom) advanceFlow();
          doc.addImage(
            decoded.dataUrl,
            'PNG',
            flowX() + (flowWidth() - box.width) / 2,
            y,
            box.width,
            box.height,
          );
          y += box.height + 2.5;
        } else {
          const file = cleanText(art.getAttribute('data-figure-file')) || 'workspace image';
          write(`[Figure not found: ${file}]`, layout.captionPt, 'italic');
          y += 2;
        }
      } else if (art) {
        const aspect = svgAspectRatio(art);
        const box = fitSvgBox(aspect, flowWidth(), maxHeight);
        if (y + box.height + 10 > bottom) advanceFlow();
        try {
          // Serialize a clone with an explicit namespace: an inline SVG taken
          // from the HTML preview loses it otherwise, and `<img>` refuses to
          // load the blob.
          const clone = art.cloneNode(true) as Element;
          if (!clone.getAttribute('xmlns')) {
            clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
          }
          const png = await rasterizePNG(
            new XMLSerializer().serializeToString(clone),
            300 / 96,
          );
          doc.addImage(
            pngDataUrl(png),
            'PNG',
            flowX() + (flowWidth() - box.width) / 2,
            y,
            box.width,
            box.height,
          );
        } catch {
          write('[Figure could not be rendered]', layout.bodyPt, 'italic');
        }
        y += box.height + 2.5;
      } else {
        const placeholder = cleanText(node.querySelector('.lp-figure-placeholder')?.textContent);
        if (placeholder) {
          write(`[Figure not found: ${placeholder}]`, layout.captionPt, 'italic');
          y += 2;
        }
      }
      if (caption) {
        y += 2.12;
        writeRich(
          caption,
          layout.captionPt,
          { align: 'center', color: MUTED_COLOR, lineFactor: 1.65 },
          { ...BASE_INLINE_STYLE, italic: true },
        );
      }
      const table = node.querySelector('table');
      if (table) {
        y += 1;
        writeTable(table);
      }
      y += 5.29;
      continue;
    }
    if (tag === 'div' && node.classList.contains('lp-equation')) {
      y += 3.7;
      write(node.textContent ?? '', layout.bodyPt, 'normal', 0, { align: 'center' });
      y += 3.7;
      continue;
    }
    if (tag === 'pre') {
      y += 1.5;
      writeCode(node.textContent ?? '');
      y += 1.5;
      continue;
    }
    if (tag === 'table') {
      writeTable(node);
      y += 2;
      continue;
    }
    if (tag === 'div' && node.classList.contains('lp-center')) {
      writeRich(node, layout.bodyPt, { align: 'center' });
      y += 2;
      continue;
    }
    writeRich(node, layout.bodyPt, { justify: true });
    y += 2.5;
  }

  return new Uint8Array(doc.output('arraybuffer'));
}

/** One laid-out block of a plain-text document (notebook / report). */
export interface PdfTextBlock {
  kind: 'heading' | 'text' | 'bullet' | 'code' | 'table';
  text: string;
  /** 1–4 for headings. */
  level?: number;
  /** Header row first, then data rows — for `table` blocks. */
  rows?: string[][];
}

// --------------------------------------------------------------------------
// Plain-text PDF (notebook)
// --------------------------------------------------------------------------

/**
 * Render ordered text blocks into PDF bytes. Used by the collaboration
 * notebook, whose export must produce a real PDF file (not a print dialog).
 */
export async function buildTextPdf(
  title: string,
  blocks: PdfTextBlock[],
): Promise<Uint8Array> {
  if (typeof document === 'undefined') {
    throw new Error('buildTextPdf is only available in a browser environment');
  }
  const jspdfMod = (await import('jspdf' as any)) as JsPdfModule;
  const doc = new jspdfMod.jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const needsCjk = NON_LATIN1.test(title)
    || blocks.some((block) =>
      NON_LATIN1.test(block.text)
      || (block.rows?.some((row) => row.some((cell) => NON_LATIN1.test(cell))) ?? false),
    );
  const cjkReady = await registerFont(doc, needsCjk);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const maxWidth = pageWidth - MARGIN_MM * 2;
  let y = MARGIN_MM;

  const ensureSpace = (height: number) => {
    if (y + height <= pageHeight - MARGIN_MM) return;
    doc.addPage();
    y = MARGIN_MM;
  };

  /** Draw text as font runs: jsPDF's Identity-H encoding loses Latin
   *  characters that follow a CJK run inside one `text()` call (a line such as
   *  "生成时间: 2026-11-20" prints as just "生成时间"). Each script therefore
   *  gets its own font and `text()` call. */
  const write = (
    value: string,
    sizePt: number,
    style: 'normal' | 'bold' | 'italic' = 'normal',
    indentMm = 0,
    // Sans-serif to match the embedded CJK font (DroidSansFallback) and the
    // HTML paper preview — Times made every CJK↔Latin switch change typeface.
    family = 'helvetica',
  ) => {
    const text = cleanText(value);
    if (!text) return;
    const source = cjkReady ? text : winAnsiSafe(text);
    const lineHeight = sizePt * PT_TO_MM * 1.45;
    const left = MARGIN_MM + indentMm;
    const limit = maxWidth - indentMm;
    const fakeBold = cjkReady && style === 'bold';
    const boldOffset = sizePt * PT_TO_MM * 0.03;
    let x = left;
    ensureSpace(lineHeight);
    for (const run of scriptRuns(source)) {
      doc.setFont(run.cjk ? CJK_FONT_FAMILY : family, run.cjk ? 'normal' : style);
      doc.setFontSize(sizePt);
      doc.setTextColor(28, 30, 34);
      // CJK wraps per character, Latin per word.
      const chunks = run.cjk
        ? Array.from(run.text)
        : run.text.match(/\S+\s*|\s+/g) ?? [];
      for (const chunk of chunks) {
        let pieces = [chunk];
        // A single token wider than the line (long hash/URL) breaks by char.
        if (!run.cjk && doc.getTextWidth(chunk) > limit) {
          pieces = [];
          let piece = '';
          for (const char of chunk) {
            if (piece && doc.getTextWidth(piece + char) > limit) {
              pieces.push(piece);
              piece = char;
            } else {
              piece += char;
            }
          }
          if (piece) pieces.push(piece);
        }
        for (const piece of pieces) {
          const width = doc.getTextWidth(piece);
          if (x > left && x + width > left + limit) {
            y += lineHeight;
            ensureSpace(lineHeight);
            x = left;
          }
          doc.text(piece, x, y);
          if (fakeBold) doc.text(piece, x + boldOffset, y);
          x += width;
        }
      }
    }
    y += lineHeight;
  };

  const writeCode = (value: string) => {
    const lineHeight = 8.5 * PT_TO_MM * 1.35;
    for (const rawLine of value.split(/\r?\n/)) {
      const cjk = cjkReady && NON_LATIN1.test(rawLine);
      doc.setFont(cjk ? CJK_FONT_FAMILY : 'courier', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(45, 48, 54);
      const lines = doc.splitTextToSize(
        rawLine.replace(/\t/g, '  ') || ' ',
        maxWidth - 4,
      );
      for (const line of lines) {
        ensureSpace(lineHeight);
        doc.text(line, MARGIN_MM + 4, y);
        y += lineHeight;
      }
    }
  };

  write(title, 18, 'bold');
  y += 5;

  /** Wrap a cell's mixed-script text into laid-out lines of font runs. */
  const flowCell = (text: string, limit: number, family: string): FlowSeg[][] => {
    const lines: FlowSeg[][] = [];
    let cur: FlowSeg[] = [];
    let x = 0;
    for (const run of scriptRuns(text)) {
      doc.setFont(run.cjk ? CJK_FONT_FAMILY : family, 'normal');
      const chunks = run.cjk ? Array.from(run.text) : run.text.match(/\S+\s*|\s+/g) ?? [];
      for (const chunk of chunks) {
        let pieces = [chunk];
        if (!run.cjk && doc.getTextWidth(chunk) > limit) {
          pieces = [];
          let piece = '';
          for (const char of chunk) {
            if (piece && doc.getTextWidth(piece + char) > limit) {
              pieces.push(piece);
              piece = char;
            } else {
              piece += char;
            }
          }
          if (piece) pieces.push(piece);
        }
        for (const piece of pieces) {
          const width = doc.getTextWidth(piece);
          if (x > 0 && x + width > limit) {
            lines.push(cur);
            cur = [];
            x = 0;
          }
          const last = cur[cur.length - 1];
          if (last && last.cjk === run.cjk) last.text += piece;
          else cur.push({ text: piece, cjk: run.cjk });
          x += width;
        }
      }
    }
    if (cur.length > 0 || lines.length === 0) lines.push(cur);
    return lines;
  };

  /** Draw a bordered grid table (header shaded), matching the HTML paper. */
  const drawTable = (rows: string[][]) => {
    const size = 8.5;
    const pad = 1.6;
    const cols = Math.max(...rows.map((row) => row.length));
    doc.setFontSize(size);
    // Column widths follow the widest cell, capped, then scaled to the page.
    const natural: number[] = [];
    for (let c = 0; c < cols; c += 1) {
      let width = 8;
      for (const row of rows) {
        for (const run of scriptRuns(row[c] ?? '')) {
          doc.setFont(run.cjk ? CJK_FONT_FAMILY : 'helvetica', 'normal');
          width = Math.max(width, doc.getTextWidth(run.text));
        }
      }
      natural.push(Math.min(width + pad * 2, 110));
    }
    const total = natural.reduce((sum, w) => sum + w, 0);
    const scale = Math.min(1, maxWidth / total);
    const widths = natural.map((w) => w * scale);
    const lineHeight = size * PT_TO_MM * 1.3;
    const rowHeights = rows.map((row) => {
      let maxLines = 1;
      for (let c = 0; c < cols; c += 1) {
        maxLines = Math.max(maxLines, flowCell(row[c] ?? '', widths[c]! - pad * 2, 'helvetica').length);
      }
      return maxLines * lineHeight + pad * 2;
    });
    const gridWidth = widths.reduce((sum, w) => sum + w, 0);
    const drawRow = (index: number, top: number) => {
      const row = rows[index]!;
      if (index === 0) {
        doc.setFillColor(238, 242, 246);
        doc.rect(MARGIN_MM, top, gridWidth, rowHeights[0]!, 'F');
      }
      let x = MARGIN_MM;
      doc.setDrawColor(160, 172, 184);
      doc.setFontSize(size);
      for (let c = 0; c < cols; c += 1) {
        doc.rect(x, top, widths[c]!, rowHeights[index]!, 'S');
        const lines = flowCell(row[c] ?? '', widths[c]! - pad * 2, 'helvetica');
        let ty = top + pad + size * PT_TO_MM * 1.05;
        for (const line of lines) {
          let tx = x + pad;
          for (const seg of line) {
            doc.setFont(seg.cjk ? CJK_FONT_FAMILY : 'helvetica', 'normal');
            doc.setFontSize(size);
            doc.setTextColor(28, 30, 34);
            doc.text(seg.text, tx, ty);
            tx += doc.getTextWidth(seg.text);
          }
          ty += lineHeight;
        }
        x += widths[c]!;
      }
    };
    for (let index = 0; index < rows.length; index += 1) {
      if (y + rowHeights[index]! > pageHeight - MARGIN_MM) {
        doc.addPage();
        y = MARGIN_MM;
        if (index > 0) {
          drawRow(0, y); // repeat the header row on every new page
          y += rowHeights[0]!;
        }
      }
      drawRow(index, y);
      y += rowHeights[index]!;
    }
    y += 2;
  };

  for (const block of blocks) {
    if (block.kind === 'heading') {
      y += 2;
      const level = block.level ?? 1;
      const size = level <= 1 ? 15 : level === 2 ? 12.5 : 11;
      write(block.text, size, 'bold');
      y += 1;
    } else if (block.kind === 'bullet') {
      // ASCII marker: the embedded CJK font does not reliably carry non-CJK
      // punctuation such as the U+2022 bullet.
      write(`- ${block.text}`, 10, 'normal', 5);
    } else if (block.kind === 'code') {
      y += 1;
      writeCode(block.text);
      y += 2;
    } else if (block.kind === 'table' && block.rows && block.rows.length > 0) {
      drawTable(block.rows);
    } else {
      write(block.text, 10);
      y += 2;
    }
  }

  return new Uint8Array(doc.output('arraybuffer'));
}

/**
 * Render a collaboration notebook (Markdown + fenced code cells) into PDF
 * bytes. Keeps the README-style structure: headings, paragraphs, bullets and
 * code blocks survive the export.
 */
export async function buildNotebookPdf(note: CollabNote): Promise<Uint8Array> {
  const blocks: PdfTextBlock[] = [];
  let paragraph: string[] = [];
  let code: string[] = [];
  let inCode = false;

  const flushParagraph = () => {
    const text = paragraph.join(' ').trim();
    paragraph = [];
    if (text) blocks.push({ kind: 'text', text });
  };
  const flushCode = () => {
    if (code.length > 0) blocks.push({ kind: 'code', text: code.join('\n') });
    code = [];
    inCode = false;
  };

  for (const line of notebookToMarkdown(note).split(/\r?\n/)) {
    if (line.trim().startsWith('```')) {
      if (inCode) flushCode();
      else {
        flushParagraph();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      code.push(line);
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph();
      blocks.push({ kind: 'heading', text: heading[2] ?? '', level: heading[1]?.length ?? 1 });
      continue;
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      flushParagraph();
      blocks.push({ kind: 'bullet', text: bullet[1] ?? '' });
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      continue;
    }
    paragraph.push(line.trim());
  }
  flushParagraph();
  if (inCode) flushCode();

  return buildTextPdf(note.title, blocks);
}
