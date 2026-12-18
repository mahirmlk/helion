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

  it('remembers an approved action for the session without broadening it', async () => {
    const action = { kind: 'shell' as const, command: 'npm test', cwd: '/' };
    const engine = new StaticPermissionEngine({ ask: ['Bash'] });

    engine.remember(action, 'allow', 'session');

    expect(await engine.check(action)).toBe('allow');
    expect(await engine.check({ ...action, command: 'npm publish' })).toBe('ask');
  });

  it('keeps explicit denies above remembered session approvals', async () => {
    const action = { kind: 'shell' as const, command: 'npm test', cwd: '/' };
    const engine = new StaticPermissionEngine({ deny: ['Bash'] });

    engine.remember(action, 'allow', 'session');

    expect(await engine.check(action)).toBe('deny');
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

  it('uses a configured default for unmatched actions', async () => {
    const e = new StaticPermissionEngine({}, 'deny');
    expect(await e.check({ kind: 'shell', command: 'npm test', cwd: '/' })).toBe('deny');
    expect(await e.check({ kind: 'file_read', path: 'src/a.ts' })).toBe('deny');
  });

  it('changes the policy version when the configured default changes', () => {
    const allowByDefault = new StaticPermissionEngine({}, 'allow');
    const denyByDefault = new StaticPermissionEngine({}, 'deny');
    expect(allowByDefault.policyVersion()).not.toBe(denyByDefault.policyVersion());
  });

  it('keeps explicit rules and sensitive-file prompts above the configured default', async () => {
    const e = new StaticPermissionEngine({ allow: ['Read'] }, 'allow');
    expect(await e.check({ kind: 'shell', command: 'sudo reboot', cwd: '/' })).toBe('allow');
    expect(await e.check({ kind: 'file_read', path: '.env', sensitive: true })).toBe('ask');
    const denied = new StaticPermissionEngine({ deny: ['Bash'] }, 'allow');
    expect(await denied.check({ kind: 'shell', command: 'ls', cwd: '/' })).toBe('deny');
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

describe('StaticPermissionEngine — tool origin (IMP-015)', () => {
  it('denies a whole MCP server with a server-wide rule', async () => {
    const e = new StaticPermissionEngine({ deny: ['mcp_github_*'] });
    const action = {
      kind: 'other' as const,
      tool: 'mcp_github_create_issue',
      origin: 'mcp' as const,
      source: 'github',
    };
    expect(await e.check(action)).toBe('deny');
  });

  it('a server-wide rule does not reach another server', async () => {
    const e = new StaticPermissionEngine({ deny: ['mcp_github_*'] });
    const action = {
      kind: 'other' as const,
      tool: 'mcp_linear_create_issue',
      origin: 'mcp' as const,
      source: 'linear',
    };
    expect(await e.check(action)).toBe('ask');
  });

  it('allows a specific MCP tool when the rule names it', async () => {
    const e = new StaticPermissionEngine({ allow: ['mcp_github_list_issues'] });
    const action = {
      kind: 'other' as const,
      tool: 'mcp_github_list_issues',
      origin: 'mcp' as const,
      source: 'github',
    };
    expect(await e.check(action)).toBe('allow');
  });
});
