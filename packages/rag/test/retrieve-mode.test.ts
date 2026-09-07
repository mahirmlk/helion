import { describe, expect, it } from 'vitest';
import { RagIndex, VectorIndex, retrieveByMode } from '../src/index.js';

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

/** Keyword-triggered dense vectors over a 3-dim space (dim per chunk). */
function vec(text: string): number[] {
  return [
    text.includes('auth') ? 1 : 0,
    text.includes('render') ? 1 : 0,
    text.includes('session') ? 1 : 0,
  ];
}

/** Populates and attaches a dense component keyed by chunk insertion index. */
function attachDense(index: RagIndex): void {
  const vectorIndex = new VectorIndex();
  for (let i = 0; i < index.allChunks.length; i++) {
    vectorIndex.add(String(i), vec(index.allChunks[i]!.text));
  }
  index.attachDense({ vectorIndex, embedder: { embed: vec } });
}

describe('retrieveByMode', () => {
  it('performs lexical (BM25) retrieval when mode is lexical', () => {
    const index = makeIndex();
    const out = retrieveByMode({ index, query: 'session', mode: 'lexical' });
    expect(out.degraded).toBe(false);
    expect(out.mode).toBe('lexical');
    expect(out.chunks.length).toBeGreaterThan(0);
    expect(out.chunks[0]!.path).toBe('src/session.ts');
  });

  it('degrades semantic to lexical with the exact warning when no dense component exists', () => {
    const index = makeIndex();
    const warnings: string[] = [];
    const out = retrieveByMode({
      index,
      query: 'session',
      mode: 'semantic',
      onWarning: (msg) => warnings.push(msg),
    });
    expect(out.degraded).toBe(true);
    expect(out.mode).toBe('lexical');
    expect(warnings).toEqual(['Dense retrieval unavailable; falling back to lexical']);
    expect(out.chunks[0]!.path).toBe('src/session.ts');
  });

  it('degrades hybrid to lexical with the exact warning when no dense component exists', () => {
    const index = makeIndex();
    const warnings: string[] = [];
    const out = retrieveByMode({
      index,
      query: 'session',
      mode: 'hybrid',
      onWarning: (msg) => warnings.push(msg),
    });
    expect(out.degraded).toBe(true);
    expect(out.mode).toBe('lexical');
    expect(warnings).toEqual(['Dense retrieval unavailable; falling back to lexical']);
    expect(out.chunks[0]!.path).toBe('src/session.ts');
  });

  it('runs pure dense retrieval when semantic is requested with a populated vector index', () => {
    const index = makeIndex();
    attachDense(index);
    const out = retrieveByMode({ index, query: 'render the ui button', mode: 'semantic' });
    expect(out.degraded).toBe(false);
    expect(out.mode).toBe('semantic');
    expect(out.chunks.length).toBeGreaterThan(0);
    expect(out.chunks[0]!.path).toBe('src/ui.ts');
  });

  it('fuses BM25 with dense scores when hybrid is requested with a populated vector index', () => {
    const index = makeIndex();
    attachDense(index);
    const out = retrieveByMode({ index, query: 'render the ui button', mode: 'hybrid' });
    expect(out.degraded).toBe(false);
    expect(out.mode).toBe('hybrid');
    expect(out.chunks.length).toBeGreaterThan(0);
    expect(out.chunks[0]!.path).toBe('src/ui.ts');
  });

  it('respects topK and reports the mode actually used', () => {
    const index = makeIndex();
    attachDense(index);
    const out = retrieveByMode({ index, query: 'render the ui button', mode: 'hybrid', topK: 1 });
    expect(out.degraded).toBe(false);
    expect(out.mode).toBe('hybrid');
    expect(out.chunks).toHaveLength(1);
  });
});
