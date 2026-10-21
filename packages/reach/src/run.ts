import { spawn } from 'node:child_process';
import { isBlockedHost, validateUrl } from '@helion/security';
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
  return new Promise((resolve) => {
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
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let killed = false;
    const killer = setTimeout(() => {
      killed = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* already gone */
      }
    }, options.timeoutMs ?? 30_000);
    if (typeof killer.unref === 'function') killer.unref();
    child.stdout?.on('data', (d: Buffer) => {
      if (stdoutBytes >= maxOutput) return;
      const slice =
        d.length <= maxOutput - stdoutBytes ? d : d.subarray(0, maxOutput - stdoutBytes);
      stdoutBytes += slice.length;
      stdoutChunks.push(slice);
    });
    child.stderr?.on('data', (d: Buffer) => {
      if (stderrBytes >= maxOutput) return;
      const slice =
        d.length <= maxOutput - stderrBytes ? d : d.subarray(0, maxOutput - stderrBytes);
      stderrBytes += slice.length;
      stderrChunks.push(slice);
    });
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
    void killed;
  });
}

// `repo` must be owner/repo. With argv-spawn there is no injection, but a
// leading `-` would be parsed as an `gh` option — reject anything non-`owner/repo`.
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
// The blocklist itself lives in `@helion/security` so that the MCP HTTP
// transports share exactly one implementation with these tools.
//
// TODO(connect-level): the checks below only cover literal IPs and
// well-known hostnames — they cannot see through DNS (CNAMEs, rebinding,
// or a name that currently resolves to an internal address). Add
// connect-level validation (a dialer/lookup hook that re-checks the actual
// peer address before connecting) for full SSRF cover.
export { isBlockedHost, validateUrl };

export function clampLimit(value: unknown, fallback = 5, max = 100): number {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(1, Math.trunc(n)));
}
