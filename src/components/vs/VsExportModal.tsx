import React from 'react';
import { X, Download, FileText, Layers } from 'lucide-react';
import { renderOverlayScene, EXPORT_WIDTH, EXPORT_HEIGHT, type SceneLayer } from '../../lib/renderPlayScene';

// ---------------------------------------------
// Export options for the read-only "vs. defense" view (B-36 follow-up #1):
// a PNG or printable PDF of whatever matchup is currently on screen, plus a
// multi-page PDF of the offense against every defense in the coach's deck.
// Reuses renderOverlayScene() (already offscreen-context-agnostic) at the
// same EXPORT_WIDTH/EXPORT_HEIGHT fixed resolution as the designer's own
// exportImage(), so output matches the print quality of every other export
// surface in the app.
// ---------------------------------------------

type ExportDeckEntry = { id: string; name: string; scene: SceneLayer };

interface VsExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  offenseName: string;
  offenseScene: SceneLayer;
  /** The defense currently on screen, honoring the same show/hide toggle as
   *  the live view — null when hidden or the deck is empty. */
  currentDefense: ExportDeckEntry | null;
  currentDefenseVisible: boolean;
  /** Full deck, for the "whole deck" sheet — independent of the show/hide
   *  toggle, since the point of that sheet is to cover every look. */
  deck: ExportDeckEntry[];
}

function sceneToDataURL(offense: SceneLayer, defense: SceneLayer | null): string {
  const canvas = document.createElement('canvas');
  canvas.width = EXPORT_WIDTH;
  canvas.height = EXPORT_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  renderOverlayScene(ctx, EXPORT_WIDTH, EXPORT_HEIGHT, offense, defense);
  return canvas.toDataURL('image/png');
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'play';
}

function downloadDataURL(dataURL: string, filename: string) {
  const a = document.createElement('a');
  a.href = dataURL;
  a.download = filename;
  a.click();
}

/** Print sheets are real PDFs laid out in lib/print (loaded only when
 *  exporting) — one matchup per page, never split across pages. */
async function saveMatchupPdf(matchups: Array<{ image: string; defenseName: string | null }>, offenseName: string, title: string, suffix: string) {
  const P = await import('../../lib/print');
  const pages = matchups.map((m, i) => P.planPlayPage({
    name: offenseName,
    details: [m.defenseName ? `vs. ${m.defenseName}` : ''],
    image: m.image || null,
    footer: matchups.length > 1 ? `Page ${i + 1} of ${matchups.length}` : null,
  }, 'letter', 'portrait'));
  await P.savePdf(pages, title, P.pdfFilename(offenseName, suffix));
}

export function VsExportModal({
  isOpen,
  onClose,
  offenseName,
  offenseScene,
  currentDefense,
  currentDefenseVisible,
  deck,
}: VsExportModalProps) {
  if (!isOpen) return null;

  const activeDefenseScene = currentDefenseVisible ? currentDefense?.scene ?? null : null;
  const activeDefenseName = currentDefenseVisible ? currentDefense?.name ?? null : null;

  const handleDownloadPNG = () => {
    const dataURL = sceneToDataURL(offenseScene, activeDefenseScene);
    if (!dataURL) return;
    const suffix = activeDefenseName ? `-vs-${slugify(activeDefenseName)}` : '';
    downloadDataURL(dataURL, `${slugify(offenseName)}${suffix}.png`);
  };

  const handlePrintMatchup = async () => {
    const dataURL = sceneToDataURL(offenseScene, activeDefenseScene);
    if (!dataURL) return;
    try {
      await saveMatchupPdf([{ image: dataURL, defenseName: activeDefenseName }], offenseName, offenseName, activeDefenseName ? `vs-${slugify(activeDefenseName)}` : '');
    } catch (error) {
      console.error('Matchup PDF error:', error);
      alert('There was an error creating the PDF. Please try again.');
    }
  };

  const handlePrintDeck = async () => {
    try {
      await saveMatchupPdf(
        deck.map((d) => ({ image: sceneToDataURL(offenseScene, d.scene), defenseName: d.name })),
        offenseName, `${offenseName} \u2014 Full Deck`, 'deck',
      );
    } catch (error) {
      console.error('Deck PDF error:', error);
      alert('There was an error creating the PDF. Please try again.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div className="flex items-center justify-center min-h-screen px-4 text-center">
        <div className="fixed inset-0 bg-black bg-opacity-75" onClick={onClose} />
        <div className="inline-block w-full max-w-sm overflow-hidden text-left align-middle transition-all transform bg-board-light rounded-lg shadow-xl">
          <div className="flex items-center justify-between px-6 py-4 border-b border-chalk/10">
            <h3 className="text-xl font-bold text-chalk">Export Matchup</h3>
            <button
              onClick={onClose}
              aria-label="Close"
              className="tap-target flex items-center justify-center text-chalk/70 hover:text-chalk transition-colors"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
          <div className="p-6 space-y-5">
            <div>
              <p className="text-xs font-semibold text-chalk/50 uppercase tracking-wide mb-2">This matchup</p>
              <div className="space-y-2">
                <button
                  onClick={handleDownloadPNG}
                  className="w-full flex items-center gap-3 px-4 py-3 bg-board hover:bg-board-light border border-chalk/10 rounded-lg text-chalk transition-colors"
                >
                  <Download className="h-5 w-5 text-primary shrink-0" />
                  <span className="text-sm font-medium">Download PNG</span>
                </button>
                <button
                  onClick={handlePrintMatchup}
                  className="w-full flex items-center gap-3 px-4 py-3 bg-board hover:bg-board-light border border-chalk/10 rounded-lg text-chalk transition-colors"
                >
                  <FileText className="h-5 w-5 text-primary shrink-0" />
                  <span className="text-sm font-medium">Download PDF</span>
                </button>
              </div>
            </div>
            {deck.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-chalk/50 uppercase tracking-wide mb-2">
                  Whole deck ({deck.length} defense{deck.length === 1 ? '' : 's'})
                </p>
                <button
                  onClick={handlePrintDeck}
                  className="w-full flex items-center gap-3 px-4 py-3 bg-board hover:bg-board-light border border-chalk/10 rounded-lg text-chalk transition-colors"
                >
                  <Layers className="h-5 w-5 text-primary shrink-0" />
                  <span className="text-sm font-medium">Download full deck vs. this play (PDF)</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
