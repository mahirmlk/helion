import { describe, expect, test } from 'vitest';
import { decodeMessages, encodeMessage } from '../src/framing.js';

describe('LSP framing', () => {
  test('encodes a single message with content-length header', () => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    const encoded = encodeMessage(JSON.parse(body));
    expect(encoded.startsWith('Content-Length: ')).toBe(true);
    expect(encoded).toContain('Content-Type: application/vscode-jsonrpc; charset=utf-8');
    expect(encoded.endsWith(`\r\n\r\n${body}`)).toBe(true);
    const length = Buffer.byteLength(body, 'utf8');
    expect(encoded).toContain(`Content-Length: ${length}\r\n`);
  });

  test('decodes a complete frame', () => {
    const body = '{"jsonrpc":"2.0","id":1,"method":"x","params":{}}';
    const wire = `Content-Length: ${body.length}\r\n\r\n${body}`;
    const { frames, rest } = decodeMessages(wire);
    expect(frames).toHaveLength(1);
    expect(frames[0].content).toBe(body);
    expect(rest.toString('utf8')).toBe('');
  });

  test('decodes multiple concatenated frames', () => {
    const a = '{"method":"a"}';
    const b = '{"method":"b"}';
    const wire =
      `Content-Length: ${a.length}\r\n\r\n${a}` + `Content-Length: ${b.length}\r\n\r\n${b}`;
    const { frames, rest } = decodeMessages(wire);
    expect(frames).toHaveLength(2);
    expect(frames[0].content).toBe(a);
    expect(frames[1].content).toBe(b);
    expect(rest.toString('utf8')).toBe('');
  });

  test('keeps partial frames in rest', () => {
    const body = '{"method":"a"}';
    const wire = `Content-Length: ${body.length}\r\n\r\n${body.slice(0, 4)}`;
    const { frames, rest } = decodeMessages(wire);
    expect(frames).toHaveLength(0);
    expect(rest.toString('utf8')).toBe(wire);
  });

  test('round-trips a message through encode/decode', () => {
    const msg = { jsonrpc: '2.0', id: 7, method: 'textDocument/hover', params: {} };
    const encoded = encodeMessage(msg);
    const { frames } = decodeMessages(encoded);
    expect(JSON.parse(frames[0].content)).toEqual(msg);
  });

  test('slices multi-byte UTF-8 bodies by byte length, not char count', () => {
    // "héllo wörld 😀" — 8 chars but 15 bytes. A char-count slice would
    // truncate at 8 chars, splitting the final emoji.
    const body = JSON.stringify({
      jsonrpc: '2.0',
      method: 'm',
      params: { text: 'héllo wörld 😀' },
    });
    const wire = `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
    const { frames, rest } = decodeMessages(wire);
    expect(frames).toHaveLength(1);
    expect(frames[0].content).toBe(body);
    expect(rest.length).toBe(0);
  });

  test('splits a multi-byte body across chunks and reassembles it', () => {
    const body = JSON.stringify({
      jsonrpc: '2.0',
      method: 'm',
      params: { text: '日本語テキスト' },
    });
    const wire = Buffer.from(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`, 'utf8');
    const cut = Math.floor(wire.length / 2);
    const { frames, rest } = decodeMessages(wire.subarray(0, cut));
    expect(frames).toHaveLength(0);
    const full = Buffer.concat([rest, wire.subarray(cut)]);
    const { frames: frames2 } = decodeMessages(full);
    expect(frames2).toHaveLength(1);
    expect(frames2[0].content).toBe(body);
  });

  test('rejects fractional and negative content lengths', () => {
    const bad1 = 'Content-Length: 100.5\r\n\r\n';
    expect(decodeMessages(bad1).frames).toHaveLength(0);
    const bad2 = 'Content-Length: -3\r\n\r\n';
    expect(decodeMessages(bad2).frames).toHaveLength(0);
    const bad3 = 'Content-Length: abc\r\n\r\n';
    expect(decodeMessages(bad3).frames).toHaveLength(0);
  });

  test('rejects oversized frames', () => {
    const big = 20 * 1024 * 1024;
    const wire = `Content-Length: ${big}\r\n\r\n`;
    expect(decodeMessages(wire).frames).toHaveLength(0);
  });
});
