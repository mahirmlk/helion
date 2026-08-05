import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { isWindows } from './platform.js';
import { buildShellInvocation } from './platform.js';
import { truncatePair } from './truncate.js';

export type ShellOptions = {
  cwd: string;
  env?: Readonly<Record<string, string>>;
  timeoutMs?: number;
  maxOutputBytes?: number;
  signal?: AbortSignal;
};

export type ShellResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  signal: string | null;
};

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_OUTPUT = 1_000_000;

export function exec(command: string, options: ShellOptions): Promise<ShellResult> {
  if (!Number.isFinite(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)) {
    throw new Error('timeoutMs must be a finite number');
  }
  const invocation = buildShellInvocation(command);
  const start = Date.now();
  const maxOutput = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;

  return new Promise<ShellResult>((resolve) => {
    const child = spawn(invocation.command, invocation.args, {
      cwd: options.cwd,
      env: { ...process.env, ...(options.env ?? {}) },
      shell: false,
      windowsHide: true,
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let timedOut = false;
    let killer: NodeJS.Timeout | null = null;
    let forceKiller: NodeJS.Timeout | null = null;
    let resolved = false;

    const safeResolve = (result: ShellResult): void => {
      if (resolved) return;
      resolved = true;
      resolve(result);
    };

    child.stdout.on('data', (d: Buffer) => stdoutChunks.push(d));
    child.stderr.on('data', (d: Buffer) => stderrChunks.push(d));

    const onAbort = (): void => killProcessTree(child, 'SIGTERM');
    if (options.signal) {
      if (options.signal.aborted) onAbort();
      else options.signal.addEventListener('abort', onAbort, { once: true });
    }

    if (options.timeoutMs && options.timeoutMs > 0) {
      killer = setTimeout(() => {
        timedOut = true;
        killProcessTree(child, 'SIGTERM');
        forceKiller = setTimeout(() => killProcessTree(child, 'SIGKILL'), 1_000);
        if (forceKiller) forceKiller.unref();
      }, options.timeoutMs);
    }

    child.on('error', (err) => {
      if (killer) clearTimeout(killer);
      if (forceKiller) clearTimeout(forceKiller);
      const stderr = `${Buffer.concat(stderrChunks).toString('utf8')}\nspawn error: ${err.message}`;
      const { stdout, stderr: stderrTrunc } = truncatePair(
        Buffer.concat(stdoutChunks).toString('utf8'),
        stderr,
        maxOutput,
      );
      safeResolve({
        stdout,
        stderr: stderrTrunc,
        exitCode: null,
        timedOut,
        durationMs: Date.now() - start,
        signal: null,
      });
    });

    child.on('close', (code, sig) => {
      if (killer) clearTimeout(killer);
      if (forceKiller) clearTimeout(forceKiller);
      if (options.signal) options.signal.removeEventListener('abort', onAbort);
      const { stdout, stderr } = truncatePair(
        Buffer.concat(stdoutChunks).toString('utf8'),
        Buffer.concat(stderrChunks).toString('utf8'),
        maxOutput,
      );
      safeResolve({
        stdout,
        stderr,
        exitCode: code,
        timedOut,
        durationMs: Date.now() - start,
        signal: sig,
      });
    });
  });
}

function killProcessTree(child: ChildProcess, signal: NodeJS.Signals | 'SIGKILL'): void {
  if (child.killed || child.exitCode !== null) return;
  if (isWindows()) {
    try {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {}
    }
    return;
  }
  try {
    child.kill(signal);
  } catch {}
}
