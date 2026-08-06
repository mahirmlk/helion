import { spawn } from 'node:child_process';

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
      env: { ...process.env, ...(options.env ?? {}) },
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
// restricts the hostname (e.g. YouTube, Twitter). Blocks loopback/link-local
// ranges to head off SSRF toward internal services.
const BLOCKED_HOST =
  /^localhost$|^127\.|^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^169\.254\.|^\[?::1\]?$|\.local$/;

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
  if (BLOCKED_HOST.test(host)) {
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
