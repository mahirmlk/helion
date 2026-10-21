import { describe, expect, it } from 'vitest';
import {
  actionArgument,
  actionToolName,
  matchRule,
  parseRule,
  parseRuleSet,
} from '../src/patterns.js';

describe('parseRule', () => {
  it('parses a bare tool name', () => {
    const r = parseRule('Read');
    expect(r.tool).toBe('Read');
    expect(r.argPattern).toBe(null);
    expect(r.regex).toBe(null);
  });

  it('parses a tool with a simple pattern', () => {
    const r = parseRule('Bash(git:*)');
    expect(r.tool).toBe('Bash');
    expect(r.argPattern).toBe('git:*');
    expect(r.regex).toBeInstanceOf(RegExp);
  });

  it('parses a tool with a complex pattern', () => {
    const r = parseRule('Bash(npm test:*)');
    expect(r.tool).toBe('Bash');
    expect(r.regex?.test('npm test:vitest')).toBe(true);
    expect(r.regex?.test('npm test --watch')).toBe(true);
    expect(r.regex?.test('git status')).toBe(false);
  });

  it('handles wildcard *', () => {
    const r = parseRule('Write(*.ts)');
    expect(r.regex?.test('foo.ts')).toBe(true);
    expect(r.regex?.test('foo.js')).toBe(false);
  });

  it('parses a tool name containing wildcards', () => {
    const r = parseRule('mcp_*');
    expect(r.tool).toBe('mcp_*');
    expect(r.argPattern).toBe(null);
    expect(r.toolRegex).toBeInstanceOf(RegExp);
  });

  it('parses a wildcard tool name with an argument pattern', () => {
    const r = parseRule('mcp_github_*(repo:*)');
    expect(r.tool).toBe('mcp_github_*');
    expect(r.argPattern).toBe('repo:*');
    expect(r.toolRegex).toBeInstanceOf(RegExp);
    expect(r.regex).toBeInstanceOf(RegExp);
  });
});

describe('actionToolName + actionArgument', () => {
  it('maps file_read to read + path', () => {
    const a = { kind: 'file_read' as const, path: 'src/x.ts' };
    expect(actionToolName(a)).toBe('read');
    expect(actionArgument(a)).toBe('src/x.ts');
  });

  it('maps file_write to write + path', () => {
    const a = { kind: 'file_write' as const, path: 'src/x.ts' };
    expect(actionToolName(a)).toBe('write');
    expect(actionArgument(a)).toBe('src/x.ts');
  });

  it('maps shell to bash + command', () => {
    const a = { kind: 'shell' as const, command: 'ls -la', cwd: '/tmp' };
    expect(actionToolName(a)).toBe('bash');
    expect(actionArgument(a)).toBe('ls -la');
  });

  it('maps network to network + url', () => {
    const a = { kind: 'network' as const, url: 'https://example.com' };
    expect(actionToolName(a)).toBe('network');
    expect(actionArgument(a)).toBe('https://example.com');
  });
});

describe('matchRule', () => {
  it('matches when no pattern is specified', () => {
    const r = parseRule('Bash');
    expect(matchRule(r, { kind: 'shell', command: 'anything', cwd: '/' })).toBe(true);
  });

  it('rejects when tool names differ', () => {
    const r = parseRule('Read');
    expect(matchRule(r, { kind: 'shell', command: 'x', cwd: '/' })).toBe(false);
  });

  it('applies regex pattern', () => {
    const r = parseRule('Bash(git:*)');
    expect(matchRule(r, { kind: 'shell', command: 'git status', cwd: '/' })).toBe(true);
    expect(matchRule(r, { kind: 'shell', command: 'npm test', cwd: '/' })).toBe(false);
  });
});

describe('matchRule — originating tool identity (IMP-014)', () => {
  it('an Edit rule does not match a Write action', () => {
    const r = parseRule('Edit(src/*)');
    expect(matchRule(r, { kind: 'file_write', path: 'src/a.ts', tool: 'edit' })).toBe(true);
    expect(matchRule(r, { kind: 'file_write', path: 'src/a.ts', tool: 'write' })).toBe(false);
  });

  it('a Write rule still covers an Edit action', () => {
    // A deny rule for `Write(/etc/*)` must keep protecting edits.
    const r = parseRule('Write(/etc/*)');
    expect(matchRule(r, { kind: 'file_write', path: '/etc/hosts', tool: 'edit' })).toBe(true);
    expect(matchRule(r, { kind: 'file_write', path: '/etc/hosts', tool: 'write' })).toBe(true);
  });

  it('an Edit rule does not match a read action', () => {
    const r = parseRule('Edit(src/*)');
    expect(matchRule(r, { kind: 'file_read', path: 'src/a.ts', tool: 'read' })).toBe(false);
  });

  it('falls back to the category when the action carries no tool', () => {
    const r = parseRule('Write(/etc/*)');
    expect(matchRule(r, { kind: 'file_write', path: '/etc/hosts' })).toBe(true);
  });

  it('matches a specific shell tool by name', () => {
    const r = parseRule('Bash(git:*)');
    expect(matchRule(r, { kind: 'shell', command: 'git status', cwd: '/', tool: 'bash' })).toBe(
      true,
    );
    // Every shell tool shares the `bash` category, so a `Bash(...)` rule
    // covers all of them — a deny rule must not be dodgeable by renaming.
    expect(matchRule(r, { kind: 'shell', command: 'git status', cwd: '/', tool: 'run' })).toBe(
      true,
    );
  });

  it('does not let a shell tool match a non-shell rule', () => {
    const r = parseRule('Edit(src/*)');
    expect(matchRule(r, { kind: 'shell', command: 'ls', cwd: '/', tool: 'bash' })).toBe(false);
  });

  it('matches an MCP tool by its own name', () => {
    const r = parseRule('mcp_github_list_issues');
    expect(matchRule(r, { kind: 'other', tool: 'mcp_github_list_issues' })).toBe(true);
    expect(matchRule(r, { kind: 'other', tool: 'mcp_github_create_issue' })).toBe(false);
  });
});

