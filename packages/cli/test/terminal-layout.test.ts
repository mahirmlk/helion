import { describe, expect, it } from 'vitest';
import {
  displayWidth,
  graphemeWidth,
  graphemes,
  shortenBranch,
  truncateToWidth,
} from '../src/lib/display-cells.js';
import { layoutTier, menuRowsForHeight, usableCenterWidth } from '../src/lib/terminal-layout.js';

describe('layoutTier (HELION_TUI §3)', () => {
  it.each([
    [112, 28, 'full'],
    [100, 26, 'full'],
    [99, 25, 'compact'],
    [80, 18, 'compact'],
    [72, 24, 'compact'],
    [60, 12, 'plain'],
    [40, 17, 'plain'],
    [39, 9, 'minimal'],
    [120, 12, 'plain'], // rows restrict first
    [50, 30, 'plain'], // columns restrict first
    [39, 40, 'minimal'],
  ])('%i cols x %i rows -> %s', (cols, rows, tier) => {
    expect(layoutTier(cols, rows)).toBe(tier);
  });
});

describe('usableCenterWidth / menuRowsForHeight', () => {
  it('subtracts shown panels and frame padding', () => {
    expect(usableCenterWidth(100)).toBe(98);
    expect(
      usableCenterWidth(100, {
        showSessions: true,
        sessionsWidth: 22,
        showContext: true,
        contextWidth: 30,
      }),
    ).toBe(46);
    expect(usableCenterWidth(10, { showSessions: true, sessionsWidth: 90 })).toBe(10);
  });

  it('budgets menu rows from the shared height table', () => {
    expect(menuRowsForHeight(28)).toBe(7);
    expect(menuRowsForHeight(18)).toBe(5);
    expect(menuRowsForHeight(12)).toBe(4);
    expect(menuRowsForHeight(9)).toBe(3);
  });
});

describe('display cells', () => {
  it('counts ASCII as one cell per char', () => {
    expect(displayWidth('hello')).toBe(5);
  });

  it('counts CJK as two cells', () => {
    expect(displayWidth('中文')).toBe(4);
    expect(graphemeWidth('中')).toBe(2);
  });

  it('counts combining marks as zero extra width', () => {
    // e + combining acute renders as one cell.
    expect(displayWidth('é')).toBe(1);
  });

  it('counts an emoji ZWJ sequence as one wide grapheme', () => {
    expect(displayWidth('👨‍👩‍👧')).toBe(2);
  });

  it('truncates by cells, never splitting a grapheme', () => {
    const out = truncateToWidth('abcdef', 4);
    expect(displayWidth(out)).toBeLessThanOrEqual(4);
    expect(out.endsWith('…')).toBe(true);
    expect(truncateToWidth('中文中文', 5)).toBe('中文…');
  });

  it('measures emoji sequences as single wide graphemes (fuzz)', () => {
    // Flag: two regional indicators form one grapheme of width 2.
    expect(displayWidth('🇺🇸')).toBe(2);
    // Skin-tone modifier joins the base emoji grapheme.
    expect(displayWidth('👋🏽')).toBe(2);
    // Keycap sequence: digit + variation selector + combining enclosing keycap.
    expect(displayWidth('1️⃣')).toBe(2);
    // Mixed text: ascii + CJK + emoji.
    expect(displayWidth('a中👋🏽b')).toBe(1 + 2 + 2 + 1);
  });

  it('truncateToWidth never splits a grapheme', () => {
    const input = 'a👨‍👩‍👧b🇺🇸c';
    for (const max of [2, 3, 4, 5, 6, 7]) {
      const out = truncateToWidth(input, max);
      expect(displayWidth(out)).toBeLessThanOrEqual(max);
      // Every grapheme of the output (minus the ellipsis) is whole in input.
      for (const g of graphemes(out.replace('…', ''))) {
        expect(input).toContain(g);
      }
    }
  });

  it('shortenBranch keeps the distinctive suffix', () => {
    const branch = 'helion/session-0123456789abcdefkq64l6uy';
    const out = shortenBranch(branch, 24);
    expect(displayWidth(out)).toBeLessThanOrEqual(24);
    expect(out).toContain('kq64l6uy');
    expect(out).toContain('helion/session-');
    expect(shortenBranch('main', 24)).toBe('main');
  });
});
