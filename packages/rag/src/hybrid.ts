// Hybrid retrieval: BM25 (lexical) fused with dense-embedding cosine scores.
//
// BM25 alone is blind to synonyms and paraphrase ("auth" won't match
// `validateSession`). Fusing it with a dense score closes that gap while
// keeping BM25 as the instant, offline fallback when no embedding model is
// running. Both components are normalized to 0..1 and combined with weights
// before ranking — the pure function here stays model- and index-agnostic so
// it can be tested without any network.

import { type Bm25Params, bm25Scores } from './bm25.js';
import type { Chunk } from './chunk.js';

export type RetrievedChunk = Chunk & { score: number };

export type HybridSearchOptions = {
  topK?: number;
  /** Weight of the lexical (BM25) component. Default 0.5. */
  bm25Weight?: number;
  /** Weight of the dense (embedding) component. Default 0.5. */
  denseWeight?: number;
  bm25?: Bm25Params;
};

export type HybridSearchInput = {
  queryTokens: string[];
  docTokens: ReadonlyArray<ReadonlyArray<string>>;
  chunks: readonly Chunk[];
  /** Cosine similarity per chunk index; `undefined` means no dense vector. */
  denseScore?: ((chunkIndex: number) => number | undefined) | undefined;
  options?: HybridSearchOptions | undefined;
};

/**
 * Rank `chunks` against `queryTokens` combining normalized BM25 and dense
 * cosine scores. Returns the top hits with a positive combined score.
 */
export function hybridSearch(input: HybridSearchInput): RetrievedChunk[] {
  const { queryTokens, docTokens, chunks, denseScore } = input;
  const { topK = 8, bm25Weight = 0.5, denseWeight = 0.5 } = input.options ?? {};
  if (chunks.length === 0 || queryTokens.length === 0) return [];

  const bm25 = bm25Scores(queryTokens, docTokens, input.options?.bm25);
  const bm25Max = maxOf(bm25);

  const scored: Array<{ idx: number; score: number }> = [];
  for (let i = 0; i < chunks.length; i++) {
    const b = bm25Max > 0 ? (bm25[i] ?? 0) / bm25Max : 0;
    const rawDense = denseScore ? denseScore(i) : undefined;
    // Cosine is in [-1, 1]; remap to [0, 1] and treat missing as 0.
    const d = rawDense === undefined ? 0 : clamp01((rawDense + 1) / 2);
    const combined = bm25Weight * b + denseWeight * d;
    if (combined <= 0) continue;
    scored.push({ idx: i, score: combined });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK).map((s) => ({ ...chunks[s.idx]!, score: s.score }));
}

function maxOf(values: readonly number[]): number {
  let max = 0;
  for (const v of values) if (v > max) max = v;
  return max;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
