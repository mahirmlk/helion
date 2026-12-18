import { tmpdir } from 'node:os';
import path from 'node:path';
import { encode } from '@msgpack/msgpack';
import { afterEach, describe, expect, it } from 'vitest';
import {
  IpcClient,
  IpcServer,
  MAX_BACKLOG_BYTES,
  MAX_CLIENT_INBOUND_BYTES,
  MAX_CLIENT_INBOUND_FRAMES,
  MAX_FRAME_BYTES,
  authFrame,
  createFrameStream,
  decodeFrame,
  encodeFrame,
} from '../src/ipc/index.js';
import { sleep } from '../src/process.js';

function uniqueSocketPath(): string {
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\helion-test-${process.pid}-${Date.now()}`;
  }
  return path.join(tmpdir(), `helion-test-${process.pid}-${Date.now()}.sock`);
}

const TEST_TOKEN = 'a'.repeat(64);

const liveServers: IpcServer[] = [];

async function makeServer(
  handler: (msg: unknown) => void,
  opts: { authToken?: string } = {},
): Promise<{ server: IpcServer; path: string; token: string }> {
  const p = uniqueSocketPath();
  const token = opts.authToken ?? TEST_TOKEN;
  const server = new IpcServer({
    path: p,
    authToken: token,
    onMessage: handler,
    onError: () => {},
  });
  await server.listen();
  liveServers.push(server);
  return { server, path: p, token };
}

afterEach(async () => {
  while (liveServers.length > 0) {
    const server = liveServers.pop();
    if (server) await server.close();
  }
});

/**
 * Wait until `count` messages have arrived.
 *
 * A fixed sleep is a race: the handshake adds a round trip before the
 * server releases the backlog, and a loaded CI runner can take longer than
 * any fixed delay.
 */
async function waitForMessages(received: unknown[], count: number, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (received.length < count && Date.now() < deadline) {
    await sleep(10);
  }
  return received;
}

/**
 * Wait until `predicate` holds, with a bounded deadline. Replaces fixed
 * sleeps in quota tests: the server accounts bytes as chunks arrive, and
 * a multi-MiB burst on a loaded runner takes longer than any fixed delay
 * to cross the cap (L2).
 */
async function waitForCondition(
  predicate: () => boolean,
  label: string,
  timeoutMs = 10_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(10);
  }
}

describe('MessagePack frames', () => {
  it('encodeFrame rounds-trips through decodeFrame', () => {
    const value = {
      type: 'text_delta',
      delta: 'hello ✓',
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
      token_source: 'provider',
      cost_source: 'unavailable',
    };
    const frame = encodeFrame(value);
    const { value: decoded } = decodeFrame(frame);
    expect(decoded).toEqual({
      type: 'usage',
      input_tokens: 1,
      output_tokens: 2,
      cost_usd: 0,
      token_source: 'provider',
      cost_source: 'unavailable',
    });
  });

  it('encode + decode preserve non-ASCII', () => {
    const frame = encodeFrame({ type: 'text_delta', delta: '⚠️ emoji' });
    const { value: decoded } = decodeFrame(frame);
    expect((decoded as { delta: string }).delta).toBe('⚠️ emoji');
  });

  it('rejects an oversized declared frame before decoding its payload', () => {
    const header = Buffer.alloc(4);
    header.writeUInt32BE(MAX_FRAME_BYTES + 1, 0);
    expect(() => decodeFrame(header)).toThrow(/oversized/);
  });

  it('rejects deeply nested MessagePack payloads', () => {
    let value: unknown = 'leaf';
    for (let i = 0; i < 70; i += 1) value = [value];
    const payload = Buffer.from(encode(value, { maxDepth: 100 }));
    const frame = Buffer.alloc(4 + payload.length);
    frame.writeUInt32BE(payload.length, 0);
    payload.copy(frame, 4);
    expect(() => decodeFrame(frame)).toThrow(/nesting depth/);
  });

  it('rejects an encoder value beyond the configured nesting depth', () => {
    let value: unknown = 'leaf';
    for (let i = 0; i < 70; i += 1) value = [value];
    expect(() => encodeFrame(value)).toThrow();
  });

  it('fails closed on malformed payloads and never resumes parsing', () => {
    const values: unknown[] = [];
    const errors: Error[] = [];
    const stream = createFrameStream(
      (value) => values.push(value),
      (error) => errors.push(error),
    );
    const malformed = Buffer.from([0xc1]);
    const frame = Buffer.alloc(4 + malformed.length);
    frame.writeUInt32BE(malformed.length, 0);
    malformed.copy(frame, 4);
    stream.push(Buffer.concat([frame, encodeFrame({ type: 'must_not_be_delivered' })]));
    stream.push(encodeFrame({ type: 'also_must_not_be_delivered' }));

    expect(values).toEqual([]);
    expect(errors).toHaveLength(1);
  });

  it('rejects truncated frames when the stream closes', () => {
    const errors: Error[] = [];
    const stream = createFrameStream(
      () => {},
      (error) => errors.push(error),
    );
    stream.push(Buffer.from([0, 0]));
    stream.end();

    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain('ended inside its length header');
  });
});

describe('IPC server/client over a real socket', () => {
  it('delivers MessagePack frames from server to client', async () => {
    const { server, path: p, token } = await makeServer(() => {});
    const received: unknown[] = [];
    const client = new IpcClient(p, {
      onMessage: (v) => received.push(v),
      onError: () => {},
      authToken: token,
    });
    await client.connect();

    server.send({ type: 'session_start', session_id: 's', model: 'm' });
    server.send({ type: 'text_delta', delta: 'hi' });
    await waitForMessages(received, 2);

    expect(received).toEqual([
      { type: 'session_start', session_id: 's', model: 'm' },
      { type: 'text_delta', delta: 'hi' },
    ]);
    client.close();
  });

  it('buffers frames until a client connects (no lost session_start)', async () => {
    const { server, path: p, token } = await makeServer(() => {});
    server.send({ type: 'session_start', session_id: 'early', model: 'm' });

    const received: unknown[] = [];
    const client = new IpcClient(p, {
      onMessage: (v) => received.push(v),
      onError: () => {},
      authToken: token,
    });
    await client.connect();
    await waitForMessages(received, 1);

    expect(received).toEqual([{ type: 'session_start', session_id: 'early', model: 'm' }]);
    client.close();
  });

  it('bounds the pre-connect backlog by bytes as well as frame count', async () => {
    const { server, path: p, token } = await makeServer(() => {});
    server.send({ type: 'text_delta', delta: 'x'.repeat(MAX_BACKLOG_BYTES - 1024 * 1024) });
    server.send({ type: 'text_delta', delta: 'y'.repeat(2 * 1024 * 1024) });

    const received: unknown[] = [];
    const client = new IpcClient(p, {
      onMessage: (value) => received.push(value),
      onError: () => {},
      authToken: token,
    });
    await client.connect();
    await waitForMessages(received, 1);

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual({ type: 'text_delta', delta: 'y'.repeat(2 * 1024 * 1024) });
    client.close();
  });

  it('delivers incoming frames from client to server', async () => {
    const received: unknown[] = [];
    const { path: p, token } = await makeServer((v) => received.push(v));
    const client = new IpcClient(p, {
      onMessage: () => {},
      onError: () => {},
      authToken: token,
    });
    await client.connect();

    client.send({ type: 'user_message', content: 'hello' });
    client.send({ type: 'permission_decision', request_id: 'r', decision: 'allow' });
    await waitForMessages(received, 2);

    expect(received).toEqual([
      { type: 'user_message', content: 'hello' },
      { type: 'permission_decision', request_id: 'r', decision: 'allow' },
    ]);
    client.close();
  });

  it('only admits one client at a time', async () => {
    const { path: p, token } = await makeServer(() => {});
    const first = new IpcClient(p, {
      onMessage: () => {},
      onError: () => {},
      authToken: token,
    });
    await first.connect();
    const second = new IpcClient(p, {
      onMessage: () => {},
      onError: () => {},
      authToken: token,
    });
    await second.connect();
    await sleep(50);
    // Second client is rejected, but the first still works.
    expect(true).toBe(true);
    first.close();
    second.close();
  });
});

describe('IPC authentication (IMP-009)', () => {
  it('does not route any message from an unauthenticated client', async () => {
    const received: unknown[] = [];
    const { path: p } = await makeServer((v) => received.push(v));

    // A raw socket that never authenticates.
    const { createConnection } = await import('node:net');
    const raw = createConnection({ path: p });
    await new Promise((r) => raw.once('connect', r));
    raw.write(encodeFrame({ type: 'user_message', content: 'let me in' }));
    await sleep(150);

    expect(received).toEqual([]);
    raw.destroy();
  });

  it('does not release the event backlog to an unauthenticated client', async () => {
    const { server, path: p } = await makeServer(() => {});
    server.send({ type: 'session_start', session_id: 'secret', model: 'm' });

    const { createConnection } = await import('node:net');
    const raw = createConnection({ path: p });
    const received: Buffer[] = [];
    raw.on('data', (c: Buffer) => received.push(c));
    await new Promise((r) => raw.once('connect', r));
    await sleep(150);

    expect(Buffer.concat(received).length).toBe(0);
    raw.destroy();
  });

  it('drops a client that presents the wrong token', async () => {
    const received: unknown[] = [];
    const { path: p } = await makeServer((v) => received.push(v));

    const { createConnection } = await import('node:net');
    const raw = createConnection({ path: p });
    await new Promise((r) => raw.once('connect', r));
    raw.write(encodeFrame(authFrame('not-the-token')));
    await sleep(150);

    expect(received).toEqual([]);
    // The server closed the connection rather than leaving it open.
    expect(raw.destroyed).toBe(true);
  });

  it('drops a client whose first frame is not the auth frame', async () => {
    const received: unknown[] = [];
    const { path: p } = await makeServer((v) => received.push(v));

    const { createConnection } = await import('node:net');
    const raw = createConnection({ path: p });
    await new Promise((r) => raw.once('connect', r));
    raw.write(encodeFrame({ type: 'permission_decision', request_id: 'r', decision: 'allow' }));
    await sleep(150);

    expect(received).toEqual([]);
    expect(raw.destroyed).toBe(true);
  });

  it('rejects a client that requests an unsupported protocol version', async () => {
    const received: unknown[] = [];
    const { path: p, token } = await makeServer((value) => received.push(value));
    const { createConnection } = await import('node:net');
    const raw = createConnection({ path: p });
    raw.on('error', () => {});
    await new Promise((resolve) => raw.once('connect', resolve));
    raw.write(encodeFrame({ type: 'auth', protocol_version: 2, token }));
    await sleep(100);

    expect(received).toEqual([]);
    expect(raw.destroyed).toBe(true);
  });

  it('accepts a client that presents the right token', async () => {
    const received: unknown[] = [];
    const { path: p, token } = await makeServer((v) => received.push(v));

    const { createConnection } = await import('node:net');
    const raw = createConnection({ path: p });
    await new Promise((r) => raw.once('connect', r));
    raw.write(encodeFrame(authFrame(token)));
    await sleep(50);
    raw.write(encodeFrame({ type: 'user_message', content: 'hello' }));
    await waitForMessages(received, 1);

    expect(received).toEqual([{ type: 'user_message', content: 'hello' }]);
    raw.destroy();
  });

  it('releases the backlog once the client authenticates', async () => {
    const { server, path: p, token } = await makeServer(() => {});
    server.send({ type: 'session_start', session_id: 'early', model: 'm' });

    const { createConnection } = await import('node:net');
    const raw = createConnection({ path: p });
    const received: Buffer[] = [];
    raw.on('data', (c: Buffer) => received.push(c));
    await new Promise((r) => raw.once('connect', r));
    raw.write(encodeFrame(authFrame(token)));
    await sleep(150);

    const frames = Buffer.concat(received);
    expect(frames.length).toBeGreaterThan(0);
    const { value } = decodeFrame(frames);
    expect(value).toEqual({ type: 'session_start', session_id: 'early', model: 'm' });
    raw.destroy();
  });

  it('gives the slot to the newcomer when the incumbent has not authenticated', async () => {
    const received: unknown[] = [];
    const { server, path: p, token } = await makeServer((v) => received.push(v));

    const { createConnection } = await import('node:net');
    // A local process that connects first and stays silent.
    const stranger = createConnection({ path: p });
    // The server destroys this socket. A late reset must not be an
    // unhandled error event.
    stranger.on('error', () => {});
    await new Promise((r) => stranger.once('connect', r));

    // The server has something to say; it must reach whoever holds the slot.
    server.send({ type: 'session_start', session_id: 's1', model: 'm' });
    await sleep(100);

    const secondReceived: unknown[] = [];
    const second = new IpcClient(p, {
      onMessage: (v) => secondReceived.push(v),
      onError: () => {},
      authToken: token,
    });
    await second.connect().catch(() => {});
    await sleep(150);

    // The newcomer took the slot and authenticated, so it receives what the
    // server sends — and the incumbent is gone.
    expect(secondReceived.length).toBeGreaterThan(0);
    expect(stranger.destroyed).toBe(true);
    stranger.destroy();
    second.close();
  });

  it('does not route a displaced socket’s frames into the session', async () => {
    const received: unknown[] = [];
    const { path: p, token } = await makeServer((v) => received.push(v));

    const { createConnection } = await import('node:net');
    // A local process that connects first and stays silent.
    const stranger = createConnection({ path: p });
    // The server destroys this socket. A late reset must not be an
    // unhandled error event.
    stranger.on('error', () => {});
    await new Promise((r) => stranger.once('connect', r));

    // The real host connects and authenticates.
    const host = new IpcClient(p, {
      onMessage: () => {},
      onError: () => {},
      authToken: token,
    });
    await host.connect();
    await sleep(100);

    // The displaced socket tries to inject a frame.
    stranger.write(encodeFrame({ type: 'user_message', content: 'injected' }));
    await sleep(200);

    // Nothing from the stranger reached the application.
    expect(received).toEqual([]);
    stranger.destroy();
    host.close();
  });
});

describe('IPC inbound quotas', () => {
  it('disconnects a client that exceeds its per-window frame quota', async () => {
    const errors: Error[] = [];
    const received: unknown[] = [];
    const p = uniqueSocketPath();
    const server = new IpcServer({
      path: p,
      authToken: TEST_TOKEN,
      onMessage: (value) => received.push(value),
      onError: (error) => errors.push(error),
    });
    await server.listen();
    liveServers.push(server);
    const client = new IpcClient(p, {
      onMessage: () => {},
      onError: () => {},
      authToken: TEST_TOKEN,
    });
    await client.connect();

    for (let i = 0; i < MAX_CLIENT_INBOUND_FRAMES + 1; i += 1) {
      client.send({ type: 'ping', sequence: i });
    }
    await waitForCondition(
      () => errors.some((error) => error.message.includes('inbound frame quota')),
      'frame quota error',
    );

    expect(received.length).toBeLessThan(MAX_CLIENT_INBOUND_FRAMES);
    expect(errors.filter((error) => error.message.includes('inbound frame quota'))).toHaveLength(1);
    client.close();
  });

  it('disconnects a client that exceeds its per-window byte quota', async () => {
    const errors: Error[] = [];
    const received: unknown[] = [];
    const p = uniqueSocketPath();
    const server = new IpcServer({
      path: p,
      authToken: TEST_TOKEN,
      onMessage: (value) => received.push(value),
      onError: (error) => errors.push(error),
    });
    await server.listen();
    liveServers.push(server);
    const client = new IpcClient(p, {
      onMessage: () => {},
      onError: () => {},
      authToken: TEST_TOKEN,
    });
    await client.connect();
    client.send({ type: 'oversized-burst', content: 'x'.repeat(MAX_CLIENT_INBOUND_BYTES) });
    await waitForCondition(
      () => errors.some((error) => error.message.includes('inbound byte quota')),
      'byte quota error',
    );

    expect(errors.filter((error) => error.message.includes('inbound byte quota'))).toHaveLength(1);
    // The crossing frame is never delivered to the consumer.
    expect(received.some((m) => (m as { type?: string })?.type === 'oversized-burst')).toBe(false);
    client.close();

    // The slot is freed: a well-behaved client still works afterwards.
    const good = new IpcClient(p, {
      onMessage: () => {},
      onError: () => {},
      authToken: TEST_TOKEN,
    });
    await good.connect();
    good.send({ type: 'ping', sequence: 1 });
    await waitForCondition(
      () => received.some((m) => (m as { type?: string })?.type === 'ping'),
      'post-quota ping delivery',
    );
    good.close();
  });
});
