import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { sanitizeChildEnv } from './env.js';
import { isWindows } from './platform.js';
import { buildShellInvocation } from './platform.js';
import type { SandboxPlan } from './sandbox.js';
import { truncatePair } from './truncate.js';

export type ShellOptions = {
  cwd: string;
  env?: Readonly<Record<string, string>>;
  keepEnvVars?: string[];
  /** Positive values are rounded and capped at 10 minutes; nonpositive values use the 30-second default. */
  timeoutMs?: number;
  /** Positive values are rounded and capped at 10 MB; nonpositive values use the 1 MB default. */
  maxOutputBytes?: number;
  signal?: AbortSignal;
  /**
   * How to launch the command inside the OS sandbox.
   *
   * When set, the command is launched through the sandbox program instead of
   * directly — the sandbox argv replaces the shell invocation.
   */
  sandbox?: SandboxPlan;
  /**
   * Run the command *without* OS-level containment.
   *
   * The default is to refuse: a command that is not sandboxed is a command
   * that can reach anything the user can. A caller that really wants this
   * has to say so, and the fact that it did is visible at the call site.
   */
  allowUncontained?: boolean;
};

export type ShellResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  /** The child process could not be created. */
  spawnError?: string;
  timedOut: boolean;
  durationMs: number;
  signal: string | null;
  /** True when the output was cut at the cap. */
  truncated: boolean;
  /**
   * Bytes omitted by truncation across both streams (collector drops
   * plus the pair-truncation pass). Lets callers render the omitted
   * count even when the captured text itself carries no marker (a
   * single-stream flood is capped by the collector at exactly the cap,
   * so truncatePair sees nothing to mark).
   */
  truncatedBytes: number;
};

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 600_000;
const DEFAULT_MAX_OUTPUT = 1_000_000;
const MAX_OUTPUT_BYTES = 10_000_000;
// After the main process exits, wait this long for remaining stdio to flush
// before force-resolving. Prevents a grandchild that inherited the pipe from
// keeping `exec()` pending forever.
const DRAIN_TIMEOUT_MS = 2_000;

