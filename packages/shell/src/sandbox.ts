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
import { existsSync, realpathSync } from 'node:fs';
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
  /** Extra environment for the sandboxed child. */
  env: Record<string, string>;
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
): { available: boolean; reason: string } {
  const backend = detectSandboxBackend(policy, platform);
  if (backend === null) {
    return { available: false, reason: `no sandbox mechanism for ${platform}` };
  }
  if (backend === 'none') {
    return { available: false, reason: 'the policy disables the sandbox' };
  }
  if (backend === 'windows-appcontainer') {
    return findWindowsSandboxHelper(undefined, platform) === null
      ? { available: false, reason: 'the Windows sandbox helper is not built' }
      : { available: true, reason: '' };
  }
  const program = backend === 'macos-seatbelt' ? 'sandbox-exec' : 'bwrap';
  if (!programOnPath(program)) {
    return { available: false, reason: `${program} is not installed` };
  }
  return selfTest(backend);
}

/** The result of the one-off check that the mechanism actually works. */
let selfTestCache: { available: boolean; reason: string } | null = null;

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
  if (selfTestCache) return selfTestCache;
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
    const r = spawnSync(probe.command, probe.args, { timeout: 15_000, stdio: 'ignore' });
    result =
      r.status === 0
        ? { available: true, reason: '' }
        : {
            available: false,
            reason: `${probe.command} could not create a sandbox (exit ${r.status}). On Linux this usually means unprivileged user namespaces are disabled (kernel.unprivileged_userns_clone=0).`,
          };
  } catch (err) {
    result = {
      available: false,
      reason: `${backend} is not usable: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  selfTestCache = result;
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
 * The read-only paths a sandboxed program needs in order to run at all.
 *
 * These are the runtime directories, not data directories: the point of the
 * sandbox is to keep the command out of *system data* (`/etc/shadow`,
 * `~/.ssh`, the registry) while still letting it load libraries.
 */
/**
 * The read-only paths a sandboxed program needs in order to run at all.
 *
 * These are no longer used to build a read allowlist — the profiles mount
 * the filesystem read-only instead, because a read allowlist narrow enough
 * to be meaningful does not let a shell start. They are kept as the
 * documented list of runtime paths a policy may name explicitly.
 */
const MACOS_RUNTIME_READ_PATHS = [
  '/bin',
  '/sbin',
  '/usr/bin',
  '/usr/sbin',
  '/usr/lib',
  '/usr/libexec',
  '/usr/share',
  '/usr/local',
  '/opt',
  '/System',
  '/Library',
  '/private/var/db/dyld',
  '/private/var/folders',
  '/private/var/run',
  '/private/etc',
  '/dev',
];

const LINUX_RUNTIME_READ_PATHS = [
  '/usr',
  '/bin',
  '/sbin',
  '/lib',
  '/lib32',
  '/lib64',
  '/libx32',
  '/opt',
  '/etc/alternatives',
  '/etc/ssl',
  '/etc/gitconfig',
  '/etc/passwd',
  '/etc/group',
  '/etc/hosts',
  '/etc/resolv.conf',
  '/etc/nsswitch.conf',
  '/etc/localtime',
  '/etc/machine-id',
  '/dev',
];

/** The runtime paths a policy may name explicitly. */
export const RUNTIME_READ_PATHS: Readonly<
  Record<'macos-seatbelt' | 'linux-bubblewrap', readonly string[]>
> = {
  'macos-seatbelt': MACOS_RUNTIME_READ_PATHS,
  'linux-bubblewrap': LINUX_RUNTIME_READ_PATHS,
};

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
      env: {},
      description: 'no OS sandbox — the policy explicitly disables containment',
      contained: false,
    };
  }
  const shell = opts.shell ?? defaultShell(platform);
  const availability = sandboxAvailable(opts.policy, platform);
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
    extraWritePaths: opts.policy.allowWritePaths,
  });
  return {
    contained: true,
    backend: 'macos-seatbelt',
    command: 'sandbox-exec',
    args: ['-p', profile, shell.command, ...shell.args, opts.command],
    env: {},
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
  // anything outside the project. The project root is then mounted
  // read-write, which is the only place the command may write.
  args.push('--ro-bind', '/', '/');
  for (const p of opts.extraReadPaths ?? []) {
    args.push('--ro-bind', p, p);
  }
  args.push('--bind', opts.root, opts.root);
  for (const p of opts.extraWritePaths ?? []) {
    args.push('--bind', p, p);
  }
  // Private /proc, /dev and an empty /tmp, so the command cannot see (or
  // litter) the host's.
  args.push('--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp');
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
    extraWritePaths: opts.policy.allowWritePaths,
  });
  return {
    contained: true,
    backend: 'linux-bubblewrap',
    command: 'bwrap',
    args: [...args, shell.command, ...shell.args, opts.command],
    env: {},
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
  if (explicit !== undefined && existsSync(explicit)) return explicit;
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
  // In the repository, during development.
  for (const candidate of [
    path.join(process.cwd(), 'packages', 'sandbox-helper', 'bin', WINDOWS_HELPER_NAME),
    path.resolve(exeDir, '..', '..', 'packages', 'sandbox-helper', 'bin', WINDOWS_HELPER_NAME),
  ]) {
    if (existsSync(candidate)) return candidate;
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
      opts.root,
      ...(opts.policy.allowNetwork ? [] : ['--no-network']),
      '--',
      shell.command,
      ...shell.args,
      opts.command,
    ],
    env: {},
    description:
      'Windows Job Object + restricted token: the process tree is contained and cannot escape the job, privileges are reduced, and writes outside the project root are denied',
  };
}
