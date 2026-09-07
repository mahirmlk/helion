export type FileEdit =
  | { kind: 'create'; path: string; content: string }
  | { kind: 'overwrite'; path: string; content: string }
  | { kind: 'replace'; path: string; old: string; new: string; replace_all?: boolean };

export type EditResult =
  | {
      ok: true;
      path: string;
      newContent: string;
      occurrences: number;
      /** When set, the edit was applied via a fuzzy tier (whitespace- or
       * indentation-normalized) rather than a byte-for-byte match. Callers
       * surface this as a warning so the model knows its input was corrected. */
      reconciledBy?: 'whitespace' | 'indentation';
    }
  | {
      ok: false;
      path: string;
      error: EditError;
      details: string;
      /** Approximate line window of the file around where the search failed,
       * so the model can retry against real bytes instead of guessing. Only
       * present on `not_found`/`ambiguous` errors. */
      context?: { startLine: number; endLine: number; lines: string[] };
    };

export type EditError = 'not_found' | 'ambiguous' | 'file_exists' | 'invalid_path';

export function countOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) return 0;
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) return count;
    count += 1;
    pos = idx + needle.length;
  }
}

export function applyEdit(original: string, edit: FileEdit, fileExists: boolean): EditResult {
  switch (edit.kind) {
    case 'create':
      if (fileExists) {
        return {
          ok: false,
          path: edit.path,
          error: 'file_exists',
          details: `cannot create ${edit.path}: file already exists`,
        };
      }
      return {
        ok: true,
        path: edit.path,
        newContent: edit.content,
        occurrences: 1,
      };

    case 'overwrite':
      return {
        ok: true,
        path: edit.path,
        newContent: edit.content,
        occurrences: 1,
      };

    case 'replace':
      return replaceTiered(original, edit);
  }
}

/**
 * The multi-tier search/replace strategy. Never guesses:
 *
 * 1. **Exact match** — the `old` string must match byte-for-byte. Applied as-is.
 * 2. **Whitespace-normalized match** — if the exact tier fails, interior runs
 *    of tabs and spaces are collapsed on both sides and the strings are
 *    recompared line-by-line. The replacement is applied over the *original*
 *    span so the file keeps its own formatting. Result is flagged
 *    `reconciledBy: 'whitespace'`.
 * 3. **Line-number anchoring** — when the string tiers fail, the tool does not
 *    guess. The error carries a `context` window (the closest row plus its
 *    direct neighbours, already line-numbered) so the model re-reads the actual
 *    bytes and retries with the exact text.
 *
 * `replace_all` is only honored on the **exact** tier, because applying a
 * fuzzy match to every occurrence is exactly the kind of guess this engine
 * refuses to make. Setting `replace_all` with a non-exact match returns a
 * not-found error instead.
 */
function replaceTiered(original: string, edit: Extract<FileEdit, { kind: 'replace' }>): EditResult {
  const { path, old, new: replacement, replace_all } = edit;

  const exact = findExact(original, old);
  if (exact.occurrences === 0) {
    const fuzzy = findFuzzyReplacement(original, old);
    if (fuzzy !== null && (fuzzy.occurrences === 1 || replace_all === true)) {
      // Note: for replace_all we deliberately do NOT apply (see docstring).
      if (replace_all === true) {
        return {
          ok: false,
          path,
          error: 'not_found',
          details: `replace_all requires a byte-exact 'old' string; the current text only matches after ${fuzzy.matched} normalization. Re-read and retry with the exact text, or use a single (non-replace_all) edit.`,
          ...suggestionContext(original, old),
        };
      }
      return {
        ok: true,
        path,
        newContent: applyFuzzySpan(original, fuzzy.span, replacement),
        occurrences: fuzzy.occurrences,
        reconciledBy: fuzzy.matched,
      };
    }
    return {
      ok: false,
      path,
      error: 'not_found',
      details: `old text not found in ${path}; file may have changed. Re-read the surrounding lines and retry with the exact text, including whitespace.`,
      ...suggestionContext(original, old),
    };
  }

  if (exact.occurrences > 1 && !replace_all) {
    return {
      ok: false,
      path,
      error: 'ambiguous',
      details: `found ${exact.occurrences} exact matches in ${path}; provide more surrounding context or set replace_all`,
      ...suggestionContext(original, old),
    };
  }

  return {
    ok: true,
    path,
    newContent: replace_all
      ? original.split(old).join(replacement)
      : replaceSpan(original, exact.span, replacement),
    occurrences: exact.occurrences,
  };
}

