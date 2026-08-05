// BM25 scoring for the retrieval layer.
//
// Classic Okapi BM25 over sparse token vectors: each document is scored against
// a query by summing per-term inverse-document-frequency weighted term
// frequency, length-normalized. Dependency-free and deterministic.

export type Bm25Params = {
  /** Term-frequency saturation factor. Default 1.5. */
  k1?: number;
  /** Length-normalization factor. Default 0.75. */
  b?: number;
};

/**
 * Returns a score per document (same order as `documents`). Terms that appear
 * in every document get an idf of ~0, so ubiquitous tokens like `function` do
 * not dominate rankings.
 */
export function bm25Scores(
  queryTokens: string[],
  documents: ReadonlyArray<ReadonlyArray<string>>,
  params: Bm25Params = {},
): number[] {
  const n = documents.length;
  const scores = new Array<number>(n).fill(0);
  if (n === 0 || queryTokens.length === 0) return scores;

  const k1 = params.k1 ?? 1.5;
  const b = params.b ?? 0.75;

  let totalLength = 0;
  const docLengths = new Array<number>(n);
  const docFrequencies: Array<Map<string, number>> = new Array<Map<string, number>>(n);
  const df = new Map<string, number>();

  for (let d = 0; d < n; d++) {
    const doc = documents[d];
    if (!doc) continue;
    docLengths[d] = doc.length;
    totalLength += doc.length;
    const freq = new Map<string, number>();
    for (const term of doc) {
      const count = (freq.get(term) ?? 0) + 1;
      freq.set(term, count);
      if (count === 1) df.set(term, (df.get(term) ?? 0) + 1);
    }
    docFrequencies[d] = freq;
  }

  const avgdl = totalLength / n;
  if (avgdl === 0) return scores;

  const idf = (term: string): number => {
    const docCount = df.get(term) ?? 0;
    return Math.log(1 + (n - docCount + 0.5) / (docCount + 0.5));
  };

  for (const queryTerm of queryTokens) {
    const termIdf = idf(queryTerm);
    if (termIdf === 0) continue;
    for (let d = 0; d < n; d++) {
      const freq = docFrequencies[d];
      if (!freq) continue;
      const tf = freq.get(queryTerm);
      if (tf === undefined) continue;
      const dl = docLengths[d] ?? 0;
      const denominator = tf + k1 * (1 - b + (b * dl) / avgdl);
      scores[d] = (scores[d] ?? 0) + (termIdf * (tf * (k1 + 1))) / denominator;
    }
  }

  return scores;
}
