/**
 * Small shared helpers for print exports. The exports themselves are laid out
 * as real PDFs in src/lib/print (see layout.ts for why they stopped being HTML
 * handed to window.print()).
 */

export const UNTITLED_PLAY = 'Untitled Play';

/** 'offense' | 'defense' | 'special_teams' -> 'Offense' | 'Defense' |
 *  'Special Teams'. The card UI already strips the underscore
 *  (PlaybooksPage's `{play.type.replace('_', ' ')}`); no export generator
 *  did, so "Special Teams" printed as "Special_teams" everywhere it appeared
 *  in exported HTML. */
export function formatPlayType(type: string | undefined | null): string {
  if (!type) return '';
  return type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
