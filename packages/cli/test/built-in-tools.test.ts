import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type PermissionAction,
  type Tool,
  type ToolContext,
  type ToolResult,
  permissionActionDigest,
  permissionArgumentsDigest,
  stringifyToolResult,
} from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  builtInFileStore,
  listBuiltInToolSpecs,
  listBuiltInTools,
} from '../src/lib/built-in-tools.js';

let tmp: string;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-builtin-'));
});

afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const env = process.env as Record<string, string>;

function findTool(tools: Tool[], name: string): Tool {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`expected tool: ${name}`);
  return t;
}

function makeCtx(): ToolContext {
  return {
    cwd: tmp,
    env,
    abortSignal: new AbortController().signal,
    permissions: { check: () => 'allow' },
  };
}

function smokeAction(tool: Tool, args: unknown, ctx: ToolContext): PermissionAction {
  const record = typeof args === 'object' && args !== null ? args : {};
  const pathValue = 'path' in record && typeof record.path === 'string' ? record.path : null;
  const argsDigest = permissionArgumentsDigest(args);
  if (tool.name === 'bash') {
    const command =
      'command' in record && typeof record.command === 'string' ? record.command : tool.name;
    return { kind: 'shell', command, cwd: ctx.cwd, tool: tool.name, argsDigest };
  }
  const target =
    pathValue ?? (tool.name === 'update_project_rules' ? '.helion/rules.md' : tool.name);
  const kind = ['write', 'edit', 'update_project_rules'].includes(tool.name)
    ? 'file_write'
    : 'file_read';
  return { kind, path: target, tool: tool.name, argsDigest };
}

async function executeSmokeAuthorized(
  tool: Tool,
  args: unknown,
  ctx: ToolContext,
): Promise<ToolResult> {
  const approved = smokeAction(tool, args, ctx);
  const result = await tool.execute(args, {
    ...ctx,
    approvedActions: [approved],
    authorizeEffect: async (action) =>
      permissionActionDigest(action) === permissionActionDigest(approved),
  });
  if (!result) throw new Error(`tool did not return a result: ${tool.name}`);
  return result;
}

function attachTestJournal(): void {
  const store = builtInFileStore();
  if (!store) throw new Error('built-in file store was not initialized');
  store.setMutationJournal({ recordPreImage: async () => {} });
}

describe('listBuiltInTools', () => {
  it('returns the eleven core tools', async () => {
    const tools = await listBuiltInTools({ cwd: tmp, env });
    const names = tools.map((t) => t.name);
    expect(names).toContain('read');
    expect(names).toContain('write');
    expect(names).toContain('edit');
    expect(names).toContain('bash');
    expect(names).toContain('glob');
    expect(names).toContain('grep');
    expect(names).toContain('web_read');
    expect(names).toContain('subagent');
    expect(names).toContain('review');
    expect(names).toContain('lsp_diagnostics');
    expect(names).toContain('lsp_definition');
    expect(names).toContain('lsp_references');
  });

  it('omits LSP tools when HELION_LSP_DISABLED is set', async () => {
    const disabledEnv = { ...env, HELION_LSP_DISABLED: '1' };
    const tools = await listBuiltInTools({ cwd: tmp, env: disabledEnv });
    const names = tools.map((t) => t.name);
    expect(names).toContain('read');
    expect(names).toContain('subagent');
    expect(names).not.toContain('lsp_diagnostics');
    expect(names).not.toContain('lsp_definition');
    expect(names).not.toContain('lsp_references');
  });

  it('every tool has a description, parameters, and execute fn', async () => {
    const tools = await listBuiltInTools({ cwd: tmp, env });
    for (const t of tools) {
      expect(t.name).toBeTypeOf('string');
      expect(t.description).toBeTypeOf('string');
      expect(t.parameters.type).toBe('object');
      expect(t.execute).toBeTypeOf('function');
    }
  });

  it('tags each tool with a source category', async () => {
    const tools = await listBuiltInTools({ cwd: tmp, env });
    for (const t of tools) {
      expect(t.tags).toBeDefined();
      expect(t.tags!.length).toBeGreaterThan(0);
    }
  });

  it('classifies web_read as a network permission action', () => {
    expect(listBuiltInToolSpecs().find((spec) => spec.name === 'web_read')?.source).toBe('network');
  });

  it('listBuiltInToolSpecs matches the tool list', async () => {
    const specs = listBuiltInToolSpecs();
    const tools = await listBuiltInTools({ cwd: tmp, env });
    expect(specs.length).toBe(tools.length);
  });
});

