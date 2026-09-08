const BOUNDARY_CHARS = new Set(['/', '-', '_', '.', ' ', '\\', ':']);

export type FuzzyMatch = {
  score: number;
  indices: number[];
};

export function fuzzyMatch(text: string, query: string): FuzzyMatch | null {
  if (query.length === 0) return { score: 0, indices: [] };
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  const indices: number[] = [];
  let score = 0;
  let searchFrom = 0;
  let prevIndex = -1;
  for (let qi = 0; qi < needle.length; qi += 1) {
    const char = needle[qi]!;
    const idx = haystack.indexOf(char, searchFrom);
    if (idx === -1) return null;
    indices.push(idx);
    if (prevIndex === idx - 1) {
      score += 8;
    } else if (idx === 0 || BOUNDARY_CHARS.has(haystack[idx - 1]!)) {
      score += 6;
    } else {
      score += 1;
    }
    if (idx > searchFrom && prevIndex !== -1) score -= 1;
    searchFrom = idx + 1;
    prevIndex = idx;
  }
  const gap = text.length - needle.length;
  score -= Math.floor(gap / 8);
  return { score, indices };
}

export function fuzzyFilter<T>(
  items: readonly T[],
  query: string,
  getText: (item: T) => string,
): T[] {
  if (query.trim().length === 0) return [...items];
  const scored: Array<{ item: T; score: number }> = [];
  for (const item of items) {
    const match = fuzzyMatch(getText(item), query.trim());
    if (match !== null) scored.push({ item, score: match.score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.item);
}