type Span = { start: number; end: number };

type ExactMatch = { occurrences: number; span: Span };

type FuzzyMatch = {
  occurrences: number;
  span: Span;
  matched: 'whitespace' | 'indentation';
};

function findExact(haystack: string, needle: string): ExactMatch {
  const occurrences = countOccurrences(haystack, needle);
  if (occurrences === 0) return { occurrences: 0, span: { start: -1, end: -1 } };
  const start = haystack.indexOf(needle);
  return { occurrences, span: { start, end: start + needle.length } };
}

/**
 * Attempts the whitespace- then indentation-normalized tiers against
 * *singular* matches. Returns null when neither yields exactly one candidate.
 */
function findFuzzyReplacement(haystack: string, needle: string): FuzzyMatch | null {
  if (needle.length === 0) return null;

  const ws = findSingular(haystack, needle, collapseWhitespace);
  if (ws) return { ...ws, matched: 'whitespace' };

  const ind = findSingular(haystack, needle, stripLineIndent);
  if (ind) return { ...ind, matched: 'indentation' };

  return null;
}

/**
 * Finds a unique pair of normalized strings. Only returns a match when exactly
 * one span in the original maps onto the normalized search text (the
 * ambiguity that the fuzzy tiers refuse to resolve).
 */
function findSingular(
  haystack: string,
  needle: string,
  normalize: (text: string) => string,
): { occurrences: 1; span: Span } | null {
  const normHay = normalize(haystack);
  const normNeedle = normalize(needle);
  if (normNeedle.length === 0) return null;
  if (!normHay.includes(normNeedle)) return null;

  // Count normalized occurrences.
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = normHay.indexOf(normNeedle, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + normNeedle.length;
  }
  if (count !== 1) return null;

  const normStart = normHay.indexOf(normNeedle);
  const span = mapNormalizedSpan(haystack, normHay, normStart, normNeedle.length);
  if (span === null) return null;
  return { occurrences: 1, span };
}

/**
 * Maps a matched slice of the *normalized* haystack back onto byte offsets in
 * the original. Behind every normalized character sits exactly one original
 * character or byte-run (whitespace runs collapse to a single space; a
 * normalized space also maps to the run start). Newlines are never touched, so
 * line structure is preserved.
 *
 * Returns `null` when the normalized coordinates do not map back onto the
 * original (e.g. a normalization tier that deletes characters outright, or a
 * match running past the mapped region). Callers treat `null` as "no fuzzy
 * match" and fall through to a `not_found` error — never as a span anchored
 * at 0 or EOF, which would silently clobber the wrong bytes.
 */
function mapNormalizedSpan(
  original: string,
  normalized: string,
  normStart: number,
  normLength: number,
): Span | null {
  // Walk both strings in lock-step computing each normalized index -> original index.
  const origIndexByNorm = new Map<number, number>();
  let oi = 0;
  let ni = 0;
  while (oi < original.length && ni < normalized.length + 1) {
    if (original[oi] === ' ' || original[oi] === '\t') {
      // collapse the whole run into one normalized space
      const runStart = oi;
      while (oi < original.length && (original[oi] === ' ' || original[oi] === '\t')) oi += 1;
      if (!origIndexByNorm.has(ni)) origIndexByNorm.set(ni, runStart);
      ni += 1;
      continue;
    }
    if (!origIndexByNorm.has(ni)) origIndexByNorm.set(ni, oi);
    oi += 1;
    ni += 1;
  }

  const start = origIndexByNorm.get(normStart);
  if (start === undefined) return null;
  const afterEnd = origIndexByNorm.get(normStart + normLength);
  if (afterEnd !== undefined) return { start, end: afterEnd };
  // A match running exactly to the end of the normalized string maps to EOF.
  if (normStart + normLength >= normalized.length) return { start, end: original.length };
  return null;
}

function replaceSpan(haystack: string, span: Span, replacement: string): string {
  const before = haystack.slice(0, span.start);
  const after = haystack.slice(span.end);
  return before + replacement + after;
}

