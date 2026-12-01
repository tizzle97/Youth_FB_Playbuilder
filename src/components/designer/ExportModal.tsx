import React, { useState } from 'react';
import { X, FileText, Download, BookOpen, Grid3X3, Lock, Watch } from 'lucide-react';

// Import LocalPlayMetadata from the PlayDesigner component
import type { PlayMetadata } from '../../types/play';
import { useEntitlement } from '../../lib/entitlements';
import { UpgradePrompt } from '../UpgradePrompt';
import type { UserPreferences, PageOrientation } from '../../lib/userPreferences';
import { UNTITLED_PLAY, formatPlayType } from '../../lib/exportStyles';
import type { PrintPage } from '../../lib/print/layout';

type PrintModule = typeof import('../../lib/print');
import { WRISTBAND_PRODUCT_NAME, WRISTBAND_WINDOW_SIZE, wristbandProductLink, SHOW_AFFILIATE_DISCLOSURE } from '../../lib/wristbandProducts';
import { WristbandPreview } from '../WristbandPreview';
import type { PreviewPlay } from '../../lib/wristbandDemo';
import { useEscapeKey } from '../../hooks/useEscapeKey';

const PRO_ONLY_FORMATS = new Set(['detailed-playbook', 'grid-playbook', 'wristband-playbook']);

interface PlayData {
  metadata: PlayMetadata;
  canvasDataURL: string;
}

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  canvasRef?: React.RefObject<any>;
  playMetadata?: PlayMetadata;
  onUpdateMetadata?: (metadata: PlayMetadata) => void;
  userHasAccount?: boolean;
  allPlays?: PlayData[];
  onGetAllPlays?: () => PlayData[];
  /** Team identity + export defaults (B-14/B-15); null when signed out. */
  preferences?: UserPreferences | null;
}

