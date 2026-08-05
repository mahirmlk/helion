// LSP JSON-RPC framing over stdio using Content-Length headers.
// Self-contained: no vscode-languageserver-protocol dependency.

import type { LspMessage } from './protocol.js';

export type FramedMessage = {
  content: string;
  headers: Record<string, string>;
};

const CRLF = '\r\n';

export function encodeMessage(message: LspMessage): string {
  const content = JSON.stringify(message);
  const body = Buffer.from(content, 'utf8');
  const header =
    `Content-Length: ${body.length}${CRLF}` +
    `Content-Type: application/vscode-jsonrpc; charset=utf-8${CRLF}${CRLF}`;
  return header + body.toString('utf8');
}

export function decodeMessages(input: string): { frames: FramedMessage[]; rest: string } {
  const frames: FramedMessage[] = [];
  let rest = input;
  for (;;) {
    const headerEnd = rest.indexOf(`${CRLF}${CRLF}`);
    if (headerEnd === -1) break;
    const headerText = rest.slice(0, headerEnd);
    const headers: Record<string, string> = {};
    for (const line of headerText.split(CRLF)) {
      const colon = line.indexOf(':');
      if (colon === -1) continue;
      const key = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).trim();
      headers[key] = value;
    }
    const contentLength = Number(headers['content-length']);
    if (!Number.isFinite(contentLength) || contentLength < 0) break;
    const bodyStart = headerEnd + CRLF.length * 2;
    if (rest.length < bodyStart + contentLength) break;
    const content = rest.slice(bodyStart, bodyStart + contentLength);
    frames.push({ content, headers });
    rest = rest.slice(bodyStart + contentLength);
  }
  return { frames, rest };
}

export function parseLspMessage(frame: FramedMessage): LspMessage {
  return JSON.parse(frame.content) as LspMessage;
}
