import { useEffect, useState } from 'react';

export type LayoutMode = 'wide' | 'medium' | 'narrow';

export const RAIL_WIDTH_PX = 60;
export const CONTEXT_DEFAULT_PX = 260;
export const CONTEXT_MIN_PX = 220;
export const CONTEXT_MAX_PX = 360;
export const UTILITY_DEFAULT_PX = 420;
export const UTILITY_MIN_PX = 280;

const WIDE_BREAKPOINT = 1200;
const MEDIUM_BREAKPOINT = 860;

export function useLayoutMode(): { mode: LayoutMode; width: number } {
  const [width, setWidth] = useState(() =>
    typeof window === 'undefined' ? 1440 : window.innerWidth,
  );
  useEffect(() => {
    const onResize = (): void => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const mode: LayoutMode =
    width >= WIDE_BREAKPOINT ? 'wide' : width >= MEDIUM_BREAKPOINT ? 'medium' : 'narrow';
  return { mode, width };
}

export type PanelSizes = { defaultSize: number; minSize: number; maxSize: number };

function clampPct(px: number, available: number): number {
  return Math.min(100, Math.max(0, (px / Math.max(available, 1)) * 100));
}

export function contextPanelSizes(width: number): PanelSizes {
  const available = width - RAIL_WIDTH_PX;
  return {
    defaultSize: clampPct(CONTEXT_DEFAULT_PX, available),
    minSize: clampPct(CONTEXT_MIN_PX, available),
    maxSize: clampPct(CONTEXT_MAX_PX, available),
  };
}

export function utilityPanelSizes(width: number): { defaultSize: number; minSize: number } {
  const available = width - RAIL_WIDTH_PX;
  return {
    defaultSize: clampPct(UTILITY_DEFAULT_PX, available),
    minSize: clampPct(UTILITY_MIN_PX, available),
  };
}