export function exec(command: string, options: ShellOptions): Promise<ShellResult> {
  if (!Number.isFinite(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)) {
    throw new Error('timeoutMs must be a finite number');
  }
  if (!Number.isFinite(options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT)) {
    throw new Error('maxOutputBytes must be a finite number');
  }
  // `<= 0` (e.g. an LLM-supplied `0`) must not disable the timeout — fall back
  // to the default. The same applies to the output cap below.
  const timeoutMs =
    options.timeoutMs !== undefined && options.timeoutMs > 0
      ? Math.min(MAX_TIMEOUT_MS, Math.max(1, Math.round(options.timeoutMs)))
      : DEFAULT_TIMEOUT_MS;
  const maxOutput =
    options.maxOutputBytes !== undefined && options.maxOutputBytes > 0
      ? Math.min(MAX_OUTPUT_BYTES, Math.max(1, Math.round(options.maxOutputBytes)))
      : DEFAULT_MAX_OUTPUT;
  if (options.sandbox === undefined && options.allowUncontained !== true) {
    throw new Error(
      'exec() requires a sandbox plan: a command that is not sandboxed can reach anything the user can. ' +
        'Pass `allowUncontained: true` if that is really what you want.',
    );
  }
  const invocation = options.sandbox
    ? { command: options.sandbox.command, args: options.sandbox.args }
    : buildShellInvocation(command);
  const start = Date.now();

  return new Promise<ShellResult>((resolve) => {
    // On Unix, spawn in its own process group so we can signal the whole tree
    // (grandchildren) on abort/timeout. Windows handles trees via taskkill /T.
    const merged = { ...process.env, ...(options.env ?? {}) };
    const env = sanitizeChildEnv(merged, options.keepEnvVars);
    if (
      options.sandbox?.backend === 'linux-bubblewrap' ||
      options.sandbox?.backend === 'macos-seatbelt'
    ) {
      env.HOME = '/tmp';
      env.TMPDIR = '/tmp';
      env.XDG_CACHE_HOME = '/tmp';
      env.XDG_CONFIG_HOME = '/tmp';
      env.XDG_STATE_HOME = '/tmp';
    }
    const child = spawn(invocation.command, invocation.args, {
      cwd: options.cwd,
      env,
      shell: false,
      windowsVerbatimArguments:
        isWindows() && (options.sandbox === undefined || options.sandbox.backend === 'none'),
      windowsHide: true,
      detached: !isWindows(),
    });

    // Cap each stream incrementally so a chatty child can't exhaust memory
    // before the final truncate pass runs. Slices never split a UTF-8
    // code point: a cut landing inside a multibyte sequence backs off to
    // the sequence start (those bytes count as omitted, not as content
    // that would decode to replacement characters).
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let stdoutOverflow = false;
    let stderrOverflow = false;
    let discardedBytes = 0;
    const collect = (d: Buffer, chunks: Buffer[], captured: number): number => {
      if (captured >= maxOutput) {
        discardedBytes += d.length;
        return captured;
      }
      const remaining = maxOutput - captured;
      const wanted = d.length <= remaining ? d : d.subarray(0, remaining);
      const slice = d.length <= remaining ? wanted : wanted.subarray(0, utf8BoundaryLength(wanted));
      discardedBytes += d.length - slice.length;
      chunks.push(slice);
      return captured + slice.length;
    };
    child.stdout.on('data', (d: Buffer) => {
      stdoutOverflow ||= stdoutBytes >= maxOutput && d.length > 0;
      const before = stdoutBytes;
      stdoutBytes = collect(d, stdoutChunks, stdoutBytes);
      stdoutOverflow ||= stdoutBytes < before + d.length;
    });
    child.stderr.on('data', (d: Buffer) => {
      stderrOverflow ||= stderrBytes >= maxOutput && d.length > 0;
      const before = stderrBytes;
      stderrBytes = collect(d, stderrChunks, stderrBytes);
      stderrOverflow ||= stderrBytes < before + d.length;
    });

    let timedOut = false;
    let killer: NodeJS.Timeout | null = null;
    let forceKiller: NodeJS.Timeout | null = null;
    let drainTimer: NodeJS.Timeout | null = null;
    let resolved = false;

    const safeResolve = (result: ShellResult): void => {
      if (resolved) return;
      resolved = true;
      resolve(result);
    };

    const cleanup = (): void => {
      if (killer) clearTimeout(killer);
      if (forceKiller) clearTimeout(forceKiller);
      if (drainTimer) clearTimeout(drainTimer);
      if (options.signal) options.signal.removeEventListener('abort', onAbort);
    };

    const finalize = (code: number | null, signal: string | null): void => {
      cleanup();
      // Release stdio handles so an abandoned grandchild that inherited the
      // pipe can't hold the event loop (and the app) open forever.
      child.stdout?.destroy();
      child.stderr?.destroy();
      const capturedBytes = stdoutBytes + stderrBytes;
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
        signal,
        truncated: stdoutOverflow || stderrOverflow || capturedBytes > maxOutput,
        truncatedBytes:
          discardedBytes +
          Math.max(
            0,
            capturedBytes - (Buffer.byteLength(stdout, 'utf8') + Buffer.byteLength(stderr, 'utf8')),
          ),
      });
    };

    const onAbort = (): void => killProcessTree(child, 'SIGTERM');
    if (options.signal) {
      if (options.signal.aborted) onAbort();
      else options.signal.addEventListener('abort', onAbort, { once: true });
    }

    killer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child, 'SIGTERM');
      forceKiller = setTimeout(() => killProcessTree(child, 'SIGKILL'), 1_000);
      if (forceKiller) forceKiller.unref();
    }, timeoutMs);

    child.on('error', (err) => {
      cleanup();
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
        spawnError: err.message,
        timedOut,
        durationMs: Date.now() - start,
        signal: null,
        truncated: stdoutOverflow || stderrOverflow,
        truncatedBytes: discardedBytes,
      });
    });

    child.on('exit', (code, sig) => {
      killDetachedDescendants(child);
      // Main process done. Give stdio a short drain window, then force-resolve
      // even if a grandchild keeps the pipe from reaching 'close'.
      child.unref();
      drainTimer = setTimeout(
        () => finalize(code, sig === null ? null : String(sig)),
        DRAIN_TIMEOUT_MS,
      );
      if (drainTimer) drainTimer.unref();
    });

    child.on('close', (code, sig) => {
      finalize(code, sig === null ? null : String(sig));
    });
  });
}

/**
 * Length of the longest prefix of `buf` that does not split a UTF-8 code
 * point. Walks back at most 3 bytes from the end looking for a lead byte;
 * an incomplete trailing sequence is excluded (counted as omitted by the
 * caller) instead of decoding to replacement characters.
 */
function utf8BoundaryLength(buf: Buffer): number {
  const min = Math.max(0, buf.length - 4);
  for (let i = buf.length - 1; i >= min; i--) {
    const byte = buf[i]!;
    if ((byte & 0xc0) !== 0x80) {
      // Lead byte (or ASCII): expected sequence length from its prefix.
      const expected = byte < 0x80 ? 1 : byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
      return expected === 1 || buf.length - i >= expected ? buf.length : i;
    }
  }
  return buf.length;
}

function killDetachedDescendants(child: ChildProcess): void {
  if (isWindows()) return;
  const pid = child.pid;
  if (pid == null || pid <= 0) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {}
}

function killProcessTree(child: ChildProcess, signal: NodeJS.Signals | 'SIGKILL'): void {
  const pid = child.pid;
  if (pid == null || pid <= 0 || child.killed || child.exitCode !== null) return;
  if (isWindows()) {
    try {
      const result = spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
        windowsHide: true,
      });
      if (result.status === 0) return;
    } catch {}
    try {
      child.kill(signal);
    } catch {}
    return;
  }
  // Child was spawned detached (own process group) — signal the whole group so
  // grandchildren are killed too, not just the direct child.
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {}
  }
}