/**
 * Applies a fuzzy-tier replacement without wrecking the file's indentation.
 * The span covers the leading whitespace of the matched line(s); we re-derive
 * the matched block's own leading indentation from the original and re-indent
 * the replacement (and every subsequent line) to it. Callers then see the file
 * keep its own formatting, just with the new content swapped in.
 */
function applyFuzzySpan(haystack: string, span: Span, replacement: string): string {
  const indent = indentOf(haystack, span.start);
  const reindented = reindent(replacement, indent);
  return haystack.slice(0, span.start) + reindented + haystack.slice(span.end);
}

/** Returns the leading whitespace of the line containing `pos`. */
function indentOf(text: string, pos: number): string {
  const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
  const m = text.slice(lineStart).match(/^[\t ]*/);
  return m !== null ? m[0] : '';
}

/**
 * Re-indents the replacement so its first line uses `indent` instead of its
 * own leading whitespace, while keeping the relative indentation of nested
 * lines intact. `leading` (the first line's original indent) is removed from
 * every line before `indent` is applied, so continuation lines keep their
 * depth relative to the block.
 */
function reindent(text: string, indent: string): string {
  const lines = text.split('\n');
  const leading = (lines[0] ?? '').match(/^[\t ]*/)?.[0] ?? '';
  return lines
    .map((l) => {
      if (l === '') return l;
      return indent + l.slice(l.startsWith(leading) ? leading.length : 0);
    })
    .join('\n');
}

/** Collapses literal tabs so an indentation-vs-spaces mismatch is invisible. */
function collapseWhitespace(text: string): string {
  return text.replace(/[ \t]+/g, ' ');
}

/** Strips the common leading whitespace of the line block (indent-agnostic). */
function stripLineIndent(text: string): string {
  const lines = text.split('\n');
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0) return text;
  let min = Number.POSITIVE_INFINITY;
  for (const l of nonEmpty) {
    const m = l.match(/^[\t ]*/);
    if (m !== null) min = Math.min(min, m[0].length);
  }
  if (!Number.isFinite(min)) min = 0;
  return lines.map((l) => l.slice(min)).join('\n');
}

/**
 * Returns a small, line-numbered window around the closest guess for the
 * search text: the row whose trimmed first line best overlaps the first line.
 * Used on failures so the model re-reads the real text instead of guessing.
 */
function suggestionContext(original: string, search: string): { context: EditResultContext } {
  const lines = splitLines(original);
  const first = firstLine(search).trim();
  let guess = -1;
  let best = -1;
  for (let i = 0; i < lines.length; i++) {
    const score = lineSimilarity(lines[i]!, first);
    if (score > best) {
      best = score;
      guess = i;
    }
  }

  if (guess === -1) {
    const endLine = Math.min(10, lines.length);
    return {
      context: { startLine: 1, endLine, lines: numbered(lines.slice(0, endLine), 1) },
    };
  }

  const startLine = Math.max(0, guess - 3);
  const endLine = Math.min(lines.length - 1, guess + 3);
  return {
    context: {
      startLine: startLine + 1,
      endLine: endLine + 1,
      lines: numbered(lines.slice(startLine, endLine + 1), startLine + 1),
    },
  };
}

type EditResultContext = { startLine: number; endLine: number; lines: string[] };

function numbered(lines: string[], startOffset: number): string[] {
  const width = String(startOffset + lines.length).length;
  return lines.map((l, i) => `${String(startOffset + i).padStart(width, ' ')}  ${l}`);
}

function firstLine(text: string): string {
  const nl = text.indexOf('\n');
  return nl === -1 ? text : text.slice(0, nl);
}

function lineSimilarity(a: string, b: string): number {
  const ta = a.trim();
  const tb = b.trim();
  if (tb.length === 0) return 0;
  if (ta === tb) return 1;
  const wa = tokenize(ta);
  const wb = tokenize(tb);
  if (wa.length === 0 || wb.length === 0) return 0;
  const set = new Set(wb);
  let hit = 0;
  for (const w of wa) if (set.has(w)) hit += 1;
  // Dice coefficient: 2*|A∩B| / (|A|+|B|). Token overlap only; no substring
  // shortcuts, so "line 1" does not out-rank "line 12" against the needle.
  return (2 * hit) / (wa.length + wb.length);
}

function tokenize(text: string): string[] {
  return text.split(/[^A-Za-z0-9_$]+/).filter(Boolean);
}

function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}
