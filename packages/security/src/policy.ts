import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type SandboxBackend =
  | 'auto'
  | 'macos-seatbelt'
  | 'linux-bubblewrap'
  | 'windows-job-object'
  | 'windows-appcontainer'
  | 'none';

export type PolicyDecision = 'allow' | 'deny' | 'ask';

/**
 * Raised when a policy file cannot be read or parsed.
 *
 * A policy that cannot be loaded is never replaced by a permissive default:
 * the caller must fail closed, because silently falling back to the built-in
 * policy discards the operator's deny rules.
 */
export class PolicyLoadError extends Error {
  constructor(
    public readonly filePath: string,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(`failed to load policy file ${filePath}: ${message}`, options);
    this.name = 'PolicyLoadError';
  }
}

export type PolicyRule = {
  pattern: string;
  decision: PolicyDecision;
  comment?: string;
};

export type Policy = {
  backend: SandboxBackend;
  allowUnisolatedWindowsShell: boolean;
  allowNetwork: boolean;
  allowProjectWrites: boolean;
  allowOutsideReads: boolean;
  allowBinaries: string[];
  denyBinaries: string[];
  denyPaths: string[];
  allowReadPaths: string[];
  allowWritePaths: string[];
  default: PolicyDecision;
  rules: PolicyRule[];
  /**
   * Resource ceilings for sandboxed commands. `maxCpuSeconds` aligns with
   * the shell executor's 600s wall-time hard cap. Memory/process ceilings
   * are enforced by the Windows Job Object; on POSIX only the CPU and
   * per-file-size ceilings are applied (see the shell sandbox planner for
   * why RLIMIT_AS/RLIMIT_NPROC are not used there), and `maxFileSizeMb`
   * is a per-file cap, not a total disk quota.
   */
  maxCpuSeconds: number;
  maxProcesses: number;
  maxProcessMemoryMb: number;
  maxJobMemoryMb: number;
  maxFileSizeMb: number;
};

/** Inclusive bounds for the resource-ceiling policy fields. */
export const RESOURCE_LIMIT_BOUNDS = {
  maxCpuSeconds: { min: 1, max: 600 },
  maxProcesses: { min: 1, max: 1024 },
  maxProcessMemoryMb: { min: 16, max: 65_536 },
  maxJobMemoryMb: { min: 16, max: 131_072 },
  maxFileSizeMb: { min: 1, max: 65_536 },
} as const;

export type ResourceLimitField = keyof typeof RESOURCE_LIMIT_BOUNDS;

/**
 * Parse one resource-ceiling value. Anything that is not a plain decimal
 * integer inside the field's bounds is a hard policy error: silently
 * clamping or ignoring a typo would leave the operator believing a
 * ceiling is in force when it is not.
 */
export function parseResourceLimit(
  field: ResourceLimitField,
  rawValue: string,
  source: string,
): number {
  const bounds = RESOURCE_LIMIT_BOUNDS[field];
  const trimmed = rawValue.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new PolicyLoadError(source, `${field} must be a positive integer, got "${rawValue}"`);
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < bounds.min || value > bounds.max) {
    throw new PolicyLoadError(
      source,
      `${field} must be between ${bounds.min} and ${bounds.max}, got ${value}`,
    );
  }
  return value;
}

