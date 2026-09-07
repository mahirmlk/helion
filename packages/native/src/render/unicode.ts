// Unicode engine: reliable gylph-width measurement, text wrapping and row
// hashing. This is the layer that keeps emoji, CJK and Nerd Font glyphs from
// breaking cell alignment in the incremental renderer.

import type { Cell } from './screen.js';
import { styleKey } from './style.js';

/** Width of a single extended grapheme cluster: emoji/CJK render wide (2). */
export function charWidth(ch: string): 0 | 1 | 2 {
  const code = ch.codePointAt(0);
  if (code === undefined) return 0;
  // Combining marks and zero-width joiners take no column space.
  if (code === 0x200d || code === 0xfe0e || code === 0xfe0f) return 0;
  if (code >= 0x0300 && code <= 0x036f) return 0; // combining diacritics
  if (code >= 0x1ab0 && code <= 0x1aff) return 0;
  if (code >= 0x20d0 && code <= 0x20ff) return 0;
  if (code >= 0xfe20 && code <= 0xfe2f) return 0;

  // Emoji.
  if (code >= 0x1f000 && code <= 0x1faff) return 2; // misc symbols & pictographs
  if (code >= 0x1f300 && code <= 0x1f64f) return 2;
  if (code >= 0x1f680 && code <= 0x1f6ff) return 2;

  // East Asian wide / fullwidth.
  if (
    (code >= 0x1100 && code <= 0x115f) || // Hangul Jamo
    (code >= 0x2e80 && code <= 0x9ffc) || // CJK radicals + unified ideographs
    (code >= 0xac00 && code <= 0xd7a3) || // Hangul syllables
    (code >= 0xf900 && code <= 0xfaff) || // CJK compat ideographs
    (code >= 0xff01 && code <= 0xff60) || // fullwidth forms
    (code >= 0xffe0 && code <= 0xffe6)
  ) {
    return 2;
  }
  if (code === 0x00a0 || code === 0x3000) return 1;
  return 1;
}

/** Total display width of a string in terminal columns. */
export function measureWidth(text: string): number {
  let w = 0;
  for (const ch of Array.from(text)) {
    w += charWidth(ch);
  }
  return w;
}

/**
 * Truncate a string so its display width is at most `max` columns.
 * A wide glyph that would straddle the boundary is dropped entirely.
 */
export function truncate(text: string, max: number): string {
  if (max <= 0) return '';
  let w = 0;
  let end = 0;
  for (const ch of Array.from(text)) {
    const cw = charWidth(ch);
    if (w + cw > max) break;
    w += cw;
    end += ch.length;
  }
  return text.slice(0, end);
}

/** Hard-wrap a string to `width` using true glyph widths. */
export function wrapText(text: string, width: number): string[] {
  if (width <= 0) return [];
  const lines: string[] = [];
  let line = '';
  let lineW = 0;
  for (const ch of Array.from(text)) {
    if (ch === '\n') {
      lines.push(line);
      line = '';
      lineW = 0;
      continue;
    }
    const cw = charWidth(ch);
    if (lineW + cw > width) {
      lines.push(line);
      line = ch === ' ' ? '' : ch;
      lineW = ch === ' ' ? 0 : cw;
    } else {
      line += ch;
      lineW += cw;
    }
  }
  lines.push(line);
  return lines;
}

/** Count the number of terminal rows a block covers at `width`. */
export function countLines(text: string, width: number): number {
  if (text.length === 0) return 0;
  let n = 0;
  for (const lineRaw of text.split('\n')) {
    const w = measureWidth(lineRaw);
    n += Math.max(1, Math.ceil(w / Math.max(1, width)));
  }
  return n;
}

/** FNV-1a 32-bit hash — cheap, deterministic content fingerprint. */
export function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h >>> 0;
}

/** Hash a row of cells (text + style) for incremental/render-cache keying. */
export function rowHash(cells: readonly Cell[]): string {
  let h = 0x811c9dc5;
  for (const c of cells) {
    for (let i = 0; i < c.text.length; i++) {
      h ^= c.text.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    const k = styleKey(c.style);
    for (let i = 0; i < k.length; i++) {
      h ^= k.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    h ^= 0x9e; // row separator between cells
  }
  return h.toString(16);
}
