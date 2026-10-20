import { describe, expect, it } from 'vitest';
import { StaticPermissionEngine } from '../src/index.js';

describe('StaticPermissionEngine — precedence', () => {
  it('deny wins over allow', async () => {
    const e = new StaticPermissionEngine({
      allow: ['Bash(rm -rf /tmp/*)'],
      deny: ['Bash(rm -rf:*)'],
    });
    expect(await e.check({ kind: 'shell', command: 'rm -rf /tmp/x', cwd: '/' })).toBe('deny');
  });

  it('allow wins over ask', async () => {
    const e = new StaticPermissionEngine({
      ask: ['Bash'],
      allow: ['Bash(git:*)'],
    });
    expect(await e.check({ kind: 'shell', command: 'git status', cwd: '/' })).toBe('allow');
  });

  it('falls back to ask when no rule matches', async () => {
    const e = new StaticPermissionEngine({ allow: ['Read'] });
    expect(await e.check({ kind: 'shell', command: 'npm test', cwd: '/' })).toBe('ask');
  });
});

describe('StaticPermissionEngine — default policies', () => {
  it('defaults read to allow', async () => {
    const e = new StaticPermissionEngine({});
    expect(await e.check({ kind: 'file_read', path: 'src/x.ts' })).toBe('allow');
  });

  it('defaults write to ask', async () => {
    const e = new StaticPermissionEngine({});
    expect(await e.check({ kind: 'file_write', path: 'src/x.ts' })).toBe('ask');
  });

  it('defaults shell to ask', async () => {
    const e = new StaticPermissionEngine({});
    expect(await e.check({ kind: 'shell', command: 'ls', cwd: '/' })).toBe('ask');
  });

  it('defaults network to ask', async () => {
    const e = new StaticPermissionEngine({});
    expect(await e.check({ kind: 'network', url: 'https://example.com' })).toBe('ask');
  });
});

describe('StaticPermissionEngine — specific tool rules', () => {
  it('denies a specific dangerous command', async () => {
    const e = new StaticPermissionEngine({ deny: ['Bash(sudo:*)'] });
    expect(await e.check({ kind: 'shell', command: 'sudo reboot', cwd: '/' })).toBe('deny');
    expect(await e.check({ kind: 'shell', command: 'ls', cwd: '/' })).toBe('ask');
  });

  it('matches nested path patterns', async () => {
    const e = new StaticPermissionEngine({ deny: ['Write(/etc/*)'] });
    expect(await e.check({ kind: 'file_write', path: '/etc/passwd' })).toBe('deny');
    expect(await e.check({ kind: 'file_write', path: '/home/user/.bashrc' })).toBe('ask');
  });
});

describe('StaticPermissionEngine — sensitive files (IMP-018)', () => {
  const secret = { kind: 'file_read' as const, path: '.env', tool: 'read', sensitive: true };
  const ordinary = { kind: 'file_read' as const, path: 'src/a.ts', tool: 'read' };

  it('does not allow a sensitive file through a blanket Read rule', async () => {
    const e = new StaticPermissionEngine({ allow: ['Read'] });
    expect(await e.check(ordinary)).toBe('allow');
    expect(await e.check(secret)).toBe('ask');
  });

  it('allows a sensitive file when a rule names it', async () => {
    const e = new StaticPermissionEngine({ allow: ['Read(.env)'] });
    expect(await e.check(secret)).toBe('allow');
  });

  it('still denies a sensitive file that a deny rule names', async () => {
    const e = new StaticPermissionEngine({ allow: ['Read(.env)'], deny: ['Read(.env)'] });
    expect(await e.check(secret)).toBe('deny');
  });

  it('asks for a sensitive file with no rules at all', async () => {
    const e = new StaticPermissionEngine({});
    expect(await e.check(secret)).toBe('ask');
  });
});
