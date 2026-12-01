import { WIN_ANSI_CODE_POINTS, GLYPH_WIDTHS } from './fontMetrics';

/**
 * Print layout for every export (single play, playbook sheets, grid,
 * wristband, vs. matchup) — computed here, page by page, box by box.
 *
 * Exports used to be HTML handed to window.print(), which left page breaking
 * to the browser. iPhone Safari ignores @page size/margins and scales the
 * page, so fixed-height sheets overflowed onto the next page and plays were
 * printed cut in half; WebKit also honours `break-inside: avoid` poorly inside
 * CSS grid. Here nothing is left to a page-breaker: each planner returns whole
 * pages whose every op sits inside the margin box, and pdf.ts writes them as a
 * real PDF (canvas.ts draws the same pages for on-screen previews). A PDF page
 * prints as one sheet on any device — the printer scales it to fit, it never
 * splits it.
 *
 * Units are PDF points (72 per inch), origin top-left, y down; text `y` is the
 * baseline. Text is measured with the PDF standard fonts' own metrics
 * (fontMetrics.ts, generated from them), so what fits here fits in the PDF.
 * This module deliberately imports nothing heavy — the homepage's wristband
 * preview lays pages out with it; only pdf.ts loads pdf-lib.
 */

export const PT_PER_IN = 72;
export const PLAY_ASPECT = 1650 / 1275; // EXPORT_WIDTH / EXPORT_HEIGHT

export type PaperSize = 'letter' | 'a4';
export type Orientation = 'portrait' | 'landscape';

export type FontKey = 'Helvetica' | 'Helvetica-Bold' | 'Times-Bold';

export type DrawOp =
  | { kind: 'rect'; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; lineWidth?: number; dash?: number[] }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; color: string; lineWidth: number }
  | { kind: 'text'; x: number; y: number; text: string; font: FontKey; size: number; color: string; align?: 'left' | 'center' | 'right' }
  | { kind: 'image'; x: number; y: number; w: number; h: number; src: string }
  | { kind: 'circle'; cx: number; cy: number; r: number; fill: string };

export type PrintPage = { width: number; height: number; margin: number; ops: DrawOp[] };

export type Box = { x: number; y: number; w: number; h: number };

export const INK = '#000000';
export const MUTED = '#555555';
export const HAIRLINE = '#999999';
export const WASH = '#f2f2f2';

export const MARGIN = 0.4 * PT_PER_IN;

export function pageSize(paper: PaperSize, orientation: Orientation): { width: number; height: number } {
  const [w, h] = paper === 'a4' ? [595.28, 841.89] : [612, 792];
  return orientation === 'landscape' ? { width: h, height: w } : { width: w, height: h };
}

export function contentBox(page: Pick<PrintPage, 'width' | 'height' | 'margin'>): Box {
  return { x: page.margin, y: page.margin, w: page.width - 2 * page.margin, h: page.height - 2 * page.margin };
}

// ── Text ─────────────────────────────────────────────────────────────────

const widthIndex = new Map<number, number>(WIN_ANSI_CODE_POINTS.map((cp, i) => [cp, i]));
const canEncode = (cp: number) => widthIndex.has(cp);

/** The PDF standard fonts only encode WinAnsi (cp1252) — a coach typing an
 *  emoji or a non-Latin character would otherwise make pdf-lib throw and the
 *  whole export fail. Unencodable characters become "?"; whitespace runs
 *  (including newlines, for single-line uses) collapse to one space. */
export function sanitize(text: string, keepNewlines = false): string {
  let out = '';
  for (const ch of text.normalize('NFC')) {
    const cp = ch.codePointAt(0)!;
    if (ch === '\n' && keepNewlines) out += '\n';
    else if (/\s/.test(ch)) out += ' ';
    else out += canEncode(cp) ? ch : '?';
  }
  return keepNewlines ? out.replace(/[ \t]+/g, ' ') : out.replace(/\s+/g, ' ').trim();
}

export function textWidth(text: string, key: FontKey, size: number): number {
  const widths = GLYPH_WIDTHS[key];
  let units = 0;
  for (const ch of text) {
    const i = widthIndex.get(ch.codePointAt(0)!);
    if (i !== undefined) units += widths[i];
  }
  return (units * size) / 1000;
}

const ELLIPSIS = '…';

