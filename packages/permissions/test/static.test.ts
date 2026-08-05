import { describe, expect, it } from 'vitest';
import { StaticPermissionEngine } from '../src/index.js';

describe('StaticPermissionEngine — precedence', () => {
  it('deny wins over allow', () => {
    const e = new StaticPermissionEngine({
      allow: ['Bash(rm -rf /tmp/*)'],
      deny: ['Bash(rm -rf:*)'],
    });
    expect(e.check({ kind: 'shell', command: 'rm -rf /tmp/x', cwd: '/' })).toBe('deny');
  });

  it('allow wins over ask', () => {
    const e = new StaticPermissionEngine({
      ask: ['Bash'],
      allow: ['Bash(git:*)'],
    });
    expect(e.check({ kind: 'shell', command: 'git status', cwd: '/' })).toBe('allow');
  });

  it('falls back to ask when no rule matches', () => {
    const e = new StaticPermissionEngine({ allow: ['Read'] });
    expect(e.check({ kind: 'shell', command: 'npm test', cwd: '/' })).toBe('ask');
  });
});

describe('StaticPermissionEngine — default policies', () => {
  it('defaults read to allow', () => {
    const e = new StaticPermissionEngine({});
    expect(e.check({ kind: 'file_read', path: 'src/x.ts' })).toBe('allow');
  });

  it('defaults write to ask', () => {
    const e = new StaticPermissionEngine({});
    expect(e.check({ kind: 'file_write', path: 'src/x.ts' })).toBe('ask');
  });

  it('defaults shell to ask', () => {
    const e = new StaticPermissionEngine({});
    expect(e.check({ kind: 'shell', command: 'ls', cwd: '/' })).toBe('ask');
  });

  it('defaults network to ask', () => {
    const e = new StaticPermissionEngine({});
    expect(e.check({ kind: 'network', url: 'https://example.com' })).toBe('ask');
  });
});

describe('StaticPermissionEngine — specific tool rules', () => {
  it('denies a specific dangerous command', () => {
    const e = new StaticPermissionEngine({ deny: ['Bash(sudo:*)'] });
    expect(e.check({ kind: 'shell', command: 'sudo reboot', cwd: '/' })).toBe('deny');
    expect(e.check({ kind: 'shell', command: 'ls', cwd: '/' })).toBe('ask');
  });

  it('matches nested path patterns', () => {
    const e = new StaticPermissionEngine({ deny: ['Write(/etc/*)'] });
    expect(e.check({ kind: 'file_write', path: '/etc/passwd' })).toBe('deny');
    expect(e.check({ kind: 'file_write', path: '/home/user/.bashrc' })).toBe('ask');
  });
});
