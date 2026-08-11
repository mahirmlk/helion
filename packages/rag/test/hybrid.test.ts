import { describe, expect, it } from 'vitest';
import { RagIndex, embedIndex, hybridRetrieve, retrieveByMode } from '../src/index.js';
import { hybridSearch } from '../src/index.js';
import { OllamaEmbedder } from '../src/index.js';

function makeIndex(): RagIndex {
  const index = new RagIndex();
  index.addChunk({
    path: 'src/auth.ts',
    startLine: 1,
    endLine: 3,
    text: 'export function validateSession(token: string) {\n  return verifyJwt(token);\n}',
  });
  index.addChunk({
    path: 'src/ui.ts',
    startLine: 1,
    endLine: 3,
    text: 'export function renderButton(label: string) {\n  return button(label);\n}',
  });
  index.addChunk({
    path: 'src/session.ts',
    startLine: 1,
    endLine: 3,
    text: 'export function authorize(user) {\n  return session.create(user);\n}',
  });
  return index;
}

describe('hybridSearch', () => {
  const tok = (s: string) => s.toLowerCase().split(/\W+/).filter(Boolean);

  it('ranks BM25 first, then boosts a dense match', () => {
    const index = makeIndex();
    const chunks = index.allChunks;
    const denseScore = (i: number) => (i === 1 ? 1 : 0); // ui.ts dense win
    const results = hybridSearch({
      queryTokens: tok('render button ui'),
      docTokens: [
        tok('auth validate session token verify jwt'),
        tok('ui render button'),
        tok('session authorize user'),
      ],
      chunks,
      denseScore,
    });
    expect(results[0]!.path).toBe('src/ui.ts');
  });

  it('returns [] for empty index or empty query', () => {
    const index = makeIndex();
    const chunks = index.allChunks;
    expect(hybridSearch({ queryTokens: ['x'], docTokens: [[]], chunks: [] })).toEqual([]);
    expect(hybridSearch({ queryTokens: [], docTokens: [[]], chunks })).toEqual([]);
  });
});

describe('RagIndex.retrieveHybrid', () => {
  it('fuses dense and BM25 and caps at topK', () => {
    const index = makeIndex();
    const results = index.retrieveHybrid('token', (i) => (i === 2 ? 1 : 0), {
      topK: 2,
      bm25Weight: 0.3,
      denseWeight: 0.7,
    });
    expect(results.length).toBeLessThanOrEqual(2);
    expect(results[0]!.path).toBe('src/session.ts');
  });

  it('behaves like BM25 when no denseScore is given', () => {
    const index = makeIndex();
    const bm25 = index.retrieve('session');
    const hybrid = index.retrieveHybrid('session');
    expect(hybrid.map((r) => r.path)).toEqual(bm25.map((r) => r.path));
  });
});

describe('embedIndex + hybridRetrieve (with a fake embedder)', () => {
  function fakeEmbedder(): {
    embedMany: (t: string[]) => Promise<number[][]>;
    embed: (t: string) => Promise<number[]>;
  } {
    // Keyword-triggered one-hot-ish vectors over a 3-dim space.
    const vec = (t: string) => {
      const has = (w: string) => (t.includes(w) ? 1 : 0);
      return [has('auth'), has('render'), has('session')];
    };
    return {
      embedMany: async (texts) => texts.map(vec),
      embed: async (text) => vec(text),
    };
  }

  it('builds a vector index and retrieves the semantically matching chunk', async () => {
    const index = makeIndex();
    const embedder = fakeEmbedder();
    const vectorIndex = await embedIndex(index, embedder);
    expect(vectorIndex.size).toBe(index.allChunks.length);

    const results = await hybridRetrieve({
      index,
      vectorIndex,
      embedder,
      query: 'render the ui button',
    });
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]!.path).toBe('src/ui.ts');
  });
});

describe('OllamaEmbedder', () => {
  it('issues a POST /api/embeddings request and parses the vector', async () => {
    let captured: { url: string; init?: RequestInit } | undefined;
    const fetchImpl = async (url: string, init?: RequestInit) => {
      captured = { url, init };
      return new Response(JSON.stringify({ embedding: [0.1, 0.2, 0.3] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const embedder = new OllamaEmbedder({ fetchImpl, model: 'nomic-embed-text' });
    const vector = await embedder.embed('hello world');
    expect(vector).toEqual([0.1, 0.2, 0.3]);
    expect(captured!.url).toBe('http://127.0.0.1:11434/api/embeddings');
    const body = JSON.parse(captured!.init!.body as string);
    expect(body.model).toBe('nomic-embed-text');
    expect(body.prompt).toBe('hello world');
  });

  it('strips trailing slashes from baseUrl and reports non-OK responses', async () => {
    const fetchImpl = async () => new Response('no such model', { status: 404 });
    const embedder = new OllamaEmbedder({ baseUrl: 'http://host:11434/', fetchImpl });
    expect(embedder.baseUrl).toBe('http://host:11434');
    await expect(embedder.embed('x')).rejects.toThrow(/Ollama embed failed \(404\)/);
  });

  it('rejects when the embedding is missing', async () => {
    const fetchImpl = async () => new Response(JSON.stringify({ embedding: [] }), { status: 200 });
    const embedder = new OllamaEmbedder({ fetchImpl });
    await expect(embedder.embed('x')).rejects.toThrow(/empty embedding/);
  });
});

describe('retrieveByMode', () => {
  it('runs lexical retrieval without any dense assets', async () => {
    const index = makeIndex();
    const out = await retrieveByMode({ index, query: 'session' });
    expect(out.degraded).toBe(false);
    expect(out.mode).toBe('lexical');
    expect(out.chunks.length).toBeGreaterThan(0);
    expect(out.chunks.map((c) => c.path)).toContain('src/session.ts');
  });

  it('warns and degrades to lexical when semantic is requested without an embedder', async () => {
    const index = makeIndex();
    const warnings: string[] = [];
    const out = await retrieveByMode({
      index,
      query: 'session',
      options: { mode: 'semantic', onWarning: (m) => warnings.push(m) },
    });
    expect(out.degraded).toBe(true);
    expect(out.mode).toBe('lexical');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!).toMatch(/no vector index \/ embedder is available/);
  });

  it('warns and degrades to lexical when hybrid is requested without an embedder', async () => {
    const index = makeIndex();
    const warnings: string[] = [];
    const out = await retrieveByMode({
      index,
      query: 'session',
      options: { mode: 'hybrid', onWarning: (m) => warnings.push(m) },
    });
    expect(out.degraded).toBe(true);
    expect(out.mode).toBe('lexical');
    expect(warnings).toHaveLength(1);
  });

  it('uses dense retrieval with a vector index and embedder present', async () => {
    const index = makeIndex();
    const vec = (text: string) => (text.includes('render') ? [1, 0, 0] : [0, 0, 1]);
    const embedder = {
      embed: async (text: string) => vec(text),
      embedMany: async (texts: string[]) => texts.map(vec),
    };
    const vectorIndex = await embedIndex(index, embedder);
    const out = await retrieveByMode({
      index,
      vectorIndex,
      embedder,
      query: 'render the ui button',
      options: { mode: 'hybrid' },
    });
    expect(out.degraded).toBe(false);
    expect(out.mode).toBe('hybrid');
    expect(out.chunks.length).toBeGreaterThan(0);
    expect(out.chunks[0]!.path).toBe('src/ui.ts');
  });
});
