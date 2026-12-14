// SSRF guard for outbound HTTP.
//
// The rules live here, in a package with no dependencies, so that every
// outbound path (the `reach` web tools, the MCP HTTP transports, ...) can
// share one implementation instead of re-deriving the blocklist.
//
// What is blocked:
//
//   - loopback (127.0.0.0/8, ::1, `localhost`, `*.local`)
//   - RFC 1918 private ranges (10/8, 172.16/12, 192.168/16)
//   - link-local (169.254/16, fe80::/10) and the cloud metadata address
//   - carrier-grade NAT (100.64/10)
//   - IPv6 unique-local (fc00::/7) and IPv4-mapped IPv6
//   - the "this network" range 0.0.0.0/8
//
// Numeric IPv4 forms are normalised the way `inet_aton` does, so the
// short forms (`127.1`, `2130706433`, `0x7f000001`) cannot slip past.
//
// Limit: these checks are lexical. They cannot see through DNS — a name
// that resolves to an internal address, a CNAME, or a rebinding attack is
// not caught here. A dialer-level check (re-validating the peer address
// after resolution) is the only complete answer.

/** Hostnames that always resolve locally. */
const LOCAL_HOSTNAMES = new Set(['localhost', 'ip6-localhost', 'ip6-loopback']);

/** The cloud instance metadata endpoint. */
const METADATA_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', 'metadata']);

export type UrlGuardOptions = {
  /**
   * Allow a loopback destination (`127.0.0.0/8`, `::1`, `localhost`).
   *
   * A local server is sometimes exactly what the caller wants. Every other
   * blocked range — private networks, link-local, the metadata endpoint —
   * stays blocked: those are never a legitimate target.
   */
  allowLoopback?: boolean;
};

/**
 * True when the hostname is a loopback address.
 */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (host.length === 0) return false;
  if (LOCAL_HOSTNAMES.has(host)) return true;
  // RFC 6761: `*.localhost` must resolve to the loopback interface.
  if (host.endsWith('.localhost')) return true;
  if (isBlockedIPv6(host)) {
    const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
    return bare === '::' || bare === '::1';
  }
  const v4 = parseIPv4(host);
  if (v4 === null) return false;
  return ((v4 >>> 24) & 0xff) === 127;
}

/**
 * True when the hostname must not be reached over HTTP.
 */
export function isBlockedHost(hostname: string, options: UrlGuardOptions = {}): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (host.length === 0) return true;
  if (options.allowLoopback === true && isLoopbackHost(host)) return false;
  if (LOCAL_HOSTNAMES.has(host)) return true;
  if (host.endsWith('.localhost')) return true;
  if (host.endsWith('.local')) return true;
  if (host.endsWith('.internal')) return true;
  if (METADATA_HOSTS.has(host)) return true;
  if (isBlockedIPv6(host)) return true;
  const v4 = parseIPv4(host);
  if (v4 !== null) return isBlockedIPv4(v4);
  return false;
}

/** Parse one dotted-quad octet in decimal, hex (0x..), or octal (0..) form. */
function parseIPv4Part(part: string): number | null {
  if (/^0[xX][0-9a-fA-F]+$/.test(part)) return Number.parseInt(part, 16);
  if (/^0[0-7]+$/.test(part)) return Number.parseInt(part, 8);
  if (/^(0|[1-9][0-9]*)$/.test(part)) return Number.parseInt(part, 10);
  return null;
}

/**
 * Numeric IPv4 for dotted quads and degenerate forms, else null. Follows
 * `inet_aton` semantics so short forms can't dodge the blocklist:
 * - single number: decimal / hex / octal 32-bit value (2130706433, 0x7f000001)
 * - two parts a.b: a is 8 bits, b is 24 bits (127.1 → 127.0.0.1)
 * - three parts a.b.c: a, b are 8 bits, c is 16 bits (127.0.1 → 127.0.0.1)
 * - four parts: each 8 bits; every part accepts decimal/hex/octal
 */
function parseIPv4(host: string): number | null {
  if (host.includes(':')) return null;
  if (!host.includes('.')) {
    let n: number;
    if (/^0[xX][0-9a-fA-F]+$/.test(host)) n = Number.parseInt(host, 16);
    else if (/^0[0-7]+$/.test(host)) n = Number.parseInt(host, 8);
    else if (/^[0-9]+$/.test(host)) n = Number(host);
    else return null;
    if (!Number.isInteger(n) || n < 0 || n > 0xff_ff_ff_ff) return null;
    return n >>> 0;
  }
  const parts = host.split('.');
  if (parts.length < 2 || parts.length > 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (part.length === 0) return null;
    const v = parseIPv4Part(part);
    if (v === null || v < 0) return null;
    nums.push(v);
  }
  const widths = parts.length === 4 ? [8, 8, 8, 8] : parts.length === 3 ? [8, 8, 16] : [8, 24];
  let n = 0;
  for (let i = 0; i < nums.length; i++) {
    const width = widths[i]!;
    const max = 2 ** width - 1;
    const v = nums[i]!;
    if (v > max) return null;
    n = n * 2 ** width + v;
  }
  return n >>> 0;
}

function isBlockedIPv4(n: number): boolean {
  const a = (n >>> 24) & 0xff;
  const b = (n >>> 16) & 0xff;
  if (a === 127) return true; // loopback 127.0.0.0/8
  if (a === 10) return true; // RFC 1918 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918 172.16.0.0/12
  if (a === 192 && b === 168) return true; // RFC 1918 192.168.0.0/16
  if (a === 169 && b === 254) return true; // link-local 169.254.0.0/16
  if (a === 0) return true; // "this network" 0.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  return false;
}

