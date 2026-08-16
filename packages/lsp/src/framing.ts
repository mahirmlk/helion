// LSP JSON-RPC framing over stdio using Content-Length headers.
// Self-contained: no vscode-languageserver-protocol dependency.
//
// Content-Length counts BYTES. To be correct for multi-byte UTF-8 bodies we
// parse from a Buffer and slice by byte offsets, decoding only once a full
// frame is available.

import type { LspMessage } from './protocol.js';

export type FramedMessage = {
  content: string;
  headers: Record<string, string>;
};

const HEADER_TERMINATOR = Buffer.from('\r\n\r\n');
const MAX_FRAME_BYTES = 16 * 1024 * 1024;

export function encodeMessage(message: LspMessage): string {
  const content = JSON.stringify(message);
  const body = Buffer.from(content, 'utf8');
  const header = `Content-Length: ${body.length}\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\n`;
  return header + body.toString('utf8');
}

/**
 * Parse as many complete LSP frames as possible from `input`.
 *
 * `Content-Length` must be a non-negative integer (fractional/missing lengths
 * abort scanning). Oversized frames are rejected. `rest` holds the bytes that
 * do not yet form a complete frame and must be retained for the next call —
 * it is caller-owned (a reference to `input` or a subarray of it), so the
 * caller must copy it if it intends to mutate the source.
 */
export function decodeMessages(input: string | Buffer): {
  frames: FramedMessage[];
  rest: Buffer;
} {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  const frames: FramedMessage[] = [];
  let rest = buf;
  for (;;) {
    const headerEnd = rest.indexOf(HEADER_TERMINATOR);
    if (headerEnd === -1) break;
    const headers = parseHeaders(rest.subarray(0, headerEnd));
    const rawLength = headers['content-length'];
    if (rawLength === undefined) break;
    const contentLength = Number(rawLength);
    if (!Number.isInteger(contentLength) || contentLength < 0) break;
    if (contentLength > MAX_FRAME_BYTES) break;
    const bodyStart = headerEnd + HEADER_TERMINATOR.length;
    if (rest.length < bodyStart + contentLength) break;
    const content = rest.subarray(bodyStart, bodyStart + contentLength).toString('utf8');
    frames.push({ content, headers });
    rest = rest.subarray(bodyStart + contentLength);
  }
  return { frames, rest };
}

function parseHeaders(headerBuf: Buffer): Record<string, string> {
  const headers: Record<string, string> = {};
  const headerText = headerBuf.toString('utf8');
  for (const line of headerText.split('\r\n')) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    headers[key] = value;
  }
  return headers;
}

/** Parse a frame body as a JSON-RPC message. Returns null for bodies that
 *  are not valid JSON or not JSON objects — callers must skip those instead
 *  of letting a misbehaving server crash the host. */
export function parseLspMessage(frame: FramedMessage): LspMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(frame.content);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  return parsed as LspMessage;
}
