export type FuzzyResult = {
  match: boolean;
  score: number;
  indices: number[];
};

export function fuzzyMatch(query: string, target: string): FuzzyResult {
  if (query.length === 0) return { match: true, score: 0, indices: [] };
  const q = query.toLowerCase();
  const t = target.toLowerCase();

  const exactIdx = t.indexOf(q);
  if (exactIdx !== -1) {
    const indices = Array.from({ length: q.length }, (_, i) => exactIdx + i);
    return { match: true, score: 0, indices };
  }

  if (t.startsWith(q)) {
    const indices = Array.from({ length: q.length }, (_, i) => i);
    return { match: true, score: 1, indices };
  }

  const indices: number[] = [];
  let qi = 0;
  let gaps = 0;
  let lastMatch = -1;

  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      if (lastMatch !== -1 && ti - lastMatch > 1) gaps++;
      indices.push(ti);
      lastMatch = ti;
      qi++;
    }
  }

  if (qi < q.length) return { match: false, score: Number.POSITIVE_INFINITY, indices: [] };

  const score = 2 + gaps;
  return { match: true, score, indices };
}

export type SearchResult = {
  id: string;
  type: 'session' | 'file' | 'command' | 'prompt' | 'action';
  label: string;
  detail: string;
  score: number;
  action: () => void;
};

export function rankResults(results: SearchResult[]): SearchResult[] {
  return results
    .filter((r) => r.score < Number.POSITIVE_INFINITY)
    .sort((a, b) => a.score - b.score || a.label.localeCompare(b.label));
}
