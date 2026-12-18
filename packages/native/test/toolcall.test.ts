import { describe, expect, it } from 'vitest';
import {
  ToolCallStreamParser,
  hasIncompleteToolCall,
  parseToolCalls,
  parseToolCallsWithIssues,
  stripToolCalls,
} from '../src/index.js';

const CALL_OPEN = '<tool_call>';
const CALL_CLOSE = '</tool_call>';

const call = (name: string, arguments_?: unknown) =>
  `${CALL_OPEN}${JSON.stringify({ name, arguments: arguments_ ?? {} })}${CALL_CLOSE}`;

describe('parseToolCalls', () => {
  it('parses a single complete tool call', () => {
    const calls = parseToolCalls(call('read_file', { path: 'a.ts' }));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.name).toBe('read_file');
    expect(calls[0]?.arguments).toEqual({ path: 'a.ts' });
  });

  it('parses multiple tool calls', () => {
    const calls = parseToolCalls(`${call('a', { x: 1 })}${call('b', { y: 2 })}`);
    expect(calls.map((c) => c.name)).toEqual(['a', 'b']);
  });

  it('parses calls embedded in prose', () => {
    const text = `I'll search now.\n\n${call('grep', { pattern: 'x' })}\n\nDone.`;
    const calls = parseToolCalls(text);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.name).toBe('grep');
  });

  it('handles escaped quotes and nested JSON inside the block', () => {
    const inner = call('edit_file', { path: 'a.ts', content: 'say "hi" to {you}' });
    const calls = parseToolCalls(inner);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.arguments).toEqual({ path: 'a.ts', content: 'say "hi" to {you}' });
  });

  it('returns empty for text with no calls', () => {
    expect(parseToolCalls('just text')).toEqual([]);
  });

  it('returns empty for malformed JSON', () => {
    expect(parseToolCalls(`${CALL_OPEN}not json${CALL_CLOSE}`)).toEqual([]);
  });

  it('returns issues for malformed and nameless complete blocks', () => {
    const parsed = parseToolCallsWithIssues(
      `${CALL_OPEN}{not json}${CALL_CLOSE}${CALL_OPEN}[]${CALL_CLOSE}${CALL_OPEN}{"arguments":{}}${CALL_CLOSE}`,
    );
    expect(parsed.calls).toEqual([]);
    expect(parsed.issues).toEqual([
      { rawJson: '{not json}', reason: 'invalid_json' },
      { rawJson: '[]', reason: 'invalid_shape' },
      { rawJson: '{"arguments":{}}', reason: 'missing_name' },
    ]);
  });

  it('handles whitespace around the JSON', () => {
    const text = `<tool_call>\n\n${JSON.stringify({ name: 'a', arguments: {} })}\n\n</tool_call>`;
    const calls = parseToolCalls(text);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.name).toBe('a');
  });
});

describe('ToolCallStreamParser — incremental', () => {
  it('emits a call fed character-by-character', () => {
    const p = new ToolCallStreamParser();
    const text = call('x', { n: 1 });
    for (const ch of text) p.feed(ch);
    expect(p.take()).toHaveLength(1);
  });

  it('emits nothing for a partial call', () => {
    const p = new ToolCallStreamParser();
    const text = `${CALL_OPEN}${JSON.stringify({ name: 'x', arguments: { n: 1 } })}`;
    for (const ch of text) p.feed(ch);
    expect(p.take()).toEqual([]);
  });

  it('emits two calls across chunk boundaries', () => {
    const p = new ToolCallStreamParser();
    const text = call('a', { x: 1 }) + call('b', { y: 2 });
    // Feed in weird chunk sizes to exercise boundary handling.
    let i = 0;
    while (i < text.length) {
      const end = Math.min(text.length, i + 3);
      p.feed(text.slice(i, end));
      i = end;
    }
    expect(p.take().map((c) => c.name)).toEqual(['a', 'b']);
  });

  it('works when feed gets the entire text at once', () => {
    const p = new ToolCallStreamParser();
    p.feed(call('a'));
    expect(p.take()).toHaveLength(1);
  });

  it('recovers after a false start (text that looks like a tag but isnt)', () => {
    const p = new ToolCallStreamParser();
    p.feed('<tool_ca');
    p.feed('ll_>this is not a call</tool_call>');
    p.feed(call('ok'));
    const calls = p.take();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.name).toBe('ok');
  });

  it('tracks prose outside tool-call blocks', () => {
    const p = new ToolCallStreamParser();
    p.feed('before ');
    p.feed(call('x', { n: 1 }));
    p.feed(' after');
    expect(p.takeProse()).toBe('before  after');
    expect(p.take()).toHaveLength(1);
  });

  it('treats angle brackets in prose as text, not tags', () => {
    const p = new ToolCallStreamParser();
    p.feed('a < b > c');
    expect(p.take()).toEqual([]);
    expect(p.takeProse()).toBe('a < b > c');
  });

  it('drains prose chunk by chunk during a stream', () => {
    const p = new ToolCallStreamParser();
    p.feed('hello ');
    expect(p.takeProse()).toBe('hello ');
    p.feed(`${CALL_OPEN}${JSON.stringify({ name: 'x', arguments: {} })}${CALL_CLOSE}`);
    expect(p.takeProse()).toBe('');
    p.feed(' world');
    expect(p.takeProse()).toBe(' world');
    expect(p.take()).toHaveLength(1);
  });
});

describe('hasIncompleteToolCall', () => {
  it('detects an open tag without a close', () => {
    expect(
      hasIncompleteToolCall(`${CALL_OPEN}${JSON.stringify({ name: 'x', arguments: {} })}`),
    ).toBe(true);
  });

  it('returns false when a call is complete', () => {
    expect(hasIncompleteToolCall(call('x'))).toBe(false);
  });

  it('returns false for plain text', () => {
    expect(hasIncompleteToolCall('hello world')).toBe(false);
  });

  it('detects an unclosed close tag region', () => {
    expect(
      hasIncompleteToolCall(`${CALL_OPEN}${JSON.stringify({ name: 'x', arguments: {} })}</tool_c`),
    ).toBe(true);
  });
});

describe('stripToolCalls', () => {
  it('removes complete tool calls from text', () => {
    const out = stripToolCalls(`before ${call('x')} after`);
    expect(out).toContain('before');
    expect(out).toContain('after');
    expect(out).not.toContain('<tool_call>');
  });

  it('returns text unchanged when no calls present', () => {
    expect(stripToolCalls('plain')).toBe('plain');
  });

  it('keeps text from an incomplete call', () => {
    const partial = `${CALL_OPEN}${JSON.stringify({ name: 'x', arguments: {} })}`;
    const out = stripToolCalls(`keep ${partial}`);
    expect(out).toContain('keep');
  });
});