const TOML_LINE = /^\s*(?<key>[a-zA-Z0-9_.\-[\]"]+)\s*=\s*(?<value>[^#\n]*?)\s*(?:#.*)?$/;

/** The backends a policy may select. Anything else is rejected. */
const SANDBOX_BACKENDS: readonly SandboxBackend[] = [
  'auto',
  'macos-seatbelt',
  'linux-bubblewrap',
  'windows-job-object',
  'windows-appcontainer',
  'none',
];

const POLICY_DECISIONS: readonly PolicyDecision[] = ['allow', 'deny', 'ask'];

function isSandboxBackend(value: string): value is SandboxBackend {
  return (SANDBOX_BACKENDS as readonly string[]).includes(value);
}

function stripQuotes(v: string): string {
  const trimmed = v.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function asStringArray(value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    return trimmed.length === 0 ? [] : [trimmed];
  }
  const inner = trimmed.slice(1, -1);
  if (inner.trim().length === 0) return [];
  return inner
    .split(',')
    .map((s) => stripQuotes(s))
    .filter((s) => s.length > 0);
}

function asBoolean(value: string): boolean {
  return /^(true|1|yes)$/i.test(value.trim());
}

function tomlValueToStringArray(value: string): string[] {
  if (value.startsWith('[') && value.endsWith(']')) {
    return asStringArray(value);
  }
  return value.trim().length === 0 ? [] : [stripQuotes(value)];
}

export function defaultPolicy(): Policy {
  return {
    // `auto` picks the platform's mechanism. `none` is an explicit opt-out
    // and is *not* the same thing: the runtime never silently degrades to
    // "no containment" when a mechanism is unavailable.
    backend: 'auto',
    allowUnisolatedWindowsShell: false,
    allowNetwork: false,
    allowProjectWrites: true,
    allowOutsideReads: false,
    allowBinaries: ['node', 'python', 'python3', 'git', 'cargo', 'npm', 'npx', 'bun', 'bash', 'sh'],
    denyBinaries: ['sudo', 'doas', 'su', 'mount', 'umount', 'fdisk', 'dd'],
    denyPaths: [
      '/etc',
      '/var',
      '/usr',
      '/System',
      '/Library',
      '/private',
      '/boot',
      'C:\\Windows',
      'C:\\Program Files',
      'C:\\ProgramData',
    ],
    allowReadPaths: [],
    allowWritePaths: ['.'],
    default: 'ask',
    rules: [],
    maxCpuSeconds: 600,
    maxProcesses: 64,
    maxProcessMemoryMb: 2048,
    maxJobMemoryMb: 4096,
    maxFileSizeMb: 1024,
  };
}

/**
 * Build the policy described by the environment.
 *
 * `HELION_POLICY_FILE` is layered *on top of* the environment overrides, not
 * instead of them: a policy file that does not mention `backend` must not
 * silently reset `HELION_SANDBOX`.
 *
 * Throws `PolicyLoadError` when the policy file cannot be read or parsed.
 * Callers must fail closed — a policy that cannot be loaded is never
 * replaced by a permissive default.
 */
export function policyFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Policy {
  const policy = defaultPolicy();
  const productBuild = process.env.HELION_PRODUCT_BUILD === '1';
  if (productBuild && env.HELION_SANDBOX === 'none') {
    throw new PolicyLoadError(
      '<environment>',
      'HELION_SANDBOX=none is unavailable in product builds; refusing uncontained shell execution',
    );
  }
  if (env.HELION_SANDBOX !== undefined && !isSandboxBackend(env.HELION_SANDBOX)) {
    throw new PolicyLoadError('<environment>', `unknown sandbox backend "${env.HELION_SANDBOX}"`);
  }
  policy.allowUnisolatedWindowsShell = !productBuild && env.HELION_UNSAFE_WINDOWS_SHELL === '1';
  if (env.HELION_SANDBOX !== undefined) policy.backend = env.HELION_SANDBOX;
  if (env.HELION_ALLOW_NETWORK === '1') policy.allowNetwork = true;
  if (env.HELION_ALLOW_BIN) {
    policy.allowBinaries = env.HELION_ALLOW_BIN.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (env.HELION_DENY_BIN) {
    policy.denyBinaries = env.HELION_DENY_BIN.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const envLimits: Array<[ResourceLimitField, string | undefined]> = [
    ['maxCpuSeconds', env.HELION_MAX_CPU_SECONDS],
    ['maxProcesses', env.HELION_MAX_PROCESSES],
    ['maxProcessMemoryMb', env.HELION_MAX_PROCESS_MEMORY_MB],
    ['maxJobMemoryMb', env.HELION_MAX_JOB_MEMORY_MB],
    ['maxFileSizeMb', env.HELION_MAX_FILE_SIZE_MB],
  ];
  for (const [field, raw] of envLimits) {
    if (raw !== undefined) {
      policy[field] = parseResourceLimit(field, raw, '<environment>');
    }
  }
  if (env.HELION_POLICY_FILE) {
    return loadPolicySync(env.HELION_POLICY_FILE, policy);
  }
  return policy;
}

/**
 * Parse a policy file.
 *
 * A line that is not a `key = value` assignment, an unknown key, or a value
 * outside the allowed vocabulary is an error: silently ignoring it would
 * leave the operator believing a rule is in force when it is not.
 */
export function parsePolicyToml(raw: string, base: Policy = defaultPolicy()): Policy {
  const policy: Policy = {
    ...base,
    allowBinaries: [...base.allowBinaries],
    denyBinaries: [...base.denyBinaries],
    denyPaths: [...base.denyPaths],
    allowReadPaths: [...base.allowReadPaths],
    allowWritePaths: [...base.allowWritePaths],
    rules: [...base.rules],
  };
  const lines = raw.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const m = TOML_LINE.exec(line);
    if (!m || !m.groups) {
      throw new PolicyLoadError('<inline>', `malformed line ${index + 1}: ${trimmed}`);
    }
    const key = m.groups.key ?? '';
    const value = m.groups.value ?? '';
    applyTomlKey(policy, key, value);
  }
  return policy;
}

function applyTomlKey(policy: Policy, key: string, value: string): void {
  switch (key) {
    case 'backend': {
      const valueBackend = stripQuotes(value);
      if (!isSandboxBackend(valueBackend)) {
        throw new PolicyLoadError(
          '<inline>',
          `unknown backend "${valueBackend}" (expected one of ${SANDBOX_BACKENDS.join(', ')})`,
        );
      }
      if (valueBackend === 'none') {
        // A policy file may be inside the directory the agent can write to.
        // If the file could turn the sandbox off, an agent that can write it
        // could turn the sandbox off. Disabling containment is therefore an
        // environment-level decision, made by the operator.
        throw new PolicyLoadError(
          '<inline>',
          'a policy file cannot set backend = "none" — use the HELION_SANDBOX environment variable to disable OS-level containment',
        );
      }
      policy.backend = valueBackend;
      return;
    }
    case 'allowNetwork':
    case 'allow_network':
      policy.allowNetwork = asBoolean(value);
      return;
    case 'allowProjectWrites':
    case 'allow_project_writes':
      policy.allowProjectWrites = asBoolean(value);
      return;
    case 'allowOutsideReads':
    case 'allow_outside_reads':
      policy.allowOutsideReads = asBoolean(value);
      return;
    case 'allowBinaries':
    case 'allow_binaries':
      policy.allowBinaries = tomlValueToStringArray(value);
      return;
    case 'denyBinaries':
    case 'deny_binaries':
      policy.denyBinaries = tomlValueToStringArray(value);
      return;
    case 'denyPaths':
    case 'deny_paths':
      policy.denyPaths = tomlValueToStringArray(value);
      return;
    case 'allowReadPaths':
    case 'allow_read_paths':
      policy.allowReadPaths = tomlValueToStringArray(value);
      return;
    case 'allowWritePaths':
    case 'allow_write_paths':
      policy.allowWritePaths = tomlValueToStringArray(value);
      return;
    case 'default': {
      const decision = stripQuotes(value) as PolicyDecision;
      if (!POLICY_DECISIONS.includes(decision)) {
        throw new PolicyLoadError(
          '<inline>',
          `unknown default decision "${decision}" (expected one of ${POLICY_DECISIONS.join(', ')})`,
        );
      }
      policy.default = decision;
      return;
    }
    case 'maxCpuSeconds':
    case 'max_cpu_seconds':
      policy.maxCpuSeconds = parseResourceLimit('maxCpuSeconds', stripQuotes(value), '<inline>');
      return;
    case 'maxProcesses':
    case 'max_processes':
      policy.maxProcesses = parseResourceLimit('maxProcesses', stripQuotes(value), '<inline>');
      return;
    case 'maxProcessMemoryMb':
    case 'max_process_memory_mb':
      policy.maxProcessMemoryMb = parseResourceLimit(
        'maxProcessMemoryMb',
        stripQuotes(value),
        '<inline>',
      );
      return;
    case 'maxJobMemoryMb':
    case 'max_job_memory_mb':
      policy.maxJobMemoryMb = parseResourceLimit(
        'maxJobMemoryMb',
        stripQuotes(value),
        '<inline>',
      );
      return;
    case 'maxFileSizeMb':
    case 'max_file_size_mb':
      policy.maxFileSizeMb = parseResourceLimit(
        'maxFileSizeMb',
        stripQuotes(value),
        '<inline>',
      );
      return;
    default:
      throw new PolicyLoadError('<inline>', `unknown policy key "${key}"`);
  }
}

/**
 * Read and parse a policy file.
 *
 * Throws `PolicyLoadError` when the file cannot be read or parsed. There is
 * deliberately no fallback to a default policy: a policy the operator
 * wrote must not degrade into "no restrictions" because of a typo.
 */
export async function loadPolicy(
  filePath: string,
  base: Policy = defaultPolicy(),
): Promise<Policy> {
  const fsp = await import('node:fs/promises');
  let raw: string;
  try {
    raw = await fsp.readFile(filePath, 'utf8');
  } catch (err) {
    throw new PolicyLoadError(filePath, err instanceof Error ? err.message : String(err), {
      cause: err,
    });
  }
  try {
    return parsePolicyToml(raw, base);
  } catch (err) {
    if (err instanceof PolicyLoadError) {
      throw new PolicyLoadError(filePath, err.message, { cause: err });
    }
    throw new PolicyLoadError(filePath, err instanceof Error ? err.message : String(err), {
      cause: err,
    });
  }
}

function loadPolicySync(filePath: string, base: Policy): Policy {
  let raw: string;
  try {
    // createRequire (not a bare require) so this stays loadable under ESM/Bun.
    const fs = nodeRequire('node:fs') as typeof import('node:fs');
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    throw new PolicyLoadError(filePath, err instanceof Error ? err.message : String(err), {
      cause: err,
    });
  }
  try {
    return parsePolicyToml(raw, base);
  } catch (err) {
    if (err instanceof PolicyLoadError) {
      throw new PolicyLoadError(filePath, err.message, { cause: err });
    }
    throw new PolicyLoadError(filePath, err instanceof Error ? err.message : String(err), {
      cause: err,
    });
  }
}

export function matchesPattern(pattern: string, target: string): boolean {
  if (pattern === target) return true;
  if (pattern === '.') {
    // UNC paths (\\server\share) and any drive-qualified path — absolute
    // (C:\...) or drive-relative (C:...) — are never in-project.
    if (target.startsWith('/') || target.startsWith('\\')) return false;
    if (/^[A-Za-z]:/.test(target)) return false;
    // A relative path that climbs out of the project is not in-project
    // either: `../secret` is outside, whatever the pattern says. A path
    // that climbs and comes back (`src/../src/a.ts`) still is.
    let depth = 0;
    for (const segment of target.replace(/\\/g, '/').split('/')) {
      if (segment === '' || segment === '.') continue;
      if (segment === '..') {
        depth -= 1;
        if (depth < 0) return false;
        continue;
      }
      depth += 1;
    }
    return true;
  }
  if (pattern.endsWith('/*')) {
    return target.startsWith(pattern.slice(0, -1));
  }
  if (pattern.includes('*')) {
    const re = new RegExp(
      `^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`,
    );
    return re.test(target);
  }
  // Bare entries (no wildcards) match the path itself and anything beneath
  // it: '/etc' covers '/etc/passwd' (but not '/etc2').
  if (target.startsWith(`${pattern}/`) || target.startsWith(`${pattern}\\`)) return true;
  if (/^[A-Za-z]:[\\/]/.test(pattern) || pattern.includes('\\')) {
    // Windows paths are case-insensitive and accept both separators.
    const norm = (s: string): string => s.replace(/\//g, '\\').toLowerCase();
    const p = norm(pattern);
    const t = norm(target);
    if (t === p || t.startsWith(`${p}\\`)) return true;
  }
  return false;
}

export function evaluateBinary(policy: Policy, bin: string): PolicyDecision {
  if (policy.denyBinaries.includes(bin)) return 'deny';
  if (policy.allowBinaries.includes(bin)) return 'allow';
  if (policy.rules.some((r) => r.pattern === `Bash(${bin})` && r.decision === 'deny')) {
    return 'deny';
  }
  return policy.default;
}

export function evaluatePath(policy: Policy, path: string, kind: 'read' | 'write'): PolicyDecision {
  for (const denied of policy.denyPaths) {
    if (matchesPattern(denied, path)) return 'deny';
  }
  if (kind === 'read') {
    for (const allowed of policy.allowReadPaths) {
      if (matchesPattern(allowed, path)) return 'allow';
    }
    if (!policy.allowOutsideReads) return 'deny';
  } else {
    for (const allowed of policy.allowWritePaths) {
      if (matchesPattern(allowed, path)) return 'allow';
    }
    if (!policy.allowProjectWrites) return 'deny';
  }
  return policy.default;
}

export function evaluateNetwork(policy: Policy): PolicyDecision {
  return policy.allowNetwork ? 'allow' : 'deny';
}
