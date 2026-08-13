import { describe, expect, it } from 'vitest';
import { renderToolResult } from '../src/index.js';

describe('renderToolResult', () => {
  it('renders text results verbatim', () => {
    expect(renderToolResult({ type: 'text', content: 'hello' })).toBe('hello');
  });

  it('pretty-prints JSON results', () => {
    const out = renderToolResult({ type: 'json', data: { a: 1 } });
    expect(out).toBe('{\n  "a": 1\n}');
  });

  it('renders image results as a mime-type marker', () => {
    const out = renderToolResult({ type: 'image', base64: 'AAAA', mime_type: 'image/png' });
    expect(out).toBe('[Image: image/png]');
  });

  it('renders error results with an Error prefix', () => {
    const out = renderToolResult({ type: 'error', message: 'boom', code: 'E_X' });
    expect(out).toBe('Error: boom');
  });
});
