/**
 * The one responsive layout calculation (HELION_TUI.md §3): a shared
 * function fed by usable center width + terminal rows drives the welcome
 * view, stream, menus, approval UI, editor and footer. The most
 * restrictive dimension wins; decoration, metadata, then the logo are
 * shed first — never clipped decisions.
 */

export type LayoutTier = 'full' | 'compact' | 'plain' | 'minimal';

const TIER_RANK: Record<LayoutTier, number> = {
  full: 3,
  compact: 2,
  plain: 1,
  minimal: 0,
};

function tierByColumns(columns: number): LayoutTier {
  if (columns >= 100) return 'full';
  if (columns >= 72) return 'compact';
  if (columns >= 40) return 'plain';
  return 'minimal';
}

function tierByRows(rows: number): LayoutTier {
  if (rows >= 26) return 'full';
  if (rows >= 18) return 'compact';
  if (rows >= 10) return 'plain';
  return 'minimal';
}

/** Most restrictive of the column and row tiers. */
export function layoutTier(columns: number, rows: number): LayoutTier {
  const byColumns = tierByColumns(Math.max(1, Math.floor(columns)));
  const byRows = tierByRows(Math.max(1, Math.floor(rows)));
  return TIER_RANK[byColumns] <= TIER_RANK[byRows] ? byColumns : byRows;
}

export type CenterWidthOptions = {
  sessionsWidth?: number;
  contextWidth?: number;
  showSessions?: boolean;
  showContext?: boolean;
};

/** Usable center-pane width after side panels and the frame's own padding. */
export function usableCenterWidth(columns: number, opts: CenterWidthOptions = {}): number {
  const panels =
    (opts.showSessions ? (opts.sessionsWidth ?? 0) : 0) +
    (opts.showContext ? (opts.contextWidth ?? 0) : 0);
  return Math.max(10, Math.floor(columns) - panels - 2);
}

/** Visible suggestion rows for a terminal height (shared menu budget). */
export function menuRowsForHeight(rows: number): number {
  if (rows >= 26) return 7;
  if (rows >= 18) return 5;
  if (rows >= 12) return 4;
  return 3;
}
