import { AutoApprovePermissionEngine, type ToolContext } from '@helion/agent-core';
import { describe, expect, it } from 'vitest';
import {
  EchoTool,
  NoArgsTool,
  ToolNotFoundError,
  ToolRegistry,
  ToolValidationError,
} from '../src/index.js';

const ctx: ToolContext = {
  cwd: process.cwd(),
  env: process.env as Record<string, string>,
  abortSignal: new AbortController().signal,
  permissions: new AutoApprovePermissionEngine(),
};

describe('ToolRegistry — register/list', () => {
  it('starts empty', () => {
    const r = new ToolRegistry();
    expect(r.list()).toEqual([]);
    expect(r.names()).toEqual([]);
  });

  it('registers a single tool', () => {
    const r = new ToolRegistry();
    r.register(EchoTool);
    expect(r.has('echo')).toBe(true);
    expect(r.names()).toEqual(['echo']);
  });

  it('refuses to register two tools with the same name', () => {
    const r = new ToolRegistry();
    r.register(EchoTool);
    expect(() => r.register(EchoTool)).toThrow(/already registered/);
  });

  it('supports bulk registration and unregister', () => {
    const r = new ToolRegistry();
    r.registerAll([EchoTool, NoArgsTool]);
    expect(r.names().sort()).toEqual(['echo', 'no_args']);
    expect(r.unregister('echo')).toBe(true);
    expect(r.has('echo')).toBe(false);
  });
});

describe('ToolRegistry — tags', () => {
  it('filters by tag', () => {
    const r = new ToolRegistry();
    r.register({ ...EchoTool, tags: ['read-only'] });
    r.register({ ...NoArgsTool, tags: ['utility'] });
    expect(r.byTag('read-only').map((t) => t.name)).toEqual(['echo']);
    expect(r.byTag('utility').map((t) => t.name)).toEqual(['no_args']);
    expect(r.byTag('missing')).toEqual([]);
  });
});

describe('ToolRegistry — execute', () => {
  it('runs a valid tool call', async () => {
    const r = new ToolRegistry();
    r.register(EchoTool);
    const out = await r.execute('echo', { message: 'hi' }, ctx);
    expect(out).toEqual({ type: 'text', content: 'echo: hi' });
  });

  it('runs a tool with no required args', async () => {
    const r = new ToolRegistry();
    r.register(NoArgsTool);
    const out = await r.execute('no_args', {}, ctx);
    expect(out).toEqual({ type: 'text', content: 'constant result' });
  });

  it('rejects an unknown tool', async () => {
    const r = new ToolRegistry();
    await expect(r.execute('nope', {}, ctx)).rejects.toBeInstanceOf(ToolNotFoundError);
  });

  it('rejects invalid args (missing required field)', async () => {
    const r = new ToolRegistry();
    r.register(EchoTool);
    await expect(r.execute('echo', {}, ctx)).rejects.toBeInstanceOf(ToolValidationError);
  });

  it('rejects invalid args (wrong type)', async () => {
    const r = new ToolRegistry();
    r.register(EchoTool);
    await expect(r.execute('echo', { message: 123 }, ctx)).rejects.toBeInstanceOf(
      ToolValidationError,
    );
  });

  it('includes the tool name in the validation error', async () => {
    const r = new ToolRegistry();
    r.register(EchoTool);
    try {
      await r.execute('echo', {}, ctx);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ToolValidationError);
      expect((err as ToolValidationError).toolName).toBe('echo');
      expect((err as ToolValidationError).message).toContain('echo');
    }
  });
});
