import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage } from 'pdf-lib';
import type { FontKey, PrintPage } from './layout';

const STANDARD: Record<FontKey, StandardFonts> = {
  Helvetica: StandardFonts.Helvetica,
  'Helvetica-Bold': StandardFonts.HelveticaBold,
  'Times-Bold': StandardFonts.TimesRomanBold,
};

function color(hex: string) {
  const n = parseInt(hex.replace('#', ''), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function dataUrlBytes(src: string): { bytes: Uint8Array; type: 'png' | 'jpg' } | null {
  const m = /^data:image\/(png|jpe?g);base64,(.*)$/i.exec(src);
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, type: m[1].toLowerCase() === 'png' ? 'png' : 'jpg' };
}

/**
 * Write planned pages (layout.ts) as a PDF. Each page becomes exactly one PDF
 * page — this is where "a play is never split across pages" is guaranteed:
 * there is no page breaking left for any browser or printer to do.
 */
export async function pagesToPdf(pages: PrintPage[], title: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setCreator('Playbuilder Pro');
  doc.setProducer('Playbuilder Pro');

  const fonts = new Map<FontKey, PDFFont>();
  const getFont = async (key: FontKey) => {
    let f = fonts.get(key);
    if (!f) {
      f = await doc.embedFont(STANDARD[key]);
      fonts.set(key, f);
    }
    return f;
  };
  // The same diagram (e.g. a play repeated on a wristband) is embedded once.
  const images = new Map<string, PDFImage | null>();
  const getImage = async (src: string) => {
    if (images.has(src)) return images.get(src)!;
    const parsed = dataUrlBytes(src);
    let img: PDFImage | null = null;
    try {
      if (parsed) img = parsed.type === 'png' ? await doc.embedPng(parsed.bytes) : await doc.embedJpg(parsed.bytes);
    } catch {
      img = null; // an unreadable image leaves its frame empty rather than failing the export
    }
    images.set(src, img);
    return img;
  };

  for (const page of pages) {
    const p = doc.addPage([page.width, page.height]);
    const H = page.height;
    for (const op of page.ops) {
      switch (op.kind) {
        case 'rect':
          p.drawRectangle({
            x: op.x, y: H - op.y - op.h, width: op.w, height: op.h,
            color: op.fill ? color(op.fill) : undefined,
            borderColor: op.stroke ? color(op.stroke) : undefined,
            borderWidth: op.stroke ? op.lineWidth ?? 1 : 0,
            borderDashArray: op.dash,
          });
          break;
        case 'line':
          p.drawLine({ start: { x: op.x1, y: H - op.y1 }, end: { x: op.x2, y: H - op.y2 }, thickness: op.lineWidth, color: color(op.color) });
          break;
        case 'circle':
          p.drawCircle({ x: op.cx, y: H - op.cy, size: op.r, color: color(op.fill) });
          break;
        case 'text': {
          if (!op.text) break;
          const f = await getFont(op.font);
          const w = f.widthOfTextAtSize(op.text, op.size);
          const x = op.align === 'center' ? op.x - w / 2 : op.align === 'right' ? op.x - w : op.x;
          p.drawText(op.text, { x, y: H - op.y, size: op.size, font: f, color: color(op.color) });
          break;
        }
        case 'image': {
          const img = await getImage(op.src);
          if (img) p.drawImage(img, { x: op.x, y: H - op.y - op.h, width: op.w, height: op.h });
          break;
        }
      }
    }
  }
  return doc.save();
}
