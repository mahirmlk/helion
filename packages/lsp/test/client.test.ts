import { describe, expect, test, vi } from 'vitest';
import { LspClient, type LspTransport } from '../src/client.js';
import { decodeMessages, encodeMessage } from '../src/framing.js';

function makeFakePeer() {
  const sent: Array<{ id: number | string | null; method?: string; params?: unknown }> = [];
  let onData: ((chunk: Buffer) => void) | null = null;
  let onError: ((err: Error) => void) | null = null;
  let onClose: (() => void) | null = null;
  let onStderr: ((chunk: Buffer) => void) | null = null;

  const transport: LspTransport = {
    send: (m: string) => {
      const { frames } = decodeMessages(m);
      for (const f of frames) sent.push(JSON.parse(f.content));
    },
    close: () => {},
  };

  const send = (msg: unknown) => {
    const wire = encodeMessage(msg);
    onData?.(Buffer.from(wire, 'utf8'));
  };
  const sendRaw = (text: string) => {
    const length = Buffer.byteLength(text, 'utf8');
    onData?.(Buffer.from(`Content-Length: ${length}\r\n\r\n${text}`, 'utf8'));
  };
  const respond = (id: number | string, result: unknown) => send({ jsonrpc: '2.0', id, result });
  const notify = (method: string, params: unknown) =>
    send({ jsonrpc: '2.0', id: null, method, params });
  const fail = (err: Error) => onError?.(err);
  const close = () => onClose?.();
  const stderr = (text: string) => onStderr?.(Buffer.from(text, 'utf8'));

  const client = new LspClient({
    command: 'fake',
    cwd: process.cwd(),
    rootUri: 'file:///cwd',
    requestTimeoutMs: 500,
    transport: (handlers) => {
      onData = handlers.onData;
      onError = handlers.onError;
      onClose = handlers.onClose;
      onStderr = handlers.onStderr;
      return transport;
    },
  });

  return { client, sent, send, sendRaw, respond, notify, fail, close, stderr };
}

describe('LspClient', () => {
  async function initAndRespond(peer: ReturnType<typeof makeFakePeer>): Promise<void> {
    const initP = peer.client.initialize();
    const req = peer.sent[0] as { id: number };
    peer.respond(req.id, { capabilities: {} });
    await initP;
    peer.sent.length = 0;
  }

  test('initialize sends initialize request and marks ready', async () => {
    const peer = makeFakePeer();
    const initP = peer.client.initialize();
    const req = peer.sent[0] as {
      id: number;
      method: string;
      params: { rootUri: string };
    };
    expect(req.method).toBe('initialize');
    expect(req.params.rootUri).toBe('file:///cwd');
    peer.respond(req.id, { capabilities: {} });
    const result = await initP;
    expect(result).toEqual({ capabilities: {} });
  });

  test('pending requests resolve on response by id', async () => {
    const peer = makeFakePeer();
    await initAndRespond(peer);
    const defP = peer.client.definition('file:///a.ts', { line: 0, character: 0 });
    const req = peer.sent[0] as { id: number; method: string };
    expect(req.method).toBe('textDocument/definition');
    peer.respond(req.id, [
      {
        uri: 'file:///b.ts',
        range: { start: { line: 2, character: 0 }, end: { line: 2, character: 3 } },
      },
    ]);
    const locs = await defP;
    expect(locs).toHaveLength(1);
    expect(locs[0].uri).toBe('file:///b.ts');
  });

  test('request times out when no response arrives', async () => {
    const peer = makeFakePeer();
    await initAndRespond(peer);
    await expect(peer.client.definition('file:///a.ts', { line: 0, character: 0 })).rejects.toThrow(
      /timed out/,
    );
  });

  test('rejects pending requests on transport close', async () => {
    const peer = makeFakePeer();
    await initAndRespond(peer);
    const defP = peer.client.definition('file:///a.ts', { line: 0, character: 0 });
    peer.close();
    await expect(defP).rejects.toThrow(/exited/);
  });

  test('rejects pending requests on transport error', async () => {
    const peer = makeFakePeer();
    await initAndRespond(peer);
    const defP = peer.client.definition('file:///a.ts', { line: 0, character: 0 });
    peer.fail(new Error('spawn ENOENT'));
    await expect(defP).rejects.toThrow(/spawn ENOENT/);
  });

  test('publishes diagnostics via onDiagnostics and diagnostics()', async () => {
    const peer = makeFakePeer();
    await initAndRespond(peer);
    const handler = vi.fn();
    peer.client.onDiagnostics(handler);
    peer.client.openDocument('file:///a.ts', 'typescript', 'const x: number = "s";');
    peer.notify('textDocument/publishDiagnostics', {
      uri: 'file:///a.ts',
      diagnostics: [
        {
          range: { start: { line: 0, character: 16 }, end: { line: 0, character: 19 } },
          severity: 1,
          message: "Type 'string' is not assignable to type 'number'.",
        },
      ],
    });
    expect(handler).toHaveBeenCalledTimes(1);
    const cached = peer.client.diagnostics('file:///a.ts');
    expect(cached).toHaveLength(1);
    expect(cached[0].message).toContain('not assignable');
  });

  test('skips malformed frames instead of crashing, then keeps processing', async () => {
    const peer = makeFakePeer();
    await initAndRespond(peer);
    const handler = vi.fn();
    peer.client.onDiagnostics(handler);
    // A server crash mid-write can emit garbage bodies; none of these may
    // throw inside the stdout data handler.
    expect(() => peer.sendRaw('{not valid json')).not.toThrow();
    expect(() => peer.sendRaw('"a bare string"')).not.toThrow();
    expect(() => peer.sendRaw('null')).not.toThrow();
    peer.notify('textDocument/publishDiagnostics', {
      uri: 'file:///a.ts',
      diagnostics: [],
    });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test('collects stderr through $stderr listener', () => {
    const peer = makeFakePeer();
    const chunks: string[] = [];
    peer.client.on('$stderr', (text) => chunks.push(String(text)));
    peer.stderr('warning: unknown option\n');
    expect(chunks).toEqual(['warning: unknown option\n']);
  });

  test('send to closed connection is rejected', async () => {
    const peer = makeFakePeer();
    await initAndRespond(peer);
    peer.client.close();
    await expect(peer.client.definition('file:///a.ts', { line: 0, character: 0 })).rejects.toThrow(
      /closed/,
    );
  });

  test('shutdown sends shutdown then exit', async () => {
    const peer = makeFakePeer();
    await initAndRespond(peer);
    const sdP = peer.client.shutdown();
    const req = peer.sent[0] as { id: number; method: string };
    expect(req.method).toBe('shutdown');
    peer.respond(req.id, null);
    await sdP;
    peer.client.close();
  });

  test('answers workspace/configuration server requests with an empty config', () => {
    const peer = makeFakePeer();
    peer.send({ jsonrpc: '2.0', id: 99, method: 'workspace/configuration', params: {} });
    const reply = peer.sent.at(-1) as { id: number; result: unknown };
    expect(reply.id).toBe(99);
    expect(reply.result).toEqual([]);
  });

  test('answers unknown server requests with a null result', () => {
    const peer = makeFakePeer();
    peer.send({ jsonrpc: '2.0', id: 7, method: 'custom/method', params: {} });
    const reply = peer.sent.at(-1) as { id: number; result: unknown };
    expect(reply.id).toBe(7);
    expect(reply.result).toBeNull();
  });
});
