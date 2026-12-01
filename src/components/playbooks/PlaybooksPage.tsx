// PlaybooksPage.tsx - Enhanced with PDF Export Feature

import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, rectSortingStrategy, useSortable, arrayMove } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  BookOpen,
  Plus,
  Play,
  Edit3,
  Trash2,
  Search,
  Grid,
  List,
  Clock,
  Download,
  ChevronDown,
  FileText,
  LayoutGrid,
  Lock,
  Watch,
  GripVertical,
  Shield
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { getSafeErrorMessage } from '../../lib/errors';
import { FREE_LIMITS, isNearFreeLimit, rowIsPro } from '../../lib/entitlements';
import { UpgradePrompt } from '../UpgradePrompt';
import { UsageWarningBanner } from '../UsageWarningBanner';
import { PlayCard } from '../plays/PlayCard';
import { getUserPreferences, type UserPreferences, type PageOrientation } from '../../lib/userPreferences';
import { UNTITLED_PLAY, formatPlayType } from '../../lib/exportStyles';
import { usePageMeta } from '../../lib/seo';
import { PlaybookPackLibrary } from './PlaybookPackLibrary';
import { WRISTBAND_PRODUCT_NAME, WRISTBAND_WINDOW_SIZE, wristbandProductLink, SHOW_AFFILIATE_DISCLOSURE } from '../../lib/wristbandProducts';

interface Playbook {
  id: string;
  name: string;
  description: string;
  created_at: string;
  user_id: string;
  play_count: number;
}

interface PlayInPlaybook {
  id: string;
  name: string;
  description: string;
  thumbnail: string;
  /** The play's drawing (JSON), so PDF exports can redraw it at print
   *  resolution — the 660×510 thumbnail blurs at full-page size. */
  canvasData: string;
  created_at: string;
  type: 'offense' | 'defense' | 'special_teams';
  metadata: any;
  order_position: number;
}

