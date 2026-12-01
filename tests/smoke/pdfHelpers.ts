import { readFileSync } from 'fs';
import type { Page } from '@playwright/test';
import { PDFDocument, PDFName, PDFDict, PDFRawStream, PDFArray, PDFRef, decodePDFRawStream, type PDFPage } from 'pdf-lib';

/**
 * Reads the PDFs the exports download, so tests assert on the real file —
 * page count, page size, the text drawn on each page and the images embedded
 * in it — rather than on whatever HTML a print window would have received.
 */

export type PdfPageInfo = { width: number; height: number; text: string[]; images: Array<{ width: number; height: number }> };

/** Runs `trigger`, waits for the download it causes, and parses the PDF. */
export async function downloadPdf(page: Page, trigger: () => Promise<unknown>) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 20_000 }), trigger()]);
  const path = await download.path();
  if (!path) throw new Error('download has no path');
  const bytes = readFileSync(path);
  const doc = await PDFDocument.load(bytes);
  return { filename: download.suggestedFilename(), bytes, pages: doc.getPages().map(pageInfo) };
}

function contentBytes(page: PDFPage): string {
  const contents = page.node.Contents();
  const streams: PDFRawStream[] = [];
  const collect = (obj: unknown) => {
    const resolved = obj instanceof PDFRef ? page.doc.context.lookup(obj) : obj;
    if (resolved instanceof PDFRawStream) streams.push(resolved);
    else if (resolved instanceof PDFArray) resolved.asArray().forEach(collect);
  };
  collect(contents);
  return streams.map((s) => Buffer.from(decodePDFRawStream(s).decode()).toString('latin1')).join('\n');
}

function pageInfo(page: PDFPage): PdfPageInfo {
  const { width, height } = page.getSize();
  // pdf-lib writes standard-font text as WinAnsi hex strings: <...> Tj
  const text = [...contentBytes(page).matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)].map((m) =>
    Buffer.from(m[1], 'hex').toString('latin1'),
  );
  const images: PdfPageInfo['images'] = [];
  const xobjects = page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  xobjects?.keys().forEach((key) => {
    const xo = page.doc.context.lookup(xobjects.get(key));
    if (xo instanceof PDFRawStream && xo.dict.get(PDFName.of('Subtype'))?.toString() === '/Image') {
      const num = (n: string) => Number(xo.dict.get(PDFName.of(n))?.toString());
      images.push({ width: num('Width'), height: num('Height') });
    }
  });
  return { width: Math.round(width), height: Math.round(height), text, images };
}

/** Every text run in the document, in order. */
export const allText = (pages: PdfPageInfo[]) => pages.flatMap((p) => p.text);
