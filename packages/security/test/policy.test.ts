import { describe, expect, it } from 'vitest';
import {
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
      backend = "none"
      # another comment
    `);
    expect(p.backend).toBe('none');
  });
});

describe('policyFromEnv', () => {
  it('reads HELION_SANDBOX', () => {
    const p = policyFromEnv({ HELION_SANDBOX: 'macos-seatbelt', HELION_ALLOW_NETWORK: '1' });
    expect(p.backend).toBe('macos-seatbelt');
    expect(p.allowNetwork).toBe(true);
  });
  it('overrides with HELION_ALLOW_BIN', () => {
    const p = policyFromEnv({ HELION_ALLOW_BIN: 'node,bun,tsx' });
    expect(p.allowBinaries).toEqual(['node', 'bun', 'tsx']);
  });
});
