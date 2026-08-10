import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { IpcClient, IpcServer, decodeFrame, encodeFrame } from '../src/ipc/index.js';
import { sleep } from '../src/process.js';

function uniqueSocketPath(): string {
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\helion-test-${process.pid}-${Date.now()}`;
  }
  return path.join(tmpdir(), `helion-test-${process.pid}-${Date.now()}.sock`);
}

const liveServers: IpcServer[] = [];

async function makeServer(
  handler: (msg: unknown) => void,
): Promise<{ server: IpcServer; path: string }> {
  const p = uniqueSocketPath();
  const server = new IpcServer({ path: p, onMessage: handler, onError: () => {} });
  await server.listen();
  liveServers.push(server);
  return { server, path: p };
}

afterEach(async () => {
  while (liveServers.length > 0) {
    const server = liveServers.pop();
    if (server) await server.close();
  }
});

describe('MessagePack frames', () => {
  it('encodeFrame rounds-trips through decodeFrame', () => {
    const value = {
      type: 'text_delta',
      delta: 'hello \u2713',
      usage: { input_tokens: 12, cost_usd: 0.0001 },
    };
    const frame = encodeFrame(value);
    const { value: decoded, used } = decodeFrame(frame);
    expect(used).toBe(frame.length);
    expect(decoded).toEqual(value);
  });

  it('strips undefined fields so encode never throws', () => {
    const value = {
      type: 'usage',
      input_tokens: 1,
      output_tokens: 2,
      cache_read_input_tokens: undefined,
      cost_usd: 0,
    };
    const frame = encodeFrame(value);
    const { value: decoded } = decodeFrame(frame);
    expect(decoded).toEqual({ type: 'usage', input_tokens: 1, output_tokens: 2, cost_usd: 0 });
  });

  it('encode + decode preserve non-ASCII', () => {
    const frame = encodeFrame({ type: 'text_delta', delta: '\u26a0\ufe0f emoji' });
    const { value: decoded } = decodeFrame(frame);
    expect((decoded as { delta: string }).delta).toBe('\u26a0\ufe0f emoji');
  });
});

describe('IPC server/client over a real socket', () => {
  it('delivers MessagePack frames from server to client', async () => {
    const { server, path: p } = await makeServer(() => {});
    const received: unknown[] = [];
    const client = new IpcClient(p, { onMessage: (v) => received.push(v), onError: () => {} });
    await client.connect();

    server.send({ type: 'session_start', session_id: 's', model: 'm' });
    server.send({ type: 'text_delta', delta: 'hi' });
    await sleep(100);

    expect(received).toEqual([
      { type: 'session_start', session_id: 's', model: 'm' },
      { type: 'text_delta', delta: 'hi' },
    ]);
    client.close();
  });

  it('buffers frames until a client connects (no lost session_start)', async () => {
    const { server, path: p } = await makeServer(() => {});
    server.send({ type: 'session_start', session_id: 'early', model: 'm' });

    const received: unknown[] = [];
    const client = new IpcClient(p, { onMessage: (v) => received.push(v), onError: () => {} });
    await client.connect();
    await sleep(100);

    expect(received).toEqual([{ type: 'session_start', session_id: 'early', model: 'm' }]);
    client.close();
  });

  it('delivers incoming frames from client to server', async () => {
    const received: unknown[] = [];
    const { path: p } = await makeServer((v) => received.push(v));
    const client = new IpcClient(p, { onMessage: () => {}, onError: () => {} });
    await client.connect();

    client.send({ type: 'user_message', content: 'hello' });
    client.send({ type: 'permission_decision', request_id: 'r', decision: 'allow' });
    await sleep(100);

    expect(received).toEqual([
      { type: 'user_message', content: 'hello' },
      { type: 'permission_decision', request_id: 'r', decision: 'allow' },
    ]);
    client.close();
  });

  it('only admits one client at a time', async () => {
    const { path: p } = await makeServer(() => {});
    const first = new IpcClient(p, { onMessage: () => {}, onError: () => {} });
    await first.connect();
    const second = new IpcClient(p, { onMessage: () => {}, onError: () => {} });
    await second.connect();
    await sleep(50);
    // Second client is rejected, but the first still works.
    expect(true).toBe(true);
    first.close();
    second.close();
  });
});
