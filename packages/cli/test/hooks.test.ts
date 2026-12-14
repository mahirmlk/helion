import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Tool, ToolContext } from '@helion/agent-core';
import { HookRunner } from '@helion/hooks';
import { sandboxAvailable } from '@helion/shell';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Hook commands run in the OS sandbox. Where the mechanism cannot be
// probed on this host, hooks are refused (fail-closed veto) — success
// paths are then covered only on hosts where the sandbox works.
const sandboxOk = sandboxAvailable({ backend: 'auto' } as never).available;
import { loadExtensionContext } from '../src/lib/extensions.js';
import { withHooks } from '../src/lib/hooks.js';

let tmp: string;
let savedEnv: NodeJS.ProcessEnv;

beforeEach(async () => {
  savedEnv = { ...process.env };
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-hooks-'));
});

afterEach(async () => {
  process.env = savedEnv;
  await fsp.rm(tmp, { recursive: true, force: true });
});

function ctx(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    cwd: tmp,
    env: {},
    abortSignal: new AbortController().signal,
    permissions: { check: () => 'allow' },
    ...overrides,
  } as ToolContext;
}

function spyTool(name: string): { tool: Tool; calls: unknown[] } {
  const calls: unknown[] = [];
  const tool: Tool = {
    name,
    description: name,
    parameters: { type: 'object' },
    execute: async (args) => {
      calls.push(args);
      return { type: 'text', content: `${name} executed` };
    },
  };
  return { tool, calls };
}

describe('withHooks', () => {
  it('vetoes a tool call when pre-tool-call exits non-zero, without executing it', async () => {
    const { tool, calls } = spyTool('echo');
    const runner = new HookRunner({ 'pre-tool-call': 'exit 3' });
    const [wrapped] = withHooks([tool], runner, tmp);
    const out = await wrapped!.execute({ message: 'hi' }, ctx());
    expect(calls).toEqual([]);
    expect(out.type).toBe('error');
    if (out.type === 'error') {
      expect(out.code).toBe('E_HOOK_VETOED');
      expect(out.message).toContain('pre-tool-call vetoed echo');
    }
  });

  it.skipIf(!sandboxOk)(
    'lets the call through when the hook succeeds and passes data via env to the hook',
    async () => {
      const marker = path.join(tmp, 'hook-saw.txt');
      const { tool, calls } = spyTool('echo');
      const script =
        process.platform === 'win32'
          ? `echo %HELION_TOOL%> "${marker}"`
          : `printf %s "$HELION_TOOL" > "${marker}"`;
      const runner = new HookRunner({ 'pre-tool-call': script });
      const [wrapped] = withHooks([tool], runner, tmp);
      const out = await wrapped!.execute({ message: 'hi' }, ctx());
      expect(calls).toEqual([{ message: 'hi' }]);
      expect(out.type).toBe('text');
      await expect(fsp.readFile(marker, 'utf8')).resolves.toContain('echo');
    },
  );

  it.skipIf(!sandboxOk)('appends a nonfatal warning when post-tool-call fails', async () => {
    const { tool, calls } = spyTool('echo');
    const runner = new HookRunner({ 'post-tool-call': 'exit 5' });
    const [wrapped] = withHooks([tool], runner, tmp);
    const out = await wrapped!.execute({ message: 'hi' }, ctx());
    expect(calls).toHaveLength(1);
    expect(out.type).toBe('text');
    if (out.type === 'text') {
      expect(out.content).toContain('echo executed');
      expect(out.content).toContain('[hook post-tool-call failed (5)]');
    }
  });

  it('vetoes edits at pre-edit independently of pre-tool-call', async () => {
    const { tool, calls } = spyTool('write');
    const runner = new HookRunner({ 'pre-edit': 'exit 2' });
    const [wrapped] = withHooks([tool], runner, tmp);
    const out = await wrapped!.execute({ path: 'a.txt' }, ctx());
    expect(calls).toEqual([]);
    expect(out.type).toBe('error');
    if (out.type === 'error') expect(out.message).toContain('pre-edit vetoed write');
  });

  it('does not wrap tools at all when no hooks are configured', async () => {
    const { tool } = spyTool('echo');
    const wrapped = withHooks([tool], new HookRunner({}), tmp);
    expect(wrapped[0]).toBe(tool);
  });
});

describe('loadExtensionContext', () => {
  it('merges user, plugin, and (gated) project hooks in precedence order', async () => {
    const configDir = path.join(tmp, 'config');
    const cwd = path.join(tmp, 'project');
    await fsp.mkdir(configDir, { recursive: true });
    await fsp.writeFile(
      path.join(configDir, 'hooks.json'),
      JSON.stringify({ 'pre-tool-call': 'user-hook', 'post-edit': 'user-post-edit' }),
    );
    const pluginRoot = path.join(configDir, 'plugins', 'demo');
    await fsp.mkdir(path.join(pluginRoot, 'skills'), { recursive: true });
    await fsp.writeFile(
      path.join(pluginRoot, 'plugin.json'),
      JSON.stringify({
        name: 'demo',
        version: '1.0.0',
        hooks: { 'pre-tool-call': 'plugin-hook' },
        skills: ['s1'],
        commands: ['c1'],
      }),
    );
    await fsp.writeFile(
      path.join(pluginRoot, 'skills', 's1.md'),
      '---\ndescription: demo skill\n---\nDo the thing',
    );
    await fsp.writeFile(path.join(pluginRoot, 'c1.md'), '---\ndescription: demo cmd\n---\nRun it');
    await fsp.mkdir(path.join(cwd, '.helion'), { recursive: true });
    await fsp.writeFile(
      path.join(cwd, '.helion', 'hooks.json'),
      JSON.stringify({ 'pre-tool-call': 'project-hook' }),
    );

    const gated = await loadExtensionContext({ cwd, configDir });
    expect(gated.plugins.map((p) => p.manifest.name)).toEqual(['demo']);
    expect(gated.hookConfig['pre-tool-call']).toBe('plugin-hook');
    expect(gated.hookConfig['post-edit']).toBe('user-post-edit');
    expect(gated.pluginSkillDirs).toContain(path.join(pluginRoot, 'skills'));
    expect(gated.pluginCommandFiles).toContain(path.join(pluginRoot, 'c1.md'));

    process.env.HELION_ALLOW_PROJECT_HOOKS = '1';
    const allowed = await loadExtensionContext({ cwd, configDir });
    expect(allowed.hookConfig['pre-tool-call']).toBe('project-hook');
  });

  it('rejects malformed hook config loudly', async () => {
    const configDir = path.join(tmp, 'config');
    await fsp.mkdir(configDir, { recursive: true });
    await fsp.writeFile(path.join(configDir, 'hooks.json'), '{ nope');
    await expect(loadExtensionContext({ cwd: tmp, configDir })).rejects.toThrow(/hook config/);
  });

  it('rejects unknown hook names loudly', async () => {
    const configDir = path.join(tmp, 'config');
    await fsp.mkdir(configDir, { recursive: true });
    await fsp.writeFile(
      path.join(configDir, 'hooks.json'),
      JSON.stringify({ 'on-startup': 'echo hi' }),
    );
    await expect(loadExtensionContext({ cwd: tmp, configDir })).rejects.toThrow(/unknown hook/);
  });
});
