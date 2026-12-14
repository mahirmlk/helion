import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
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
  signal?: AbortSignal;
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
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new Error('aborted: the run was cancelled before process start'));
      return;
    }
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      // Never leak API keys/tokens/secrets to network-fetching children.
      // Caller-supplied `options.env` still wins (explicit opt-in).
      env: { ...sanitizeChildEnv(process.env), ...(options.env ?? {}) },
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    const killer = setTimeout(() => {
      killProcessTree(child);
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
    let settled = false;
    let abortRequested = false;
    const finish = (exitCode: number | null): void => {
      if (settled) return;
      settled = true;
      if (killer) clearTimeout(killer);
      options.signal?.removeEventListener('abort', abort);
      if (abortRequested) {
        reject(new Error('aborted: the run was cancelled'));
        return;
      }
      resolve({
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        exitCode,
      });
    };

    const abort = (): void => {
      abortRequested = true;
      killProcessTree(child);
    };
    options.signal?.addEventListener('abort', abort, { once: true });
    child.on('error', () => finish(null));
    child.on('close', (code) => {
      killDetachedDescendants(child);
      finish(code);
    });
  });
}

function killDetachedDescendants(child: ChildProcess): void {
  if (process.platform === 'win32') return;
  const pid = child.pid;
  if (pid === undefined) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    /* no descendants remain */
  }
}

function killProcessTree(child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    try {
      const result = spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      if (result.status === 0) return;
    } catch {
      /* fall back to the direct process handle */
    }
    try {
      child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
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
