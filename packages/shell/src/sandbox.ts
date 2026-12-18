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
//   Windows a helper that creates an AppContainer and Job Object
//
// Planning never falls back to running the command unrestricted. If the
// mechanism for the requested backend is not available, planning throws and
// the caller must fail closed.

import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Policy } from '@helion/security';

export type SandboxBackend =
  | 'auto'
  | 'macos-seatbelt'
  | 'linux-bubblewrap'
  | 'windows-job-object'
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

/** A platform's verified status for one containment capability. */
export type SandboxCapabilityStatus = 'enforced' | 'not enforced' | 'unavailable' | 'unverified';

/** Per-capability containment status; `available` does not mean fully isolated. */
export type SandboxCapabilityReport = {
  backend: SandboxBackend | null;
  available: boolean;
  shellAllowed: boolean;
  reason: string;
  filesystemReadOutside: SandboxCapabilityStatus;
  filesystemWriteOutside: SandboxCapabilityStatus;
  network: SandboxCapabilityStatus;
  processTree: SandboxCapabilityStatus;
  processCount: SandboxCapabilityStatus;
  memory: SandboxCapabilityStatus;
  cpu: SandboxCapabilityStatus;
  disk: SandboxCapabilityStatus;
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
  const report = getSandboxCapabilityReport(policy, platform, helperPath);
  if (!report.shellAllowed) {
    return {
      available: false,
      reason: report.reason,
    };
  }
  return { available: report.available, reason: report.reason };
}

