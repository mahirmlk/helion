import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type SandboxBackend =
  | 'macos-seatbelt'
  | 'linux-bubblewrap'
  | 'windows-appcontainer'
  | 'none';

export type PolicyDecision = 'allow' | 'deny' | 'ask';

export type PolicyRule = {
  pattern: string;
  decision: PolicyDecision;
  comment?: string;
};

export type Policy = {
  backend: SandboxBackend;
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
};

const TOML_LINE = /^\s*(?<key>[a-zA-Z0-9_.\-[\]"]+)\s*=\s*(?<value>[^#\n]*?)\s*(?:#.*)?$/;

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
    backend: 'none',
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
  };
}

export function policyFromEnv(env: NodeJS.ProcessEnv = process.env): Policy {
  const policy = defaultPolicy();
  if (env.HELION_SANDBOX === 'macos-seatbelt') policy.backend = 'macos-seatbelt';
  else if (env.HELION_SANDBOX === 'linux-bubblewrap') policy.backend = 'linux-bubblewrap';
  else if (env.HELION_SANDBOX === 'windows-appcontainer') policy.backend = 'windows-appcontainer';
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
  if (env.HELION_POLICY_FILE) {
    return loadPolicySync(env.HELION_POLICY_FILE, policy);
  }
  return policy;
}

export function parsePolicyToml(raw: string): Policy {
  const policy = defaultPolicy();
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const m = TOML_LINE.exec(line);
    if (!m || !m.groups) continue;
    const key = m.groups.key ?? '';
    const value = m.groups.value ?? '';
    applyTomlKey(policy, key, value);
  }
  return policy;
}

function applyTomlKey(policy: Policy, key: string, value: string): void {
  switch (key) {
    case 'backend':
      policy.backend = stripQuotes(value) as SandboxBackend;
      return;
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
    case 'default':
      policy.default = stripQuotes(value) as PolicyDecision;
      return;
    default:
      return;
  }
}

export function loadPolicy(filePath: string): Promise<Policy> {
  return import('node:fs/promises').then(async (fsp) => {
    const raw = await fsp.readFile(filePath, 'utf8');
    return parsePolicyToml(raw);
  });
}

function loadPolicySync(filePath: string, fallback: Policy): Policy {
  try {
    // createRequire (not a bare require) so this stays loadable under ESM/Bun.
    const fs = nodeRequire('node:fs') as typeof import('node:fs');
    const raw = fs.readFileSync(filePath, 'utf8');
    return parsePolicyToml(raw);
  } catch (err) {
    console.warn(
      `[helion] failed to load policy file ${filePath}: ${(err as Error)?.message ?? String(err)}; using built-in defaults`,
    );
    return fallback;
  }
}

export function matchesPattern(pattern: string, target: string): boolean {
  if (pattern === target) return true;
  if (pattern === '.') {
    // UNC paths (\\server\share) and any drive-qualified path — absolute
    // (C:\...) or drive-relative (C:...) — are never in-project.
    if (target.startsWith('/') || target.startsWith('\\')) return false;
    if (/^[A-Za-z]:/.test(target)) return false;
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
