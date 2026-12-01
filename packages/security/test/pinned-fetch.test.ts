import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { pinnedFetch } from '../src/pinned-fetch.js';
import { guardedFetch } from '../src/ssrf.js';

const servers: Array<ReturnType<typeof createServer>> = [];

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

async function serve(handler: Parameters<typeof createServer>[0]): Promise<number> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

describe('pinnedFetch', () => {
  it('connects to the validated address while retaining the requested Host header', async () => {
    let seenHost = '';
    const port = await serve((request, response) => {
      seenHost = request.headers.host ?? '';
      response.end('pinned');
    });
    const fetch = pinnedFetch({
      resolve: async () => [{ address: '127.0.0.1', family: 4 }],
      guard: { allowLoopback: true },
    });
    const response = await fetch(`http://helion-pin.test:${port}/resource`);
    expect(await response.text()).toBe('pinned');
    expect(seenHost).toBe(`helion-pin.test:${port}`);
  });

  it('rejects mixed public and private DNS answers before dialing', async () => {
    let requests = 0;
    const port = await serve((_request, response) => {
      requests += 1;
      response.end('unexpected');
    });
    const fetch = pinnedFetch({
      resolve: async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ],
    });
    await expect(fetch(`http://mixed-answer.test:${port}/`)).rejects.toThrow(
      'DNS target for mixed-answer.test is not allowed',
    );
    expect(requests).toBe(0);
  });

  it('bounds response bytes and terminates an oversized response', async () => {
    const port = await serve((_request, response) => response.end('this response is too large'));
    const fetch = pinnedFetch({
      resolve: async () => [{ address: '127.0.0.1', family: 4 }],
      guard: { allowLoopback: true },
      maxResponseBytes: 4,
    });
    await expect(fetch(`http://oversized.test:${port}/`)).rejects.toThrow(
      'response body exceeds 4 bytes',
    );
  });

  it('rechecks redirect targets and strips credentials across origins', async () => {
    const seenAuthorization: Array<string | undefined> = [];
    const fetch = guardedFetch({
      fetchImpl: async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        seenAuthorization.push(new Headers(init?.headers).get('authorization') ?? undefined);
        if (url.hostname === 'source.test') {
          return new Response(null, {
            status: 302,
            headers: { location: 'https://target.test/private' },
          });
        }
        return new Response('ok');
      },
    });
    const response = await fetch('https://source.test/start', {
      headers: { authorization: 'Bearer secret', cookie: 'session=secret' },
    });
    expect(await response.text()).toBe('ok');
    expect(seenAuthorization).toEqual(['Bearer secret', undefined]);
  });
});
