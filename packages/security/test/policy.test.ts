import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PolicyLoadError,
  defaultPolicy,
  evaluateBinary,
  evaluateNetwork,
  evaluatePath,
  matchesPattern,
  parsePolicyToml,
  policyFromEnv,
} from '../src/policy.js';

describe('defaultPolicy', () => {
  it('denies network by default', () => {
    const p = defaultPolicy();
    expect(p.allowNetwork).toBe(false);
    expect(evaluateNetwork(p)).toBe('deny');
  });

  it('allows writes inside the project by default', () => {
    const p = defaultPolicy();
    expect(evaluatePath(p, 'src/foo.ts', 'write')).toBe('allow');
  });

  it('denies reads outside the project by default', () => {
    const p = defaultPolicy();
    expect(evaluatePath(p, '/etc/passwd', 'read')).toBe('deny');
  });

  it('denies a denied binary', () => {
    const p = defaultPolicy();
    expect(evaluateBinary(p, 'sudo')).toBe('deny');
  });

  it('allows a whitelisted binary', () => {
    const p = defaultPolicy();
    expect(evaluateBinary(p, 'node')).toBe('allow');
  });

  it('asks for an unknown binary', () => {
    const p = defaultPolicy();
    expect(evaluateBinary(p, 'mystery-tool')).toBe('ask');
  });
});

describe('matchesPattern', () => {
  it('matches exact paths', () => {
    expect(matchesPattern('/etc', '/etc')).toBe(true);
    expect(matchesPattern('/etc', '/var')).toBe(false);
  });
  it('matches wildcard subpaths', () => {
    expect(matchesPattern('/etc/*', '/etc/passwd')).toBe(true);
    expect(matchesPattern('/etc/*', '/var/log')).toBe(false);
  });
  it('matches glob wildcards', () => {
    expect(matchesPattern('/usr/bin/*', '/usr/bin/node')).toBe(true);
    expect(matchesPattern('/usr/bin/*.sh', '/usr/bin/node')).toBe(false);
  });
  it('treats bare entries as prefix matches (deny covers children)', () => {
    expect(matchesPattern('/etc', '/etc/passwd')).toBe(true);
    expect(matchesPattern('/etc', '/etc/ssh/sshd_config')).toBe(true);
    expect(matchesPattern('/etc', '/etc2')).toBe(false);
    expect(matchesPattern('/etc', '/etc2/passwd')).toBe(false);
  });
  it('rejects UNC paths as in-project', () => {
    expect(matchesPattern('.', '\\\\server\\share')).toBe(false);
    expect(matchesPattern('.', '\\\\server\\share\\file.txt')).toBe(false);
  });
  it('rejects drive-relative Windows paths as in-project', () => {
    expect(matchesPattern('.', 'C:foo')).toBe(false);
    expect(matchesPattern('.', 'C:\\Windows\\x')).toBe(false);
    expect(matchesPattern('.', 'src/foo.ts')).toBe(true);
  });
  it('rejects a relative path that climbs out of the project', () => {
    // `../secret` is outside the project, whatever the pattern says.
    expect(matchesPattern('.', '../secret')).toBe(false);
    expect(matchesPattern('.', 'a/../../secret')).toBe(false);
    expect(matchesPattern('.', '..\\secret')).toBe(false);
    expect(matchesPattern('.', 'src/../src/foo.ts')).toBe(true);
  });
});

describe('windows deny paths', () => {
  it('denies reads under Windows system locations', () => {
    const p = defaultPolicy();
    expect(p.denyPaths).toContain('C:\\Windows');
    expect(p.denyPaths).toContain('C:\\Program Files');
    expect(p.denyPaths).toContain('C:\\ProgramData');
    expect(evaluatePath(p, 'C:\\Windows\\System32\\cmd.exe', 'read')).toBe('deny');
    expect(evaluatePath(p, 'C:\\Program Files\\app\\x.exe', 'read')).toBe('deny');
    expect(evaluatePath(p, 'C:\\ProgramData\\pkg\\x', 'write')).toBe('deny');
    // Case-insensitive + forward-slash variants are covered too.
    expect(evaluatePath(p, 'c:\\windows\\system32\\cmd.exe', 'read')).toBe('deny');
    expect(evaluatePath(p, 'C:/Windows/System32/cmd.exe', 'read')).toBe('deny');
  });
  it('denies /etc/passwd via prefix matching (deny wins over default)', () => {
    const p = defaultPolicy();
    expect(evaluatePath(p, '/etc/passwd', 'read')).toBe('deny');
    expect(evaluatePath(p, '/etc/ssh/sshd_config', 'write')).toBe('deny');
  });
});

