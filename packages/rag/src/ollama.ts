// Ollama embedding client for the hybrid retrieval layer.
//
// Talks to a local Ollama server (`/api/embeddings`) to produce dense vectors
// for chunks and queries. Optional at runtime: BM25 remains the zero-dependency
// fallback (see `store.ts`); when Ollama is reachable, its vectors feed the
// `VectorIndex` for hybrid search.
//
// The `fetchImpl` option makes the client fully testable without a server.

export type OllamaEmbedderOptions = {
  /** Default `http://127.0.0.1:11434`. */
  baseUrl?: string;
  /** Default `nomic-embed-text`. */
  model?: string;
  /** Per-request timeout in ms. Default 30_000. */
  timeoutMs?: number;
  /** Injectable fetch for tests. */
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
};

export type EmbeddingResponse = { embedding?: number[] };

const DEFAULT_BASE_URL = 'http://127.0.0.1:11434';
const DEFAULT_MODEL = 'nomic-embed-text';

export class OllamaEmbedder {
  readonly name: string;
  readonly baseUrl: string;
  readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;

  constructor(options: OllamaEmbedderOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.model = options.model ?? DEFAULT_MODEL;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
    this.name = `ollama:${this.model}`;
  }

  /** Embed a single text (the query hot path). */
  async embed(text: string): Promise<number[]> {
    if (text.trim().length === 0) return [];
    const res = await this.fetchImpl(`${this.baseUrl}/api/embeddings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: this.model, prompt: text }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      const body = await safeText(res);
      throw new Error(`Ollama embed failed (${res.status}): ${body.slice(0, 200)}`);
    }
    const data = (await res.json()) as EmbeddingResponse;
    const vector = data.embedding;
    if (!vector || vector.length === 0) {
      throw new Error('Ollama returned an empty embedding');
    }
    return vector;
  }

  /** Embed many texts sequentially (offline index build). */
  async embedMany(texts: readonly string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (const text of texts) out.push(await this.embed(text));
    return out;
  }
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '';
  }
}