describe('built-in tool execute (smoke)', () => {
  it('read returns the actual file content', async () => {
    const target = path.join(tmp, 'hello.txt');
    await fsp.writeFile(target, 'line1\nline2\nline3\n', 'utf8');
    const tools = await listBuiltInTools({ cwd: tmp, env });
    const t = findTool(tools, 'read');
    const out = stringifyToolResult(
      await executeSmokeAuthorized(t, { path: 'hello.txt' }, makeCtx()),
    );
    expect(out).toContain('line2');
    expect(out).toContain('1  line1');
  });

  it('write creates a new file and reports its size', async () => {
    const tools = await listBuiltInTools({ cwd: tmp, env });
    attachTestJournal();
    const t = findTool(tools, 'write');
    const out = stringifyToolResult(
      await executeSmokeAuthorized(t, { path: 'out.txt', content: 'hello world' }, makeCtx()),
    );
    expect(out).toContain('wrote');
    const onDisk = await fsp.readFile(path.join(tmp, 'out.txt'), 'utf8');
    expect(onDisk).toBe('hello world');
  });

  it('refuses a file write until the session recovery journal is attached', async () => {
    const tools = await listBuiltInTools({ cwd: tmp, env });
    const t = findTool(tools, 'write');

    await expect(
      executeSmokeAuthorized(t, { path: 'untracked.txt', content: 'blocked' }, makeCtx()),
    ).rejects.toThrow('file mutation requires an attached recovery journal');
    await expect(fsp.access(path.join(tmp, 'untracked.txt'))).rejects.toMatchObject({
      code: 'ENOENT',
    });

    attachTestJournal();
    await executeSmokeAuthorized(t, { path: 'untracked.txt', content: 'journaled' }, makeCtx());
    await expect(fsp.readFile(path.join(tmp, 'untracked.txt'), 'utf8')).resolves.toBe('journaled');
  });

  it('edit applies a search/replace against a real file', async () => {
    const target = path.join(tmp, 'src.ts');
    await fsp.writeFile(target, 'const a = 1;\nconst b = 2;\n', 'utf8');
    const tools = await listBuiltInTools({ cwd: tmp, env });
    const read = findTool(tools, 'read');
    await executeSmokeAuthorized(read, { path: 'src.ts' }, makeCtx());
    attachTestJournal();
    const t = findTool(tools, 'edit');
    const out = stringifyToolResult(
      await executeSmokeAuthorized(
        t,
        { path: 'src.ts', old: 'const a = 1;', new: 'const a = 42;' },
        makeCtx(),
      ),
    );
    expect(out).toContain('edited');
    const onDisk = await fsp.readFile(target, 'utf8');
    expect(onDisk).toContain('const a = 42;');
  });

  it('glob lists files relative to the project root', async () => {
    await fsp.writeFile(path.join(tmp, 'a.ts'), '', 'utf8');
    await fsp.mkdir(path.join(tmp, 'sub'));
    await fsp.writeFile(path.join(tmp, 'sub', 'b.ts'), '', 'utf8');
    const tools = await listBuiltInTools({ cwd: tmp, env });
    const t = findTool(tools, 'glob');
    const out = stringifyToolResult(
      await executeSmokeAuthorized(t, { pattern: '**/*.ts' }, makeCtx()),
    );
    expect(out).toContain('sub/b.ts');
  });

  it('grep finds matching content in real files', async () => {
    await fsp.writeFile(path.join(tmp, 'findme.txt'), 'alpha\nbeta\ngamma\n', 'utf8');
    const tools = await listBuiltInTools({ cwd: tmp, env });
    const t = findTool(tools, 'grep');
    const out = stringifyToolResult(
      await executeSmokeAuthorized(t, { pattern: 'beta' }, makeCtx()),
    );
    expect(out).toContain('findme.txt');
    expect(out).toContain('beta');
  });
});
