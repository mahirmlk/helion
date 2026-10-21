// OS-level sandbox planning.
//
// The permission engine decides *whether* a command may run; the sandbox
// decides *what the command can reach* once it does. The two are different
// controls and neither replaces the other.
//
// Each platform gets a real mechanism:
//
//   macOS   `sandbox-exec` with a generated seatbelt profile
//   Linux   `bwrap` with an explicit set of mounts and namespaces
//   Windows a helper that creates a Job Object and a restricted token
//
// Planning never falls back to running the command unrestricted. If the
// mechanism for the requested backend is not available, planning throws and
// the caller must fail closed.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type { Policy } from '@helion/security';

export type SandboxBackend =
  | 'auto'
  | 'macos-seatbelt'
  | 'linux-bubblewrap'
  | 'windows-appcontainer'
  | 'none';

export type SandboxPlan = {
  backend: SandboxBackend;
  /** The executable to launch. */
  command: string;
  /** Its arguments. */
  args: string[];
  /** A short description of what the sandbox enforces. */
  description: string;
  /**
   * False only when the operator explicitly disabled OS-level containment
   * (`backend = "none"`). The command then runs without containment — and
   * the caller is expected to say so.
   */
  contained: boolean;
};

export class SandboxUnavailableError extends Error {
  constructor(
    public readonly backend: SandboxBackend,
    message: string,
  ) {
    super(message);
    this.name = 'SandboxUnavailableError';
  }
}

/**
 * Whether this machine can actually run a sandboxed command.
 *
 * The mechanism has to exist *and* work: a `bwrap` that is installed but
 * cannot create a namespace (unprivileged user namespaces disabled, a
 * container without the right capabilities) is not a usable sandbox.
 */
export function sandboxAvailable(
  policy: Policy,
  platform: NodeJS.Platform = process.platform,
  helperPath?: string,
): { available: boolean; reason: string } {
  const backend = detectSandboxBackend(policy, platform);
  if (backend === null) {
    return { available: false, reason: `no sandbox mechanism for ${platform}` };
  }
  if (backend === 'none') {
    return { available: false, reason: 'the policy disables the sandbox' };
  }
  if (backend === 'windows-appcontainer') {
    return findWindowsSandboxHelper(helperPath, platform) === null
      ? { available: false, reason: 'the Windows sandbox helper is not built' }
      : { available: true, reason: '' };
  }
  const program = backend === 'macos-seatbelt' ? 'sandbox-exec' : 'bwrap';
  if (!programOnPath(program)) {
    return { available: false, reason: `${program} is not installed` };
  }
  const blocked = blockedByTheKernel(backend);
  if (blocked !== null) {
    return { available: false, reason: blocked };
  }
  return selfTest(backend);
}

/**
 * Why the kernel would refuse the mechanism, or `null` if it should work.
 *
 * On Linux, bubblewrap needs unprivileged user namespaces. Distributions
 * disable them by default (Ubuntu 24.04 among them), and the failure is
 * opaque: bubblewrap reports "loopback: Failed RTM_NEWADDR". The setting is
 * readable, so it is checked first.
 */
function blockedByTheKernel(backend: SandboxBackend): string | null {
  if (backend !== 'linux-bubblewrap' || process.platform !== 'linux') return null;
  try {
    const value = readFileSync('/proc/sys/kernel/unprivileged_userns_clone', 'utf8').trim();
    if (value === '0') {
      return 'unprivileged user namespaces are disabled (kernel.unprivileged_userns_clone=0), so bubblewrap cannot create a sandbox';
    }
  } catch {
    // The setting is not readable (an unusual kernel). Let the self-test
    // decide.
  }
  return null;
}

/** The result of the one-off check that the mechanism actually works. */
const selfTestCache = new Map<SandboxBackend, { available: boolean; reason: string }>();

/**
 * Run a trivial command through the mechanism once and remember whether it
 * worked.
 *
 * A mechanism can be installed and still be unusable — on Linux,
 * bubblewrap needs unprivileged user namespaces, which distributions
 * (Ubuntu 24.04 among them) disable by default. The error is opaque, so the
 * check is done up front and the reason is reported to the user.
 */
