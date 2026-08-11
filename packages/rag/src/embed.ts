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

/**
 * Which retrieval strategy a caller wants. `lexical` is the offline BM25
 * default and needs no model server.
 */
export type RetrievalMode = 'lexical' | 'semantic' | 'hybrid';

export type ModeRetrieveOptions = HybridRetrieveOptions & {
  /**
   * Explicit strategy. Defaults to `lexical`.
   */
  mode?: RetrievalMode;
  /**
   * Invoked once when a requested mode cannot be honoured and retrieval fell
   * back to `lexical` — surfaced so callers can warn the user instead of a
   * silent self-degrade.
   */
  onWarning?: (message: string) => void;
  /**
   * Invoked when degradation occurs. The error has `code: 'RAG_FALLBACK'` so
   * callers can distinguish a RAG degrade from other failures.
   */
  onError?: (error: { message: string; code: string }) => void;
};

export type ModeRetrieveResult = {
  chunks: RetrievedChunk[];
  /** The mode actually used after any degrade. */
  mode: RetrievalMode;
  /** True when the requested mode was unavailable and we fell back to lexical. */
  degraded: boolean;
};

/**
 * Mode-aware retrieval. Requests `semantic` or `hybrid` without dense assets
 * (no `vectorIndex`/`embedder`) — which is exactly the "no Ollama" case — do
 * NOT degrade silently: `onWarning` is invoked and the result reports the
 * degrade explicitly.
 */
export async function retrieveByMode(opts: {
  index: RagIndex;
  query: string;
  vectorIndex?: VectorIndex;
  embedder?: Pick<OllamaEmbedder, 'embed'>;
  options?: ModeRetrieveOptions;
}): Promise<ModeRetrieveResult> {
  const { index, query } = opts;
  const options = opts.options ?? {};
  const requested = options.mode ?? 'lexical';
  const topK = options.topK ?? 8;

  if (requested === 'lexical') {
    return { chunks: index.retrieve(query, topK), mode: 'lexical', degraded: false };
  }

  const denseAvailable = opts.vectorIndex !== undefined && opts.embedder !== undefined;
  if (!denseAvailable) {
    const message =
      `dense retrieval requested (${requested}) but no vector index / embedder is ` +
      'available; falling back to lexical BM25.';
    options.onWarning?.(message);
    options.onError?.({ message, code: 'RAG_FALLBACK' });
    return { chunks: index.retrieve(query, topK), mode: 'lexical', degraded: true };
  }

  if (requested === 'semantic') {
    const vector = await opts.embedder!.embed(query);
    const hits = opts.vectorIndex!.query(vector, topK);
    const denseByIndex = new Map<number, number>();
    for (const hit of hits) denseByIndex.set(Number(hit.id), hit.score);
    const chunks = index.retrieveHybrid(query, (i) => denseByIndex.get(i), { ...options, topK });
    return { chunks, mode: 'semantic', degraded: false };
  }

  const chunks = await hybridRetrieve({
    index,
    vectorIndex: opts.vectorIndex!,
    embedder: opts.embedder!,
    query,
    options,
  });
  return { chunks, mode: 'hybrid', degraded: false };
}

export type { RetrievedChunk };
export { hybridSearch };