export function PlaybooksPage() {
  usePageMeta({ title: 'My Playbooks', description: 'Organize plays into playbooks and export game-day PDFs.', path: '/playbooks' });
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // ?tab=packs shows the public starter playbook packs (B-33); default is your
  // own playbooks. Mirrors PlaysPage.tsx's ?tab=community pattern.
  const tab: 'mine' | 'packs' = searchParams.get('tab') === 'packs' ? 'packs' : 'mine';
  const [user, setUser] = useState<import('@supabase/supabase-js').User | null>(null);
  // Distinct from `loading` (which tracks the playbooks fetch below): this
  // tracks whether the auth.getUser() call itself has resolved yet, so the
  // "Sign In Required" guard doesn't fire for a signed-in user during the
  // brief window before we know who they are. `user === null` is ambiguous
  // between "not checked yet" and "checked, signed out" — this disambiguates.
  const [authChecked, setAuthChecked] = useState(false);
  const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
  const [selectedPlaybook, setSelectedPlaybook] = useState<Playbook | null>(null);
  const [playsInPlaybook, setPlaysInPlaybook] = useState<PlayInPlaybook[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  // Layout for the plays-inside-a-playbook panel specifically — separate
  // from the unrelated `viewMode` toggle above, which only affects the
  // left playbooks-list panel.
  const [playsLayout, setPlaysLayout] = useState<'grid' | 'list'>('grid');
  const dndSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  // Grid cards: a mouse drags the whole card, a finger only the card's grip —
  // see CardPointerSensor. Same 4px threshold, so a click is still a click.
  const gridDndSensors = useSensors(useSensor(CardPointerSensor, { activationConstraint: { distance: 4 } }));
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  // Portrait/landscape choice for the export menu below — not persisted,
  // picked per print job like the format itself. Ignored by the wristband
  // rows, which are always landscape (see exportStyles.ts).
  const [exportOrientation, setExportOrientation] = useState<PageOrientation>('portrait');
  const [showUpgradePrompt, setShowUpgradePrompt] = useState(false);
  const [isPro, setIsPro] = useState(false);
  const [entitlementLoading, setEntitlementLoading] = useState(true);
  const [newPlaybookName, setNewPlaybookName] = useState('');
  const [newPlaybookDescription, setNewPlaybookDescription] = useState('');
  const [createPlaybookError, setCreatePlaybookError] = useState<string | null>(null);

  // Single getUser() call on mount (B-23) — this used to be getSession() +
  // an onAuthStateChange subscription, plus a separate useEntitlement()
  // call below (its own getUser() + onAuthStateChange). Those concurrent
  // gotrue-js auth calls could deadlock gotrue's internal session lock —
  // the same class of bug as the B-4 note in BACKLOG.md, reproduced
  // consistently under React 18 StrictMode's dev-mode double-invoke. Now
  // matches PlaysPage.tsx's single-getUser()-call pattern.
  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setUser(user);
      setAuthChecked(true);
    });
  }, []);

  // Pro status for the free-tier usage nudge (B-22) and export gating,
  // queried directly off `subscriptions` instead of via useEntitlement() —
  // see the mount effect's comment above.
  useEffect(() => {
    if (!user) { setIsPro(false); setEntitlementLoading(false); return; }
    let cancelled = false;
    supabase
      .from('subscriptions')
      .select('plan, current_period_end')
      .eq('user_id', user.id)
      .maybeSingle()
      .then(({ data }) => { if (!cancelled) { setIsPro(rowIsPro(data)); setEntitlementLoading(false); } });
    return () => { cancelled = true; };
  }, [user]);

  // Team identity / export defaults (B-14/B-15), stamped onto playbook PDFs
  const [prefs, setPrefs] = useState<UserPreferences | null>(null);
  useEffect(() => {
    if (!user) { setPrefs(null); return; }
    let cancelled = false;
    getUserPreferences(user.id).then((p) => { if (!cancelled) setPrefs(p); });
    return () => { cancelled = true; };
  }, [user]);

  useEffect(() => {
    if (user) {
      loadPlaybooks();
    }
  }, [user]);

  const loadPlaybooks = async () => {
    try {
      setLoading(true);

      const { data: playbooks, error } = await supabase
        .from('playbooks')
        .select(`
          *,
          playbook_plays(count)
        `)
        .eq('user_id', user!.id)
        .order('created_at', { ascending: false });

      if (error) throw error;

      // playbook_plays(count) is PostgREST's aggregate-embed syntax: it always
      // returns a ONE-element array wrapping the aggregate object — e.g.
      // [{ count: 7 }] — never one element per play. `.length` was therefore
      // always 1 for any playbook with at least one play, regardless of how
      // many it actually had. See PlaybookPackLibrary.tsx for the same
      // pattern read correctly.
      const playbooksWithCount = playbooks.map(playbook => ({
        ...playbook,
        play_count: playbook.playbook_plays?.[0]?.count ?? 0
      }));

      setPlaybooks(playbooksWithCount);
    } catch (error) {
      console.error('Error loading playbooks:', error);
    } finally {
      setLoading(false);
    }
  };

  const loadPlaysInPlaybook = async (playbookId: string) => {
    try {
      const { data: plays, error } = await supabase
        .from('playbook_plays')
        .select(`
          order_position,
          plays!inner(*)
        `)
        .eq('playbook_id', playbookId)
        .order('order_position', { ascending: true });

      if (error) throw error;

      const formattedPlays = plays.map((item: any) => {
        const p = item.plays || {};
        return {
          id: p.id,
          name: p.name || '',
          description: p.description || '',
          thumbnail: p.thumbnail || '',
          canvasData: typeof p.canvas_data === 'string' ? p.canvas_data : '',
          created_at: p.created_at || '',
          type: (p.type as any) || 'offense',
          metadata: p.metadata || {},
          order_position: item.order_position
        } as PlayInPlaybook;
      });

      setPlaysInPlaybook(formattedPlays);
    } catch (error) {
      console.error('Error loading plays:', error);
    }
  };

  const createPlaybook = async () => {
    if (!newPlaybookName.trim()) return;

    try {
      setCreatePlaybookError(null);
      const { error } = await supabase
        .from('playbooks')
        .insert([
            {
            name: newPlaybookName,
            description: newPlaybookDescription,
            user_id: user!.id
          }
        ])
        .select()
        .single();

      if (error) throw error;

      setShowCreateModal(false);
      setNewPlaybookName('');
      setNewPlaybookDescription('');
      loadPlaybooks();
    } catch (error) {
      console.error('Error creating playbook:', error);
      setCreatePlaybookError(getSafeErrorMessage(error, 'Failed to create playbook'));
    }
  };

  const handlePlaybookSelect = (playbook: Playbook) => {
    setSelectedPlaybook(playbook);
    loadPlaysInPlaybook(playbook.id);
  };

  const deletePlaybook = async (playbook: Playbook) => {
    if (!confirm(
      `Delete "${playbook.name}"? This removes the playbook and its play list. ` +
      `Your individual plays are not deleted and remain in your Plays library.`
    )) {
      return;
    }

    try {
      // playbook_plays rows cascade-delete with the playbook (ON DELETE CASCADE),
      // so the plays themselves are untouched
      const { error } = await supabase
        .from('playbooks')
        .delete()
        .eq('id', playbook.id);

      if (error) throw error;

      if (selectedPlaybook?.id === playbook.id) {
        setSelectedPlaybook(null);
        setPlaysInPlaybook([]);
      }
      setPlaybooks((prev) => prev.filter((p) => p.id !== playbook.id));
    } catch (error) {
      console.error('Error deleting playbook:', error);
      alert('Failed to delete playbook. Please try again.');
    }
  };

  // Remove one play from the currently selected playbook. Only deletes the
  // playbook_plays link row — the play itself stays in the user's library.
  const removePlayFromPlaybook = async (play: PlayInPlaybook) => {
    if (!selectedPlaybook) return;
    if (!confirm(`Remove "${play.name}" from "${selectedPlaybook.name}"? The play itself won't be deleted.`)) {
      return;
    }

    try {
      const { error } = await supabase
        .from('playbook_plays')
        .delete()
        .eq('playbook_id', selectedPlaybook.id)
        .eq('play_id', play.id);

      if (error) throw error;

      setPlaysInPlaybook((prev) => prev.filter((p) => p.id !== play.id));
      setPlaybooks((prev) =>
        prev.map((pb) =>
          pb.id === selectedPlaybook.id ? { ...pb, play_count: Math.max(0, pb.play_count - 1) } : pb
        )
      );
    } catch (error) {
      console.error('Error removing play from playbook:', error);
      alert('Failed to remove play from playbook. Please try again.');
    }
  };

  // Writes `finalPositionOf(item)` to every item in `affected`, going through
  // a temporary-negative phase first so mid-permutation writes never collide
  // with another affected row's current order_position (UNIQUE(playbook_id,
  // order_position)). The temp values are unique per call (epoch-seconds
  // based), not small fixed numbers — see handleReorderPlays for why that
  // matters. Seconds, not Date.now()'s milliseconds: order_position is a
  // Postgres `integer` (max ~2.147e9) and epoch milliseconds (~1.8e12
  // today) overflows it instantly (22003 "out of range for type integer") —
  // epoch seconds (~1.8e9 today) comfortably fits until year 2038.
  const writeOrderPositions = async (
    affected: { play: PlayInPlaybook; position: number }[],
    playbookId: string,
    finalPositionOf: (item: { play: PlayInPlaybook; position: number }) => number
  ) => {
    const tempBase = -Math.floor(Date.now() / 1000);
    for (let i = 0; i < affected.length; i++) {
      const { error } = await supabase
        .from('playbook_plays')
        .update({ order_position: tempBase - i })
        .eq('playbook_id', playbookId)
        .eq('play_id', affected[i].play.id);
      if (error) throw error;
    }
    for (const item of affected) {
      const { error } = await supabase
        .from('playbook_plays')
        .update({ order_position: finalPositionOf(item) })
        .eq('playbook_id', playbookId)
        .eq('play_id', item.play.id);
      if (error) throw error;
    }
  };

  // Reorder plays within the selected playbook (List view drag-and-drop).
  // Both layouts (List rows, Grid cards) reorder through this.
  const handlePlayDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = playsInPlaybook.findIndex((p) => p.id === active.id);
    const newIndex = playsInPlaybook.findIndex((p) => p.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    handleReorderPlays(oldIndex, newIndex);
  };

  const handleReorderPlays = async (oldIndex: number, newIndex: number) => {
    if (!selectedPlaybook || oldIndex === newIndex) return;

    const previous = playsInPlaybook;
    const reordered = arrayMove(previous, oldIndex, newIndex);
    setPlaysInPlaybook(reordered);

    const lo = Math.min(oldIndex, newIndex);
    const hi = Math.max(oldIndex, newIndex);
    // Reuse the same set of order_position values the affected slice already
    // held (just permuted onto different rows) so unaffected rows are never
    // touched and never collide with this write. `play` objects are shared
    // references with `previous`, so `play.order_position` still reads as
    // each row's own pre-drag value even after arrayMove — used below to
    // revert if the write fails partway.
    const targetPositions = previous.slice(lo, hi + 1).map((p) => p.order_position);
    const affected = reordered.slice(lo, hi + 1).map((play, i) => ({ play, position: targetPositions[i] }));

    try {
      await writeOrderPositions(affected, selectedPlaybook.id, (item) => item.position);
      // Sync each affected play's own order_position field to what's now in
      // the database. `reordered`/`previous` share object references (arrayMove
      // doesn't clone), so without this, every row's field stays frozen at its
      // pre-drag value forever — the NEXT reorder would then compute target
      // positions off stale data that no longer matches the database, easily
      // colliding with whatever row actually holds that value now.
      const newPositionByPlayId = new Map(affected.map((item) => [item.play.id, item.position]));
      setPlaysInPlaybook((current) =>
        current.map((play) => {
          const newPosition = newPositionByPlayId.get(play.id);
          return newPosition === undefined ? play : { ...play, order_position: newPosition };
        })
      );
    } catch (error) {
      console.error('Error reordering plays:', error);
      setPlaysInPlaybook(previous);
      // A failure here can leave rows sitting on their temporary negative
      // position (e.g. the final-position write is what failed) — every
      // later reorder attempt in this playbook would then collide with that
      // stranded row and fail immediately, even though its Phase A used a
      // fresh Date.now()-based temp value. Best-effort compensate by writing
      // each affected row back to its own original position.
      try {
        await writeOrderPositions(affected, selectedPlaybook.id, (item) => item.play.order_position);
      } catch (revertError) {
        console.error(
          'Failed to roll back playbook_plays after a failed reorder — a play may be stuck at an invalid ' +
            'position. Run supabase/fix_playbook_plays_positions.sql to repair it.',
          revertError
        );
      }
      alert('Failed to reorder plays. Please try again.');
    }
  };

  const handleEditPlay = (playId: string) => {
    navigate(`/designer?play=${playId}`);
  };

  const handleNewPlay = () => {
    navigate('/designer');
  };

  // PDF export. Pages are laid out in lib/print (loaded only when exporting)
  // and written as a real PDF — previously HTML handed to window.print(),
  // which let iPhone Safari split plays across pages.
  const [exportingPdf, setExportingPdf] = useState(false);

  const handleExportPDF = async (format: 'simple' | 'detailed' | 'grid' | 'wristband', wristbandTextOnly = false) => {
    if (!selectedPlaybook || playsInPlaybook.length === 0) {
      alert('Please select a playbook with plays to export.');
      return;
    }

    if (!entitlementLoading && !isPro) {
      setShowExportMenu(false);
      setShowUpgradePrompt(true);
      return;
    }

    setShowExportMenu(false);
    setExportingPdf(true);
    try {
      const P = await import('../../lib/print');
      const paper = prefs?.paper_size ?? 'letter';
      const title = selectedPlaybook.name;
      const team = prefs?.team_name ?? '';
      // Wristband cells are tiny, so the stored thumbnail is plenty there
      // (redrawn only if a play has none); every other format redraws each
      // play at full print resolution.
      const image = (play: PlayInPlaybook) =>
        format === 'wristband' && play.thumbnail
          ? play.thumbnail
          : P.playImageFromCanvasData(play.canvasData, play.thumbnail);
      const total = playsInPlaybook.length;

      let pages: import('../../lib/print/layout').PrintPage[];
      if (format === 'wristband') {
        pages = P.planWristbandPages(
          playsInPlaybook.map((play) => ({ name: play.name, image: image(play) })),
          { title, textOnly: wristbandTextOnly, paper },
        ).pages;
      } else if (format === 'grid') {
        pages = P.planGridPages(
          playsInPlaybook.map((play) => ({ name: play.name, formation: play.metadata?.formation, image: image(play) })),
          { title, team, paper, orientation: exportOrientation },
        );
      } else {
        pages = playsInPlaybook.map((play, i) => {
          const m = play.metadata ?? {};
          const details = [
            m.formation ? `Formation: ${m.formation}` : '',
            `Type: ${formatPlayType(play.type)}`,
            team,
          ];
          const footer = `${title}  \u00b7  Page ${i + 1} of ${total}`;
          if (format === 'simple') {
            return P.planPlayPage({ name: play.name || UNTITLED_PLAY, details, image: image(play), footer }, paper, exportOrientation);
          }
          return P.planPlayPage({
            name: play.name || UNTITLED_PLAY,
            details,
            image: image(play),
            notes: play.description || m.description,
            extras: [
              { label: 'Situation', value: m.situation },
              { label: 'Expected Yardage', value: m.yardage },
              { label: 'Personnel', value: m.personnel },
              { label: 'Difficulty', value: m.difficulty ? formatPlayType(m.difficulty) : null },
              { label: 'Tags', value: Array.isArray(m.tags) && m.tags.length ? m.tags.join(', ') : null },
            ],
            footer,
          }, paper, exportOrientation);
        });
      }

      const suffix = format === 'wristband' ? (wristbandTextOnly ? 'wristband-text' : 'wristband') : format;
      await P.savePdf(pages, title, P.pdfFilename(title, suffix));
    } catch (error) {
      console.error('Export error:', error);
      alert('There was an error creating the PDF. Please try again.');
    } finally {
      setExportingPdf(false);
    }
  };

  const filteredPlaybooks = playbooks.filter(playbook =>
    playbook.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    playbook.description?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  // My Playbooks requires sign-in; Starter Packs is public to browse (cloning
  // still requires sign-in + Pro, handled inside PlaybookPackLibrary).
  // Gated on authChecked so a signed-in coach never sees this flash before
  // getUser() resolves — see the authChecked declaration above.
  if (authChecked && !user && tab === 'mine') {
    return (
      <div className="min-h-screen bg-board flex items-center justify-center">
        <div className="text-center">
          <h2 className="text-2xl font-bold text-chalk mb-4">Sign In Required</h2>
          <p className="text-chalk/70 mb-6">Please sign in to view your playbooks.</p>
          <div className="flex gap-3 justify-center">
            <button
              onClick={() => navigate('/auth')}
              className="px-6 py-3 bg-primary text-white rounded-lg hover:bg-primary/90"
            >
              Sign In
            </button>
            <button
              onClick={() => setSearchParams({ tab: 'packs' }, { replace: true })}
              className="px-6 py-3 border border-chalk/20 text-chalk hover:bg-board rounded-lg transition-colors"
            >
              Browse Starter Packs
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-board py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="mb-8">
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div>
              <h1 className="text-3xl font-bold text-chalk flex items-center gap-3">
                <BookOpen className="h-8 w-8 text-primary" />
                {tab === 'packs' ? 'Starter Playbook Packs' : 'My Playbooks'}
              </h1>
              <p className="text-chalk/70 mt-2">
                {tab === 'packs'
                  ? 'Curated playbooks you can clone into your own account in one tap.'
                  : 'Organize and manage your football plays'}
              </p>
            </div>
            {/* Measured 2026-08-12: unwrapped, this cluster was 442px inside a
                375px viewport and pushed the whole document to 458px, so every
                page on /playbooks scrolled sideways on a phone. */}
            <div className="flex flex-wrap items-center gap-2 sm:gap-4">
              <div className="flex items-center gap-1 border border-chalk/15 rounded-lg p-1">
                <button
                  onClick={() => setSearchParams({}, { replace: true })}
                  className={`tap-target px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
                    tab === 'mine' ? 'bg-primary/20 text-primary' : 'text-chalk/60 hover:text-chalk'
                  }`}
                >
                  My Playbooks
                </button>
                <button
                  onClick={() => setSearchParams({ tab: 'packs' }, { replace: true })}
                  className={`tap-target px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
                    tab === 'packs' ? 'bg-primary/20 text-primary' : 'text-chalk/60 hover:text-chalk'
                  }`}
                >
                  Starter Packs
                </button>
              </div>
              {tab === 'mine' && (
                <>
                  <button
                    onClick={handleNewPlay}
                    className="tap-target flex items-center gap-2 px-4 py-2 bg-board-light hover:bg-board text-chalk border border-chalk/20 rounded-lg transition-colors"
                  >
                    <Edit3 className="h-4 w-4" />
                    New Play
                  </button>
                  <button
                    onClick={() => { setCreatePlaybookError(null); setShowCreateModal(true); }}
                    className="tap-target flex items-center gap-2 px-4 py-2 bg-primary hover:bg-primary/90 text-white rounded-lg transition-colors"
                  >
                    <Plus className="h-4 w-4" />
                    New Playbook
                  </button>
                </>
              )}
            </div>
          </div>
          {tab === 'mine' && !entitlementLoading && !isPro && isNearFreeLimit(playbooks.length, FREE_LIMITS.playbooks) && (
            <div className="mt-4">
              <UsageWarningBanner used={playbooks.length} limit={FREE_LIMITS.playbooks} label="playbooks" />
            </div>
          )}
        </div>

        {tab === 'packs' ? (
          <PlaybookPackLibrary user={user} isPro={isPro} />
        ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Playbooks List */}
          <div className="lg:col-span-1">
            <div className="bg-board-light rounded-xl border border-chalk/10 p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-semibold text-chalk">Playbooks</h2>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setViewMode('grid')}
                    className={`tap-target flex items-center justify-center p-2 rounded ${viewMode === 'grid' ? 'bg-primary text-white' : 'text-chalk/70 hover:text-chalk'}`}
                  >
                    <Grid className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => setViewMode('list')}
                    className={`tap-target flex items-center justify-center p-2 rounded ${viewMode === 'list' ? 'bg-primary text-white' : 'text-chalk/70 hover:text-chalk'}`}
                  >
                    <List className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Search */}
              <div className="relative mb-4">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-chalk/50" />
                <input
                  type="text"
                  placeholder="Search playbooks..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-10 pr-4 py-2 bg-board border border-chalk/20 rounded-lg text-chalk placeholder-chalk/50 focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>

              {/* Playbooks */}
              <div className="space-y-3 max-h-96 overflow-y-auto">
                {loading ? (
                  <div className="text-center py-8">
                    <div className="text-chalk/70">Loading playbooks...</div>
                  </div>
                ) : filteredPlaybooks.length === 0 ? (
                  <div className="text-center py-8">
                    <BookOpen className="h-12 w-12 text-chalk/30 mx-auto mb-3" />
                    <p className="text-chalk/70 mb-4">No playbooks found</p>
                    <button
                      onClick={() => { setCreatePlaybookError(null); setShowCreateModal(true); }}
                      className="tap-target inline-flex items-center justify-center text-sm text-primary hover:text-primary/80"
                    >
                      Create your first playbook
                    </button>
                  </div>
                ) : (
                  filteredPlaybooks.map((playbook) => (
                    <div
                      key={playbook.id}
                      onClick={() => handlePlaybookSelect(playbook)}
                      className={`p-4 rounded-lg border cursor-pointer transition-colors ${
                        selectedPlaybook?.id === playbook.id
                          ? 'border-primary bg-primary/10'
                          : 'border-chalk/10 bg-board hover:bg-board-light'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <h3 className="font-medium text-chalk">{playbook.name}</h3>
                          {playbook.description && (
                            <p className="text-sm text-chalk/70 mt-1 line-clamp-2">
                              {playbook.description}
                            </p>
                          )}
                          <div className="flex items-center gap-4 mt-2 text-xs text-chalk/50">
                            <span className="flex items-center gap-1">
                              <Play className="h-3 w-3" />
                              {playbook.play_count} plays
                            </span>
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {new Date(playbook.created_at).toLocaleDateString()}
                            </span>
                          </div>
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            deletePlaybook(playbook);
                          }}
                          className="tap-target shrink-0 flex items-center justify-center p-2 text-chalk/40 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-colors"
                          title="Delete playbook"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Plays in Selected Playbook */}
          <div className="lg:col-span-2">
            <div className="bg-board-light rounded-xl border border-chalk/10 p-6">
              {selectedPlaybook ? (
                <>
                  <div className="flex items-center justify-between mb-6">
                    <div>
                      <h2 className="text-lg font-semibold text-chalk">
                        {selectedPlaybook.name}
                      </h2>
                      <p className="text-chalk/70 text-sm">
                        {playsInPlaybook.length} plays in this playbook
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      {playsInPlaybook.length > 0 && (
                        <div className="flex items-center bg-board rounded-lg border border-chalk/10 p-0.5">
                          <button
                            onClick={() => setPlaysLayout('grid')}
                            title="Grid view — drag to reorder"
                            aria-pressed={playsLayout === 'grid'}
                            className={`tap-target flex items-center justify-center p-1.5 rounded-md transition-colors ${
                              playsLayout === 'grid' ? 'bg-primary/20 text-primary' : 'text-chalk/50 hover:text-chalk'
                            }`}
                          >
                            <Grid className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => setPlaysLayout('list')}
                            title="List view — drag to reorder"
                            aria-pressed={playsLayout === 'list'}
                            className={`tap-target flex items-center justify-center p-1.5 rounded-md transition-colors ${
                              playsLayout === 'list' ? 'bg-primary/20 text-primary' : 'text-chalk/50 hover:text-chalk'
                            }`}
                          >
                            <List className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                      {/* Export Dropdown */}
                      {playsInPlaybook.length > 0 && (
                        <div className="relative">
                          <button
                            onClick={() => setShowExportMenu(!showExportMenu)}
                            disabled={exportingPdf}
                            className="flex items-center gap-2 px-3 py-2 bg-board-light hover:bg-board text-chalk border border-chalk/20 rounded-lg text-sm transition-colors disabled:opacity-60 disabled:cursor-wait"
                          >
                            <Download className="h-4 w-4" />
                            {exportingPdf ? 'Creating PDF\u2026' : 'Export PDF'}
                            <ChevronDown className="h-3 w-3" />
                          </button>
                          
                          {showExportMenu && (
                            <div className="absolute right-0 mt-2 w-56 bg-board-light border border-chalk/20 rounded-lg shadow-xl z-10">
                              {/* Applies to Simple/Detailed/Grid below — the
                                  wristband rows further down are always
                                  landscape regardless of this. */}
                              <div className="px-3 pt-3 pb-2 border-b border-chalk/10">
                                <div className="flex gap-1.5">
                                  {(['portrait', 'landscape'] as const).map((value) => (
                                    <button
                                      key={value}
                                      type="button"
                                      onClick={() => setExportOrientation(value)}
                                      aria-pressed={exportOrientation === value}
                                      className={`flex-1 px-2 py-1 rounded-md border text-xs font-medium capitalize transition-colors ${
                                        exportOrientation === value
                                          ? 'bg-primary/20 border-primary text-primary'
                                          : 'bg-board border-chalk/20 text-chalk hover:bg-board-light'
                                      }`}
                                    >
                                      {value}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div className="py-2">
                                {/* The user's default export style (B-15) sorts first */}
                                {[
                                  { style: 'simple' as const, icon: FileText, label: 'Simple (1 per page)', hint: 'Play name + diagram only' },
                                  { style: 'detailed' as const, icon: BookOpen, label: 'Detailed (1 per page)', hint: 'Full metadata + diagram' },
                                  { style: 'grid' as const, icon: LayoutGrid, label: 'Grid (6 per page)', hint: 'Big diagrams, one-line captions' },
                                ]
                                  .sort((a, b) => Number(b.style === (prefs?.default_export_style ?? 'detailed')) - Number(a.style === (prefs?.default_export_style ?? 'detailed')))
                                  .map(({ style, icon: Icon, label, hint }) => (
                                    <button
                                      key={style}
                                      onClick={() => handleExportPDF(style)}
                                      className="w-full flex items-center gap-3 px-4 py-2 text-left text-chalk hover:bg-board transition-colors"
                                    >
                                      <Icon className="h-4 w-4 text-primary" />
                                      <div className="flex-1">
                                        <div className="font-medium flex items-center gap-2">
                                          {label}
                                          {style === (prefs?.default_export_style ?? 'detailed') && (
                                            <span className="text-xs text-chalk/40">Default</span>
                                          )}
                                          {!entitlementLoading && !isPro && (
                                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-full">
                                              <Lock className="h-3 w-3" /> Pro
                                            </span>
                                          )}
                                        </div>
                                        <div className="text-xs text-chalk/70">{hint}</div>
                                      </div>
                                    </button>
                                  ))}
                                <div className="my-1 border-t border-chalk/10" />
                                <button
                                  onClick={() => handleExportPDF('wristband')}
                                  className="w-full flex items-center gap-3 px-4 py-2 text-left text-chalk hover:bg-board transition-colors"
                                >
                                  <Watch className="h-4 w-4 text-primary" />
                                  <div className="flex-1">
                                    <div className="font-medium flex items-center gap-2">
                                      Wristband Sheet
                                      {!entitlementLoading && !isPro && (
                                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-full">
                                          <Lock className="h-3 w-3" /> Pro
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-xs text-chalk/70">Sized for a 4.5"x2.2" QB wristband insert, cut and slide in</div>
                                  </div>
                                </button>
                                <button
                                  onClick={() => handleExportPDF('wristband', true)}
                                  className="w-full flex items-center gap-3 px-4 py-2 text-left text-chalk hover:bg-board transition-colors"
                                >
                                  <Watch className="h-4 w-4 text-primary" />
                                  <div className="flex-1">
                                    <div className="font-medium flex items-center gap-2">
                                      Wristband Sheet (Text Only)
                                      {!entitlementLoading && !isPro && (
                                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-full">
                                          <Lock className="h-3 w-3" /> Pro
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-xs text-chalk/70">Play number + name only, no diagrams — fits more plays per insert</div>
                                  </div>
                                </button>
                                <div className="px-4 pt-1 pb-2" onClick={(e) => e.stopPropagation()}>
                                  <p className="text-[10px] text-chalk/50 leading-snug">
                                    Compatible with{' '}
                                    <a
                                      href={wristbandProductLink()}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="underline hover:text-chalk/70"
                                    >
                                      {WRISTBAND_PRODUCT_NAME}
                                    </a>{' '}
                                    and any wristband with a {WRISTBAND_WINDOW_SIZE} play window.
                                    {SHOW_AFFILIATE_DISCLOSURE && ' As an Amazon Associate we earn from qualifying purchases.'}
                                  </p>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      <button
                        onClick={handleNewPlay}
                        className="flex items-center gap-2 px-3 py-2 bg-primary hover:bg-primary/90 text-white rounded-lg text-sm transition-colors"
                      >
                        <Plus className="h-4 w-4" />
                        Add Play
                      </button>
                    </div>
                  </div>

                  {/* Plays Grid */}
                  {playsInPlaybook.length === 0 ? (
                    <div className="text-center py-12">
                      <Play className="h-16 w-16 text-chalk/30 mx-auto mb-4" />
                      <h3 className="text-lg font-medium text-chalk mb-2">
                        No plays in this playbook
                      </h3>
                      <p className="text-chalk/70 mb-6">
                        Start building your playbook by creating your first play
                      </p>
                      <button
                        onClick={handleNewPlay}
                        className="px-4 py-2 bg-primary hover:bg-primary/90 text-white rounded-lg transition-colors"
                      >
                        Create First Play
                      </button>
                    </div>
                  ) : playsLayout === 'grid' ? (
                    // Reorder like home-screen icons: cards reflow around the
                    // one being dragged (rectSortingStrategy). Same saved order
                    // as List view — handlePlayDragEnd → handleReorderPlays.
                    <DndContext
                      sensors={gridDndSensors}
                      collisionDetection={closestCenter}
                      onDragEnd={handlePlayDragEnd}
                    >
                      <SortableContext items={playsInPlaybook.map((p) => p.id)} strategy={rectSortingStrategy}>
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                          {playsInPlaybook.map((play) => (
                            <SortablePlayCard key={play.id} play={play}>
                              <PlayCard
                                play={play}
                                tone="inPanel"
                                overlay={
                                  /* touch-always-visible: on a phone there is no
                                     hover, so without it Edit/Vs/Remove simply do
                                     not exist here — and this grid is the default
                                     layout. See the @media (hover: none) rule in
                                     index.css. */
                                  <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 touch-always-visible transition-opacity flex items-center justify-center gap-2">
                                    <button
                                      onClick={() => handleEditPlay(play.id)}
                                      className="tap-target px-3 py-2 bg-white text-black rounded-lg text-sm font-medium"
                                    >
                                      Edit Play
                                    </button>
                                    {/* Offense only — the vs. view draws this play
                                        under a defense, so a defensive play here
                                        would just stack two defenses. */}
                                    {play.type === 'offense' && (
                                      <Link
                                        to={`/vs?play=${play.id}`}
                                        title="View this play against your defensive plays"
                                        className="tap-target flex items-center justify-center p-2 bg-white text-black hover:bg-chalk rounded-lg transition-colors"
                                      >
                                        <Shield className="h-4 w-4" />
                                      </Link>
                                    )}
                                    <button
                                      onClick={() => removePlayFromPlaybook(play)}
                                      title="Remove from this playbook"
                                      className="tap-target flex items-center justify-center p-2 bg-white text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </button>
                                  </div>
                                }
                              >
                                <h3 className="font-medium text-chalk mb-1 line-clamp-1">
                                  {play.name}
                                </h3>
                                {play.description && (
                                  <p className="text-sm text-chalk/70 line-clamp-2 mb-2">
                                    {play.description}
                                  </p>
                                )}
                                <div className="mt-auto flex items-center justify-between text-xs text-chalk/50">
                                  <span className="capitalize">{play.type}</span>
                                  <span>{new Date(play.created_at).toLocaleDateString()}</span>
                                </div>
                              </PlayCard>
                            </SortablePlayCard>
                          ))}
                        </div>
                      </SortableContext>
                    </DndContext>
                  ) : (
                    <DndContext
                      sensors={dndSensors}
                      collisionDetection={closestCenter}
                      onDragEnd={handlePlayDragEnd}
                    >
                      <SortableContext items={playsInPlaybook.map((p) => p.id)} strategy={verticalListSortingStrategy}>
                        <div className="space-y-2">
                          {playsInPlaybook.map((play) => (
                            <SortablePlayRow
                              key={play.id}
                              play={play}
                              onEdit={handleEditPlay}
                              onRemove={removePlayFromPlaybook}
                            />
                          ))}
                        </div>
                      </SortableContext>
                    </DndContext>
                  )}
                </>
              ) : (
                <div className="text-center py-12">
                  <BookOpen className="h-16 w-16 text-chalk/30 mx-auto mb-4" />
                  <h3 className="text-lg font-medium text-chalk mb-2">
                    Select a playbook
                  </h3>
                  <p className="text-chalk/70">
                    Choose a playbook from the left to view its plays
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
        )}

        {/* Create Playbook Modal */}
        {showCreateModal && (
          <div className="fixed inset-0 z-50 overflow-y-auto">
            <div className="flex items-center justify-center min-h-screen px-4 pt-4 pb-20 text-center">
              <div className="fixed inset-0 transition-opacity bg-black bg-opacity-75" onClick={() => setShowCreateModal(false)} />
              <div className="inline-block w-full max-w-md overflow-hidden text-left align-middle transition-all transform bg-board-light rounded-lg shadow-xl">
                <div className="flex items-center justify-between px-6 py-4 border-b border-chalk/10">
                  <h3 className="text-lg font-bold text-chalk">Create New Playbook</h3>
                  <button
                    onClick={() => setShowCreateModal(false)}
                    aria-label="Close"
                    className="tap-target flex items-center justify-center text-2xl leading-none text-chalk/70 hover:text-chalk transition-colors"
                  >
                    ×
                  </button>
                </div>
                <div className="p-6 space-y-4">
                  {createPlaybookError && (
                    <div className="text-red-500 text-sm bg-red-500/10 p-3 rounded-lg">
                      {createPlaybookError}
                    </div>
                  )}
                  <div>
                    <label className="block text-sm font-medium text-chalk mb-2">
                      Playbook Name *
                    </label>
                    <input
                      type="text"
                      value={newPlaybookName}
                      onChange={(e) => setNewPlaybookName(e.target.value)}
                      placeholder="e.g., Offense 2024, Red Zone Plays..."
                      className="w-full px-3 py-2 bg-board border border-chalk/20 rounded-md text-chalk placeholder-chalk/50 focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-chalk mb-2">
                      Description
                    </label>
                    <textarea
                      value={newPlaybookDescription}
                      onChange={(e) => setNewPlaybookDescription(e.target.value)}
                      placeholder="Optional description for this playbook..."
                      rows={3}
                      className="w-full px-3 py-2 bg-board border border-chalk/20 rounded-md text-chalk placeholder-chalk/50 focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>
                </div>
                <div className="px-6 py-4 border-t border-chalk/10 flex justify-end space-x-3">
                  <button
                    onClick={() => setShowCreateModal(false)}
                    className="px-4 py-2 text-sm font-medium text-chalk bg-board border border-chalk/20 rounded-md hover:bg-board-light"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={createPlaybook}
                    disabled={!newPlaybookName.trim()}
                    className="px-4 py-2 text-sm font-medium bg-primary text-white rounded-md hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Create Playbook
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Click outside to close export menu */}
        {showExportMenu && (
          <div
            className="fixed inset-0 z-5"
            onClick={() => setShowExportMenu(false)}
          />
        )}
      </div>
      <UpgradePrompt
        isOpen={showUpgradePrompt}
        onClose={() => setShowUpgradePrompt(false)}
        feature="Playbook PDF export"
        description="Exporting a full playbook to PDF is part of Playbuilder Pro ($39/yr). You can still export any single play for free from the Play Designer."
      />
    </div>
  );
}

// One draggable row in the plays-in-playbook List view. Only the grip handle
// carries the drag listeners, so the Edit/Remove buttons never fight the
// drag sensor for a click. `touch-none` on the handle stops a touch-drag
// from also scrolling the page (same reason Canvas.tsx uses it).
function SortablePlayRow({
  play,
  onEdit,
  onRemove
}: {
  play: PlayInPlaybook;
  onEdit: (playId: string) => void;
  onRemove: (play: PlayInPlaybook) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: play.id });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-3 bg-board rounded-lg border border-chalk/10 p-3"
    >
      <button
        {...attributes}
        {...listeners}
        className="shrink-0 p-1 text-chalk/40 hover:text-chalk cursor-grab active:cursor-grabbing touch-none"
        title="Drag to reorder"
        aria-label={`Drag to reorder ${play.name}`}
      >
        <GripVertical className="h-5 w-5" />
      </button>

      <div className="w-16 h-12 shrink-0 bg-white rounded border border-chalk/10 overflow-hidden">
        {play.thumbnail ? (
          <img
            src={play.thumbnail}
            alt={play.name}
            className="w-full h-full object-cover"
            loading="lazy"
            decoding="async"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-chalk/30">
            <Play className="h-4 w-4" />
          </div>
        )}
      </div>

      <div className="flex-1 min-w-0">
        <h3 className="font-medium text-chalk truncate">{play.name}</h3>
        <p className="text-xs text-chalk/50 capitalize">{play.type.replace('_', ' ')}</p>
      </div>

      <button
        onClick={() => onEdit(play.id)}
        className="shrink-0 px-3 py-1.5 text-sm font-medium bg-board-light hover:bg-white/10 text-chalk border border-chalk/20 rounded-lg transition-colors"
      >
        Edit
      </button>
      <button
        onClick={() => onRemove(play)}
        title="Remove from this playbook"
        className="tap-target shrink-0 flex items-center justify-center p-2 text-chalk/40 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-colors"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}

/**
 * Grid cards start a drag on a mouse press anywhere on the card, but on a
 * touch (or pen) press only from the card's grip ([data-drag-handle]). On a
 * phone a touch on a card has to mean either "scroll the page" or "move this
 * card"; the grip answers that without the long-press iOS uses.
 *
 * What actually keeps the rest of the card scrolling is that only the grip is
 * `touch-none` — the browser claims a touch on the card body as a scroll and
 * cancels the pointer before a drag can start. This touch rule is the second
 * layer. Don't add `touch-none` to the card: the smoke test "the same touch
 * drag on the card body … does not reorder" fails if you do.
 */
class CardPointerSensor extends PointerSensor {
  static activators = [
    {
      eventName: 'onPointerDown' as const,
      handler: ({ nativeEvent: e }: React.PointerEvent) =>
        e.isPrimary
        && e.button === 0
        && (e.pointerType === 'mouse' || Boolean((e.target as Element | null)?.closest('[data-drag-handle]'))),
    },
  ];
}

// One draggable card in the plays-in-playbook Grid view. The whole card is
// the drag source (see CardPointerSensor for who may start a drag from where);
// the corner grip is what a finger uses, and on touch screens it's always
// shown (touch-always-visible), on hover otherwise.
function SortablePlayCard({ play, children }: { play: PlayInPlaybook; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: play.id });
  const style: React.CSSProperties = {
    transform: [CSS.Transform.toString(transform), isDragging ? 'scale(1.03)' : ''].filter(Boolean).join(' ') || undefined,
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      // The browser's own image/link drag would hijack a mouse drag that
      // starts on the thumbnail.
      onDragStart={(e) => e.preventDefault()}
      className={`group relative rounded-lg [@media(hover:hover)]:cursor-grab ${
        isDragging ? 'z-10 shadow-2xl ring-2 ring-primary/60 [@media(hover:hover)]:cursor-grabbing' : ''
      }`}
    >
      {children}
      {/* dnd-kit's accessibility attributes go on the grip, not the card —
          the card already contains real buttons (Edit, Remove). */}
      <button
        type="button"
        {...attributes}
        data-drag-handle=""
        title="Drag to reorder"
        aria-label={`Drag to reorder ${play.name}`}
        className="tap-target absolute top-1.5 left-1.5 z-20 flex items-center justify-center rounded-md bg-board/85 border border-chalk/20 p-1.5 text-chalk/80 shadow touch-none opacity-0 group-hover:opacity-100 touch-always-visible transition-opacity"
      >
        <GripVertical className="h-4 w-4" />
      </button>
    </div>
  );
}
