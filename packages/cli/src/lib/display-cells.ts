/**
 * Terminal display-cell measurement (HELION_TUI.md §3): placement and
 * slicing use display cells, navigation/deletion use grapheme boundaries.
 * String `.length` counts UTF-16 units and is wrong for wide glyphs,
 * combining marks and emoji sequences — never budget layout with it.
 */

const segmenter: Intl.Segmenter | null =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/** Split into grapheme clusters (user-perceived characters). */
export function graphemes(s: string): string[] {
  if (segmenter) return [...segmenter.segment(s)].map((part) => part.segment);
  return Array.from(s);
}

const COMBINING = /[\p{Mn}\p{Me}\p{Cf}]/u;

/** Display width of one code point: 0 for marks/format, 2 for wide, else 1. */
export function codePointWidth(cp: string): number {
  if (cp === '\t') return 2;
  const code = cp.codePointAt(0) ?? 0;
  if (code === 0) return 0;
  if (COMBINING.test(cp)) return 0;
  if (
    (code >= 0x1100 && code <= 0x115f) || // Hangul Jamo
    (code >= 0x2e80 && code <= 0xa4cf) || // CJK radicals..Yi (excl. Hangul syllables below overlap-ok)
    (code >= 0xac00 && code <= 0xd7a3) || // Hangul syllables
    (code >= 0xf900 && code <= 0xfaff) || // CJK compat ideographs
    (code >= 0xfe30 && code <= 0xfe6f) || // vertical forms
    (code >= 0xff00 && code <= 0xff60) || // fullwidth forms
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f1e6 && code <= 0x1f1ff) || // regional indicators (flags render 2 cells)
    (code >= 0x1f300 && code <= 0x1faff) || // emoji pictographs
    (code >= 0x20000 && code <= 0x3fffd) // plane 2 ideographs
  ) {
    return 2;
  }
  return 1;
}

/** Display width of one grapheme cluster (max of its code points). */
export function graphemeWidth(cluster: string): number {
  // Keycap sequences (e.g. U+0031 U+FE0F U+20E3) render two cells wide even
  // though no single code point is wide.
  if (cluster.includes('\u20e3')) return 2;
  let width = 0;
  for (const cp of cluster) width = Math.max(width, codePointWidth(cp));
  return width;
}

/** Total terminal cells occupied by `s` (no ANSI escapes may be present). */
export function displayWidth(s: string): number {
  let width = 0;
  for (const cluster of graphemes(s)) width += graphemeWidth(cluster);
  return width;
}

/** Truncate to at most `max` cells, ending with `ellipsis` when cut. */
export function truncateToWidth(s: string, max: number, ellipsis = '…'): string {
  if (max <= 0) return '';
  if (displayWidth(s) <= max) return s;
  const budget = Math.max(0, max - displayWidth(ellipsis));
  let out = '';
  let used = 0;
  for (const cluster of graphemes(s)) {
    const w = graphemeWidth(cluster);
    if (used + w > budget) break;
    out += cluster;
    used += w;
  }
  return out + ellipsis;
}

/** Right-pad with spaces to exactly `width` cells (no-op if already wider). */
export function padToWidth(s: string, width: number): string {
  const missing = width - displayWidth(s);
  return missing > 0 ? s + ' '.repeat(missing) : s;
}

/** Keep the distinctive suffix of a long branch: `helion/session-…kq64l6uy`. */
export function shortenBranch(branch: string, max: number): string {
  if (displayWidth(branch) <= max) return branch;
  const tail = 8;
  if (max > tail + 1) {
    const head = truncateToWidth(branch, max - tail - 1, '');
    return `${head}…${branch.slice(branch.length - tail)}`;
  }
  return truncateToWidth(branch, max);
}
