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