/** `text`, shortened with an ellipsis until it fits `maxWidth`. */
export function fitText(text: string, key: FontKey, size: number, maxWidth: number): string {
  const clean = sanitize(text);
  if (textWidth(clean, key, size) <= maxWidth) return clean;
  let lo = 0;
  let hi = clean.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (textWidth(clean.slice(0, mid).trimEnd() + ELLIPSIS, key, size) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo === 0 ? '' : clean.slice(0, lo).trimEnd() + ELLIPSIS;
}

/** Word-wrap to `maxWidth`, keeping the coach's own line breaks, at most
 *  `maxLines` lines — the last one ellipsized if anything was left over. */
export function wrapText(text: string, key: FontKey, size: number, maxWidth: number, maxLines: number): string[] {
  if (maxLines <= 0) return [];
  const lines: string[] = [];
  let truncated = false;
  for (const para of sanitize(text, true).split('\n')) {
    let line = '';
    for (const word of para.split(' ').filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, key, size) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      // A single word wider than the box is cut rather than overflowing.
      line = textWidth(word, key, size) <= maxWidth ? word : fitText(word, key, size, maxWidth);
    }
    lines.push(line);
    if (lines.length > maxLines) { truncated = true; break; }
  }
  if (lines.length > maxLines) truncated = true;
  const kept = lines.slice(0, maxLines);
  if (truncated && kept.length) kept[kept.length - 1] = fitText(`${kept[kept.length - 1]} ${ELLIPSIS}`, key, size, maxWidth);
  // A trailing empty paragraph adds nothing on paper.
  while (kept.length && kept[kept.length - 1] === '') kept.pop();
  return kept;
}

// ── Shared pieces ────────────────────────────────────────────────────────

/** The largest 1650:1275 box that fits inside `box`, centred across and
 *  either centred or top-aligned down (top keeps a caption/header and its
 *  diagram together instead of opening a gap between them). */
export function containPlay(box: Box, valign: 'center' | 'top' = 'center'): Box {
  const w = Math.min(box.w, box.h * PLAY_ASPECT);
  const h = w / PLAY_ASPECT;
  return { x: box.x + (box.w - w) / 2, y: valign === 'top' ? box.y : box.y + (box.h - h) / 2, w, h };
}

export const NO_DIAGRAM = 'No diagram available';

/** The diagram, or a framed placeholder when a play has none. No frame
 *  around a real diagram: the field draws its own border. */
function playImageOps(src: string | null, fit: Box): DrawOp[] {
  if (src) return [{ kind: 'image', ...fit, src }];
  return [
    { kind: 'rect', ...fit, fill: '#ffffff', stroke: HAIRLINE, lineWidth: 0.75 },
    { kind: 'text', x: fit.x + fit.w / 2, y: fit.y + fit.h / 2 + 3, text: NO_DIAGRAM, font: 'Helvetica', size: 9, color: HAIRLINE, align: 'center' },
  ];
}

/** One compact header row: a title on the left, small grey details on the
 *  right (the details give way first when space is short), a hairline under
 *  it. Returns the ops and the y where content may start. */
function headerRow(box: Box, title: string, details: string[], titleSize = 16): { ops: DrawOp[]; bottom: number } {
  const baseline = box.y + titleSize * 0.8;
  const detailText = sanitize(details.filter(Boolean).join('  ·  '));
  const detailSize = 8.5;
  const gap = 12;
  // Title gets at least 55% of the row; details take what's left of their need.
  const detailWant = detailText ? textWidth(detailText, 'Helvetica', detailSize) : 0;
  const detailMax = Math.max(0, Math.min(detailWant, box.w * 0.45));
  const titleMax = box.w - (detailMax ? detailMax + gap : 0);
  const ops: DrawOp[] = [
    { kind: 'text', x: box.x, y: baseline, text: fitText(title, 'Times-Bold', titleSize, titleMax), font: 'Times-Bold', size: titleSize, color: INK },
  ];
  if (detailMax) {
    ops.push({ kind: 'text', x: box.x + box.w, y: baseline, text: fitText(detailText, 'Helvetica', detailSize, detailMax), font: 'Helvetica', size: detailSize, color: MUTED, align: 'right' });
  }
  const ruleY = box.y + titleSize + 5;
  ops.push({ kind: 'line', x1: box.x, y1: ruleY, x2: box.x + box.w, y2: ruleY, color: INK, lineWidth: 1 });
  return { ops, bottom: ruleY + 8 };
}

