import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  PermissionLocalStore,
  PersistentPermissionEngine,
  StaticPermissionEngine,
} from '@helion/permissions';
import { describe, expect, it } from 'vitest';
import { autonomyRulesConfig } from '../src/lib/autonomy.js';
import { SessionPermissionEngineCache, engineForAutonomy } from '../src/lib/permissions.js';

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

describe('SessionPermissionEngineCache', () => {
  it('keeps approvals across turns in one session and clears them for a new session', async () => {
    const cache = new SessionPermissionEngineCache();
    const action = { kind: 'shell' as const, command: 'git status', cwd: '.' };
    const create = () => new StaticPermissionEngine({ ask: ['Bash'] });
    const firstTurn = cache.get('session-1', 'off', create);

    firstTurn.remember(action, 'allow', 'session');

    const nextTurn = cache.get('session-1', 'off', create);
    const newSession = cache.get('session-2', 'off', create);
    expect(nextTurn).toBe(firstTurn);
    expect(await nextTurn.check(action)).toBe('allow');
    expect(await newSession.check(action)).toBe('ask');
  });

  it('keeps permission engines separate when autonomy changes', () => {
    const cache = new SessionPermissionEngineCache();
    const off = cache.get('session-1', 'off', () => new StaticPermissionEngine({}));
    const low = cache.get('session-1', 'low', () => new StaticPermissionEngine({}));

    expect(low).not.toBe(off);
  });
});

describe('engineForAutonomy project approvals', () => {
  it('uses persistent exact-action approvals when a project store is supplied', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-cli-permissions-'));
    const store = PermissionLocalStore.forProject(
      path.join(root, 'project'),
      path.join(root, 'config'),
    );
    await fsp.mkdir(path.join(root, 'project'));
    const engine = engineForAutonomy('off', {}, false, undefined, store);
    const action = { kind: 'network' as const, tool: 'web_read', url: 'https://example.com' };

    expect(engine).toBeInstanceOf(PersistentPermissionEngine);
    expect(await engine.check(action)).toBe('ask');
    engine.remember?.(action, 'allow', 'always');
    expect(await engine.check(action)).toBe('allow');

    await fsp.rm(root, { recursive: true, force: true });
  });
});
