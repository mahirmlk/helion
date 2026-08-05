# Retrieval (RAG)

For large codebases, even a repo map can exceed the context window. Helion's retrieval layer (`packages/rag`) instead retrieves only the chunks most relevant to the current query.

The layer is **dependency-free and offline by design**: the default embedder is *lexical* — sparse token vectors ranked with Okapi BM25 — so it's deterministic, fast, and testable with no embedding server. The `Embedder` interface is the seam where a dense model (Ollama `nomic-embed-text`, OpenAI embeddings) could be swapped in later.

## Pipeline

1. **Chunk** — `chunkText()` splits files into fixed-line chunks (60 lines by default) with a 15-line overlap, each carrying `path`, `startLine`, `endLine` (1-based).
2. **Tokenize** — `tokenizeCode()` splits `camelCase`/`snake_case` identifiers into word terms (`getURLValue` → `get url value`), drops stopwords and pure numbers.
3. **Index** — `RagIndex.addFile()` stores chunks plus their token vectors. `buildIndexFromDir()` walks a repo, skipping `.git`/`node_modules`/`dist`/… and probing for binary files.
4. **Rank** — `retrieve(query, topK)` scores chunks with BM25; inverse-document-frequency down-weights ubiquitous tokens like `function`, so discriminative identifiers dominate.
5. **Render** — `formatRetrievedSnippets()` turns hits into `<file path="src/auth.ts" lines="1-60">…</file>` blocks.
6. **Persist** — `serialize()` / `deserialize()` round-trip the index as JSON; chunks are re-tokenized on load.

## Example

```ts
import { buildIndexFromDir, RagIndex } from '@helion/rag';

const index = await buildIndexFromDir(process.cwd());
const hits = index.retrieve('how does password hashing work', 5);
const snippets = formatRetrievedSnippets(hits);
```

The rendered snippets feed `ContextManager.build({ retrieved: snippets })`, which embeds them as `<retrieved_snippets>` in the system prompt and counts them in the token estimate, so compaction reacts to retrieval overflow just like it does to working files.

## Why lexical first?

For code, identifiers and keywords are the highest-signal terms, and BM25 over those terms is remarkably effective with zero infrastructure. Semantic embeddings add value for fuzzy natural-language queries, but they require a running model server and a vector store. The pluggable `Embedder` means the switch to dense vectors changes one interface, not the pipeline.
