import type { FontKey, PrintPage } from './layout';

const CSS_FONT: Record<FontKey, string> = {
  Helvetica: 'Helvetica, Arial, sans-serif',
  'Helvetica-Bold': 'bold Helvetica, Arial, sans-serif',
  'Times-Bold': "bold 'Times New Roman', Times, serif",
};

function cssFont(key: FontKey, size: number) {
  const [weight, ...family] = CSS_FONT[key].startsWith('bold ') ? ['bold', CSS_FONT[key].slice(5)] : ['', CSS_FONT[key]];
  return `${weight} ${size}px ${family.join(' ')}`.trim();
}

/** Loaded images by src, so redraws don't refetch. */
const imageCache = new Map<string, Promise<HTMLImageElement | null>>();
function loadImage(src: string) {
  let p = imageCache.get(src);
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
    imageCache.set(src, p);
  }
  return p;
}

/**
 * Draw a planned page (layout.ts) onto a 2D canvas — the on-screen preview
 * path. It draws the exact same ops the PDF is written from, so a preview
 * can't drift from the real export.
 */
export async function drawPageToCanvas(ctx: CanvasRenderingContext2D, page: PrintPage, scale: number) {
  const imgs = await Promise.all(page.ops.map((op) => (op.kind === 'image' ? loadImage(op.src) : Promise.resolve(null))));
  ctx.save();
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, page.width, page.height);
  page.ops.forEach((op, i) => {
    switch (op.kind) {
      case 'rect':
        if (op.fill) {
          ctx.fillStyle = op.fill;
          ctx.fillRect(op.x, op.y, op.w, op.h);
        }
        if (op.stroke) {
          ctx.strokeStyle = op.stroke;
          ctx.lineWidth = op.lineWidth ?? 1;
          ctx.setLineDash(op.dash ?? []);
          ctx.strokeRect(op.x, op.y, op.w, op.h);
          ctx.setLineDash([]);
        }
        break;
      case 'line':
        ctx.strokeStyle = op.color;
        ctx.lineWidth = op.lineWidth;
        ctx.beginPath();
        ctx.moveTo(op.x1, op.y1);
        ctx.lineTo(op.x2, op.y2);
        ctx.stroke();
        break;
      case 'circle':
        ctx.fillStyle = op.fill;
        ctx.beginPath();
        ctx.arc(op.cx, op.cy, op.r, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'text':
        ctx.fillStyle = op.color;
        ctx.font = cssFont(op.font, op.size);
        ctx.textAlign = op.align ?? 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(op.text, op.x, op.y);
        break;
      case 'image': {
        const img = imgs[i];
        if (img) ctx.drawImage(img, op.x, op.y, op.w, op.h);
        break;
      }
    }
  });
  ctx.restore();
}
