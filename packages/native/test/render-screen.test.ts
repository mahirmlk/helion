import { describe, expect, it } from 'vitest';
import { BLANK_CELL, DoubleBuffer, Screen, diffCells, makeCell } from '../src/render/screen.js';
import { rgb } from '../src/render/style.js';

describe('Screen', () => {
  it('stores and reads cells', () => {
    const screen = new Screen(10, 5);
    screen.put(2, 1, 'hi', {});
    expect(screen.cell(2, 1)?.text).toBe('h');
    expect(screen.cell(2, 2)?.text).toBe('i');
  });

  it('handles wide glyphs as two columns', () => {
    const screen = new Screen(10, 1);
    screen.put(0, 0, '你', {});
    expect(screen.cell(0, 0)?.text).toBe('你');
    expect(screen.cell(0, 1)?.text).toBe('');
  });

  it('resizes preserving top-left content', () => {
    const screen = new Screen(10, 10);
    screen.put(0, 0, 'x', {});
    screen.resize(5, 5);
    expect(screen.cols).toBe(5);
    expect(screen.rows).toBe(5);
    expect(screen.cell(0, 0)?.text).toBe('x');
  });
});

describe('DoubleBuffer', () => {
  it('emits only changed cells across repainted frames', () => {
    const db = new DoubleBuffer(10, 3);
    // Frame 1: paint the full frame, present once.
    db.back.put(0, 0, 'hello', {});
    const patches = db.present();
    expect(patches).not.toBeNull();
    expect(patches).toHaveLength(1);
    expect(patches?.[0]?.row).toBe(0);
    expect(patches?.[0]?.col).toBe(0);
    expect(patches?.[0]?.cells).toHaveLength(5);

    // Frame 2: repaint the identical frame -> no paint at all.
    db.back.put(0, 0, 'hello', {});
    expect(db.present()).toBeNull();

    // Frame 3: only the changed run is re-emitted.
    db.back.put(0, 0, 'hellx', {});
    const second = db.present();
    expect(second?.[0]?.col).toBe(4);
    expect(second?.[0]?.cells).toHaveLength(1);
  });

  it('treats a style change as a change', () => {
    const db = new DoubleBuffer(4, 1);
    db.back.put(0, 0, 'abc', {});
    db.present();
    db.back.put(0, 0, 'abc', {});
    expect(db.present()).toBeNull();
    db.back.put(0, 0, 'abc', { bold: true });
    expect(db.present()).not.toBeNull();
  });

  it('reports dirty row counts', () => {
    const db = new DoubleBuffer(4, 3);
    expect(db.dirtyCount()).toBe(0);
    db.back.put(0, 0, 'x', {});
    expect(db.dirtyCount()).toBe(1);
  });
});

describe('diffCells', () => {
  it('finds a single run at a specific column', () => {
    const prev = [makeCell('a'), makeCell('b'), makeCell('c')];
    const next = [makeCell('a'), makeCell('X'), makeCell('c')];
    const patches = diffCells(prev, next, 0);
    expect(patches).toHaveLength(1);
    expect(patches[0]?.col).toBe(1);
    expect(patches[0]?.cells[0]?.text).toBe('X');
  });

  it('handles rows of different lengths', () => {
    const prev = [makeCell('a')];
    const next = [makeCell('a'), makeCell('b')];
    const patches = diffCells(prev, next, 2);
    expect(patches[0]?.col).toBe(1);
    expect(patches[0]?.row).toBe(2);
  });

  it('returns no patches for identical rows', () => {
    const row = [makeCell('a'), makeCell('b')];
    expect(diffCells(row, row, 0)).toHaveLength(0);
    expect(diffCells([makeCell('a', {})], [makeCell('a', {})], 0)).toHaveLength(0);
  });

  it('detects color differences', () => {
    const a = [makeCell('x', {})];
    const b = [makeCell('x', { fg: rgb(255, 0, 0) })];
    expect(diffCells(a, b, 0)).toHaveLength(1);
  });
});

describe('blank cell helpers', () => {
  it('BLANK_CELL is a stable blank', () => {
    expect(BLANK_CELL.text).toBe(' ');
  });
});