describe('parsePolicyToml', () => {
  it('parses scalars and arrays', () => {
    const p = parsePolicyToml(`
      backend = "linux-bubblewrap"
      allowNetwork = true
      allowProjectWrites = true
      allowBinaries = ["node", "git"]
      denyBinaries = ["sudo", "dd"]
      denyPaths = ["/etc", "/var"]
      allowWritePaths = [".", "build/"]
    `);
    expect(p.backend).toBe('linux-bubblewrap');
    expect(p.allowNetwork).toBe(true);
    expect(p.allowBinaries).toEqual(['node', 'git']);
    expect(p.denyBinaries).toEqual(['sudo', 'dd']);
    expect(p.denyPaths).toEqual(['/etc', '/var']);
  });
  it('ignores comments and blank lines', () => {
    const p = parsePolicyToml(`
      # a comment
      backend = "auto"
      # another comment
    `);
    expect(p.backend).toBe('auto');
  });

  it('refuses a policy file that disables the sandbox', () => {
    // A policy file may live inside the directory the agent can write to.
    // If it could turn the sandbox off, so could the agent.
    expect(() =>
      parsePolicyToml(`
        backend = "none"
      `),
    ).toThrow(/HELION_SANDBOX/);
  });
});

describe('policyFromEnv', () => {
  it('reads HELION_SANDBOX', () => {
    const p = policyFromEnv({ HELION_SANDBOX: 'macos-seatbelt', HELION_ALLOW_NETWORK: '1' });
    expect(p.backend).toBe('macos-seatbelt');
    expect(p.allowNetwork).toBe(true);
  });
  it('requires an explicit operator environment opt-in for Windows shell execution', () => {
    expect(policyFromEnv({}).allowUnisolatedWindowsShell).toBe(false);
    expect(policyFromEnv({ HELION_UNSAFE_WINDOWS_SHELL: '1' }).allowUnisolatedWindowsShell).toBe(
      true,
    );
    expect(policyFromEnv({ HELION_UNSAFE_WINDOWS_SHELL: 'true' }).allowUnisolatedWindowsShell).toBe(
      false,
    );
    expect(() => parsePolicyToml('allowUnisolatedWindowsShell = true')).toThrow(
      /unknown policy key/,
    );
  });
  it('rejects uncontained shell opt-ins in compiled product builds', () => {
    const previous = process.env.HELION_PRODUCT_BUILD;
    process.env.HELION_PRODUCT_BUILD = '1';
    try {
      expect(policyFromEnv({ HELION_UNSAFE_WINDOWS_SHELL: '1' }).allowUnisolatedWindowsShell).toBe(
        false,
      );
      expect(() => policyFromEnv({ HELION_SANDBOX: 'none' })).toThrow(
        /unavailable in product builds/,
      );
    } finally {
      if (previous === undefined) process.env.HELION_PRODUCT_BUILD = undefined;
      else process.env.HELION_PRODUCT_BUILD = previous;
    }
  });
  it('accepts the Windows AppContainer backend and preserves the Job Object alias', () => {
    expect(policyFromEnv({ HELION_SANDBOX: 'windows-appcontainer' }).backend).toBe(
      'windows-appcontainer',
    );
    expect(policyFromEnv({ HELION_SANDBOX: 'windows-job-object' }).backend).toBe(
      'windows-job-object',
    );
    expect(parsePolicyToml('backend = "windows-appcontainer"').backend).toBe(
      'windows-appcontainer',
    );
  });
  it('overrides with HELION_ALLOW_BIN', () => {
    const p = policyFromEnv({ HELION_ALLOW_BIN: 'node,bun,tsx' });
    expect(p.allowBinaries).toEqual(['node', 'bun', 'tsx']);
  });
});

