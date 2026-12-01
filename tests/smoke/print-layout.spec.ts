import { test, expect } from '@playwright/test';
import {
  planPlayPage, planGridPages, planWristbandPages, contentBox, textWidth, wrapText, sanitize,
  PLAY_ASPECT, GRID_PER_PAGE, INSERT_W, INSERT_H,
  type PrintPage, type DrawOp, type PaperSize, type Orientation, type Box,
} from '../../src/lib/print/layout';

/**
 * The print layout guarantees, checked directly on the planned pages — no
 * browser, no printer. Exports are real PDFs built from these pages (one plan
 * page = one PDF page), so "nothing crosses a page edge or a margin" here is
 * what makes "no play is ever cut" true on every device.
 */

const PAPERS: PaperSize[] = ['letter', 'a4'];
const ORIENTATIONS: Orientation[] = ['portrait', 'landscape'];
const IMG = 'data:image/png;base64,AAAA';
const TOL = 1.5; // half the widest stroke

function opExtent(op: DrawOp): Box {
  switch (op.kind) {
    case 'rect': case 'image': return { x: op.x, y: op.y, w: op.w, h: op.h };
    case 'line': return { x: Math.min(op.x1, op.x2), y: Math.min(op.y1, op.y2), w: Math.abs(op.x2 - op.x1), h: Math.abs(op.y2 - op.y1) };
    case 'circle': return { x: op.cx - op.r, y: op.cy - op.r, w: 2 * op.r, h: 2 * op.r };
    case 'text': {
      const w = textWidth(op.text, op.font, op.size);
      const x = op.align === 'center' ? op.x - w / 2 : op.align === 'right' ? op.x - w : op.x;
      return { x, y: op.y - op.size * 0.8, w, h: op.size };
    }
  }
}

function expectInsideMargins(page: PrintPage, label: string) {
  const box = contentBox(page);
  for (const op of page.ops) {
    const e = opExtent(op);
    const where = `${label}: ${op.kind} ${'text' in op ? JSON.stringify(op.text) : ''} at ${JSON.stringify(e)}`;
    expect(e.x, where).toBeGreaterThanOrEqual(box.x - TOL);
    expect(e.y, where).toBeGreaterThanOrEqual(box.y - TOL);
    expect(e.x + e.w, where).toBeLessThanOrEqual(box.x + box.w + TOL);
    expect(e.y + e.h, where).toBeLessThanOrEqual(box.y + box.h + TOL);
  }
}

const images = (page: PrintPage) => page.ops.filter((o): o is Extract<DrawOp, { kind: 'image' }> => o.kind === 'image');
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;

const LONG = 'Trips Right Flood Sail Concept With Backside Dig And Running Back Swing Check Release';
const NOTES = 'QB reads flat → corner → check-down.\nZ runs a clear-out 🏈.\n' + 'If the safety rotates down, alert the post. '.repeat(40);

test('one-play pages: everything inside the margins, any paper, orientation and notes length', () => {
  for (const paper of PAPERS) for (const orientation of ORIENTATIONS) for (const notes of [null, 'Short note', NOTES]) {
    const page = planPlayPage({
      name: LONG, details: ['Formation: Trips Right', 'Type: Offense', 'Lincoln Lions'], image: IMG, notes,
      extras: [{ label: 'Personnel', value: '11' }, { label: 'Tags', value: 'red zone, 3rd down' }], footer: 'Made with playbuilderpro.com',
    }, paper, orientation);
    expectInsideMargins(page, `${paper}/${orientation}/${notes?.length ?? 0}`);
    const [img] = images(page);
    expect(img.w / img.h).toBeCloseTo(PLAY_ASPECT, 3);
    // Notes never crowd the play out: it keeps most of the page.
    expect(img.h, 'diagram keeps the bulk of the page').toBeGreaterThan(contentBox(page).h * 0.5);
  }
});

test('one-play pages: without notes the diagram fills the page (one slim header line only)', () => {
  for (const paper of PAPERS) for (const orientation of ORIENTATIONS) {
    const page = planPlayPage({ name: 'Mesh', details: ['Formation: Spread'], image: IMG }, paper, orientation);
    const box = contentBox(page);
    const [img] = images(page);
    // Limited by width (portrait) or by the height left under a ~30pt header.
    const best = Math.min(box.w, (box.h - 30) * PLAY_ASPECT);
    expect(img.w, `${paper}/${orientation}`).toBeGreaterThan(best - 2);
  }
});

