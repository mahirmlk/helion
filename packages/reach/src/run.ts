import { spawn } from 'node:child_process';
import { sanitizeChildEnv } from '@helion/shell';

// Shell-free process runner for reach tools. Model-supplied arguments are
// passed as separate argv elements with `shell: false`, so command injection
// via `"; rm -rf ~; "` is structurally impossible.

export type RunArrayOptions = {
  cwd?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  env?: Readonly<Record<string, string>>;
};

export type RunArrayResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
};

const DEFAULT_MAX_OUTPUT = 100_000;

export function runArray(
  command: string,
  args: readonly string[],
  options: RunArrayOptions = {},
): Promise<RunArrayResult> {
  const maxOutput =
    options.maxOutputBytes && options.maxOutputBytes > 0
      ? options.maxOutputBytes
      : DEFAULT_MAX_OUTPUT;
  return new Promise<RunArrayResult>((resolve) => {
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      // Never leak API keys/tokens/secrets to network-fetching children.
      // Caller-supplied `options.env` still wins (explicit opt-in).
      env: { ...sanitizeChildEnv(process.env), ...(options.env ?? {}) },
      shell: false,
      windowsHide: true,
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    const onData =
      (chunks: Buffer[], counter: { n: number }) =>
      (d: Buffer): void => {
        if (counter.n >= maxOutput) return;
        const slice = d.length <= maxOutput - counter.n ? d : d.subarray(0, maxOutput - counter.n);
        counter.n += slice.length;
        chunks.push(slice);
      };
    child.stdout.on('data', onData(stdoutChunks, { n: 0 }));
    child.stderr.on('data', onData(stderrChunks, { n: 0 }));

    const killer = options.timeoutMs
      ? setTimeout(() => {
          try {
            child.kill('SIGTERM');
          } catch {}
        }, options.timeoutMs)
      : null;

    const finish = (exitCode: number | null): void => {
      if (killer) clearTimeout(killer);
      resolve({
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        exitCode,
      });
    };

    child.on('error', () => finish(null));
    child.on('close', (code) => finish(code));
  });
}

// `repo` must be owner/repo. With argv-spawn there is no injection, but a
// leading `-` would be parsed as a `gh` option — reject anything non-`owner/repo`.
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function validateRepo(repo: string): void {
  if (!REPO_RE.test(repo)) {
    throw new Error(`invalid repository: ${JSON.stringify(repo)} (expected owner/repo)`);
  }
}

// URLs must be absolute http(s). `allowedHosts` (when given) additionally
// restricts the hostname (e.g. YouTube, Twitter). Hosts resolving to
// loopback/link-local/private ranges are blocked to head off SSRF toward
// internal services.
//
// TODO(connect-level): the checks below only cover literal IPs and
// well-known hostnames — they cannot see through DNS (CNAMEs, rebinding,
// or a name that currently resolves to an internal address). Add
// connect-level validation (a dialer/lookup hook that re-checks the actual
// peer address before connecting) for full SSRF cover.
export function isBlockedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (host.length === 0) return true;
  if (host === 'localhost') return true;
  if (host.endsWith('.local')) return true;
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

export function validateUrl(raw: string, allowedHosts?: readonly string[]): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`invalid URL: ${JSON.stringify(raw)}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`URL must be http(s): ${JSON.stringify(raw)}`);
  }
  const host = parsed.hostname;
  if (isBlockedHost(host)) {
    throw new Error(`URL host is not allowed: ${host}`);
  }
  if (allowedHosts && allowedHosts.length > 0 && !allowedHosts.includes(host)) {
    throw new Error(`URL host not allowed: ${host}`);
  }
  return raw;
}

export function clampLimit(value: unknown, fallback = 5, max = 100): number {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(1, Math.trunc(n)));
}
