import { describe, expect, it } from 'vitest';
import { duckDuckGoProvider, parseDuckDuckGo } from '../src/index.js';

const FIXTURE_HTML = `
<html>
  <body>
    <a class="result__a" href="https://example.com/a">First Title</a>
    <a class="result__snippet">First snippet</a>
    <a class="result__a" href="https://example.com/b">Second Title</a>
    <a class="result__snippet">Second snippet</a>
  </body>
</html>
`;

describe('parseDuckDuckGo', () => {
  it('extracts title, url, snippet pairs', () => {
    const out = parseDuckDuckGo(FIXTURE_HTML, 10);
    expect(out).toHaveLength(2);
    expect(out[0]?.url).toBe('https://example.com/a');
    expect(out[0]?.title).toBe('First Title');
    expect(out[0]?.snippet).toBe('First snippet');
  });

  it('respects the max limit', () => {
    const out = parseDuckDuckGo(FIXTURE_HTML, 1);
    expect(out).toHaveLength(1);
  });

  it('skips non-http urls', () => {
    const html = `
      <a class="result__a" href="javascript:alert(1)">Bad</a>
      <a class="result__snippet">x</a>
      <a class="result__a" href="https://ok.com/">Ok</a>
      <a class="result__snippet">y</a>
    `;
    const out = parseDuckDuckGo(html, 10);
    expect(out).toHaveLength(1);
    expect(out[0]?.url).toBe('https://ok.com/');
  });

  it('matches result classes that carry extra tokens', () => {
    const html = `
      <a class="result__a result__a--title js-result-title" href="https://example.com/x">
        Extra Classed Title
      </a>
      <a class="snippet-fw result__snippet">Extra classed snippet</a>
    `;
    const out = parseDuckDuckGo(html, 10);
    expect(out).toHaveLength(1);
    expect(out[0]?.url).toBe('https://example.com/x');
    expect(out[0]?.title.trim()).toBe('Extra Classed Title');
    expect(out[0]?.snippet.trim()).toBe('Extra classed snippet');
  });
});

describe('duckDuckGoProvider', () => {
  it('aborts the fetch when the endpoint never responds', async () => {
    const provider = duckDuckGoProvider(
      (async (_url: unknown, init?: RequestInit) => {
        await new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
          );
        });
      }) as typeof fetch,
      50,
    );
    await expect(provider('hello', 5)).rejects.toThrow('aborted');
  });

  it('passes the query to duckduckgo', async () => {
    let receivedBody: string | null = null;
    const provider = duckDuckGoProvider((async (_url: unknown, init?: RequestInit) => {
      receivedBody = String(init?.body ?? '');
      return new Response('<a class="result__a" href="https://example.com/1">T</a>', {
        status: 200,
      });
    }) as typeof fetch);
    await provider('hello world', 5);
    expect(receivedBody).toContain('q=hello%20world');
  });
});
