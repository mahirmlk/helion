// Direct-to-buffer streaming surface.
//
// This is the hot-path bypass around React/Ink for streaming token deltas.
// `StreamBuffer` owns a 2D cell grid (the "ring buffer" — rows scroll and the
// viewport stays fixed) plus cursor position, and `blit()` renders only the
// rows that changed since the last painted frame as raw ANSI (cursor addressing
// + SGR). Ink/React is used only for static chrome; the stream never touches it.
//
// Unlike a swap-on-present double buffer, `StreamBuffer` keeps one canonical
// grid and a snapshot of the last painted state; `present()` diffs the two and
// advances the snapshot. Incremental writes therefore never "revert" an already
// painted frame.
//
// Writes are coalesced by the caller on a frame tick (e.g. `setInterval` at
// 16ms), so a burst of `text_delta` events produces a single terminal write.

import { type Cell, type CellPatch, Screen, diffCells } from './screen.js';
import { EMPTY_STYLE, SGR_RESET, type Style, isStyleEmpty, styleToSgr } from './style.js';
import { charWidth } from './unicode.js';

export class StreamBuffer {
  readonly cols: number;
  readonly rows: number;
  private readonly grid: Screen;
  private readonly painted: Screen;
  private cursorRow = 0;
  private cursorCol = 0;

  constructor(cols: number, rows: number) {
    this.cols = Math.max(1, cols);
    this.rows = Math.max(1, rows);
    this.grid = new Screen(this.cols, this.rows);
    this.painted = new Screen(this.cols, this.rows);
  }

  get cursor(): { row: number; col: number } {
    return { row: this.cursorRow, col: this.cursorCol };
  }

  /** Write text at the cursor with wrapping; advances and auto-scrolls. */
  write(text: string, style: Style = EMPTY_STYLE): void {
    for (const ch of Array.from(text)) {
      if (ch === '\n') {
        this.newline();
        continue;
      }
      if (ch === '\r') {
        this.cursorCol = 0;
        continue;
      }
      const width = charWidth(ch);
      if (this.cursorCol + width > this.cols) this.newline();
      this.grid.put(this.cursorRow, this.cursorCol, ch, style);
      this.cursorCol += width;
    }
  }

  newline(): void {
    this.cursorCol = 0;
    this.cursorRow += 1;
    this.scrollToFit();
  }

  clear(): void {
    this.grid.clear();
    this.cursorRow = 0;
    this.cursorCol = 0;
  }

  /** Cells changed since the last painted frame, or `null` when nothing changed. */
  present(): CellPatch[] | null {
    const patches: CellPatch[] = [];
    for (let r = 0; r < this.rows; r++) {
      const g = this.grid.row(r);
      const p = this.painted.row(r);
      if (rowEqual(g, p)) continue;
      patches.push(...diffCells(p, g, r));
    }
    if (patches.length === 0) return null;
    this.syncPainted();
    return patches;
  }

  /** Number of rows differing from the last painted frame. */
  dirtyRows(): number {
    let n = 0;
    for (let r = 0; r < this.rows; r++) {
      if (!rowEqual(this.grid.row(r), this.painted.row(r))) n += 1;
    }
    return n;
  }

  /** Diff and return the raw ANSI bytes to paint this frame; '' when clean. */
  blit(): string {
    const patches = this.present();
    if (patches === null || patches.length === 0) return '';
    return renderPatches(patches);
  }

  private scrollToFit(): void {
    if (this.cursorRow < this.rows) return;
    const overflow = this.cursorRow - (this.rows - 1);
    if (overflow >= this.rows) {
      this.grid.clear();
      this.cursorRow = this.rows - 1;
      return;
    }
    const keep = this.rows - overflow;
    for (let r = 0; r < keep; r++) {
      const src = this.grid.row(r + overflow);
      for (let c = 0; c < this.cols; c++) {
        const cell = src[c];
        this.grid.put(r, c, cell?.text ?? ' ', cell?.style ?? EMPTY_STYLE);
      }
    }
    for (let r = keep; r < this.rows; r++) this.grid.clearRow(r);
    this.cursorRow = this.rows - 1;
  }

  /** Bring the painted snapshot up to date with the canonical grid. */
  private syncPainted(): void {
    for (let r = 0; r < this.rows; r++) {
      const g = this.grid.row(r);
      if (rowEqual(g, this.painted.row(r))) continue;
      this.painted.writeRow(r, g);
    }
  }
}

/**
 * Encode diff patches as raw ANSI bytes: position the cursor, apply SGR, emit
 * the changed run, and reset. This is what the CLI writes to `process.stdout`
 * to bypass React — no DOM, no reconciliation.
 */
export function renderPatches(patches: readonly CellPatch[]): string {
  const out: string[] = [];
  for (const patch of patches) {
    out.push(`\u001b[${patch.row + 1};${patch.col + 1}H`);
    let active: string | null = null;
    for (const cell of patch.cells) {
      const sgr = styleToSgr(cell.style);
      if (sgr.length === 0) {
        if (active !== null) {
          out.push(SGR_RESET);
          active = null;
        }
      } else if (sgr !== active) {
        out.push(sgr);
        active = sgr;
      }
      out.push(cell.text);
    }
    if (active !== null) out.push(SGR_RESET);
  }
  return out.join('');
}

function rowEqual(a: readonly Cell[], b: readonly Cell[]): boolean {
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