function footerOp(box: Box, text: string): DrawOp {
  return { kind: 'text', x: box.x + box.w / 2, y: box.y + box.h - 1, text: fitText(text, 'Helvetica', 7, box.w), font: 'Helvetica', size: 7, color: HAIRLINE, align: 'center' };
}
const FOOTER_H = 12;

// ── One play per page ────────────────────────────────────────────────────

export type PlayPageInput = {
  name: string;
  /** Shown small on the right of the header, e.g. Formation, Type, team. */
  details?: string[];
  image: string | null;
  /** Notes text (the coach's own line breaks are kept). */
  notes?: string | null;
  /** Extra labelled lines appended to the notes, e.g. Personnel. */
  extras?: Array<{ label: string; value: string | null | undefined }>;
  footer?: string | null;
};

const NOTES_SIZE = 9.5;
const NOTES_LEADING = 12.5;
/** Notes may take at most this share of the page height; the diagram always
 *  gets the rest. Longer notes are truncated with an ellipsis, never pushed
 *  onto another page. */
const NOTES_MAX_SHARE = 0.28;

export function planPlayPage(input: PlayPageInput, paper: PaperSize, orientation: Orientation): PrintPage {
  const page: PrintPage = { ...pageSize(paper, orientation), margin: MARGIN, ops: [] };
  const box = contentBox(page);
  const header = headerRow(box, input.name || 'Untitled Play', input.details ?? []);
  page.ops.push(...header.ops);

  let bottom = box.y + box.h;
  if (input.footer) {
    page.ops.push(footerOp(box, input.footer));
    bottom -= FOOTER_H;
  }

  const extras = (input.extras ?? []).filter((e) => e.value);
  const notesText = [input.notes?.trim(), ...extras.map((e) => `${e.label}: ${e.value}`)].filter(Boolean).join('\n');
  const pad = 8;
  const gap = 10;
  let lines: string[] = [];
  let blockH = 0;
  if (notesText) {
    const maxBlock = page.height * NOTES_MAX_SHARE;
    const maxLines = Math.max(1, Math.floor((maxBlock - 2 * pad - 14) / NOTES_LEADING));
    lines = wrapText(notesText, 'Helvetica', NOTES_SIZE, box.w - 2 * pad, maxLines);
    blockH = 2 * pad + 14 + lines.length * NOTES_LEADING;
  }

  // The diagram gets everything the notes don't need, top-aligned under the
  // header; the notes sit directly beneath it. Whatever is left over (a wide
  // play on an upright page is limited by width) collects at the bottom as
  // one clean space for handwritten notes, not as gaps between the parts.
  const area: Box = { x: box.x, y: header.bottom, w: box.w, h: bottom - header.bottom - (blockH ? blockH + gap : 0) };
  const fit = containPlay(area, 'top');
  page.ops.push(...playImageOps(input.image, fit));

  if (blockH) {
    const top = fit.y + fit.h + gap;
    page.ops.push({ kind: 'rect', x: box.x, y: top, w: box.w, h: blockH, stroke: HAIRLINE, lineWidth: 0.75 });
    page.ops.push({ kind: 'text', x: box.x + pad, y: top + pad + 9, text: 'Notes', font: 'Helvetica-Bold', size: 10, color: INK });
    lines.forEach((line, i) => {
      page.ops.push({ kind: 'text', x: box.x + pad, y: top + pad + 14 + (i + 1) * NOTES_LEADING - 3, text: line, font: 'Helvetica', size: NOTES_SIZE, color: INK });
    });
  }
  return page;
}

// ── Grid: 6 per page ─────────────────────────────────────────────────────

export type GridPlay = { name: string; formation?: string | null; image: string | null };

export const GRID_PER_PAGE = 6;
const GRID_GAP = 10;
const CAPTION_SIZE = 9;

