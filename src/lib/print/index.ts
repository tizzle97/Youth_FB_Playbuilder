/**
 * The print system, loaded on demand: callers `await import('lib/print')` at
 * export time, so pdf-lib never ships in the main bundle and is never loaded
 * by a visitor who doesn't export. See layout.ts for why exports are PDFs.
 */
import { pagesToPdf } from './pdf';
import { downloadPdf } from './deliver';
import type { PrintPage } from './layout';

export * from './layout';
export { pagesToPdf } from './pdf';
export { downloadPdf, pdfFilename, playImageFromCanvasData } from './deliver';
export { drawPageToCanvas } from './canvas';

/** Write `pages` as a PDF and download it. */
export async function savePdf(pages: PrintPage[], title: string, filename: string) {
  downloadPdf(await pagesToPdf(pages, title), filename);
}
