import { describe, expect, it } from 'vitest';
import { LineDecoder, asMessages, asStdinLine, parseDaemonRequest } from '../src/protocol.js';

describe('LineDecoder', () => {
  it('rejects an oversized complete line', () => {
    const decoder = new LineDecoder(8);
    expect(() => decoder.push('123456789\n')).toThrow(/maximum allowed size/);
  });

  it('measures the limit in UTF-8 bytes', () => {
    const decoder = new LineDecoder(5);
    expect(() => decoder.push('ééé\n')).toThrow(/maximum allowed size/);
  });

  it('accepts multiple bounded lines in one chunk', () => {
    const decoder = new LineDecoder(8);
    expect(decoder.push('first\nsecond\n')).toEqual(['first', 'second']);
  });

  it('rejects an oversized partial line', () => {
    const decoder = new LineDecoder(8);
    expect(() => decoder.push('123456789')).toThrow(/maximum allowed size/);
  });
});

describe('parseDaemonRequest', () => {
  it('accepts a request from the fixed method vocabulary', () => {
    expect(parseDaemonRequest({ id: 'req-1', method: 'ping', token: 'secret' })).toEqual({
      id: 'req-1',
      method: 'ping',
      token: 'secret',
    });
  });

  it.each([
    null,
    [],
    { id: 'x', method: 'execute', token: 'secret' },
    { id: 'x', method: 'ping' },
    { id: 'x', method: 'ping', token: 'secret', params: [] },
    { id: 'x', method: 'abort', token: 'secret', params: { session_id: 's', cwd: 'C:\\' } },
    { id: 'x'.repeat(129), method: 'ping', token: 'secret' },
  ])('rejects malformed or unsupported request %#', (value) => {
    expect(parseDaemonRequest(value)).toBeNull();
  });
});

describe('daemon payload schemas', () => {
  it('accepts a bounded message array with valid message shapes', () => {
    expect(asMessages([{ role: 'user', content: 'hello' }])).toEqual([
      { role: 'user', content: 'hello' },
    ]);
  });

  it.each([null, {}, [{ role: 'assistant', content: 'hello' }], [{ role: 'user', content: 42 }]])(
    'rejects malformed message arrays %#',
    (messages) => {
      expect(() => asMessages(messages)).toThrow(/invalid message|invalid param/);
    },
  );

  it('accepts only the closed stdin line schema', () => {
    expect(asStdinLine({ type: 'user_message', content: 'hello' })).toEqual({
      type: 'user_message',
      content: 'hello',
    });
    expect(() => asStdinLine({ type: 'abort', content: 'extra' })).toThrow(/invalid param/);
    expect(() =>
      asStdinLine({ type: 'permission_decision', request_id: 'p1', decision: 'maybe' }),
    ).toThrow(/invalid param/);
  });
});