export function ExportModal({
  isOpen,
  onClose,
  canvasRef,
  playMetadata = {
    playName: 'Untitled Play',
    gameType: '11v11',
    playType: 'pass',
    formation: '',
    difficulty: 'beginner',
    tags: [],
    description: ''
  } as PlayMetadata,
  onUpdateMetadata,
  allPlays = [],
  onGetAllPlays,
  preferences = null
}: ExportModalProps) {
  const [showMetadataEditor, setShowMetadataEditor] = useState(false);
  const [selectedFormat, setSelectedFormat] = useState<'single-play' | 'detailed-playbook' | 'grid-playbook' | 'wristband-playbook'>('single-play');
  // Wristband-only option: a dense #+name table instead of image cells —
  // see planWristbandPages' textOnly branch in lib/print/layout.ts.
  const [wristbandTextOnly, setWristbandTextOnly] = useState(false);
  // Portrait/landscape choice per print job (not a persisted preference —
  // a wide formation play and a dense playbook grid may want different
  // orientations). Ignored by wristband-playbook, which is always landscape.
  const [orientation, setOrientation] = useState<PageOrientation>('portrait');
  const [metadata, setMetadata] = useState<PlayMetadata>(playMetadata);
  const [showUpgradePrompt, setShowUpgradePrompt] = useState(false);
  // Free users clicking the locked Wristband option get a live preview of the
  // sheet instead of a bare paywall — they can't evaluate the upgrade without
  // seeing what it produces.
  const [showWristbandPreview, setShowWristbandPreview] = useState(false);
  const { isPro, loading: entitlementLoading } = useEntitlement();
  const [exporting, setExporting] = useState(false);

  // Escape mirrors the header's X button in each view: back out of the
  // metadata editor rather than closing the whole modal when it's open.
  useEscapeKey(
    isOpen,
    showMetadataEditor
      ? () => setShowMetadataEditor(false)
      : showWristbandPreview
        ? () => setShowWristbandPreview(false)
        : onClose,
  );

  if (!isOpen) return null;

  const updateMetadata = (field: keyof PlayMetadata, value: any) => {
    const updated = { ...metadata, [field]: value };
    setMetadata(updated);
    onUpdateMetadata?.(updated);
  };

  const getCurrentCanvasData = (): string => {
    // Fixed-resolution render so prints are identical on every device
    const fixed = canvasRef?.current?.exportImage?.();
    if (fixed) return fixed;
    const canvas = document.getElementById('play-canvas') as HTMLCanvasElement;
    if (canvas) {
      return canvas.toDataURL('image/png', 1.0);
    }
    return '';
  };

  // ── PDF pages (layout lives in lib/print, loaded only when exporting) ──
  const paper = preferences?.paper_size ?? 'letter';
  const playbookTitle = preferences?.team_name ? `${preferences.team_name} Playbook` : 'Football Playbook';
  const detail = (label: string, value: string | undefined | null) => (value ? `${label}: ${value}` : '');

  const buildPages = (P: PrintModule, plays: PlayData[]): PrintPage[] => {
    if (selectedFormat === 'single-play') {
      const play = plays[0];
      return [P.planPlayPage({
        name: play.metadata.playName || UNTITLED_PLAY,
        details: [
          detail('Formation', play.metadata.formation),
          detail('Type', formatPlayType(play.metadata.playType)),
          detail('Situation', play.metadata.situation),
          detail('Difficulty', formatPlayType(play.metadata.difficulty)),
          preferences?.team_name ?? '',
        ],
        image: play.canvasDataURL,
        notes: play.metadata.description,
        extras: [
          { label: 'Personnel', value: play.metadata.personnel },
          { label: 'Expected Yardage', value: play.metadata.yardage },
          { label: 'Tags', value: play.metadata.tags?.length ? play.metadata.tags.join(', ') : null },
        ],
        footer: isPro ? null : 'Made with playbuilderpro.com',
      }, paper, orientation)];
    }
    if (selectedFormat === 'detailed-playbook') {
      return plays.map((play, i) => P.planPlayPage({
        name: play.metadata.playName || UNTITLED_PLAY,
        details: [detail('Formation', play.metadata.formation), detail('Type', formatPlayType(play.metadata.playType)), preferences?.team_name ?? ''],
        image: play.canvasDataURL,
        notes: play.metadata.description,
        extras: [
          { label: 'Situation', value: play.metadata.situation },
          { label: 'Personnel', value: play.metadata.personnel },
        ],
        footer: `${playbookTitle}  \u00b7  Page ${i + 1} of ${plays.length}`,
      }, paper, orientation));
    }
    if (selectedFormat === 'wristband-playbook') {
      return P.planWristbandPages(
        plays.map((play) => ({ name: play.metadata.playName, image: play.canvasDataURL })),
        { title: playbookTitle, textOnly: wristbandTextOnly, paper },
      ).pages;
    }
    return P.planGridPages(
      plays.map((play) => ({ name: play.metadata.playName, formation: play.metadata.formation, image: play.canvasDataURL })),
      { title: playbookTitle, paper, orientation },
    );
  };

  /** The plays the wristband export would actually print, shaped for the
   *  preview. Mirrors handlePrintExport's resolution order so what a coach sees
   *  here is what they'd get. */
  const resolvePreviewPlays = (): PreviewPlay[] => {
    let plays: PlayData[] = [];
    if (onGetAllPlays) plays = onGetAllPlays();
    else if (allPlays.length > 0) plays = allPlays;
    else {
      const canvasDataURL = getCurrentCanvasData();
      if (canvasDataURL && canvasDataURL.length > 100) plays = [{ metadata, canvasDataURL }];
    }
    const rows = plays
      .filter((p) => p.metadata?.playName)
      .map((p) => ({ name: p.metadata.playName, image: p.canvasDataURL }));
    // A coach with one or two plays would see a nearly blank sheet, which
    // undersells the format. Below half an insert, show the sample set
    // instead — WristbandPreview relabels itself "Sample plays", so this
    // never passes someone else's plays off as theirs.
    return rows.length >= 4 ? rows : [];
  };

  const handleFormatClick = (formatId: string) => {
    if (PRO_ONLY_FORMATS.has(formatId) && !entitlementLoading && !isPro) {
      // Show, don't tell: the wristband sheet is the hardest format to picture
      // sight-unseen, so it gets a preview rather than the generic prompt.
      if (formatId === 'wristband-playbook') setShowWristbandPreview(true);
      else setShowUpgradePrompt(true);
      return;
    }
    setSelectedFormat(formatId as 'single-play' | 'detailed-playbook' | 'grid-playbook' | 'wristband-playbook');
    setShowMetadataEditor(true);
  };

  const handlePrintExport = async () => {
    try {
      let plays: PlayData[] = [];
      if (selectedFormat === 'single-play') {
        const canvasDataURL = getCurrentCanvasData();
        if (!canvasDataURL || canvasDataURL.length < 100) {
          alert('Canvas appears to be empty. Please draw a play first.');
          return;
        }
        plays = [{ metadata, canvasDataURL }];
      } else {
        if (onGetAllPlays) {
          plays = onGetAllPlays();
        } else if (allPlays.length > 0) {
          plays = allPlays;
        } else {
          const canvasDataURL = getCurrentCanvasData();
          if (canvasDataURL && canvasDataURL.length > 100) {
            plays = [{ metadata, canvasDataURL }];
          }
        }
        if (plays.length === 0) {
          alert('No plays found in your playbook. Please create some plays first.');
          return;
        }
      }

      setExporting(true);
      // A real PDF, laid out page by page in lib/print — not HTML handed to
      // window.print(), which let iPhone Safari split plays across pages.
      const P = await import('../../lib/print');
      const pages = buildPages(P, plays);
      const name = selectedFormat === 'single-play' ? metadata.playName || UNTITLED_PLAY : playbookTitle;
      const suffix = { 'single-play': '', 'detailed-playbook': 'detailed', 'grid-playbook': 'grid', 'wristband-playbook': wristbandTextOnly ? 'wristband-text' : 'wristband' }[selectedFormat];
      await P.savePdf(pages, name, P.pdfFilename(name, suffix));
    } catch (error) {
      console.error('PDF export error:', error);
      alert('There was an error creating the PDF. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  // Export formats — each downloads a PDF laid out in lib/print.
  const printFormatOptions = [
    {
      id: 'single-play',
      name: 'Single Play Sheet',
      description: 'One page: the play as large as the page allows, notes beneath',
      icon: FileText
    },
    {
      id: 'detailed-playbook',
      name: 'Detailed Playbook',
      description: 'All plays with diagrams and notes, one per page',
      icon: BookOpen
    },
    {
      id: 'grid-playbook',
      name: 'Playbook Grid',
      description: '6 plays per page, big diagrams with a one-line caption',
      icon: Grid3X3
    },
    {
      id: 'wristband-playbook',
      name: 'Wristband Sheet',
      description: 'Sized for a 4.5"x2.2" QB wristband insert, cut and slide in',
      icon: Watch
    }
  ];

  if (showMetadataEditor) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="fixed inset-0 transition-opacity bg-black bg-opacity-75" onClick={onClose} />
        <div className="relative flex flex-col w-full max-w-3xl max-h-[90vh] overflow-hidden text-left bg-board-light rounded-lg shadow-xl">
          <div className="flex items-center justify-between px-6 py-4 border-b border-chalk/10 flex-shrink-0">
            <h3 className="text-xl font-bold text-chalk">
              {selectedFormat === 'single-play' && 'Single Play Sheet'}
              {selectedFormat === 'detailed-playbook' && 'Detailed Playbook'}
              {selectedFormat === 'grid-playbook' && 'Playbook Grid'}
              {selectedFormat === 'wristband-playbook' && 'Wristband Sheet'}
            </h3>
            <button
              onClick={() => setShowMetadataEditor(false)}
              className="text-chalk/70 hover:text-chalk transition-colors"
            >
              <X className="w-6 h-6" />
            </button>
          </div>

          <div className="overflow-y-auto flex-1 p-6 space-y-6">
              {/* Single Play Metadata */}
              {selectedFormat === 'single-play' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-chalk mb-2">
                      Play Name *
                    </label>
                    <input
                      type="text"
                      value={metadata.playName || ''}
                      onChange={(e) => updateMetadata('playName', e.target.value)}
                      placeholder="Enter play name..."
                      className="w-full px-3 py-2 bg-board border border-chalk/20 rounded-md text-chalk placeholder-chalk/50 focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-chalk mb-2">
                        Formation
                      </label>
                      <input
                        type="text"
                        value={metadata.formation || ''}
                        onChange={(e) => updateMetadata('formation', e.target.value)}
                        placeholder="e.g., I-Formation"
                        className="w-full px-3 py-2 bg-board border border-chalk/20 rounded-md text-chalk placeholder-chalk/50 focus:outline-none focus:ring-2 focus:ring-primary"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-chalk mb-2">
                        Play Type
                      </label>
                      <select
                        value={metadata.playType || ''}
                        onChange={(e) => updateMetadata('playType', e.target.value)}
                        className="w-full px-3 py-2 bg-board border border-chalk/20 rounded-md text-chalk focus:outline-none focus:ring-2 focus:ring-primary"
                      >
                        <option value="">Select type...</option>
                        <option value="Run">Run</option>
                        <option value="Pass">Pass</option>
                        <option value="Special">Special Teams</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-chalk mb-2">
                      Notes & Execution
                    </label>
                    <textarea
                      value={metadata.description || ''}
                      onChange={(e) => updateMetadata('description', e.target.value)}
                      placeholder="Describe the play execution, reads, coaching points..."
                      rows={4}
                      className="w-full px-3 py-2 bg-board border border-chalk/20 rounded-md text-chalk placeholder-chalk/50 focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>
                </div>
              )}

              {/* Playbook format info */}
              {(selectedFormat === 'detailed-playbook' || selectedFormat === 'grid-playbook' || selectedFormat === 'wristband-playbook') && (
                <div className="bg-primary/10 border border-primary/20 rounded-lg p-4">
                  <div className="flex items-center">
                    <BookOpen className="h-5 w-5 text-primary mr-2" />
                    <div>
                      <p className="text-sm font-medium text-chalk">
                        {selectedFormat === 'detailed-playbook' && 'Detailed Playbook'}
                        {selectedFormat === 'grid-playbook' && 'Grid Playbook'}
                        {selectedFormat === 'wristband-playbook' && 'Wristband Sheet'}
                      </p>
                      <p className="text-xs text-chalk/70 mt-1">
                        {selectedFormat === 'detailed-playbook' && 'A PDF with every play in your playbook, one per page, with its notes'}
                        {selectedFormat === 'grid-playbook' && 'A PDF with 6 plays per page, each with a one-line caption'}
                        {selectedFormat === 'wristband-playbook' && 'A PDF of inserts sized 4.5" x 2.2" to cut and slide into a QB wristband'}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Wristband is always landscape (see exportStyles.ts) — this
                  choice only applies to the three page-based formats. */}
              {selectedFormat !== 'wristband-playbook' && (
                <div>
                  <label className="block text-sm font-medium text-chalk mb-2">
                    Orientation
                  </label>
                  <div className="flex gap-2">
                    {(['portrait', 'landscape'] as const).map((value) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setOrientation(value)}
                        aria-pressed={orientation === value}
                        className={`flex-1 px-3 py-2 rounded-md border text-sm font-medium capitalize transition-colors ${
                          orientation === value
                            ? 'bg-primary/20 border-primary text-primary'
                            : 'bg-board border-chalk/20 text-chalk hover:bg-board-light'
                        }`}
                      >
                        {value}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selectedFormat === 'wristband-playbook' && (
                <label className="flex items-center gap-2 mb-3 text-sm text-chalk cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wristbandTextOnly}
                    onChange={(e) => setWristbandTextOnly(e.target.checked)}
                    className="rounded border-chalk/30"
                  />
                  Text only (no play diagrams) — fits more plays per insert
                </label>
              )}

              {selectedFormat === 'wristband-playbook' && (
                <div className="bg-board border border-chalk/10 rounded-lg p-3 text-xs text-chalk/60">
                  <p>
                    Compatible with{' '}
                    <a
                      href={wristbandProductLink()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary underline hover:text-primary/80"
                    >
                      {WRISTBAND_PRODUCT_NAME}
                    </a>{' '}
                    and any wristband with a {WRISTBAND_WINDOW_SIZE} play window.
                  </p>
                  {SHOW_AFFILIATE_DISCLOSURE && (
                    <p className="mt-1 text-chalk/40">
                      As an Amazon Associate we earn from qualifying purchases.
                    </p>
                  )}
                </div>
              )}
          </div>

          {/* Print Actions */}
          <div className="flex-shrink-0 px-6 py-4 border-t border-chalk/10 flex justify-end space-x-3">
            <button
              onClick={() => setShowMetadataEditor(false)}
              className="px-4 py-2 text-sm font-medium text-chalk bg-board border border-chalk/20 rounded-md hover:bg-board-light"
            >
              Back
            </button>

            <button
              onClick={handlePrintExport}
              disabled={exporting || (selectedFormat === 'single-play' && !metadata.playName?.trim())}
              className="px-4 py-2 text-sm font-medium bg-primary text-white rounded-md hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed flex items-center"
            >
              <Download className="h-4 w-4 mr-2" />
              {exporting ? 'Creating PDF\u2026' : 'Download PDF'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (showWristbandPreview) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="fixed inset-0 transition-opacity bg-black bg-opacity-75" onClick={onClose} />
        <div className="relative flex flex-col w-full max-w-2xl max-h-[90vh] overflow-hidden text-left bg-board-light rounded-lg shadow-xl">
          <div className="flex items-center justify-between px-6 py-4 border-b border-chalk/10 flex-shrink-0">
            <h3 className="text-xl font-bold text-chalk flex items-center gap-2">
              Wristband Sheet
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-full">
                <Lock className="h-3 w-3" /> Pro
              </span>
            </h3>
            <button
              onClick={() => setShowWristbandPreview(false)}
              className="text-chalk/70 hover:text-chalk transition-colors"
              aria-label="Back to export formats"
            >
              <X className="w-6 h-6" />
            </button>
          </div>

          <div className="overflow-y-auto flex-1 p-6">
            <WristbandPreview
              plays={resolvePreviewPlays()}
              preferences={preferences}
              width={560}
              className="w-full"
            />
          </div>

          <div className="flex justify-between gap-3 px-6 py-4 border-t border-chalk/10 flex-shrink-0">
            <button
              onClick={() => setShowWristbandPreview(false)}
              className="px-4 py-2 text-sm font-medium text-chalk bg-board border border-chalk/20 rounded-md hover:bg-board-light"
            >
              Back
            </button>
            <button
              // Keep the preview panel mounted underneath — closing it here
              // would unmount the wristband-specific UpgradePrompt below with
              // it, and the generic "Playbook PDF export" one would show.
              onClick={() => setShowUpgradePrompt(true)}
              className="px-4 py-2 text-sm font-medium text-white bg-primary rounded-md hover:bg-primary-dark"
            >
              Upgrade to Pro
            </button>
          </div>
        </div>
        <UpgradePrompt
          isOpen={showUpgradePrompt}
          onClose={() => setShowUpgradePrompt(false)}
          feature="Wristband export"
          description="Printable wristband inserts are part of Playbuilder Pro ($39/yr), along with full playbook PDFs."
        />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 transition-opacity bg-black bg-opacity-75" onClick={onClose} />
      <div className="relative flex flex-col w-full max-w-md max-h-[90vh] overflow-hidden text-left bg-board-light rounded-lg shadow-xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-chalk/10 flex-shrink-0">
          <h3 className="text-xl font-bold text-chalk">Export Play</h3>
          <button
            onClick={onClose}
            className="text-chalk/70 hover:text-chalk transition-colors"
          >
            <X className="w-6 h-6" />
          </button>
        </div>
        <div className="overflow-y-auto flex-1 p-6">
          <p className="text-chalk/70 mb-4">
            Choose a print format:
          </p>
          <div className="space-y-3">
            {printFormatOptions.map((option) => {
              const locked = PRO_ONLY_FORMATS.has(option.id) && !entitlementLoading && !isPro;
              return (
                <button
                  key={option.id}
                  onClick={() => handleFormatClick(option.id)}
                  className="w-full flex items-center p-4 bg-board hover:bg-board-light border border-chalk/10 rounded-lg transition-colors"
                >
                  <div className="flex-shrink-0 flex items-center justify-center h-10 w-10 rounded-md bg-primary/10 text-primary">
                    <option.icon className="h-6 w-6" />
                  </div>
                  <div className="ml-4 text-left">
                    <h4 className="text-lg font-medium text-chalk flex items-center gap-2">
                      {option.name}
                      {locked && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-full">
                          <Lock className="h-3 w-3" /> Pro
                        </span>
                      )}
                    </h4>
                    <p className="text-sm text-chalk/70">{option.description}</p>
                  </div>
                </button>
              );
            })}
          </div>
          <div className="mt-6 flex justify-end">
            <button
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-chalk bg-board border border-chalk/20 rounded-md hover:bg-board-light"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
      <UpgradePrompt
        isOpen={showUpgradePrompt}
        onClose={() => setShowUpgradePrompt(false)}
        feature="Playbook PDF export"
        description="Detailed and grid playbook layouts are part of Playbuilder Pro ($39/yr). Single-play export stays free."
      />
    </div>
  );
}
