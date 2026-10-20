import { describe, expect, it } from 'vitest';
import { assertAllowedUrl, guardedFetch, isBlockedHost, validateUrl } from '../src/ssrf.js';

describe('isBlockedHost', () => {
  it('blocks loopback names and addresses', () => {
    for (const host of [
      'localhost',
      'LOCALHOST',
      'localhost.',
      'app.localhost',
      'printer.local',
      '127.0.0.1',
      '127.1',
      '2130706433',
      '0x7f000001',
      '0177.0.0.1',
    ]) {
      expect(isBlockedHost(host), host).toBe(true);
    }
  });

  it('blocks private and link-local ranges', () => {
    for (const host of [
      '10.0.0.1',
      '10.255.255.254',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.1',
      '169.254.1.1',
      '0.0.0.0',
      '100.64.0.1',
      '100.127.255.254',
    ]) {
      expect(isBlockedHost(host), host).toBe(true);
    }
  });

  it('blocks the cloud metadata endpoints', () => {
    for (const host of [
      '169.254.169.254',
      'metadata.google.internal',
      'metadata',
      'foo.internal',
    ]) {
      expect(isBlockedHost(host), host).toBe(true);
    }
  });

  it('blocks IPv6 loopback, ULA and link-local', () => {
    for (const host of [
      '::1',
      '[::1]',
      '::',
      'fc00::1',
      'fd12::1',
      'fe80::1',
      '::ffff:127.0.0.1',
    ]) {
      expect(isBlockedHost(host), host).toBe(true);
    }
  });

  it('allows public hosts', () => {
    for (const host of ['example.com', 'api.github.com', '8.8.8.8', '172.32.0.1', '100.63.0.1']) {
      expect(isBlockedHost(host), host).toBe(false);
    }
  });
});

describe('validateUrl', () => {
  it('rejects non-http(s) schemes', () => {
    expect(() => validateUrl('file:///etc/passwd')).toThrow(/http\(s\)/);
    expect(() => validateUrl('ftp://example.com/x')).toThrow(/http\(s\)/);
  });

  it('rejects a blocked host', () => {
    expect(() => validateUrl('http://127.0.0.1:8080/x')).toThrow(/not allowed/);
  });

  it('accepts a public URL', () => {
    expect(validateUrl('https://example.com/x')).toBe('https://example.com/x');
  });

  it('honours an explicit host allowlist', () => {
    expect(() => validateUrl('https://other.example/x', ['example.com'])).toThrow(
      /host not allowed/,
    );
    expect(validateUrl('https://example.com/x', ['example.com'])).toBe('https://example.com/x');
  });
});

describe('assertAllowedUrl', () => {
  it('names what was rejected', () => {
    expect(() => assertAllowedUrl('http://127.0.0.1/', 'mcp server URL')).toThrow(
      /mcp server URL is not allowed/,
    );
  });
});

describe('guardedFetch', () => {
  function fakeFetch(responses: Array<{ status: number; location?: string }>): {
    calls: string[];
    fetch: typeof fetch;
  } {
    const calls: string[] = [];
    let i = 0;
    const impl = (async (input: RequestInfo | URL) => {
      calls.push(typeof input === 'string' ? input : input.toString());
      const spec = responses[i] ?? { status: 200 };
      i += 1;
      return new Response('', {
        status: spec.status,
        headers: spec.location ? { location: spec.location } : {},
      });
    }) as unknown as typeof fetch;
    return { calls, fetch: impl };
  }

  it('refuses a request to a blocked host', async () => {
    const { calls, fetch } = fakeFetch([{ status: 200 }]);
    const guarded = guardedFetch({ fetchImpl: fetch });
    await expect(guarded('http://127.0.0.1/secret')).rejects.toThrow(/not allowed/);
    expect(calls).toEqual([]);
  });

  it('refuses a redirect to a blocked host', async () => {
    const { calls, fetch } = fakeFetch([
      { status: 302, location: 'http://169.254.169.254/latest/meta-data/' },
    ]);
    const guarded = guardedFetch({ fetchImpl: fetch });
    await expect(guarded('https://example.com/start')).rejects.toThrow(/not allowed/);
    // Only the first, allowed request was issued.
    expect(calls).toEqual(['https://example.com/start']);
  });

  it('follows a redirect to an allowed host', async () => {
    const { calls, fetch } = fakeFetch([
      { status: 302, location: 'https://other.example/next' },
      { status: 200 },
    ]);
    const guarded = guardedFetch({ fetchImpl: fetch });
    const res = await guarded('https://example.com/start');
    expect(res.status).toBe(200);
    expect(calls).toEqual(['https://example.com/start', 'https://other.example/next']);
  });

  it('gives up after too many redirects', async () => {
    const { fetch } = fakeFetch([
      { status: 302, location: 'https://a.example/1' },
      { status: 302, location: 'https://a.example/2' },
      { status: 302, location: 'https://a.example/3' },
    ]);
    const guarded = guardedFetch({ fetchImpl: fetch, maxRedirects: 2 });
    await expect(guarded('https://example.com/start')).rejects.toThrow(/too many redirects/);
  });

  it('does not follow a non-redirect response', async () => {
    const { calls, fetch } = fakeFetch([{ status: 200 }]);
    const guarded = guardedFetch({ fetchImpl: fetch });
    const res = await guarded('https://example.com/ok');
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
  });
});
