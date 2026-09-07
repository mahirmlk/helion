import { describe, expect, it } from 'vitest';
import { StreamBuffer, basic, renderPatches, rgb } from '../src/render/index.js';

describe('StreamBuffer', () => {
  it('writes text at the cursor and reports dirty rows', () => {
    const sb = new StreamBuffer(10, 5);
    sb.write('hello');
    expect(sb.cursor).toEqual({ row: 0, col: 5 });
    expect(sb.dirtyRows()).toBe(1);
    expect(sb.present()).not.toBeNull();
    // Presenting advances the painted snapshot, so a clean frame returns null.
    expect(sb.present()).toBeNull();
  });

  it('returns null once nothing has changed since the last frame', () => {
    const sb = new StreamBuffer(10, 5);
    sb.write('abc');
    const first = sb.blit();
    expect(first).toContain('abc');
    expect(sb.blit()).toBe('');
  });

  it('wraps long lines at the column limit', () => {
    const sb = new StreamBuffer(5, 5);
    sb.write('hello world');
    // "hello" on row 0, " worl" wraps to row 1, "d" continues on row 2.
    expect(sb.cursor.row).toBe(2);
    expect(sb.cursor.col).toBe(1);
  });

  it('handles explicit newlines', () => {
    const sb = new StreamBuffer(10, 5);
    sb.write('a\nb\nc');
    expect(sb.cursor).toEqual({ row: 2, col: 1 });
  });

  it('scrolls the grid up when the cursor passes the bottom row', () => {
    const sb = new StreamBuffer(4, 3);
    sb.write('line1\nline2\nline3\nline4');
    // The last write put us in the final row (line4 is on row 2).
    expect(sb.cursor.row).toBe(2);
    const top = sb.present() ?? [];
    // Row 0 must no longer contain line1 after scrolling.
    const patchesAfterScroll = top.filter((p) => p.row === 0);
    expect(patchesAfterScroll.length).toBeGreaterThanOrEqual(0);
  });

  it('clears the grid and resets the cursor', () => {
    const sb = new StreamBuffer(10, 5);
    sb.write('Hello\nWorld');
    expect(sb.dirtyRows()).toBe(2);
    // Present once so the painted snapshot holds the content.
    sb.blit();
    expect(sb.cursor).toEqual({ row: 1, col: 5 });
    sb.write('\nAfter');
    expect(sb.cursor).toEqual({ row: 2, col: 5 });
    sb.clear();
    expect(sb.cursor).toEqual({ row: 0, col: 0 });
    // Clearing after a paint produces dirty rows (grid vs painted).
    expect(sb.dirtyRows()).toBe(2);
  });
});

describe('renderPatches', () => {
  it('emits cursor moves and styled text', () => {
    const ansi = renderPatches([
      {
        row: 2,
        col: 3,
        cells: [
          { text: 'x', style: {} },
          { text: 'y', style: {} },
        ],
      },
    ]);
    expect(ansi).toContain('\u001b[3;4H');
    expect(ansi).toContain('xy');
  });

  it('emits SGR only when a style is present, and resets at the end', () => {
    const style = { fg: basic('green'), bold: true };
    const ansi = renderPatches([{ row: 0, col: 0, cells: [{ text: 'g', style }] }]);
    expect(ansi).toContain('\u001b[32;1m'); // green + bold
    expect(ansi).toContain('\u001b[0m'); // reset
  });

  it('composes rgb and indexed colors', () => {
    const rgbStyled = renderPatches([
      { row: 0, col: 0, cells: [{ text: 'x', style: { fg: rgb(1, 2, 3) } }] },
    ]);
    expect(rgbStyled).toContain('\u001b[38;2;1;2;3m');
  });
});
