import { StaticPermissionEngine } from '@helion/permissions';
import { describe, expect, it } from 'vitest';
import { autonomyRulesConfig } from '../src/lib/autonomy.js';

describe('autonomyRulesConfig', () => {
  it('off allows reads, asks everything else', async () => {
    const e = new StaticPermissionEngine(autonomyRulesConfig('off'));
    expect(await e.check({ kind: 'file_read', path: 'x.ts' })).toBe('allow');
    expect(await e.check({ kind: 'file_write', path: 'x.ts' })).toBe('ask');
    expect(await e.check({ kind: 'shell', command: 'ls', cwd: '.' })).toBe('ask');
    expect(await e.check({ kind: 'network', url: 'https://x' })).toBe('ask');
  });

  it('low allows file edits, still asks shell', async () => {
    const e = new StaticPermissionEngine(autonomyRulesConfig('low'));
    expect(await e.check({ kind: 'file_write', path: 'x.ts' })).toBe('allow');
    expect(await e.check({ kind: 'shell', command: 'ls', cwd: '.' })).toBe('ask');
  });

  it('medium allows shell, still asks network', async () => {
    const e = new StaticPermissionEngine(autonomyRulesConfig('medium'));
    expect(await e.check({ kind: 'shell', command: 'ls', cwd: '.' })).toBe('allow');
    expect(await e.check({ kind: 'network', url: 'https://x' })).toBe('ask');
  });

  it('high allows the known tools including network and subagents', async () => {
    const e = new StaticPermissionEngine(autonomyRulesConfig('high'));
    expect(await e.check({ kind: 'shell', command: 'rm -rf /', cwd: '.' })).toBe('allow');
    expect(await e.check({ kind: 'network', url: 'https://x' })).toBe('allow');
    expect(await e.check({ kind: 'subagent', tool: 'x', task: 'y' })).toBe('allow');
  });
});