export function planGridPages(
  plays: GridPlay[],
  opts: { title: string; team?: string | null; paper: PaperSize; orientation: Orientation },
): PrintPage[] {
  const [cols, rows] = opts.orientation === 'landscape' ? [3, 2] : [2, 3];
  const pageCount = Math.max(1, Math.ceil(plays.length / GRID_PER_PAGE));
  const pages: PrintPage[] = [];
  for (let p = 0; p < pageCount; p++) {
    const page: PrintPage = { ...pageSize(opts.paper, opts.orientation), margin: MARGIN, ops: [] };
    const box = contentBox(page);
    const header = headerRow(box, opts.title, [opts.team ?? '', `${plays.length} play${plays.length === 1 ? '' : 's'}`], 14);
    page.ops.push(...header.ops);
    page.ops.push(footerOp(box, `Page ${p + 1} of ${pageCount}`));
    const gridTop = header.bottom;
    const gridH = box.y + box.h - FOOTER_H - gridTop;
    const cellW = (box.w - (cols - 1) * GRID_GAP) / cols;
    const cellH = (gridH - (rows - 1) * GRID_GAP) / rows;
    plays.slice(p * GRID_PER_PAGE, (p + 1) * GRID_PER_PAGE).forEach((play, i) => {
      const n = p * GRID_PER_PAGE + i + 1;
      const cell: Box = {
        x: box.x + (i % cols) * (cellW + GRID_GAP),
        y: gridTop + Math.floor(i / cols) * (cellH + GRID_GAP),
        w: cellW,
        h: cellH,
      };
      // One slim caption line: "N. Name · Formation" — the formation gives way
      // first when the line is long.
      const numName = `${n}. ${sanitize(play.name || 'Untitled Play')}`;
      const formation = sanitize(play.formation ?? '');
      const nameW = textWidth(numName, 'Helvetica-Bold', CAPTION_SIZE);
      const baseline = cell.y + CAPTION_SIZE * 0.85;
      // The separator is drawn as-is: fitText trims, which ate its spaces.
      const sep = '  \u00b7  ';
      const sepW = textWidth(sep, 'Helvetica', CAPTION_SIZE);
      const fittedFormation = formation && nameW + sepW + 20 < cell.w
        ? fitText(formation, 'Helvetica', CAPTION_SIZE, cell.w - nameW - sepW)
        : '';
      if (fittedFormation) {
        page.ops.push({ kind: 'text', x: cell.x, y: baseline, text: numName, font: 'Helvetica-Bold', size: CAPTION_SIZE, color: INK });
        page.ops.push({ kind: 'text', x: cell.x + nameW, y: baseline, text: sep + fittedFormation, font: 'Helvetica', size: CAPTION_SIZE, color: MUTED });
      } else {
        page.ops.push({ kind: 'text', x: cell.x, y: baseline, text: fitText(numName, 'Helvetica-Bold', CAPTION_SIZE, cell.w), font: 'Helvetica-Bold', size: CAPTION_SIZE, color: INK });
      }
      const imgTop = cell.y + CAPTION_SIZE + 4;
      page.ops.push(...playImageOps(play.image, containPlay({ x: cell.x, y: imgTop, w: cell.w, h: cell.y + cell.h - imgTop }, 'top')));
    });
    pages.push(page);
  }
  return pages;
}

// ── Wristband inserts ────────────────────────────────────────────────────

export type WristbandPlay = { name: string; image: string | null };

// 4.5in x 2.2in matches the play window on Wristband Interactive Y23-style QB
// wristbands, which hold 3 cut inserts arranged as a 4x2 grid of numbered
// plays (8 per insert) — same layout as the printed inserts that ship with
// those wristbands. Text-only mode is a fixed 4-column x 10-row template
// (columns 1-2 are one #+name pair, columns 3-4 the next 10 plays), always
// this exact shape like a blank grid you fill in, confirmed against a photo
// of a real insert.
export const INSERT_W = 4.5 * PT_PER_IN;
export const INSERT_H = 2.2 * PT_PER_IN;
const INSERT_GAP = 0.2 * PT_PER_IN;
const PLAYS_PER_INSERT = 8;
const INSERTS_PER_BAND = 3;
const TEXT_ROWS = 10;

