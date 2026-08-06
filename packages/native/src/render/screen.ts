// Double-buffered cell screen with dirty-region tracking and incremental diff.
//
// The engine renders into a back buffer and only ever paints cells that differ
// from the front buffer. Identical cells are never re-emitted, which eliminates
// flicker and keeps terminal output proportional to the change, not the frame.

import { EMPTY_STYLE, type Style, isStyleEmpty } from './style.js';
import { charWidth } from './unicode.js';

export type Cell = {
  text: string;
  style: Style;
};

export const BLANK_CELL: Cell = { text: ' ', style: EMPTY_STYLE };

export function makeCell(text = ' ', style: Style = EMPTY_STYLE): Cell {
  return { text, style };
}

export function isSameCell(a: Cell, b: Cell): boolean {
  if (a.text !== b.text) return false;
  if (a.style === b.style) return true;
  return isStyleEmpty(a.style) && isStyleEmpty(b.style);
}

/** A contiguous horizontal run of changed cells on one row. */
export type CellPatch = {
  row: number;
  col: number;
  cells: Cell[];
};

/** Compute the minimal set of horizontal runs that differ between two rows. */
export function diffCells(prev: readonly Cell[], next: readonly Cell[], row = 0): CellPatch[] {
  const patches: CellPatch[] = [];
  const len = Math.max(prev.length, next.length);
  let runStart = -1;
  const run: Cell[] = [];
  const flush = () => {
    if (runStart >= 0) {
      patches.push({ row, col: runStart, cells: [...run] });
      run.length = 0;
      runStart = -1;
    }
  };
  for (let i = 0; i < len; i++) {
    const a = prev[i];
    const b = next[i];
    const same =
      a !== undefined &&
      b !== undefined &&
      a.text === b.text &&
      (a.style === b.style || (isStyleEmpty(a.style) && isStyleEmpty(b.style)));
    if (same) {
      flush();
    } else {
      if (runStart < 0) runStart = i;
      run.push(b ?? BLANK_CELL);
    }
  }
  flush();
  return patches;
}

export class Screen {
  cols: number;
  rows: number;
  private grid: Cell[][];

  constructor(cols: number, rows: number) {
    this.cols = Math.max(0, cols);
    this.rows = Math.max(0, rows);
    this.grid = this.blankGrid(this.cols, this.rows);
  }

  private blankGrid(cols: number, rows: number): Cell[][] {
    const g: Cell[][] = [];
    for (let r = 0; r < rows; r++) {
      const row: Cell[] = [];
      for (let c = 0; c < cols; c++) row.push(BLANK_CELL);
      g.push(row);
    }
    return g;
  }

  resize(cols: number, rows: number): void {
    const nc = Math.max(0, cols);
    const nr = Math.max(0, rows);
    if (nc === this.cols && nr === this.rows) return;
    const g = this.blankGrid(nc, nr);
    for (let r = 0; r < Math.min(nr, this.rows); r++) {
      for (let c = 0; c < Math.min(nc, this.cols); c++) {
        const src = this.grid[r]?.[c];
        if (src) g[r]![c] = src;
      }
    }
    this.grid = g;
    this.cols = nc;
    this.rows = nr;
  }

  clear(style: Style = EMPTY_STYLE): void {
    for (let r = 0; r < this.rows; r++) {
      const row = this.grid[r]!;
      for (let c = 0; c < this.cols; c++) row[c] = makeCell(' ', style);
    }
  }

  /** Blank a single row, preserving the other rows. */
  clearRow(row: number, style: Style = EMPTY_STYLE): void {
    if (row < 0 || row >= this.rows) return;
    const cells = this.grid[row]!;
    for (let c = 0; c < this.cols; c++) cells[c] = makeCell(' ', style);
  }

  /** Put text at (row, col); wide glyphs advance the cursor by their width. */
  put(row: number, col: number, text: string, style: Style = EMPTY_STYLE): void {
    if (row < 0 || row >= this.rows) return;
    let c = col;
    for (const ch of Array.from(text)) {
      if (c < 0) {
        c += 1;
        continue;
      }
      if (c >= this.cols) break;
      const rowCells = this.grid[row]!;
      const width = charWidth(ch);
      rowCells[c] = makeCell(ch, style);
      if (width === 2 && c + 1 < this.cols) {
        // Second half of a wide glyph is an empty continuation cell.
        rowCells[c + 1] = makeCell('', style);
      }
      c += width;
    }
  }

  cell(row: number, col: number): Cell | undefined {
    if (row < 0 || row >= this.rows) return undefined;
    if (col < 0 || col >= this.cols) return undefined;
    return this.grid[row]![col];
  }

  row(row: number): readonly Cell[] {
    if (row < 0 || row >= this.rows) return [];
    return this.grid[row]!;
  }

  /** Copy `cells` into `row` (used to sync the painted snapshot after scroll). */
  writeRow(row: number, cells: readonly Cell[]): void {
    if (row < 0 || row >= this.rows) return;
    const target = this.grid[row]!;
    for (let c = 0; c < this.cols; c++) target[c] = cells[c] ?? BLANK_CELL;
  }
}

/**
 * Front/back double buffer. `present()` diffs the freshly painted back buffer
 * against the front buffer, returns only the changed runs, and swaps.
 */
export class DoubleBuffer {
  front: Screen;
  back: Screen;

  constructor(cols: number, rows: number) {
    this.front = new Screen(cols, rows);
    this.back = new Screen(cols, rows);
  }

  resize(cols: number, rows: number): void {
    this.front.resize(cols, rows);
    this.back.resize(cols, rows);
  }

  /**
   * Returns the patches needed to bring the front buffer to the back buffer's
   * current state, then swaps so the back buffer becomes the new front.
   * Returns `null` when there is nothing to paint.
   */
  present(): CellPatch[] | null {
    const patches: CellPatch[] = [];
    for (let r = 0; r < this.front.rows; r++) {
      const f = this.front.row(r);
      const b = this.back.row(r);
      if (sameRow(f, b)) continue;
      patches.push(...diffCells(f, b, r));
    }
    if (patches.length === 0) return null;
    const tmp = this.front;
    this.front = this.back;
    this.back = tmp;
    return patches;
  }

  /** Number of rows that differ from front to back (dirty-row count). */
  dirtyCount(): number {
    let n = 0;
    for (let r = 0; r < this.front.rows; r++) {
      if (!sameRow(this.front.row(r), this.back.row(r))) n += 1;
    }
    return n;
  }
}

function sameRow(a: readonly Cell[], b: readonly Cell[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ca = a[i];
    const cb = b[i];
    if (ca === cb) continue;
    if (ca!.text !== cb!.text) return false;
    if (!(isStyleEmpty(ca!.style) && isStyleEmpty(cb!.style))) return false;
  }
  return true;
}