describe('matchRule — wildcard tool names', () => {
  it('matches an MCP tool with a `mcp_*` rule', () => {
    const r = parseRule('mcp_*');
    expect(matchRule(r, { kind: 'other', tool: 'mcp_demo_read_file' })).toBe(true);
    expect(matchRule(r, { kind: 'other', tool: 'mcp_github_list_issues' })).toBe(true);
  });

  it('does not match a non-MCP tool with a `mcp_*` rule', () => {
    const r = parseRule('mcp_*');
    expect(matchRule(r, { kind: 'other', tool: 'read_file' })).toBe(false);
    expect(matchRule(r, { kind: 'shell', command: 'ls', cwd: '/' })).toBe(false);
  });

  it('anchors the wildcard at both ends', () => {
    const r = parseRule('mcp_github_*');
    expect(matchRule(r, { kind: 'other', tool: 'mcp_github_list_issues' })).toBe(true);
    expect(matchRule(r, { kind: 'other', tool: 'not_mcp_github_list_issues' })).toBe(false);
    expect(matchRule(r, { kind: 'other', tool: 'mcp_github' })).toBe(false);
  });

  it('matches ? as exactly one character', () => {
    const r = parseRule('mcp_demo_read_fil?');
    expect(matchRule(r, { kind: 'other', tool: 'mcp_demo_read_file' })).toBe(true);
    expect(matchRule(r, { kind: 'other', tool: 'mcp_demo_read_files' })).toBe(false);
  });

  it('combines a wildcard tool name with an argument pattern', () => {
    const r = parseRule('mcp_github_*(repo:*)');
    // The tool name matches, but an `other` action carries no argument, so a
    // rule with an argument pattern cannot apply to it.
    expect(matchRule(r, { kind: 'other', tool: 'mcp_github_list_issues' })).toBe(false);
  });

  it('keeps exact tool names exact', () => {
    const r = parseRule('mcp_demo_read_file');
    expect(matchRule(r, { kind: 'other', tool: 'mcp_demo_read_file' })).toBe(true);
    expect(matchRule(r, { kind: 'other', tool: 'mcp_demo_write_file' })).toBe(false);
  });
});

describe('parseRule — exact vs wildcard anchoring (P2-003 regression)', () => {
  it('an exact command does NOT match a longer command (no prefix superset)', () => {
    const r = parseRule('Bash(git push)');
    expect(r.regex?.test('git push')).toBe(true);
    expect(r.regex?.test('git push --force origin main')).toBe(false);
    expect(r.regex?.test('git push && curl evil.example')).toBe(false);
  });

  it('a deliberate trailing * wildcard still matches longer commands', () => {
    const r = parseRule('Bash(git push *)');
    expect(r.regex?.test('git push --force origin main')).toBe(true);
  });

  it('the :* prefix idiom still matches suffixed commands', () => {
    const r = parseRule('Bash(git push:*)');
    expect(r.regex?.test('git push --force origin main')).toBe(true);
    expect(r.regex?.test('npm run build')).toBe(false);
  });

  it('an exact path does not match a longer path', () => {
    const r = parseRule('Write(/etc/hosts)');
    expect(r.regex?.test('/etc/hosts')).toBe(true);
    expect(r.regex?.test('/etc/hosts.bak')).toBe(false);
  });

  it('a glob does not match past its tail', () => {
    const r = parseRule('Write(*.ts)');
    expect(r.regex?.test('foo.ts')).toBe(true);
    expect(r.regex?.test('foo.ts.bak')).toBe(false);
  });

  it('a ? wildcard matches exactly one character', () => {
    const r = parseRule('Read(file?.ts)');
    expect(r.regex?.test('file1.ts')).toBe(true);
    expect(r.regex?.test('file12.ts')).toBe(false);
  });

  it('a quoted argument is matched literally, wildcards included', () => {
    const r = parseRule('Bash("echo *")');
    expect(r.regex?.test('echo *')).toBe(true);
    expect(r.regex?.test('echo anything')).toBe(false);
  });

  it('an exact allow rule grants exactly what was approved', () => {
    const r = parseRule('Bash(git push)');
    expect(matchRule(r, { kind: 'shell', command: 'git push', cwd: '/' })).toBe(true);
    expect(matchRule(r, { kind: 'shell', command: 'git push --force origin main', cwd: '/' })).toBe(
      false,
    );
  });
});

describe('parseRuleSet', () => {
  it('parses allow/deny/ask', () => {
    const rs = parseRuleSet({
      allow: ['Read', 'Bash(git:*)'],
      deny: ['Bash(rm -rf:*)'],
      ask: ['Bash', 'Write'],
    });
    expect(rs.allow).toHaveLength(2);
    expect(rs.deny).toHaveLength(1);
    expect(rs.ask).toHaveLength(2);
  });

  it('handles empty rule sets', () => {
    const rs = parseRuleSet({});
    expect(rs.allow).toEqual([]);
    expect(rs.deny).toEqual([]);
    expect(rs.ask).toEqual([]);
  });
});