export function planWristbandPages(
  plays: WristbandPlay[],
  opts: { title: string; textOnly: boolean; paper: PaperSize },
): { pages: PrintPage[]; insertBoxes: Box[][] } {
  const perInsert = opts.textOnly ? TEXT_ROWS * 2 : PLAYS_PER_INSERT;
  const groups: WristbandPlay[][] = [];
  for (let i = 0; i < Math.max(1, plays.length); i += perInsert) groups.push(plays.slice(i, i + perInsert));

  const size = pageSize(opts.paper, 'landscape');
  const probe: PrintPage = { ...size, margin: MARGIN, ops: [] };
  const box = contentBox(probe);
  const headerH = 34;
  const cols = Math.max(1, Math.floor((box.w + INSERT_GAP) / (INSERT_W + INSERT_GAP)));
  const rowsFit = Math.max(1, Math.floor((box.h - headerH - FOOTER_H + INSERT_GAP) / (INSERT_H + INSERT_GAP)));
  const perPage = cols * rowsFit;
  const pageCount = Math.ceil(groups.length / perPage);
  const gridW = cols * INSERT_W + (cols - 1) * INSERT_GAP;
  const left = box.x + (box.w - gridW) / 2;

  const pages: PrintPage[] = [];
  const insertBoxes: Box[][] = [];
  for (let p = 0; p < pageCount; p++) {
    const page: PrintPage = { ...size, margin: MARGIN, ops: [] };
    const boxes: Box[] = [];
    page.ops.push({ kind: 'text', x: box.x + box.w / 2, y: box.y + 14, text: fitText(opts.title, 'Helvetica-Bold', 15, box.w), font: 'Helvetica-Bold', size: 15, color: INK, align: 'center' });
    page.ops.push({
      kind: 'text', x: box.x + box.w / 2, y: box.y + 26,
      text: fitText(`Wristband Inserts — sized for a 4.5" × 2.2" wristband window — cut along ${opts.textOnly ? 'the outer border' : 'dashed lines'}`, 'Helvetica', 8.5, box.w),
      font: 'Helvetica', size: 8.5, color: MUTED, align: 'center',
    });
    page.ops.push({ kind: 'line', x1: box.x, y1: box.y + headerH - 3, x2: box.x + box.w, y2: box.y + headerH - 3, color: INK, lineWidth: 1.5 });
    page.ops.push(footerOp(box, `Page ${p + 1} of ${pageCount}  ·  ${plays.length} play${plays.length === 1 ? '' : 's'}`));

    groups.slice(p * perPage, (p + 1) * perPage).forEach((group, i) => {
      const g = p * perPage + i;
      const ins: Box = {
        x: left + (i % cols) * (INSERT_W + INSERT_GAP),
        y: box.y + headerH + 4 + Math.floor(i / cols) * (INSERT_H + INSERT_GAP),
        w: INSERT_W,
        h: INSERT_H,
      };
      boxes.push(ins);
      const label = `Wristband ${Math.floor(g / INSERTS_PER_BAND) + 1} · Insert ${(g % INSERTS_PER_BAND) + 1} of ${INSERTS_PER_BAND}`;
      if (opts.textOnly) page.ops.push(...textInsertOps(ins, group, g * perInsert, label));
      else page.ops.push(...diagramInsertOps(ins, group, g * perInsert, label));
    });
    pages.push(page);
    insertBoxes.push(boxes);
  }
  return { pages, insertBoxes };
}

function insertLabelOp(ins: Box, label: string, y: number): DrawOp {
  return { kind: 'text', x: ins.x + ins.w / 2, y, text: label, font: 'Helvetica', size: 6, color: MUTED, align: 'center' };
}