function selfTest(backend: SandboxBackend): { available: boolean; reason: string } {
  const cached = selfTestCache.get(backend);
  if (cached) return cached;
  let result: { available: boolean; reason: string };
  try {
    const probe =
      backend === 'macos-seatbelt'
        ? {
            command: 'sandbox-exec',
            args: ['-p', '(version 1)\n(allow default)\n', '/usr/bin/true'],
          }
        : {
            command: 'bwrap',
            args: [
              '--unshare-user',
              '--ro-bind',
              '/',
              '/',
              '--dev',
              '/dev',
              '--proc',
              '/proc',
              '--tmpfs',
              '/tmp',
              '/bin/true',
            ],
          };
    const r = spawnSync(probe.command, probe.args, {
      timeout: 3_000,
      killSignal: 'SIGKILL',
      encoding: 'utf8',
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    const detail = (r.stderr ?? '').trim().split('\n').slice(0, 3).join(' ').trim();
    result =
      r.status === 0
        ? { available: true, reason: '' }
        : {
            available: false,
            reason: `${probe.command} could not create a sandbox (exit ${r.status})${detail ? `: ${detail}` : ''}. On Linux this usually means unprivileged user namespaces are disabled (kernel.unprivileged_userns_clone=0) or the runner blocks them.`,
          };
  } catch (err) {
    result = {
      available: false,
      reason: `${backend} is not usable: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  selfTestCache.set(backend, result);
  return result;
}

/** Whether an executable can be found on `PATH`. */
function programOnPath(program: string): boolean {
  const dirs = pathDirectories();
  for (const dir of dirs) {
    const candidate = path.join(dir, program);
    if (existsSync(candidate)) return true;
  }
  return false;
}

export type SandboxOptions = {
  policy: Policy;
  /** The project root — the only path the sandbox lets the command write. */
  root: string;
  /** The command to run inside the sandbox. */
  command: string;
  /** Overrides the platform (tests). */
  platform?: NodeJS.Platform;
  /** Where the Windows sandbox helper lives. */
  helperPath?: string;
  /** The shell invocation to run inside the sandbox. */
  shell?: { command: string; args: string[] };
  /**
   * Directories the command may read so it can find the programs it runs.
   *
   * The toolchain is not in a fixed place — node lives under
   * `/opt/homebrew` on a macOS runner and under `/home/runner/.bun` on a CI
   * runner — so the directories on `PATH` are bound read-only.
   */
  toolPaths?: readonly string[];
};

/**
 * The directories on `PATH`.
 *
 * A sandbox that cannot read the toolchain cannot run anything, and the
 * toolchain is not in a fixed location. These directories are bound
 * read-only, so the command can still find and run its programs.
 */
export function pathDirectories(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.PATH ?? env.Path ?? '';
  const sep = process.platform === 'win32' ? ';' : ':';
  const out: string[] = [];
  for (const dir of raw.split(sep)) {
    const trimmed = dir.trim();
    if (trimmed.length === 0) continue;
    const resolved = path.resolve(trimmed);
    if (!out.includes(resolved)) out.push(resolved);
  }
  return out;
}

/**
 * The real path of a directory.
 *
 * On macOS the temporary directory is `/var/folders/...`, which is a symlink
 * to `/private/var/folders/...`. A sandbox profile that names the unresolved
 * path does not match the resolved one, so the sandboxed process cannot see
 * its own working directory.
 */
function realPathOf(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return target;
  }
}

/**
 * Resolve the policy's write paths against the project root.
 *
 * A relative path in the policy (`.`, `build`, `out`) is relative to the
 * *project*, not to whatever directory the process happens to be in.
 */
function resolveAgainst(paths: readonly string[] | undefined, root: string): string[] {
  if (!paths) return [];
  const out: string[] = [];
  for (const p of paths) {
    const resolved = path.isAbsolute(p) ? p : path.resolve(root, p);
    if (!out.includes(resolved)) out.push(resolved);
  }
  return out;
}

/** The Windows helper's name. */
const WINDOWS_HELPER_NAME = 'helion-sandbox.exe';

/**
 * Detect the sandbox backend for the current platform.
 *
 * `auto` picks the platform's mechanism. `none` is an explicit opt-out and
 * disables containment entirely — it is never reached by accident, because
 * the runtime does not degrade to it when a mechanism is unavailable.
 */
export function detectSandboxBackend(
  policy: Policy,
  platform: NodeJS.Platform = process.platform,
): SandboxBackend | null {
  if (policy.backend === 'none') return 'none';
  if (policy.backend !== 'auto') return policy.backend;
  if (platform === 'darwin') return 'macos-seatbelt';
  if (platform === 'linux') return 'linux-bubblewrap';
  if (platform === 'win32') return 'windows-appcontainer';
  // No mechanism for this platform. The caller must fail closed; it must not
  // treat this as "sandboxing disabled".
  return null;
}

/**
 * Plan how to run `command` inside the OS sandbox.
 *
 * Throws `SandboxUnavailableError` when the requested backend cannot be
 * used. It never returns an unrestricted plan by accident: the only way to get
 * one is to ask for `backend = "none"` explicitly.
 */
export function planSandbox(opts: SandboxOptions): SandboxPlan {
  const platform = opts.platform ?? process.platform;
  const backend = detectSandboxBackend(opts.policy, platform);
  if (backend === null) {
    throw new SandboxUnavailableError(
      'auto',
      `no OS sandbox mechanism is available for ${platform}; refusing to run the command unrestricted`,
    );
  }
  if (backend === 'none') {
    // The operator explicitly disabled OS-level containment.
    const shell = opts.shell ?? defaultShell(platform);
    return {
      backend: 'none',
      command: shell.command,
      args: [...shell.args, opts.command],
      description: 'no OS sandbox — the policy explicitly disables containment',
      contained: false,
    };
  }
  const shell = opts.shell ?? defaultShell(platform);
  const availability = sandboxAvailable(opts.policy, platform, opts.helperPath);
  if (!availability.available) {
    throw new SandboxUnavailableError(
      backend,
      `${availability.reason}; refusing to run the command unrestricted`,
    );
  }
  switch (backend) {
    case 'macos-seatbelt':
      return planSeatbelt(opts, shell);
    case 'linux-bubblewrap':
      return planBubblewrap(opts, shell);
    case 'windows-appcontainer':
      return planWindows(opts, shell, platform);
    case 'auto':
      throw new SandboxUnavailableError(
        'auto',
        `no OS sandbox mechanism is available for ${platform}`,
      );
  }
}

function defaultShell(platform: NodeJS.Platform): { command: string; args: string[] } {
  if (platform === 'win32') {
    return { command: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c'] };
  }
  return { command: '/bin/sh', args: ['-c'] };
}

/* ------------------------------------------------------------------ macOS */

export function buildSeatbeltProfile(opts: {
  root: string;
  allowNetwork: boolean;
  extraReadPaths?: readonly string[];
  extraWritePaths?: readonly string[];
}): string {
  const writePaths = [opts.root, ...(opts.extraWritePaths ?? [])];
  const net = opts.allowNetwork ? '(allow network*)' : '(deny network*)';
  const lines = [
    '(version 1)',
    '(deny default)',
    // Reads are unrestricted. A seatbelt read allowlist narrow enough to be
    // meaningful does not let a shell start at all — the dynamic loader, the
    // dyld shared cache and the toolchain all live outside any fixed set of
    // directories, and a profile that misses one of them kills the process
    // with no output. The boundary that *is* enforced is the one that
    // matters: writes are limited to the project, and the network is denied
    // unless the policy allows it.
    '(allow file-read*)',
    '(allow file-read-metadata)',
    '(allow sysctl-read)',
    '(allow mach-lookup)',
    '(allow process-exec*)',
    '(allow process-fork)',
    '(allow signal (target same-sandbox))',
    net,
    // Writes are limited to the project root and the explicitly allowed roots.
    '(deny file-write*)',
  ];
  for (const p of writePaths) {
    lines.push(`(allow file-write* (subpath "${escapeSeatbelt(p)}"))`);
  }
  for (const p of opts.extraReadPaths ?? []) {
    lines.push(`(allow file-read* (subpath "${escapeSeatbelt(p)}"))`);
  }
  return `${lines.join('\n')}\n`;
}

function escapeSeatbelt(p: string): string {
  return p.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function planSeatbelt(
  opts: SandboxOptions,
  shell: { command: string; args: string[] },
): SandboxPlan {
  const root = realPathOf(opts.root);
  const profile = buildSeatbeltProfile({
    root,
    allowNetwork: opts.policy.allowNetwork,
    extraReadPaths: [...(opts.policy.allowReadPaths ?? []), ...(opts.toolPaths ?? [])],
    extraWritePaths: resolveAgainst(opts.policy.allowWritePaths, root),
  });
  return {
    contained: true,
    backend: 'macos-seatbelt',
    command: 'sandbox-exec',
    args: ['-p', profile, shell.command, ...shell.args, opts.command],
    description:
      'macOS seatbelt: the filesystem is read-only outside the project, writes are limited to the project root, network per policy',
  };
}

/* ------------------------------------------------------------------ Linux */

export function buildBubblewrapArgs(opts: {
  root: string;
  allowNetwork: boolean;
  extraReadPaths?: readonly string[];
  extraWritePaths?: readonly string[];
}): string[] {
  const args: string[] = ['--die-with-parent', '--new-session'];
  // A user namespace is required, not optional: without it the process has
  // no CAP_NET_ADMIN over the network namespace it creates, and bubblewrap
  // fails to bring up the loopback interface ("loopback: Failed
  // RTM_NEWADDR"). The current uid/gid are mapped to the same values
  // inside, so file permissions behave exactly as they do outside.
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
  const gid = typeof process.getgid === 'function' ? process.getgid() : 0;
  args.push('--unshare-user', '--uid', String(uid), '--gid', String(gid));
  // Namespaces: the command gets its own pid/ipc/uts/cgroup view.
  args.push('--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup');
  if (!opts.allowNetwork) args.push('--unshare-net');
  else args.push('--share-net');

  // The whole filesystem is mounted read-only, so the command cannot change
  // anything outside the project.
  args.push('--ro-bind', '/', '/');
  for (const p of opts.extraReadPaths ?? []) {
    args.push('--ro-bind', p, p);
  }
  // Private /proc, /dev and an empty /tmp, so the command cannot see (or
  // litter) the host's.
  //
  // These come *before* the project bind: bubblewrap applies the mounts in
  // argument order, so a tmpfs mounted at /tmp afterwards would shadow the
  // project when the project lives under /tmp — the command would run in an
  // empty directory instead of the project.
  args.push('--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp');
  // The project root is mounted read-write: the only place the command may
  // write.
  args.push('--bind', opts.root, opts.root);
  for (const p of opts.extraWritePaths ?? []) {
    args.push('--bind', p, p);
  }
  return args;
}

function planBubblewrap(
  opts: SandboxOptions,
  shell: { command: string; args: string[] },
): SandboxPlan {
  const root = realPathOf(opts.root);
  const args = buildBubblewrapArgs({
    root,
    allowNetwork: opts.policy.allowNetwork,
    extraReadPaths: [...(opts.policy.allowReadPaths ?? []), ...(opts.toolPaths ?? [])],
    extraWritePaths: resolveAgainst(opts.policy.allowWritePaths, root),
  });
  return {
    contained: true,
    backend: 'linux-bubblewrap',
    command: 'bwrap',
    args: [...args, shell.command, ...shell.args, opts.command],
    description:
      'Linux bubblewrap: the filesystem is read-only outside the project, writes are limited to the project root, network per policy',
  };
}

/* ---------------------------------------------------------------- Windows */

/**
 * Find the Windows sandbox helper.
 *
 * The helper creates the Job Object that contains a sandboxed command's
 * process tree, so it has to be shipped next to the CLI (or pointed at with
 * `HELION_SANDBOX_HELPER`).
 */
export function findWindowsSandboxHelper(
  explicit?: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (explicit !== undefined) {
    // An explicit path is taken as given: falling through to another
    // candidate would run a different binary than the caller asked for.
    return existsSync(explicit) ? explicit : null;
  }
  const fromEnv = process.env.HELION_SANDBOX_HELPER;
  if (fromEnv !== undefined && fromEnv.length > 0 && existsSync(fromEnv)) return fromEnv;
  if (platform !== 'win32') return null;
  // Next to the running executable (the compiled CLI or the sidecar).
  const exeDir = path.dirname(process.execPath);
  for (const candidate of [
    path.join(exeDir, WINDOWS_HELPER_NAME),
    path.join(exeDir, '..', WINDOWS_HELPER_NAME),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  // In the Helion source tree, during development. The marker file makes this
  // safe: a user's project directory must contain a full Helion checkout for
  // this to resolve, so a planted `helion-sandbox.exe` is not picked up.
  for (const base of [process.cwd(), path.resolve(exeDir, '..', '..')]) {
    const candidate = path.join(base, 'packages', 'sandbox-helper', 'bin', WINDOWS_HELPER_NAME);
    if (
      existsSync(candidate) &&
      existsSync(path.join(base, 'packages', 'sandbox-helper', 'native', 'Cargo.toml'))
    ) {
      return candidate;
    }
  }
  return null;
}

function planWindows(
  opts: SandboxOptions,
  shell: { command: string; args: string[] },
  platform: NodeJS.Platform,
): SandboxPlan {
  const helper = findWindowsSandboxHelper(opts.helperPath, platform);
  if (helper === null) {
    throw new SandboxUnavailableError(
      'windows-appcontainer',
      `the Windows sandbox helper (${WINDOWS_HELPER_NAME}) was not found; build it with \`bun run build:sandbox-helper\` or set HELION_SANDBOX_HELPER`,
    );
  }
  return {
    contained: true,
    backend: 'windows-appcontainer',
    command: helper,
    args: [
      '--root',
      realPathOf(opts.root),
      ...(opts.policy.allowNetwork ? [] : ['--no-network']),
      '--',
      shell.command,
      ...shell.args,
      opts.command,
    ],
    description:
      'Windows Job Object: the command and its whole process tree are contained, killed when the run ends, and bounded by process-count and memory limits. The filesystem and the network are NOT isolated.',
  };
}
