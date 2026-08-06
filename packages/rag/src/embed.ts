// End-to-end dense-index helpers: embed every chunk into a `VectorIndex` and
// run a hybrid retrieval that combines BM25 with the embedding of the query.
//
// These compose `RagIndex` (BM25) with `OllamaEmbedder` (dense) and
// `VectorIndex` (pure-TS kNN). Chunks are addressed by their insertion index,
// which is how `RagIndex`'s `retrieveHybrid` looks up dense scores.

import { type RetrievedChunk, hybridSearch } from './hybrid.js';
import type { OllamaEmbedder } from './ollama.js';
import type { RagIndex } from './store.js';
import { VectorIndex } from './vector.js';

export type EmbedIndexOptions = {
  /** Texts embedded per `embedMany` call. Default 16. */
  batchSize?: number;
};

/**
 * Embed every chunk of `index` and return a `VectorIndex` whose ids are the
 * chunk insertion indices (0-based), matching `RagIndex.retrieveHybrid`.
 * Without a reachable Ollama server this throws — callers should catch and
 * fall back to plain BM25 retrieval.
 */
export async function embedIndex(
  index: RagIndex,
  embedder: Pick<OllamaEmbedder, 'embedMany'>,
  options: EmbedIndexOptions = {},
): Promise<VectorIndex> {
  const batchSize = Math.max(1, options.batchSize ?? 16);
  const chunks = index.allChunks;
  const vectorIndex = new VectorIndex();
  for (let offset = 0; offset < chunks.length; offset += batchSize) {
    const batch = chunks.slice(offset, offset + batchSize);
    const vectors = await embedder.embedMany(batch.map((c) => c.text));
    for (let j = 0; j < batch.length; j++) {
      vectorIndex.add(String(offset + j), vectors[j]!);
    }
  }
  return vectorIndex;
}

export type HybridRetrieveOptions = {
  topK?: number;
  bm25Weight?: number;
  denseWeight?: number;
};

/**
 * Embed the query, look up its nearest chunks in `vectorIndex`, and fuse those
 * dense scores with BM25 via `RagIndex.retrieveHybrid`.
 */
export async function hybridRetrieve(opts: {
  index: RagIndex;
  vectorIndex: VectorIndex;
  embedder: Pick<OllamaEmbedder, 'embed'>;
  query: string;
  options?: HybridRetrieveOptions;
}): Promise<RetrievedChunk[]> {
  const { index, vectorIndex, embedder, query } = opts;
  const vector = await embedder.embed(query);
  const hits = vectorIndex.query(vector, index.allChunks.length);
  const denseByIndex = new Map<number, number>();
  for (const hit of hits) denseByIndex.set(Number(hit.id), hit.score);
  return index.retrieveHybrid(query, (i) => denseByIndex.get(i), opts.options);
}

export type { RetrievedChunk };
export { hybridSearch };
