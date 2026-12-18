import { useEffect, useState } from 'react';

/**
 * Responsive shell modes (HELION_SHIP §6):
 * - `wide` ≥1200px: rail + session column + chat + optional inspector tray.
 * - `medium` 950–1199px: rail + session column + chat; inspector is a sheet.
 * - `compact` 671–949px: rail + chat; session column and inspector are sheets.
 * - `narrow` ≤670px (incl. high zoom): one reading column, compact search,
 *   navigation rail stays; secondary columns are sheets/drawers.
 */
export type LayoutMode = 'wide' | 'medium' | 'compact' | 'narrow';

export const RAIL_WIDTH_PX = 55;
export const CONTEXT_DEFAULT_PX = 260;
export const CONTEXT_MIN_PX = 226;
export const CONTEXT_MAX_PX = 310;
export const UTILITY_DEFAULT_PX = 300;
export const UTILITY_MIN_PX = 264;
export const UTILITY_MAX_PX = 350;

const WIDE_BREAKPOINT = 1200;
const MEDIUM_BREAKPOINT = 950;
const COMPACT_BREAKPOINT = 671;

/** Width ranges that own a collapsible sessions column (HELION_SHIP §6). */
export type SidebarPanelMode = 'wide' | 'medium';

export type SidebarPreferences = {
  byMode: Partial<Record<SidebarPanelMode, boolean>>;
  /** Pre-per-mode single preference, applied to ranges without a choice. */
  legacy: boolean | undefined;
};

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

/** Parse persisted shell prefs ({sidebarCollapsedByMode, sidebarCollapsed}). */
export function parseSidebarPreferences(raw: unknown): SidebarPreferences {
  if (typeof raw !== 'object' || raw === null) return { byMode: {}, legacy: undefined };
  const record = raw as Record<string, unknown>;
  const byModeRaw = record.sidebarCollapsedByMode;
  const byMode: Partial<Record<SidebarPanelMode, boolean>> = {};
  if (typeof byModeRaw === 'object' && byModeRaw !== null) {
    const modes = byModeRaw as Record<string, unknown>;
    const wide = asBoolean(modes.wide);
    const medium = asBoolean(modes.medium);
    if (wide !== undefined) byMode.wide = wide;
    if (medium !== undefined) byMode.medium = medium;
  }
  return { byMode, legacy: asBoolean(record.sidebarCollapsed) };
}

/** Effective collapse for a width range: its own choice, else the legacy one. */
export function resolveSidebarCollapsed(prefs: SidebarPreferences, mode: LayoutMode): boolean {
  if (mode !== 'wide' && mode !== 'medium') return false;
  return prefs.byMode[mode] ?? prefs.legacy ?? false;
}

/** Record a collapse choice for one width range, keeping other ranges intact. */
export function withSidebarCollapsed(
  prefs: SidebarPreferences,
  mode: LayoutMode,
  collapsed: boolean,
): SidebarPreferences {
  if (mode !== 'wide' && mode !== 'medium') return prefs;
  return { byMode: { ...prefs.byMode, [mode]: collapsed }, legacy: prefs.legacy };
}

export function layoutModeForWidth(width: number): LayoutMode {
  if (width >= WIDE_BREAKPOINT) return 'wide';
  if (width >= MEDIUM_BREAKPOINT) return 'medium';
  if (width >= COMPACT_BREAKPOINT) return 'compact';
  return 'narrow';
}

export function useLayoutMode(): { mode: LayoutMode; width: number } {
  const [width, setWidth] = useState(() =>
    typeof window === 'undefined' ? 1440 : window.innerWidth,
  );
  useEffect(() => {
    const onResize = (): void => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return { mode: layoutModeForWidth(width), width };
}

export type PanelSizes = { defaultSize: number; minSize: number; maxSize: number };

function clampPct(px: number, available: number): number {
  return Math.min(100, Math.max(0, (px / Math.max(available, 1)) * 100));
}

/** Session column: `clamp(226px, 17.3vw, 310px)` expressed as panel %. */
export function contextPanelSizes(width: number): PanelSizes {
  const available = width - RAIL_WIDTH_PX;
  const viewport = Math.max(width, 1);
  const preferred = Math.min(CONTEXT_MAX_PX, Math.max(CONTEXT_MIN_PX, viewport * 0.173));
  return {
    defaultSize: clampPct(preferred, available),
    minSize: clampPct(CONTEXT_MIN_PX, available),
    maxSize: clampPct(CONTEXT_MAX_PX, available),
  };
}

/** Inspector tray: `clamp(264px, 20vw, 350px)` expressed as panel %. */
export function utilityPanelSizes(width: number): PanelSizes {
  const available = width - RAIL_WIDTH_PX;
  const viewport = Math.max(width, 1);
  const preferred = Math.min(UTILITY_MAX_PX, Math.max(UTILITY_MIN_PX, viewport * 0.2));
  return {
    defaultSize: clampPct(preferred, available),
    minSize: clampPct(UTILITY_MIN_PX, available),
    maxSize: clampPct(UTILITY_MAX_PX, available),
  };
}