function isBlockedIPv6(host: string): boolean {
  let h = host;
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (!h.includes(':')) return false;
  h = h.toLowerCase();
  if (h === '::' || h === '::1') return true; // unspecified + loopback
  const mapped = /^::ffff:(.+)$/.exec(h); // IPv4-mapped IPv6
  if (mapped?.[1] !== undefined) {
    const v4 = parseIPv4(mapped[1]);
    // ::ffff:0:0/96 is special-use regardless of the embedded value.
    if (v4 === null) return true;
    return isBlockedIPv4(v4);
  }
  const first = h.split(':')[0] ?? '';
  if (/^fe[89ab][0-9a-f]{0,3}$/.test(first)) return true; // fe80::/10 link-local
  if (/^f[cd][0-9a-f]{0,3}$/.test(first)) return true; // fc00::/7 ULA
  return false;
}

/**
 * Validate a URL for outbound use.
 *
 * Only `http:` and `https:` are allowed, and the host must not be a
 * blocked one. `allowedHosts` additionally restricts the hostname.
 */
export function validateUrl(
  raw: string,
  allowedHosts?: readonly string[],
  options: UrlGuardOptions = {},
): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`invalid URL: ${JSON.stringify(raw)}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`URL must be http(s): ${JSON.stringify(raw)}`);
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error('URL userinfo is not allowed');
  }
  const host = parsed.hostname;
  if (isBlockedHost(host, options)) {
    throw new Error(`URL host is not allowed: ${host}`);
  }
  if (allowedHosts && allowedHosts.length > 0 && !allowedHosts.includes(host)) {
    throw new Error(`URL host not allowed: ${host}`);
  }
  return raw;
}

/** Throws when the URL is not safe to reach. */
export function assertAllowedUrl(
  url: URL | string,
  what = 'URL',
  options: UrlGuardOptions = {},
): void {
  const raw = typeof url === 'string' ? url : url.toString();
  try {
    validateUrl(raw, undefined, options);
  } catch (err) {
    throw new Error(`${what} is not allowed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export type GuardedFetchOptions = {
  /** The underlying fetch implementation. Defaults to the global one. */
  fetchImpl?: FetchLike;
  /** Maximum number of redirects to follow. */
  maxRedirects?: number;
  /** Passed through to the URL guard. */
  guard?: UrlGuardOptions;
};

/** The subset of `fetch` this module needs. Matches the MCP SDK's `FetchLike`. */
export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit & { url?: string },
) => Promise<Response>;

/**
 * Wrap a `fetch` implementation so that every request — and every redirect
 * it follows — is checked against the SSRF blocklist.
 *
 * `fetch` follows redirects internally, so a public URL can redirect to
 * `http://169.254.169.254/` and the blocklist would never see it. This
 * wrapper therefore disables automatic redirects and follows them itself,
 * validating each destination before the request is issued.
 */
export function guardedFetch(options: GuardedFetchOptions = {}): FetchLike {
  const base = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const maxRedirects = options.maxRedirects ?? 5;
  const guard = options.guard ?? {};
  return async (
    input: RequestInfo | URL,
    init?: RequestInit & { url?: string },
  ): Promise<Response> => {
    let current: RequestInfo | URL = input;
    let currentInit = init;
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const url = new URL(requestUrl(current, currentInit));
      assertAllowedUrl(url, 'request target', guard);
      const response = await base(current, {
        ...currentInit,
        redirect: 'manual',
      });
      const location = response.headers.get('location');
      if (!isRedirect(response.status) || location === null) {
        return response;
      }
      await response.body?.cancel().catch(() => {});
      if (hop === maxRedirects) {
        throw new Error(`too many redirects (limit ${maxRedirects})`);
      }
      let next: URL;
      try {
        next = new URL(location, url);
      } catch {
        throw new Error(`invalid redirect target: ${JSON.stringify(location)}`);
      }
      // Validate the destination before following it.
      assertAllowedUrl(next, 'redirect target', guard);
      if (url.protocol === 'https:' && next.protocol !== 'https:') {
        throw new Error('HTTPS redirects may not downgrade to HTTP');
      }
      if (next.origin !== url.origin) {
        const headers = new Headers(
          currentInit?.headers ?? (current instanceof Request ? current.headers : undefined),
        );
        headers.delete('authorization');
        headers.delete('cookie');
        headers.delete('proxy-authorization');
        currentInit = { ...currentInit, headers };
      }
      const method = currentInit?.method ?? (current instanceof Request ? current.method : 'GET');
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) && method === 'POST')
      ) {
        const headers = new Headers(
          currentInit?.headers ?? (current instanceof Request ? current.headers : undefined),
        );
        headers.delete('content-encoding');
        headers.delete('content-language');
        headers.delete('content-length');
        headers.delete('content-location');
        headers.delete('content-type');
        currentInit = { ...currentInit, method: 'GET', body: null, headers };
      }
      if (currentInit?.url !== undefined) {
        currentInit = { ...currentInit, url: next.toString() };
      }
      current = next.toString();
    }
    throw new Error('too many redirects');
  };
}

function requestUrl(input: RequestInfo | URL, init?: RequestInit & { url?: string }): string {
  if (init?.url !== undefined) return init.url;
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}
