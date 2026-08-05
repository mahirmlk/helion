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
    expect(rest).toBe('');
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
    expect(rest).toBe('');
  });

  test('keeps partial frames in rest', () => {
    const body = '{"method":"a"}';
    const wire = `Content-Length: ${body.length}\r\n\r\n${body.slice(0, 4)}`;
    const { frames, rest } = decodeMessages(wire);
    expect(frames).toHaveLength(0);
    expect(rest).toBe(wire);
  });

  test('round-trips a message through encode/decode', () => {
    const msg = { jsonrpc: '2.0', id: 7, method: 'textDocument/hover', params: {} };
    const encoded = encodeMessage(msg);
    const { frames } = decodeMessages(encoded);
    expect(JSON.parse(frames[0].content)).toEqual(msg);
  });
});