describe('policy loading fails closed (IMP-008)', () => {
  it('throws when the policy file does not exist', () => {
    expect(() =>
      policyFromEnv({ HELION_POLICY_FILE: path.join(tmpdir(), 'helion-no-such-policy.toml') }),
    ).toThrow(PolicyLoadError);
  });

  it('throws when the policy file is malformed', async () => {
    const file = path.join(tmpdir(), `helion-bad-policy-${process.pid}.toml`);
    await fsp.writeFile(file, 'this is not a policy line\n', 'utf8');
    try {
      expect(() => policyFromEnv({ HELION_POLICY_FILE: file })).toThrow(PolicyLoadError);
    } finally {
      await fsp.rm(file, { force: true });
    }
  });

  it('throws on an unknown policy key', async () => {
    const file = path.join(tmpdir(), `helion-unknown-key-${process.pid}.toml`);
    await fsp.writeFile(file, 'allowEveryThing = true\n', 'utf8');
    try {
      expect(() => policyFromEnv({ HELION_POLICY_FILE: file })).toThrow(/unknown policy key/);
    } finally {
      await fsp.rm(file, { force: true });
    }
  });

  it('throws on an unknown backend', async () => {
    const file = path.join(tmpdir(), `helion-unknown-backend-${process.pid}.toml`);
    await fsp.writeFile(file, 'backend = "not-a-backend"\n', 'utf8');
    try {
      expect(() => policyFromEnv({ HELION_POLICY_FILE: file })).toThrow(/unknown backend/);
    } finally {
      await fsp.rm(file, { force: true });
    }
  });

  it('keeps the environment overrides that the policy file does not mention', async () => {
    const file = path.join(tmpdir(), `helion-partial-policy-${process.pid}.toml`);
    await fsp.writeFile(file, 'allowNetwork = true\n', 'utf8');
    try {
      const p = policyFromEnv({
        HELION_POLICY_FILE: file,
        HELION_SANDBOX: 'macos-seatbelt',
        HELION_ALLOW_BIN: 'node,bun',
      });
      // The file sets allowNetwork...
      expect(p.allowNetwork).toBe(true);
      // ...and the environment overrides it does not mention survive.
      expect(p.backend).toBe('macos-seatbelt');
      expect(p.allowBinaries).toEqual(['node', 'bun']);
    } finally {
      await fsp.rm(file, { force: true });
    }
  });

  it('a loaded policy overrides the environment for the keys it sets', async () => {
    const file = path.join(tmpdir(), `helion-override-policy-${process.pid}.toml`);
    await fsp.writeFile(file, 'backend = "linux-bubblewrap"\n', 'utf8');
    try {
      const p = policyFromEnv({
        HELION_POLICY_FILE: file,
        HELION_SANDBOX: 'macos-seatbelt',
      });
      expect(p.backend).toBe('linux-bubblewrap');
    } finally {
      await fsp.rm(file, { force: true });
    }
  });
});

describe('resource limit policy fields', () => {
  it('defaults to the documented ceilings', () => {
    const p = defaultPolicy();
    expect(p.maxCpuSeconds).toBe(600);
    expect(p.maxProcesses).toBe(64);
    expect(p.maxProcessMemoryMb).toBe(2048);
    expect(p.maxJobMemoryMb).toBe(4096);
    expect(p.maxFileSizeMb).toBe(1024);
  });

  it('parses TOML ceilings in camelCase and snake_case', () => {
    const p = parsePolicyToml(
      [
        'maxCpuSeconds = 120',
        'max_processes = 16',
        'maxProcessMemoryMb = 512',
        'max_job_memory_mb = 1024',
        'maxFileSizeMb = 64',
      ].join('\n'),
    );
    expect(p.maxCpuSeconds).toBe(120);
    expect(p.maxProcesses).toBe(16);
    expect(p.maxProcessMemoryMb).toBe(512);
    expect(p.maxJobMemoryMb).toBe(1024);
    expect(p.maxFileSizeMb).toBe(64);
  });

  it('parses environment ceilings', () => {
    const p = policyFromEnv({
      HELION_MAX_CPU_SECONDS: '45',
      HELION_MAX_PROCESSES: '9',
      HELION_MAX_PROCESS_MEMORY_MB: '256',
      HELION_MAX_JOB_MEMORY_MB: '768',
      HELION_MAX_FILE_SIZE_MB: '32',
    });
    expect(p.maxCpuSeconds).toBe(45);
    expect(p.maxProcesses).toBe(9);
    expect(p.maxProcessMemoryMb).toBe(256);
    expect(p.maxJobMemoryMb).toBe(768);
    expect(p.maxFileSizeMb).toBe(32);
  });

  it.each([
    'maxCpuSeconds = 0',
    'maxCpuSeconds = 601',
    'maxCpuSeconds = abc',
    'maxCpuSeconds = 1.5',
    'maxProcesses = 0',
    'maxProcesses = 1025',
    'maxProcessMemoryMb = 8',
    'maxJobMemoryMb = 999999999',
    'maxFileSizeMb = -4',
  ])('rejects invalid TOML ceiling %s', (line) => {
    expect(() => parsePolicyToml(line)).toThrow(PolicyLoadError);
  });

  it('rejects invalid environment ceilings instead of ignoring them', () => {
    expect(() => policyFromEnv({ HELION_MAX_CPU_SECONDS: 'soon' })).toThrow(PolicyLoadError);
    expect(() => policyFromEnv({ HELION_MAX_PROCESSES: '0' })).toThrow(PolicyLoadError);
    expect(() => policyFromEnv({ HELION_MAX_FILE_SIZE_MB: '1.5' })).toThrow(PolicyLoadError);
  });
});