function diagramInsertOps(ins: Box, group: WristbandPlay[], firstIndex: number, label: string): DrawOp[] {
  const ops: DrawOp[] = [
    { kind: 'rect', ...ins, fill: WASH },
    { kind: 'rect', ...ins, stroke: HAIRLINE, lineWidth: 0.75, dash: [3, 2] },
    insertLabelOp(ins, label, ins.y + 8),
  ];
  const pad = 5;
  const top = ins.y + 11;
  const gap = 3;
  const cw = (ins.w - 2 * pad - 3 * gap) / 4;
  const ch = (ins.y + ins.h - pad - top - gap) / 2;
  group.forEach((play, i) => {
    const c: Box = { x: ins.x + pad + (i % 4) * (cw + gap), y: top + Math.floor(i / 4) * (ch + gap), w: cw, h: ch };
    const stripH = 9;
    ops.push({ kind: 'rect', ...c, fill: '#ffffff' });
    ops.push({ kind: 'rect', x: c.x, y: c.y, w: c.w, h: stripH, fill: '#eeeeee' });
    ops.push({ kind: 'circle', cx: c.x + 5, cy: c.y + stripH / 2, r: 3.8, fill: INK });
    const num = String(firstIndex + i + 1);
    ops.push({ kind: 'text', x: c.x + 5, y: c.y + stripH / 2 + 1.8, text: num, font: 'Helvetica-Bold', size: num.length > 2 ? 3.6 : 4.8, color: '#ffffff', align: 'center' });
    ops.push({ kind: 'text', x: c.x + 11, y: c.y + stripH / 2 + 2, text: fitText(play.name || 'Untitled Play', 'Helvetica-Bold', 5.5, c.w - 13), font: 'Helvetica-Bold', size: 5.5, color: INK });
    const area: Box = { x: c.x + 1, y: c.y + stripH + 1, w: c.w - 2, h: c.h - stripH - 2 };
    if (play.image) ops.push({ kind: 'image', ...containPlay(area), src: play.image });
    else ops.push({ kind: 'text', x: area.x + area.w / 2, y: area.y + area.h / 2 + 2, text: '—', font: 'Helvetica', size: 7, color: HAIRLINE, align: 'center' });
    ops.push({ kind: 'rect', ...c, stroke: '#cccccc', lineWidth: 0.5 });
  });
  return ops;
}

function textInsertOps(ins: Box, group: WristbandPlay[], firstIndex: number, label: string): DrawOp[] {
  const ops: DrawOp[] = [insertLabelOp(ins, label, ins.y + 6)];
  const t: Box = { x: ins.x, y: ins.y + 9, w: ins.w, h: ins.h - 9 };
  const colW = [0.1, 0.4, 0.1, 0.4].map((f) => f * t.w);
  const colX = colW.reduce<number[]>((acc, w, i) => [...acc, i === 0 ? t.x : acc[i - 1] + colW[i - 1]], []);
  const headH = 11;
  const rowH = (t.h - headH) / TEXT_ROWS;
  ops.push({ kind: 'rect', x: t.x, y: t.y, w: t.w, h: headH, fill: INK });
  ['Play #', 'Play', 'Play #', 'Play'].forEach((h, i) => {
    const centered = i % 2 === 0;
    ops.push({ kind: 'text', x: centered ? colX[i] + colW[i] / 2 : colX[i] + 3, y: t.y + headH - 3, text: h, font: 'Helvetica-Bold', size: 7, color: '#ffffff', align: centered ? 'center' : 'left' });
  });
  for (let r = 0; r < TEXT_ROWS; r++) {
    const y = t.y + headH + r * rowH;
    // Alternating shading, first data row shaded — matches the reference.
    if (r % 2 === 0) ops.push({ kind: 'rect', x: t.x, y, w: t.w, h: rowH, fill: '#d9d9d9' });
    [group[r], group[r + TEXT_ROWS]].forEach((play, side) => {
      if (!play) return;
      const num = firstIndex + r + side * TEXT_ROWS + 1;
      const ci = side * 2;
      ops.push({ kind: 'text', x: colX[ci] + colW[ci] / 2, y: y + rowH - 3.5, text: `${num}.`, font: 'Helvetica-Bold', size: 7.5, color: INK, align: 'center' });
      ops.push({ kind: 'text', x: colX[ci + 1] + 3, y: y + rowH - 3.5, text: fitText(play.name || 'Untitled Play', 'Helvetica', 7.5, colW[ci + 1] - 6), font: 'Helvetica', size: 7.5, color: INK });
    });
  }
  // Inner rules, then the bold outer border (the cut line) on top.
  for (let r = 0; r <= TEXT_ROWS; r++) {
    const y = t.y + headH + r * rowH;
    ops.push({ kind: 'line', x1: t.x, y1: y, x2: t.x + t.w, y2: y, color: MUTED, lineWidth: 0.5 });
  }
  colX.slice(1).forEach((x) => ops.push({ kind: 'line', x1: x, y1: t.y, x2: x, y2: t.y + t.h, color: MUTED, lineWidth: 0.5 }));
  ops.push({ kind: 'rect', ...t, stroke: INK, lineWidth: 2.5 });
  return ops;
}
