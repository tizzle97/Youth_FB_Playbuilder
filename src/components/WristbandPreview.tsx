import { useEffect, useMemo, useRef, useState } from 'react';
import { demoWristbandPlays, type PreviewPlay } from '../lib/wristbandDemo';
import type { UserPreferences } from '../lib/userPreferences';

/**
 * Shows what the Pro wristband export actually produces.
 *
 * "Wristband export" was one bullet on the Pricing page and a Pro lock in the
 * export modal — a coach who hasn't used a QB wristband had no way to picture
 * what they'd be buying. This renders the real thing instead of describing it.
 *
 * It lays the sheet out with the SAME planWristbandPages the PDF export uses
 * and draws those exact page ops onto a canvas (lib/print/canvas.ts), so the
 * preview cannot drift from the product: the wristband layout changed five
 * times in the month before the original preview was written, and a
 * screenshot would have been stale within a week.
 *
 * The layout modules are small (no pdf-lib) and load only when the preview
 * scrolls near view — it sits on the homepage.
 */

type PrintLayout = typeof import('../lib/print/layout');
type PrintCanvas = typeof import('../lib/print/canvas');

const INSERT_ASPECT = 4.5 / 2.2;

type WristbandPreviewProps = {
  /** Plays to render. Falls back to the sample set when empty, so the
   *  component is always showing something real. */
  plays?: PreviewPlay[];
  preferences?: UserPreferences | null;
  /** Rendered width. The insert is scaled to fit this. */
  width?: number;
  className?: string;
};

export function WristbandPreview({
  plays,
  preferences = null,
  width = 560,
  className = '',
}: WristbandPreviewProps) {
  const [textOnly, setTextOnly] = useState(false);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [mods, setMods] = useState<{ layout: PrintLayout; canvas: PrintCanvas } | null>(null);
  // `width` is a maximum, not a fixed size: at phone width an unclamped
  // preview pushes the page sideways. Track the space actually available.
  const [availableWidth, setAvailableWidth] = useState<number | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const measureHost = () => setAvailableWidth(host.clientWidth || null);
    measureHost();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measureHost);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  // Load the layout code once the preview is near the viewport.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || mods) return;
    let cancelled = false;
    const load = () => {
      Promise.all([import('../lib/print/layout'), import('../lib/print/canvas')]).then(([layout, canvas]) => {
        if (!cancelled) setMods({ layout, canvas });
      });
    };
    if (typeof IntersectionObserver === 'undefined') {
      load();
      return () => { cancelled = true; };
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        load();
      }
    }, { rootMargin: '600px' });
    io.observe(host);
    return () => {
      cancelled = true;
      io.disconnect();
    };
  }, [mods]);

  // Only fall back to samples when the caller has nothing — a coach seeing
  // their own play names on a wristband is the whole point of showing this
  // inside the app.
  const previewPlays = useMemo<PreviewPlay[]>(
    () => (plays && plays.length > 0 ? plays : demoWristbandPlays()),
    [plays],
  );
  const usingSamples = !plays || plays.length === 0;

  const plan = useMemo(() => {
    if (!mods) return null;
    return mods.layout.planWristbandPages(
      previewPlays.map((p) => ({ name: p.name, image: p.image || null })),
      {
        title: preferences?.team_name ? `${preferences.team_name} Playbook` : 'Football Playbook',
        textOnly,
        paper: preferences?.paper_size ?? 'letter',
      },
    );
  }, [mods, previewPlays, textOnly, preferences]);

  const renderWidth = Math.min(width, availableWidth ?? width);
  const renderHeight = renderWidth / INSERT_ASPECT;

  // Crop to the first insert — the 4.5in x 2.2in piece a coach actually cuts
  // out and slides into the wristband. Showing the whole sheet buried that in
  // page header, footer and empty grid columns.
  const insert = plan?.insertBoxes[0]?.[0] ?? null;
  const page = plan?.pages[0] ?? null;
  const insertOps = useMemo(() => {
    if (!page || !insert) return [];
    return page.ops.filter((op) => {
      const x = 'x' in op ? op.x : 'cx' in op ? op.cx : op.x1;
      const y = 'y' in op ? op.y : 'cy' in op ? op.cy : op.y1;
      return x >= insert.x - 1 && x <= insert.x + insert.w + 1 && y >= insert.y - 1 && y <= insert.y + insert.h + 1;
    });
  }, [page, insert]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !mods || !page || !insert) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(renderWidth * dpr);
    canvas.height = Math.round(renderHeight * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const s = (renderWidth / insert.w) * dpr;
    ctx.setTransform(s, 0, 0, s, -insert.x * s, -insert.y * s);
    void mods.canvas.drawPageToCanvas(ctx, page, 1);
  }, [mods, page, insert, renderWidth, renderHeight]);

  const toggle = (value: boolean, label: string) => (
    <button
      type="button"
      onClick={() => setTextOnly(value)}
      aria-pressed={textOnly === value}
      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors tap-target ${
        textOnly === value
          ? 'bg-primary/20 text-primary'
          : 'text-chalk/60 hover:text-chalk hover:bg-white/10'
      }`}
    >
      {label}
    </button>
  );

  const texts = insertOps.filter((op) => op.kind === 'text').map((op) => (op as { text: string }).text);

  return (
    <div ref={hostRef} className={className}>
      <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
        <div className="flex items-center gap-1" role="group" aria-label="Wristband layout">
          {toggle(false, 'With diagrams')}
          {toggle(true, 'Text only')}
        </div>
        <p className="text-xs text-chalk/50">
          {usingSamples ? 'Sample plays' : 'Your plays'} · one insert, actual output
        </p>
      </div>

      <div
        className="relative overflow-hidden rounded-lg border border-chalk/15 bg-white"
        style={{ width: renderWidth, height: renderHeight, maxWidth: '100%' }}
      >
        <canvas
          ref={canvasRef}
          data-testid="wristband-preview"
          // What's drawn, for tests and assistive tech — the canvas itself
          // has no DOM to inspect.
          data-layout={textOnly ? 'text' : 'diagrams'}
          data-ready={plan ? 'true' : 'false'}
          data-image-count={insertOps.filter((op) => op.kind === 'image').length}
          data-texts={JSON.stringify(texts)}
          role="img"
          aria-label={`Preview of one printed wristband insert${texts[0] ? ` (${texts[0]})` : ''}`}
          style={{ width: renderWidth, height: renderHeight, display: 'block' }}
        />
      </div>

      <p className="mt-3 text-xs text-chalk/60">
        This is one insert at 4.5&quot; &times; 2.2&quot; — {textOnly ? 'a fill-in call sheet' : 'your play diagrams'},
        cut out and slid straight into the wristband. Each printed page holds several.
      </p>
    </div>
  );
}
