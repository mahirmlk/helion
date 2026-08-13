// In-memory retrieval index (item 12 of SCALING.md).
//
// Builds sparse token vectors for file chunks and ranks them against a query
// with BM25. Dependency-free, offline, and deterministic — the default
// `LexicalEmbedder` needs no model server, which is why the whole layer stays
// testable without a network. The `Embedder` interface is the seam where a
// dense model (Ollama, OpenAI embeddings) could be swapped in later.
//
// The index keeps the original chunks (so a hit can be rendered back to the
// user with a real path/line range) and can be serialized to JSON for reuse
// across process boundaries; chunk text is re-tokenized on load so the stored
// document is the source of truth.

import { promises as fsp } from 'node:fs';
import { bm25Scores } from './bm25.js';
import { type Chunk, type ChunkOptions, chunkText } from './chunk.js';
import { hybridSearch } from './hybrid.js';
import { tokenizeCode } from './tokenize.js';
import type { VectorIndex } from './vector.js';
import { type WalkOptions, walkFiles } from './walk.js';

export type { Chunk } from './chunk.js';

export type TokenizerFn = (text: string) => string[];

export type Embedder = {
  name: string;
  tokenize: TokenizerFn;
};

/**
 * Synchronous dense query embedder used by mode-aware retrieval. The real
 * `OllamaEmbedder` is async; a sync adapter (or a deterministic fake in
 * tests) satisfies this seam so `retrieveByMode` stays callable without an
 * `await`.
 */
export type DenseEmbedder = {
  embed(text: string): number[];
};

/**
 * Dense assets attached to a `RagIndex` (via `attachDense`) that enable
 * `semantic` and `hybrid` retrieval modes. The vector ids are the chunk
 * insertion indices, matching `RagIndex.retrieveHybrid`'s `denseScore`
 * callback and `embedIndex`'s output.
 */
export type DenseComponent = {
  vectorIndex: VectorIndex;
  embedder: DenseEmbedder;
};

export type RetrievedChunk = Chunk & { score: number };

export type BuildIndexOptions = ChunkOptions & WalkOptions;

const defaultEmbedder: Embedder = { name: 'lexical', tokenize: tokenizeCode };

export function isTextFile(text: string): boolean {
  return !text.includes('\0');
}

export class RagIndex {
  private readonly chunks: Chunk[] = [];
  private readonly docTokens: string[][] = [];
  private denseComponent_: DenseComponent | undefined = undefined;

  constructor(private readonly embedder: Embedder = defaultEmbedder) {}

  get size(): number {
    return this.chunks.length;
  }

  /** All chunks, in insertion order. Their index is the dense-vector id. */
  get allChunks(): readonly Chunk[] {
    return this.chunks;
  }

  get embedderName(): string {
    return this.embedder.name;
  }

  /**
   * The dense component (vector index + query embedder) when one has been
   * attached via `attachDense`. Without it, only `lexical` retrieval works.
   */
  get denseComponent(): DenseComponent | undefined {
    return this.denseComponent_;
  }

  /** Attach dense assets (vector index + embedder) to enable `semantic`/`hybrid`. */
  attachDense(component: DenseComponent): void {
    this.denseComponent_ = component;
  }

  addChunk(chunk: Chunk): void {
    this.chunks.push(chunk);
    this.docTokens.push(this.embedder.tokenize(chunk.text));
  }

  addFile(path: string, text: string, options: ChunkOptions = {}): void {
    for (const chunk of chunkText(path, text, options)) this.addChunk(chunk);
  }

  /**
   * Ranks the indexed chunks against `query` and returns the top hits (with a
   * positive score) in descending order. Never throws on an empty index or an
   * empty query — both return `[]`.
   */
  retrieve(query: string, topK = 8): RetrievedChunk[] {
    const queryTokens = this.embedder.tokenize(query);
    if (this.chunks.length === 0 || queryTokens.length === 0) return [];
    const scores = bm25Scores(queryTokens, this.docTokens);
    const ranked: Array<{ chunk: Chunk; score: number }> = [];
    for (let i = 0; i < this.chunks.length; i++) {
      ranked.push({ chunk: this.chunks[i]!, score: scores[i] ?? 0 });
    }
    ranked.sort((a, b) => b.score - a.score);
    const out: RetrievedChunk[] = [];
    for (const r of ranked) {
      if (r.score <= 0) break;
      out.push({ ...r.chunk, score: r.score });
      if (out.length >= topK) break;
    }
    return out;
  }

  /**
   * Hybrid retrieval: BM25 fused with per-chunk dense cosine scores (see
   * `hybridSearch`). `denseScore` maps a chunk index to its cosine similarity,
   * or `undefined` when no vector exists. BM25 still answers when the callback
   * is omitted entirely.
   */
  retrieveHybrid(
    query: string,
    denseScore?: (chunkIndex: number) => number | undefined,
    options: {
      topK?: number;
      bm25Weight?: number;
      denseWeight?: number;
    } = {},
  ): RetrievedChunk[] {
    const queryTokens = this.embedder.tokenize(query);
    if (this.chunks.length === 0 || queryTokens.length === 0) return [];
    return hybridSearch({
      queryTokens,
      docTokens: this.docTokens,
      chunks: this.chunks,
      denseScore,
      options,
    });
  }

  serialize(): string {
    return JSON.stringify({ embedder: this.embedder.name, chunks: this.chunks });
  }

  static deserialize(json: string, embedder: Embedder = defaultEmbedder): RagIndex {
    const data = JSON.parse(json) as { chunks?: Chunk[] };
    const index = new RagIndex(embedder);
    for (const chunk of data.chunks ?? []) index.addChunk(chunk);
    return index;
  }
}

/**
 * Convenience builder: walks `root` and indexes every file. Binary files are
 * skipped via a NUL-byte probe, and ignored directories follow `.gitignore`
 * conventions (see `walk.ts`).
 */
export async function buildIndexFromDir(
  root: string,
  options: BuildIndexOptions = {},
): Promise<RagIndex> {
  const index = new RagIndex();
  const files = await walkFiles(root, options);
  for (const file of files) {
    let text: string;
    try {
      text = await fsp.readFile(file, 'utf8');
    } catch {
      continue;
    }
    if (!isTextFile(text)) continue;
    index.addFile(file, text, options);
  }
  return index;
}

/**
 * Renders retrieved chunks as a compact snippet block ready to embed in a
 * system prompt. Includes path and line range so the agent can locate the code.
 */
export function formatRetrievedSnippets(
  chunks: readonly RetrievedChunk[],
  maxSnippets = 5,
): string {
  const selected = chunks.slice(0, maxSnippets);
  if (selected.length === 0) return '';
  return selected
    .map(
      (c) =>
        `<file path="${xmlEscape(c.path)}" lines="${c.startLine}-${c.endLine}">\n${xmlEscape(c.text)}\n</file>`,
    )
    .join('\n');
}

// Escape untrusted snippet content so `<file>`, `</file>`, etc. inside the code
// can't break out of the prompt structure (prompt-injection guard).
function xmlEscape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
