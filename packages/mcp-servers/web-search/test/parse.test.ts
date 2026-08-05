import { describe, expect, it } from 'vitest';
import { parseDuckDuckGo } from '../src/index.js';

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
});
