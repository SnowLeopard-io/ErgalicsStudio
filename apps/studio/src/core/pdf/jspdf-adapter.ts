// ==========================================================================
// Lazily-loaded jsPDF / svg2pdf adapter.
//
// jsPDF ships ESM/CJS builds whose type declarations do not survive the
// node-resolution bundler mode used here, so the dynamic imports are cast
// once in this module. Every PDF path imports the strongly-typed loader from
// here instead of repeating `import('jspdf' as any)` — upgrading jsPDF then
// has a single place to adjust.
// ==========================================================================

export interface JsPdfDoc {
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

export type PdfOrientation = 'portrait' | 'landscape';
export type PdfFormat = string | [number, number];

export interface JsPdfOptions {
  orientation?: PdfOrientation;
  unit?: string;
  format?: PdfFormat;
}

export interface JsPdfModule {
  jsPDF: new (opts: JsPdfOptions) => JsPdfDoc;
}

export interface Svg2PdfModule {
  svg2pdf: (
    el: Element,
    doc: unknown,
    opts: { x: number; y: number; width: number; height: number },
  ) => Promise<void>;
}

/** Load jsPDF lazily. The single `as any` boundary in the codebase. */
export async function loadJsPdf(): Promise<JsPdfModule> {
  return (await import('jspdf' as any)) as JsPdfModule;
}

/** Load svg2pdf.js lazily (vector export path only). */
export async function loadSvg2Pdf(): Promise<Svg2PdfModule> {
  return (await import('svg2pdf.js' as any)) as Svg2PdfModule;
}
