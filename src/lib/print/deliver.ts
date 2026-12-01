import { renderScene, EXPORT_WIDTH, EXPORT_HEIGHT } from '../renderPlayScene';

/**
 * Save a generated PDF. A download rather than a new tab: the site's CSP has
 * `object-src 'none'`, which blob documents inherit, and that can stop a
 * browser's built-in PDF viewer from rendering a blob in a tab. A download
 * works everywhere — on iPhone it lands in Downloads, where Share → Print
 * prints it page for page.
 */
export function downloadPdf(bytes: Uint8Array, filename: string) {
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Long enough for every browser to have started reading it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function pdfFilename(name: string, suffix = ''): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'playbook';
  return `${slug}${suffix ? `-${suffix}` : ''}.pdf`;
}

/**
 * A play diagram at print resolution (the same 1650×1275 render as the
 * designer's exportImage()), from a saved play's `canvas_data` JSON. The
 * stored thumbnail is only 660×510 and would print blurry at full-page size;
 * it's the fallback when canvas_data is missing or unreadable.
 */
export function playImageFromCanvasData(canvasData: string | null | undefined, fallback: string | null): string | null {
  if (!canvasData) return fallback || null;
  try {
    const parsed = JSON.parse(canvasData);
    const canvas = document.createElement('canvas');
    canvas.width = EXPORT_WIDTH;
    canvas.height = EXPORT_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) return fallback || null;
    renderScene(
      ctx, EXPORT_WIDTH, EXPORT_HEIGHT,
      Array.isArray(parsed.paths) ? parsed.paths : [],
      Array.isArray(parsed.playerIcons) ? parsed.playerIcons : [],
      Array.isArray(parsed.zones) ? parsed.zones : [],
      null,
      Array.isArray(parsed.textBoxes) ? parsed.textBoxes : [],
    );
    return canvas.toDataURL('image/png');
  } catch {
    return fallback || null;
  }
}