function sandboxMechanismAvailable(
  policy: Policy,
  platform: NodeJS.Platform,
  helperPath?: string,
): { available: boolean; reason: string } {
  const backend = detectSandboxBackend(policy, platform);
  if (backend === null) {
    return { available: false, reason: `no sandbox mechanism for ${platform}` };
  }
  if (backend === 'none') {
    return { available: false, reason: 'the policy disables the sandbox' };
  }
  if (backend === 'windows-appcontainer' || backend === 'windows-job-object') {
    if (platform !== 'win32') {
      return { available: false, reason: 'the Windows AppContainer backend requires Windows' };
    }
    const helper = findWindowsSandboxHelper(helperPath, platform);
    if (helper === null) {
      return { available: false, reason: 'the Windows sandbox helper is not built' };
    }
    return probeWindowsAppContainer(helper, policy.allowNetwork);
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

/** Reports each platform capability separately; `available` does not mean fully isolated. */
export function getSandboxCapabilityReport(
  policy: Policy,
  platform: NodeJS.Platform = process.platform,
  helperPath?: string,
): SandboxCapabilityReport {
  const backend = detectSandboxBackend(policy, platform);
  if (backend === null) {
    return unavailableCapabilityReport(null, `no sandbox mechanism for ${platform}`, false);
  }
  if (backend === 'none') {
    return {
      backend,
      available: false,
      shellAllowed: true,
      reason: 'the policy disables OS-level containment',
      filesystemReadOutside: 'not enforced',
      filesystemWriteOutside: 'not enforced',
      network: 'not enforced',
      processTree: 'not enforced',
      processCount: 'not enforced',
      memory: 'not enforced',
      cpu: 'not enforced',
      disk: 'not enforced',
    };
  }
  const availability = sandboxMechanismAvailable(policy, platform, helperPath);
  if (!availability.available) {
    return unavailableCapabilityReport(backend, availability.reason, false);
  }
  if (backend === 'windows-appcontainer') {
    return {
      backend,
      available: true,
      shellAllowed: true,
      reason:
        'AppContainer grants workspace access, blocks sibling user files, retains Windows system and private profile resources, and applies the requested network capability; a Job Object also limits process count, per-process/job memory, and per-process/per-job CPU time',
      filesystemReadOutside: 'enforced',
      filesystemWriteOutside: 'enforced',
      network: 'enforced',
      processTree: 'enforced',
      processCount: 'enforced',
      memory: 'enforced',
      cpu: 'enforced',
      disk: 'not enforced',
    };
  }
  if (backend === 'linux-bubblewrap') {
    return {
      backend,
      available: true,
      shellAllowed: true,
      reason:
        'Bubblewrap exposes the workspace, approved runtime/toolchain paths, and a minimal system configuration view; other host paths are hidden; the payload runs under RLIMIT_CPU and a per-file RLIMIT_FSIZE ceiling',
      filesystemReadOutside: 'enforced',
      filesystemWriteOutside: 'enforced',
      network: 'enforced',
      processTree: 'enforced',
      processCount: 'not enforced',
      memory: 'not enforced',
      cpu: 'enforced',
      disk: 'not enforced',
    };
  }
  return {
    backend,
    available: true,
    shellAllowed: true,
    reason:
      'Seatbelt exposes the workspace, approved runtime/toolchain paths and a minimal system configuration view; other host paths are denied; the payload runs under RLIMIT_CPU and a per-file RLIMIT_FSIZE ceiling',
    filesystemReadOutside: 'enforced',
    filesystemWriteOutside: 'enforced',
    network: 'enforced',
    processTree: 'unverified',
    processCount: 'not enforced',
    memory: 'not enforced',
    cpu: 'enforced',
    disk: 'not enforced',
  };
}

function unavailableCapabilityReport(
  backend: SandboxBackend | null,
  reason: string,
  shellAllowed: boolean,
): SandboxCapabilityReport {
  return {
    backend,
    available: false,
    shellAllowed,
    reason,
    filesystemReadOutside: 'unavailable',
    filesystemWriteOutside: 'unavailable',
    network: 'unavailable',
    processTree: 'unavailable',
    processCount: 'unavailable',
    memory: 'unavailable',
    cpu: 'unavailable',
    disk: 'unavailable',
  };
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
            args: [
              '-p',
              buildSeatbeltProfile({
                root: realPathOf(process.cwd()),
                allowNetwork: false,
                extraReadPaths: pathDirectories(),
                extraWritePaths: ['/tmp', '/private/tmp'],
                extraDenyReadPaths: sensitiveHomePaths(process.env.HOME ?? homedir()),
              }),
              '/bin/sh',
              '-c',
              'printf helion-seatbelt-self-test',
            ],
          }
        : {
            command: 'bwrap',
            args: [
              ...buildBubblewrapArgs({ root: process.cwd(), allowNetwork: false }),
              '/bin/true',
            ],
          };
    const r = spawnSync(probe.command, probe.args, {
      timeout: 10_000,
      killSignal: 'SIGKILL',
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const detail = [r.stderr, r.stdout]
      .filter((output): output is string => Boolean(output?.trim()))
      .join('\n')
      .trim()
      .split('\n')
      .slice(0, 3)
      .join(' ');
    const spawnError = r.error?.message;
    const outcome = r.signal ? `signal ${r.signal}` : `exit ${r.status}`;
    const hint =
      backend === 'linux-bubblewrap'
        ? 'On Linux this usually means unprivileged user namespaces are disabled or the runner blocks them.'
        : 'Seatbelt may be unavailable on this host or the generated profile may be rejected.';
    result =
      r.status === 0 &&
      (backend !== 'macos-seatbelt' || r.stdout?.trim() === 'helion-seatbelt-self-test')
        ? { available: true, reason: '' }
        : {
            available: false,
            reason: `${probe.command} could not create a sandbox (${outcome})${spawnError ? `: ${spawnError}` : ''}${detail ? `: ${detail}` : ''}. ${hint}`,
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
  /** HOME passed to the shell process, when the host environment overrides it. */
  homeDir?: string;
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
const windowsAppContainerProbeCache = new Map<string, { available: boolean; reason: string }>();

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
  if (policy.backend === 'windows-job-object' || policy.backend === 'windows-appcontainer') {
    return platform === 'win32' ? 'windows-appcontainer' : policy.backend;
  }
  if (policy.backend !== 'auto') {
    return policy.backend;
  }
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
    case 'windows-job-object':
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
  extraDenyReadPaths?: readonly string[];
}): string {
  const writePaths = [opts.root, ...(opts.extraWritePaths ?? [])];
  const readPaths = [
    '/System/Library',
    '/usr/bin',
    '/usr/sbin',
    '/usr/lib',
    '/usr/libexec',
    '/usr/share',
    '/bin',
    '/sbin',
    '/Library/Apple/System/Library',
    '/System/Volumes/Preboot/Cryptexes/OS',
    '/System/Volumes/Preboot/Cryptexes/App/System',
    '/private/var/db/dyld',
    opts.root,
    ...writePaths,
    ...(opts.extraReadPaths ?? []),
  ];
  const safeConfigFiles = [
    '/etc/group',
    '/etc/hosts',
    '/etc/nsswitch.conf',
    '/etc/passwd',
    '/etc/protocols',
    '/etc/resolv.conf',
    '/etc/services',
    '/etc/ssl/cert.pem',
    '/private/etc/ssl/cert.pem',
    '/private/etc/ssl/openssl.cnf',
  ];
  const executableMapPaths = [
    '/System/Library',
    '/System/Library/Frameworks',
    '/System/Library/PrivateFrameworks',
    '/System/Library/SubFrameworks',
    '/System/Volumes/Preboot/Cryptexes/OS',
    '/System/Volumes/Preboot/Cryptexes/App/System',
    '/Library/Apple/System/Library/Frameworks',
    '/Library/Apple/System/Library/PrivateFrameworks',
    '/Library/Apple/usr/lib',
    '/usr/lib',
  ];
  const net = opts.allowNetwork ? '(allow network*)' : '(deny network*)';
  const lines = [
    '(version 1)',
    '(deny default)',
    '(allow file-read-metadata)',
    '(allow sysctl-read)',
    '(allow mach-lookup)',
    '(allow process-exec)',
    '(allow process-fork)',
    '(allow signal (target same-sandbox))',
    '(allow file-read* file-test-existence (literal "/"))',
    net,
    // Writes are limited to the project, temporary work, and explicitly
    // allowed roots. Host home/config paths are not implicitly readable.
    '(deny file-write*)',
    '(allow file-write* (subpath "/tmp"))',
    '(allow file-write* (subpath "/private/tmp"))',
  ];
  for (const p of readPaths) {
    lines.push(`(allow file-read* (subpath "${escapeSeatbelt(p)}"))`);
  }
  for (const p of safeConfigFiles) {
    lines.push(`(allow file-read* (literal "${escapeSeatbelt(p)}"))`);
  }
  for (const p of executableMapPaths) {
    lines.push(`(allow file-map-executable (subpath "${escapeSeatbelt(p)}"))`);
  }
  for (const p of writePaths) {
    lines.push(`(allow file-write* (subpath "${escapeSeatbelt(p)}"))`);
  }
  for (const p of opts.extraDenyReadPaths ?? []) {
    lines.push(`(deny file-read* (subpath "${escapeSeatbelt(p)}"))`);
  }
  return `${lines.join('\n')}\n`;
}

function escapeSeatbelt(p: string): string {
  return p.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Wrap the payload in a `/bin/sh` that applies POSIX resource limits and
 * then `exec`s the real shell invocation, so the limits are inherited by
 * the command and its children:
 *
 *   - `ulimit -t` (RLIMIT_CPU): the kernel kills the process when its CPU
 *     time ceiling is hit — a hard ceiling, unlike the wall-time timeout
 *     the executor also applies.
 *   - `ulimit -f` (RLIMIT_FSIZE): caps any single output file. Units are
 *     512-byte blocks in the POSIX shell spec, so the block count uses
 *     2048 blocks/MiB; on shells with 1024-byte units the effective cap
 *     is up to 2x the configured value. This is deliberately reported as
 *     a per-file cap, not a disk quota.
 *
 * RLIMIT_AS and RLIMIT_NPROC are intentionally not set: an address-space
 * ceiling low enough to matter breaks mainstream runtimes (Go/Node
 * reserve large virtual ranges), and RLIMIT_NPROC counts every process
 * of the real uid on the host, so it would refuse forks based on
 * unrelated host activity. Memory/process-count therefore remain
 * "not enforced" on POSIX in the capability report.
 *
 * A failed `ulimit` exits 70 instead of running unbounded.
 */
export const RLIMIT_WRAPPER_SCRIPT =
  'ulimit -t "$1" || exit 70; ulimit -f "$2" || exit 70; shift 2; exec "$@"';

export function wrapWithResourceLimits(
  shell: { command: string; args: string[] },
  policy: Policy,
): { command: string; args: string[] } {
  const fileSizeBlocks = String(policy.maxFileSizeMb * 2048);
  return {
    command: '/bin/sh',
    args: [
      '-c',
      RLIMIT_WRAPPER_SCRIPT,
      'helion-rlimit',
      String(policy.maxCpuSeconds),
      fileSizeBlocks,
      shell.command,
      ...shell.args,
    ],
  };
}

function planSeatbelt(
  opts: SandboxOptions,
  shell: { command: string; args: string[] },
): SandboxPlan {
  const root = realPathOf(opts.root);
  const profile = buildSeatbeltProfile({
    root,
    allowNetwork: opts.policy.allowNetwork,
    extraReadPaths: [
      ...resolveAgainst(opts.policy.allowReadPaths, root),
      ...pathDirectories(),
      ...(opts.toolPaths ?? []),
    ],
    extraWritePaths: [...resolveAgainst(opts.policy.allowWritePaths, root), '/tmp', '/private/tmp'],
    extraDenyReadPaths: sensitiveHomePaths(opts.homeDir ?? process.env.HOME ?? homedir()),
  });
  const limited = wrapWithResourceLimits(shell, opts.policy);
  return {
    contained: true,
    backend: 'macos-seatbelt',
    command: 'sandbox-exec',
    args: ['-p', profile, limited.command, ...limited.args, opts.command],
    description: `macOS Seatbelt: reads are limited to the workspace, approved toolchain paths and safe configuration files; writes are scoped to the workspace and temporary storage; network follows policy; payload CPU time is capped at ${opts.policy.maxCpuSeconds}s (RLIMIT_CPU) with a ${opts.policy.maxFileSizeMb}MiB per-file size cap`,
  };
}

/* ------------------------------------------------------------------ Linux */

export function buildBubblewrapArgs(opts: {
  root: string;
  allowNetwork: boolean;
  extraReadPaths?: readonly string[];
  extraWritePaths?: readonly string[];
  hideReadPaths?: readonly string[];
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
  args.push('--disable-userns');
  if (!opts.allowNetwork) args.push('--unshare-net');
  else args.push('--share-net');

  if (process.platform === 'linux') {
    // Keep the dynamic loader, core commands, and shared data needed by
    // standard toolchains. The remaining top-level host paths are masked
    // below, so this is not a bind of the host root into the command view.
    for (const source of ['/usr', '/bin', '/sbin', '/lib', '/lib64']) {
      if (existsSync(source)) args.push('--ro-bind', source, source);
    }
    args.push(
      '--dev',
      '/dev',
      '--proc',
      '/proc',
      '--tmpfs',
      '/tmp',
      '--chmod',
      '1777',
      '/tmp',
      '--tmpfs',
      '/run',
    );

    // Mask every non-runtime top-level path. In particular, the host's home,
    // root, config, service sockets, mounts, temporary files and kernel view
    // are absent unless a narrowly scoped policy path is explicitly mounted.
    const preserved = new Set([
      '/usr',
      '/bin',
      '/sbin',
      '/lib',
      '/lib64',
      '/dev',
      '/proc',
      '/tmp',
      '/run',
    ]);
    for (const entry of readdirSync('/')) {
      const target = path.posix.join('/', entry);
      if (preserved.has(target)) continue;
      let isDirectory = false;
      try {
        isDirectory = lstatSync(target).isDirectory();
      } catch {
        continue;
      }
      if (isDirectory) args.push('--tmpfs', target);
      else args.push('--ro-bind', '/dev/null', target);
    }

    const safeEtcPaths = [
      'alternatives',
      'ca-certificates',
      'gai.conf',
      'group',
      'host.conf',
      'hosts',
      'ld.so.cache',
      'ld.so.conf',
      'ld.so.conf.d',
      'localtime',
      'nsswitch.conf',
      'os-release',
      'passwd',
      'protocols',
      'resolv.conf',
      'services',
      'ssl/certs',
      'ssl/openssl.cnf',
    ];
    for (const relative of safeEtcPaths) {
      const source = path.posix.join('/etc', relative);
      if (!existsSync(source)) continue;
      const destination = path.posix.join('/etc', relative);
      ensureBubblewrapParents(args, path.posix.dirname(destination));
      ensureBubblewrapMountTarget(args, source, destination);
      args.push('--ro-bind', source, destination);
    }

    const root = path.posix.resolve(opts.root);
    const extraReadPaths = resolveAgainst(opts.extraReadPaths, root);
    const toolPaths = pathDirectories();
    for (const rawPath of [...extraReadPaths, ...toolPaths]) {
      const source = path.posix.resolve(rawPath);
      if (
        source === '/' ||
        source === '/run' ||
        source.startsWith('/run/') ||
        ['/usr', '/bin', '/sbin', '/lib', '/lib64'].some(
          (systemPath) => source === systemPath || source.startsWith(`${systemPath}/`),
        ) ||
        !existsSync(source)
      ) {
        continue;
      }
      ensureBubblewrapParents(args, path.posix.dirname(source));
      ensureBubblewrapMountTarget(args, source, source);
      args.push('--ro-bind', source, source);
    }

    ensureBubblewrapParents(args, path.posix.dirname(root));
    ensureBubblewrapMountTarget(args, root, root);
    args.push('--bind', root, root);
    for (const rawPath of opts.extraWritePaths ?? []) {
      const destination = path.posix.isAbsolute(rawPath)
        ? path.posix.resolve(rawPath)
        : path.posix.resolve(root, rawPath);
      if (destination === root || destination.startsWith(`${root}/`)) continue;
      ensureBubblewrapParents(args, path.posix.dirname(destination));
      if (existsSync(destination)) {
        ensureBubblewrapMountTarget(args, destination, destination);
        args.push('--bind', destination, destination);
      }
    }
  } else {
    // Unit tests on non-Linux hosts still exercise argument ordering without
    // pretending their filesystem is a Linux mount namespace.
    args.push('--ro-bind', '/', '/');
    for (const p of opts.extraReadPaths ?? []) args.push('--ro-bind', p, p);
    args.push('--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp');
    args.push('--bind', opts.root, opts.root);
  }

  // Project and policy write paths are mounted after private runtime mounts.
  // On Linux these are already handled via the staged paths above.
  if (process.platform !== 'linux') {
    for (const p of opts.extraWritePaths ?? []) args.push('--bind', p, p);
  }
  for (const p of opts.hideReadPaths ?? []) {
    let isDirectory = false;
    try {
      isDirectory = statSync(p).isDirectory();
    } catch {}
    if (process.platform === 'linux') ensureBubblewrapParents(args, path.posix.dirname(p));
    if (isDirectory) {
      if (process.platform === 'linux') args.push('--dir', p);
      args.push('--tmpfs', p);
    } else {
      args.push('--ro-bind', '/dev/null', p);
    }
  }
  return args;
}

function ensureBubblewrapMountTarget(args: string[], source: string, destination: string): void {
  try {
    if (statSync(source).isDirectory()) args.push('--dir', destination);
    else args.push('--ro-bind', '/dev/null', destination);
  } catch {
    return;
  }
}

function ensureBubblewrapParents(args: string[], directory: string): void {
  const segments = path.posix.resolve(directory).split('/').filter(Boolean);
  let current = '';
  const mountPoints = new Set([
    '/etc',
    '/home',
    '/media',
    '/mnt',
    '/opt',
    '/root',
    '/run',
    '/srv',
    '/sys',
    '/tmp',
    '/var',
  ]);
  for (const segment of segments) {
    current += `/${segment}`;
    if (current !== '/' && !mountPoints.has(current)) args.push('--dir', current);
  }
}

function sensitiveHomePaths(homeDir: string): string[] {
  const home = realPathOf(path.resolve(homeDir));
  const candidates = [
    '.ssh',
    '.gnupg',
    '.aws',
    '.azure',
    '.kube',
    '.docker',
    '.config/gcloud',
    '.config/gh',
    '.config/1Password',
    '.config/BraveSoftware',
    '.config/google-chrome',
    '.config/chromium',
    '.mozilla',
    '.password-store',
    '.local/share/keyrings',
    '.local/share/kwalletd',
    '.local/share/helion',
    '.config/helion',
    'Library/Keychains',
    'Library/Application Support/Google/Chrome',
    'Library/Application Support/Firefox',
    'Library/Application Support/Helion',
    'Library/Safari',
    'Library/Mail',
    'Library/Messages',
    '.netrc',
    '.git-credentials',
    '.npmrc',
    '.pypirc',
    '.zsh_history',
    '.bash_history',
    '.lesshst',
    '.psql_history',
  ].map((relativePath) => path.join(home, relativePath));
  const paths: string[] = [];
  for (const candidate of candidates) {
    if (!paths.includes(candidate)) paths.push(candidate);
    try {
      const realPath = realpathSync(candidate);
      if (!paths.includes(realPath)) paths.push(realPath);
    } catch {}
  }
  return paths;
}

function existingSensitivePaths(homeDir: string): string[] {
  const paths = [
    ...sensitiveHomePaths(homeDir),
    '/run/secrets',
    '/var/run/secrets',
    '/run/docker.sock',
    '/var/run/docker.sock',
    '/run/containerd/containerd.sock',
    '/run/podman/podman.sock',
  ];
  const resolved: string[] = [];
  for (const candidate of paths) {
    try {
      const realPath = realpathSync(candidate);
      const stats = statSync(realPath);
      if ((stats.isDirectory() || stats.isFile()) && !resolved.includes(realPath)) {
        resolved.push(realPath);
      }
    } catch {}
  }
  return resolved;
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
    hideReadPaths: existingSensitivePaths(opts.homeDir ?? process.env.HOME ?? homedir()),
  });
  const limited = wrapWithResourceLimits(shell, opts.policy);
  return {
    contained: true,
    backend: 'linux-bubblewrap',
    command: 'bwrap',
    args: [...args, limited.command, ...limited.args, opts.command],
    description: `Linux Bubblewrap: only the workspace, approved toolchain paths and minimal system configuration are visible; other host paths are masked and network follows policy; payload CPU time is capped at ${opts.policy.maxCpuSeconds}s (RLIMIT_CPU) with a ${opts.policy.maxFileSizeMb}MiB per-file size cap`,
  };
}

/* ---------------------------------------------------------------- Windows */

/**
 * Find the Windows sandbox helper.
 *
 * The helper applies AppContainer filesystem/network restrictions and a Job
 * Object to every Windows shell command, so it ships next to the CLI or can be
 * selected with `HELION_SANDBOX_HELPER`.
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
  if (fromEnv !== undefined && fromEnv.length > 0) {
    return existsSync(fromEnv) ? fromEnv : null;
  }
  if (platform !== 'win32') return null;
  // Next to the running executable (the compiled CLI or the sidecar).
  const exeDir = path.dirname(process.execPath);
  const targetArch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  for (const candidate of [
    path.join(exeDir, WINDOWS_HELPER_NAME),
    path.join(exeDir, `helion-sandbox-${targetArch}-pc-windows-msvc.exe`),
    path.join(exeDir, '..', WINDOWS_HELPER_NAME),
    path.join(exeDir, '..', `helion-sandbox-${targetArch}-pc-windows-msvc.exe`),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  // In the Helion source tree, resolve relative to this installed package,
  // never the opened project's working directory.
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  for (const base of [path.resolve(moduleDir, '../../..'), path.resolve(exeDir, '..', '..')]) {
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
  explicitHelper?: string,
): SandboxPlan {
  const helper = findWindowsSandboxHelper(explicitHelper ?? opts.helperPath, platform);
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
      '--appcontainer',
      opts.policy.allowNetwork ? '--allow-network' : '--no-network',
      '--max-cpu-seconds',
      String(opts.policy.maxCpuSeconds),
      '--max-processes',
      String(opts.policy.maxProcesses),
      '--max-process-memory-mb',
      String(opts.policy.maxProcessMemoryMb),
      '--max-job-memory-mb',
      String(opts.policy.maxJobMemoryMb),
      '--',
      shell.command,
      ...shell.args,
      opts.command,
    ],
    description: `Windows AppContainer: reads and writes are scoped to the project workspace, network follows policy capabilities, and a Job Object contains the process tree with a ${opts.policy.maxProcesses}-process limit, ${opts.policy.maxProcessMemoryMb}MiB per-process / ${opts.policy.maxJobMemoryMb}MiB per-job memory limits, and a ${opts.policy.maxCpuSeconds}s CPU-time limit.`,
  };
}

export function buildWindowsAppContainerPlan(
  opts: SandboxOptions,
  shell: { command: string; args: string[] },
  helper: string,
): SandboxPlan {
  return planWindows(opts, shell, opts.platform ?? process.platform, helper);
}

function probeWindowsAppContainer(
  helper: string,
  allowNetwork: boolean,
): { available: boolean; reason: string } {
  let key: string;
  try {
    const metadata = statSync(helper);
    key = `${path.resolve(helper)}:${metadata.size}:${metadata.mtimeMs}:${allowNetwork}`;
  } catch (error) {
    return {
      available: false,
      reason: `the Windows sandbox helper cannot be inspected: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const cached = windowsAppContainerProbeCache.get(key);
  if (cached) return cached;

  const result = spawnSync(
    helper,
    ['--probe-appcontainer', ...(allowNetwork ? ['--allow-network'] : [])],
    { timeout: 5_000, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const detail = [result.stderr, result.stdout]
    .filter((output): output is string => Boolean(output?.trim()))
    .join('\n')
    .trim()
    .split('\n')
    .slice(0, 2)
    .join(' ');
  const outcome = result.signal ? `signal ${result.signal}` : `exit ${result.status}`;
  const probe =
    result.status === 0 && result.error === undefined
      ? { available: true, reason: '' }
      : {
          available: false,
          reason: `the Windows AppContainer profile probe failed (${outcome})${result.error ? `: ${result.error.message}` : ''}${detail ? `: ${detail}` : ''}`,
        };
  windowsAppContainerProbeCache.set(key, probe);
  return probe;
}
