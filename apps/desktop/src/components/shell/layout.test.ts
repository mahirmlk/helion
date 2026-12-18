import { describe, expect, it } from 'vitest';
import {
  CONTEXT_MAX_PX,
  CONTEXT_MIN_PX,
  RAIL_WIDTH_PX,
  UTILITY_MAX_PX,
  UTILITY_MIN_PX,
  contextPanelSizes,
  layoutModeForWidth,
  parseSidebarPreferences,
  resolveSidebarCollapsed,
  utilityPanelSizes,
  withSidebarCollapsed,
} from './layout.js';

describe('sidebar collapse per width range (HELION_SHIP §6)', () => {
  it('parses per-mode choices and the legacy single preference', () => {
    expect(parseSidebarPreferences(null)).toEqual({ byMode: {}, legacy: undefined });
    expect(parseSidebarPreferences({ sidebarCollapsed: true })).toEqual({
      byMode: {},
      legacy: true,
    });
    expect(
      parseSidebarPreferences({
        sidebarCollapsedByMode: { wide: true, medium: 'yes' },
        sidebarCollapsed: false,
      }),
    ).toEqual({ byMode: { wide: true }, legacy: false });
  });

  it('resolves each range independently, inheriting legacy when unset', () => {
    const prefs = { byMode: { wide: true }, legacy: false } as const;
    expect(resolveSidebarCollapsed(prefs, 'wide')).toBe(true);
    expect(resolveSidebarCollapsed(prefs, 'medium')).toBe(false);
    expect(resolveSidebarCollapsed({ byMode: {}, legacy: true }, 'medium')).toBe(true);
    expect(resolveSidebarCollapsed({ byMode: {}, legacy: undefined }, 'wide')).toBe(false);
    expect(resolveSidebarCollapsed(prefs, 'compact')).toBe(false);
  });

  it('records a choice for one range without touching the other', () => {
    const start = parseSidebarPreferences({ sidebarCollapsed: true });
    const next = withSidebarCollapsed(start, 'medium', false);
    expect(resolveSidebarCollapsed(next, 'medium')).toBe(false);
    expect(resolveSidebarCollapsed(next, 'wide')).toBe(true); // legacy still applies
    expect(withSidebarCollapsed(next, 'compact', true)).toBe(next);
  });
});

describe('layoutModeForWidth (HELION_SHIP §6 responsive rules)', () => {
  it('is wide at 1200px and above', () => {
    expect(layoutModeForWidth(1200)).toBe('wide');
    expect(layoutModeForWidth(1920)).toBe('wide');
  });

  it('is medium (inspector sheet) from 950 to 1199px', () => {
    expect(layoutModeForWidth(950)).toBe('medium');
    expect(layoutModeForWidth(1199)).toBe('medium');
  });

  it('is compact (both secondary columns are sheets) from 671 to 949px', () => {
    expect(layoutModeForWidth(671)).toBe('compact');
    expect(layoutModeForWidth(949)).toBe('compact');
  });

  it('is narrow at 670px and below', () => {
    expect(layoutModeForWidth(670)).toBe('narrow');
    expect(layoutModeForWidth(360)).toBe('narrow');
  });
});

function pxOf(pct: number, width: number): number {
  return (pct / 100) * (width - RAIL_WIDTH_PX);
}

describe('contextPanelSizes — clamp(226px, 17.3vw, 310px)', () => {
  it('defaults to 17.3vw inside the viewport range', () => {
    const width = 1440;
    const sizes = contextPanelSizes(width);
    expect(pxOf(sizes.defaultSize, width)).toBeCloseTo(1440 * 0.173, 0);
  });

  it('clamps the default to the 310px maximum on very wide windows', () => {
    const width = 2560;
    const sizes = contextPanelSizes(width);
    expect(pxOf(sizes.defaultSize, width)).toBeCloseTo(CONTEXT_MAX_PX, 0);
  });

  it('clamps the default to the 226px minimum on narrow windows', () => {
    const width = 1000;
    const sizes = contextPanelSizes(width);
    expect(pxOf(sizes.defaultSize, width)).toBeCloseTo(CONTEXT_MIN_PX, 0);
    expect(pxOf(sizes.minSize, width)).toBeCloseTo(CONTEXT_MIN_PX, 0);
    expect(pxOf(sizes.maxSize, width)).toBeCloseTo(CONTEXT_MAX_PX, 0);
  });
});

describe('utilityPanelSizes — clamp(264px, 20vw, 350px)', () => {
  it('defaults to 20vw inside the viewport range', () => {
    const width = 1600;
    const sizes = utilityPanelSizes(width);
    expect(pxOf(sizes.defaultSize, width)).toBeCloseTo(1600 * 0.2, 0);
  });

  it('clamps to 350px maximum and 264px minimum', () => {
    expect(pxOf(utilityPanelSizes(2400).defaultSize, 2400)).toBeCloseTo(UTILITY_MAX_PX, 0);
    expect(pxOf(utilityPanelSizes(1100).defaultSize, 1100)).toBeCloseTo(UTILITY_MIN_PX, 0);
    expect(pxOf(utilityPanelSizes(1100).minSize, 1100)).toBeCloseTo(UTILITY_MIN_PX, 0);
    expect(pxOf(utilityPanelSizes(1100).maxSize, 1100)).toBeCloseTo(UTILITY_MAX_PX, 0);
  });
});