test('notes keep the coach\'s line breaks, wrap, cap at the page share, and drop unprintable characters', () => {
  const lines = wrapText('Line one\nLine two', 'Helvetica', 9.5, 400, 10);
  expect(lines).toEqual(['Line one', 'Line two']);
  const capped = wrapText(NOTES, 'Helvetica', 9.5, 400, 5);
  expect(capped).toHaveLength(5);
  expect(capped[4].endsWith('…')).toBe(true);
  expect(sanitize('Go 🏈 now')).toBe('Go ? now');
});

test('grid: 6 per page, never split, diagrams don\'t overlap, any count and paper', () => {
  for (const paper of PAPERS) for (const orientation of ORIENTATIONS) for (let n = 1; n <= 20; n++) {
    const plays = Array.from({ length: n }, (_, i) => ({ name: i % 3 ? `Play ${i + 1}` : LONG, formation: i % 2 ? 'Trips Right' : null, image: i === 4 ? null : IMG }));
    const pages = planGridPages(plays, { title: 'Lincoln Lions 2026 Playbook', team: 'Lincoln Lions', paper, orientation });
    expect(pages, `${paper}/${orientation}/${n}`).toHaveLength(Math.ceil(n / GRID_PER_PAGE));
    let seen = 0;
    pages.forEach((page, p) => {
      expectInsideMargins(page, `${paper}/${orientation}/${n} p${p + 1}`);
      // Each play's diagram — or, for a play without one, its framed
      // placeholder — exactly once.
      const frames = page.ops.filter((o): o is Extract<DrawOp, { kind: 'image' | 'rect' }> =>
        o.kind === 'image' || (o.kind === 'rect' && o.fill === '#ffffff' && Boolean(o.stroke)));
      expect(frames.length).toBeLessThanOrEqual(GRID_PER_PAGE);
      seen += frames.length;
      frames.forEach((a, i) => {
        expect(a.w / a.h).toBeCloseTo(PLAY_ASPECT, 3);
        frames.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false));
      });
    });
    expect(seen).toBe(n);
  }
});

test('grid: the caption is one slim line — number, name, formation — above a big diagram', () => {
  const [page] = planGridPages([{ name: 'Mesh', formation: 'Spread', image: IMG }], { title: 'PB', paper: 'letter', orientation: 'portrait' });
  const texts = page.ops.filter((o) => o.kind === 'text').map((o) => (o as { text: string }).text);
  expect(texts).toContain('1. Mesh');
  expect(texts.some((t) => t.includes('Spread'))).toBe(true);
  const [img] = images(page);
  // Two columns on a portrait Letter page: about 3.6in wide, far bigger than
  // the old ~1.6in thumbnails.
  expect(img.w).toBeGreaterThan(3.4 * 72);
});

test('wristband: inserts are 4.5"x2.2", inside the margins, never overlapping or split, both modes', () => {
  for (const paper of PAPERS) for (const textOnly of [false, true]) for (const n of [1, 8, 9, 24, 25, 60, 61]) {
    const plays = Array.from({ length: n }, (_, i) => ({ name: i % 5 ? `Play ${i + 1}` : LONG, image: IMG }));
    const { pages, insertBoxes } = planWristbandPages(plays, { title: 'Game Plan', textOnly, paper });
    const perInsert = textOnly ? 20 : 8;
    expect(insertBoxes.flat()).toHaveLength(Math.ceil(n / perInsert));
    pages.forEach((page, p) => {
      expect(page.width).toBeGreaterThan(page.height); // always landscape
      expectInsideMargins(page, `${paper}/${textOnly}/${n} p${p + 1}`);
      const boxes = insertBoxes[p];
      boxes.forEach((a, i) => {
        expect(a.w).toBeCloseTo(INSERT_W, 5);
        expect(a.h).toBeCloseTo(INSERT_H, 5);
        boxes.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false));
      });
    });
  }
});

test('wristband text-only: black header row, alternating stripes, bold outer border', () => {
  const { pages } = planWristbandPages(
    Array.from({ length: 12 }, (_, i) => ({ name: `Play ${i + 1}`, image: null })),
    { title: 'Game Plan', textOnly: true, paper: 'letter' },
  );
  const rects = pages[0].ops.filter((o): o is Extract<DrawOp, { kind: 'rect' }> => o.kind === 'rect');
  expect(rects.some((r) => r.fill === '#000000')).toBe(true);
  expect(rects.filter((r) => r.fill === '#d9d9d9')).toHaveLength(5);
  expect(rects.some((r) => r.stroke === '#000000' && (r.lineWidth ?? 0) >= 2)).toBe(true);
  const texts = pages[0].ops.filter((o) => o.kind === 'text').map((o) => (o as { text: string }).text);
  expect(texts).toEqual(expect.arrayContaining(['Play #', '1.', 'Play 1', '12.', 'Play 12']));
});
