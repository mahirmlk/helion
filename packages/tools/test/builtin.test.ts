import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AutoApprovePermissionEngine,
  type ToolContext,
  stringifyToolResult,
} from '@helion/agent-core';
import { FileStore } from '@helion/fs';
import { defaultPolicy } from '@helion/security/policy';
import { sandboxAvailable } from '@helion/shell';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createBashTool,
  createBuiltinTools,
  createEditTool,
  createUpdateRulesTool,
} from '../src/index.js';
import { executeAuthorized } from './authorized-execute.js';

let tmpDir: string;
let fs: FileStore;
let ctx: ToolContext;
let tools: ReturnType<typeof createBuiltinTools>;

const byName = (): Map<string, ReturnType<typeof createBuiltinTools>[number]> =>
  new Map(
    tools.map((tool) => [
      tool.name,
      { ...tool, execute: (args, context) => executeAuthorized(tool, args, context) },
    ]),
  );

// These fixed local commands test process and output handling, not network isolation.
const sandboxPolicy = {
  ...defaultPolicy(),
  allowUnisolatedWindowsShell: true,
  allowNetwork: true,
};

beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-tools-'));
  fs = await FileStore.create(tmpDir);
  ctx = {
    cwd: tmpDir,
    env: process.env as Record<string, string>,
    abortSignal: new AbortController().signal,
    permissions: new AutoApprovePermissionEngine(),
  };
  tools = createBuiltinTools({ fs, sandboxPolicy });
});

afterEach(async () => {
  // Windows can hold a directory handle briefly after a sandboxed child exits.
  await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('read tool', () => {
  it('refuses direct execution without an action-bound grant', async () => {
    await fs.write('secret.txt', 'sensitive');
    const out = await tools
      .find((tool) => tool.name === 'read')
      ?.execute({ path: 'secret.txt' }, ctx);
    expect(out?.type).toBe('error');
    if (out?.type === 'error') expect(out.code).toBe('E_PERMISSION_REVOKED');
    expect(stringifyToolResult(out!)).toContain('authorization expired');
  });

  it('reads a full file with line numbers', async () => {
    await fs.write('a.txt', 'one\ntwo\nthree\n');
    const out = await byName().get('read')?.execute({ path: 'a.txt' }, ctx);
    expect(stringifyToolResult(out!)).toContain('1  one');
    expect(stringifyToolResult(out!)).toContain('2  two');
    expect(stringifyToolResult(out!)).toContain('3  three');
  });

  it('reads a line range', async () => {
    await fs.write('a.txt', 'a\nb\nc\nd\ne\n');
    const out = await byName()
      .get('read')
      ?.execute({ path: 'a.txt', start_line: 2, end_line: 3 }, ctx);
    expect(stringifyToolResult(out!)).toContain('2  b');
    expect(stringifyToolResult(out!)).toContain('3  c');
    expect(stringifyToolResult(out!)).not.toContain('1  a');
    expect(stringifyToolResult(out!)).not.toContain('4  d');
  });
});

describe('bash sandbox failures', () => {
  it('returns a structured failure when the requested backend is unavailable', async () => {
    const unavailableBackend =
      process.platform === 'win32' ? 'macos-seatbelt' : 'windows-appcontainer';
    const bash = createBashTool({
      policy: { ...defaultPolicy(), backend: unavailableBackend },
    });

    const result = await executeAuthorized(bash, { command: 'echo must-not-run' }, ctx);

    expect(result.type).toBe('error');
    if (result.type !== 'error') throw new Error('sandbox failure was not structured');
    expect(result.code).toBe('E_SANDBOX_SETUP');
    expect(result.message).toContain('Denied by sandbox');
  });
});

describe('write tool', () => {
  it.each([
    { tool: 'write', args: { path: 'existing.txt', content: 'replacement' } },
    { tool: 'edit', args: { path: 'existing.txt', old: 'original', new: 'replacement' } },
    {
      tool: 'update_project_rules',
      args: { path: '.helion/rules.md', rule: 'new convention' },
    },
  ])('does not inspect the target before an effect grant ($tool)', async ({ tool, args }) => {
    const target = tool === 'update_project_rules' ? '.helion/rules.md' : 'existing.txt';
    await fs.write(target, 'original');
    const exists = vi.spyOn(fs, 'exists');
    const stat = vi.spyOn(fs, 'stat');
    const read = vi.spyOn(fs, 'read');

    const selected =
      tool === 'update_project_rules'
        ? createUpdateRulesTool(fs)
        : tools.find((candidate) => candidate.name === tool);
    const out = await selected?.execute(args, ctx);

    expect(out?.type).toBe('error');
    if (out?.type === 'error') expect(out.code).toBe('E_PERMISSION_REVOKED');
    expect(stringifyToolResult(out!)).toContain('authorization expired');
    expect(exists).not.toHaveBeenCalled();
    expect(stat).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    exists.mockRestore();
    stat.mockRestore();
    read.mockRestore();
  });

  it('creates a new file', async () => {
    const out = await byName().get('write')?.execute({ path: 'n.txt', content: 'hi' }, ctx);
    expect(stringifyToolResult(out!)).toContain('wrote n.txt');
    expect(await fs.read('n.txt')).toBe('hi');
  });

  it('overwrites an existing file', async () => {
    await fs.write('o.txt', 'old');
    await byName().get('write')?.execute({ path: 'o.txt', content: 'new' }, ctx);
    expect(await fs.read('o.txt')).toBe('new');
  });
});

describe('edit tool', () => {
  it('replaces a unique match', async () => {
    await fs.write('e.ts', 'const x = 1;\nconst y = 2;');
    const out = await byName()
      .get('edit')
      ?.execute({ path: 'e.ts', old: 'const y = 2;', new: 'const y = 99;' }, ctx);
    expect(stringifyToolResult(out!)).toContain('edited');
    expect(await fs.read('e.ts')).toBe('const x = 1;\nconst y = 99;');
  });

  it('returns a structured mutation error for ambiguous match (not replace_all)', async () => {
    await fs.write('e.txt', 'foo foo foo');
    const out = await byName().get('edit')?.execute({ path: 'e.txt', old: 'foo', new: 'bar' }, ctx);
    expect(out?.type).toBe('error');
    if (out?.type === 'error') expect(out.code).toBe('E_FILE_MUTATION');
    expect(stringifyToolResult(out!)).toContain('error');
    expect(stringifyToolResult(out!)).toContain('ambiguous');
  });

  it('replaces all with replace_all=true', async () => {
    await fs.write('e.txt', 'foo foo foo');
    await byName()
      .get('edit')
      ?.execute({ path: 'e.txt', old: 'foo', new: 'bar', replace_all: true }, ctx);
    expect(await fs.read('e.txt')).toBe('bar bar bar');
  });
});

describe('edit diagnostics hook', () => {
  it('appends provider diagnostics after a successful edit', async () => {
    await fs.write('d.ts', 'const x: number = 1;');
    const calls: Array<{ path: string; newContent: string }> = [];
    await byName()
      .get('edit')
      ?.execute({ path: 'd.ts', old: 'const x: number = 1;', new: 'const x: number = 2;' }, ctx);
    const edit = createEditTool(fs, {
      diagnostics: async (path, newContent) => {
        calls.push({ path, newContent });
        return 'd.ts:1:7: error — type mismatch';
      },
    });
    const args = { path: 'd.ts', old: 'const x: number = 2;', new: 'const x = "oops";' };
    const out = await executeAuthorized(edit, args, ctx);
    expect(stringifyToolResult(out!)).toContain('edited');
    expect(stringifyToolResult(out!)).toContain('[diagnostics]');
    expect(stringifyToolResult(out!)).toContain('type mismatch');
    expect(calls[0]).toMatchObject({ path: 'd.ts' });
    expect(calls[0]?.newContent).toContain('const x = "oops";');
  });

  it('leaves output unchanged when provider returns empty', async () => {
    await fs.write('x.ts', 'const x = 1;');
    const edit = createEditTool(fs, { diagnostics: async () => '' });
    const args = { path: 'x.ts', old: 'const x = 1;', new: 'const x = 2;' };
    const out = await executeAuthorized(edit, args, ctx);
    expect(stringifyToolResult(out!)).toContain('edited');
    expect(stringifyToolResult(out!)).not.toContain('[diagnostics]');
  });

  it('surfaces provider errors without failing the edit', async () => {
    await fs.write('y.ts', 'const y = 1;');
    const edit = createEditTool(fs, {
      diagnostics: async () => {
        throw new Error('ls failed');
      },
    });
    const args = { path: 'y.ts', old: 'const y = 1;', new: 'const y = 2;' };
    const out = await executeAuthorized(edit, args, ctx);
    expect(out?.type).toBe('text');
    expect(stringifyToolResult(out!)).toContain('edited');
    expect(stringifyToolResult(out!)).toContain('[diagnostics unavailable]');
    expect(stringifyToolResult(out!)).toContain('ls failed');
    await expect(fs.read('y.ts')).resolves.toBe('const y = 2;');
  });
});

describe('glob tool', () => {
  it('lists files matching a pattern', async () => {
    await fs.write('src/a.ts', 'a');
    await fs.write('src/b.ts', 'b');
    await fs.write('src/c.txt', 'c');
    const out = await byName().get('glob')?.execute({ pattern: 'src/*.ts' }, ctx);
    const lines = stringifyToolResult(out!).split('\n');
    expect(lines).toContain('src/a.ts');
    expect(lines).toContain('src/b.ts');
    expect(lines).not.toContain('src/c.txt');
  });

  it('handles ** (deep wildcard)', async () => {
    await fs.write('a/b/c/deep.ts', 'd');
    const out = await byName().get('glob')?.execute({ pattern: 'a/**/*.ts' }, ctx);
    expect(stringifyToolResult(out!)).toContain('a/b/c/deep.ts');
  });

  it('matches **/ across zero directories', async () => {
    await fs.write('src/a.ts', 'a');
    await fs.write('src/nested/b.ts', 'b');
    const out = await byName().get('glob')?.execute({ pattern: 'src/**/*.ts' }, ctx);
    const lines = stringifyToolResult(out!).split('\n');
    expect(lines).toContain('src/a.ts');
    expect(lines).toContain('src/nested/b.ts');
  });

  it('matches *.ts at any depth, not just the root', async () => {
    await fs.write('root.ts', 'r');
    await fs.write('src/one.ts', 'o');
    await fs.write('src/deep/two.ts', 't');
    const out = await byName().get('glob')?.execute({ pattern: '*.ts' }, ctx);
    expect(stringifyToolResult(out!)).toContain('root.ts');
    expect(stringifyToolResult(out!)).toContain('src/one.ts');
    expect(stringifyToolResult(out!)).toContain('src/deep/two.ts');
  });

  it('does not list files classified as sensitive', async () => {
    await fs.write('.env', 'API_KEY=secret');
    await fs.write('src/credentials.json', '{"token":"secret"}');
    await fs.write('src/ordinary.ts', 'export const visible = true;');
    const out = stringifyToolResult(
      (await byName().get('glob')?.execute({ pattern: '**/*' }, ctx))!,
    );
    expect(out).not.toContain('.env\n');
    expect(out).not.toContain('credentials.json');
    expect(out).toContain('src/ordinary.ts');
  });
});

describe('grep tool', () => {
  it('finds matches with line numbers', async () => {
    await fs.write('a.ts', 'const a = 1;\nconst b = 2;\nconst c = a + b;');
    const out = await byName().get('grep')?.execute({ pattern: 'const' }, ctx);
    expect(stringifyToolResult(out!)).toContain('a.ts:1:');
    expect(stringifyToolResult(out!)).toContain('a.ts:2:');
    expect(stringifyToolResult(out!)).toContain('a.ts:3:');
  });

  it('does not search files classified as sensitive through a broad path', async () => {
    await fs.write('.env', 'VERY_SENSITIVE_VALUE');
    await fs.write('src/credentials.json', '{"token":"VERY_SENSITIVE_VALUE"}');
    await fs.write('src/plain.ts', 'ordinary content');
    const out = stringifyToolResult(
      (await byName().get('grep')?.execute(
        {
          pattern: 'VERY_SENSITIVE_VALUE',
        },
        ctx,
      ))!,
    );
    expect(out).toBe('(no matches)');
  });

  it('honors include glob', async () => {
    await fs.write('a.ts', 'foo');
    await fs.write('b.js', 'foo');
    const out = await byName().get('grep')?.execute({ pattern: 'foo', include: '*.ts' }, ctx);
    expect(stringifyToolResult(out!)).toContain('a.ts');
    expect(stringifyToolResult(out!)).not.toContain('b.js');
  });

  it('applies include glob at any depth', async () => {
    await fs.write('src/nested/deep.ts', 'foo');
    await fs.write('src/nested/deep.js', 'foo');
    const out = await byName().get('grep')?.execute({ pattern: 'foo', include: '*.ts' }, ctx);
    expect(stringifyToolResult(out!)).toContain('src/nested/deep.ts');
    expect(stringifyToolResult(out!)).not.toContain('deep.js');
  });

  it('returns context lines', async () => {
    await fs.write('a.ts', 'line1\nTARGET\nline3\nline4');
    const out = await byName().get('grep')?.execute({ pattern: 'TARGET', context: 1 }, ctx);
    expect(stringifyToolResult(out!)).toContain('line1');
    expect(stringifyToolResult(out!)).toContain('TARGET');
    expect(stringifyToolResult(out!)).toContain('line3');
    expect(stringifyToolResult(out!)).not.toContain('line4');
  });

  it('returns (no matches) for no hits', async () => {
    await fs.write('a.ts', 'x');
    const out = await byName().get('grep')?.execute({ pattern: 'NOTHERE' }, ctx);
    expect(stringifyToolResult(out!)).toBe('(no matches)');
  });

  it('rejects nested-quantifier patterns (ReDoS guard)', async () => {
    await fs.write('a.ts', 'aaa');
    const tool = byName().get('grep');
    await expect(tool?.execute({ pattern: '(a+)+$' }, ctx)).rejects.toThrow(/nested quantifiers/);
    await expect(tool?.execute({ pattern: '(\\w+\\s*)+' }, ctx)).rejects.toThrow(
      /nested quantifiers/,
    );
  });

  it('accepts linear-time patterns including quantified groups and classes', async () => {
    await fs.write('a.ts', 'foofoo bar');
    const out = await byName().get('grep')?.execute({ pattern: '(foo)+' }, ctx);
    expect(stringifyToolResult(out!)).toContain('a.ts:1:');
    const out2 = await byName().get('grep')?.execute({ pattern: '[a*]+' }, ctx);
    expect(stringifyToolResult(out2!)).toContain('a.ts:1:');
  });

  it('rejects patterns over the length cap', async () => {
    const long = 'a'.repeat(600);
    await fs.write('a.ts', 'x');
    await expect(byName().get('grep')?.execute({ pattern: long }, ctx)).rejects.toThrow(/exceeds/);
  });
});

describe('bash tool', () => {
  // The shell tool runs every command inside the OS sandbox. When the
  // platform's mechanism is not available the command is refused — that is
  // the fail-closed behaviour, not a test failure. Such a test is *skipped*
  // (visible in the report) rather than silently passing.
  const sandbox = sandboxAvailable(sandboxPolicy);

  it.skipIf(!sandbox.available)('runs a simple command and returns exit code', async () => {
    const cmd = process.platform === 'win32' ? 'echo hi' : 'echo hi';
    const out = await byName().get('bash')?.execute({ command: cmd }, ctx);
    expect(stringifyToolResult(out!)).toContain('hi');
    expect(stringifyToolResult(out!)).toContain('exit_code] 0');
  });

  it.skipIf(!sandbox.available)('captures non-zero exit codes', async () => {
    const cmd = process.platform === 'win32' ? 'exit 7' : 'exit 7';
    const out = await byName().get('bash')?.execute({ command: cmd }, ctx);
    expect(stringifyToolResult(out!)).toContain('exit_code] 7');
  });

  it.skipIf(!sandbox.available)(
    'clamps timeout_ms 0 up to the minimum instead of disabling the timeout',
    async () => {
      // Long-running via a shell builtin only: external binaries (node)
      // may not launch inside the CI Windows AppContainer at all, which
      // would exit instantly instead of exercising the timeout clamp.
      const cmd =
        process.platform === 'win32' ? 'for /L %i in (1,1,100000000) do @rem' : 'sleep 30';
      const started = Date.now();
      const out = await byName().get('bash')?.execute({ command: cmd, timeout_ms: 0 }, ctx);
      // 1s clamp + startup + SIGKILL grace must stay well under any
      // runner timeout; the disposition is a typed timeout error.
      expect(Date.now() - started).toBeLessThan(20_000);
      expect(out?.type).toBe('error');
      if (out?.type !== 'error') throw new Error('a timed-out command must be an error result');
      expect(out.code).toBe('E_TOOL_TIMEOUT');
      expect(stringifyToolResult(out)).toContain('timed out');
    },
    60_000,
  );

  it.skipIf(!sandbox.available)(
    'clamps max_output_bytes 0 up to the minimum instead of disabling the cap',
    async () => {
      const cmd =
        process.platform === 'win32'
          ? 'for /L %i in (1,1,2000) do @echo line'
          : 'for i in $(seq 1 2000); do echo line; done';
      const out = await byName().get('bash')?.execute({ command: cmd, max_output_bytes: 0 }, ctx);
      const text = stringifyToolResult(out!);
      expect(text).toContain('[truncated');
      expect(text).toMatch(/\[truncated, \d+ bytes omitted\]/);
      // The 1024-byte minimum cap bounds the captured stdout; the
      // rendered result (framing + marker) stays within a small
      // multiple of it no matter how much the command emits.
      const stdoutBytes = Buffer.byteLength(text, 'utf8');
      expect(stdoutBytes).toBeLessThan(4096);
    },
    // The command is a two-thousand-iteration loop run inside the OS
    // sandbox. On Windows that is a real process tree under a Job Object,
    // and it takes longer than the default ten-second timeout on a loaded
    // machine — which is a fact about the machine, not about the tool.
    60_000,
  );

  it('refuses to run when the policy file cannot be loaded (IMP-008)', async () => {
    const previous = process.env.HELION_POLICY_FILE;
    process.env.HELION_POLICY_FILE = path.join(tmpDir, 'does-not-exist.toml');
    try {
      const marker = path.join(tmpDir, 'ran.txt');
      const cmd = `echo ran > ${JSON.stringify(marker)}`;
      const bash = createBashTool();
      const out = await executeAuthorized(bash, { command: cmd }, ctx);
      expect(out?.type).toBe('error');
      if (out?.type === 'error') expect(out.code).toBe('E_POLICY_LOAD');
      expect(stringifyToolResult(out!)).toContain('Denied by policy');
      // The command must not have run.
      const exists = await fsp
        .access(marker)
        .then(() => true)
        .catch(() => false);
      expect(exists).toBe(false);
    } finally {
      if (previous === undefined) {
        process.env.HELION_POLICY_FILE = '';
      } else {
        process.env.HELION_POLICY_FILE = previous;
      }
    }
  });

  it.skipIf(!sandbox.available)(
    'redacts well-known credential shapes from the output (IMP-018)',
    async () => {
      const cmd = 'echo sk-abcdefghijklmnopqrstuvwxyz123456';
      const out = await byName().get('bash')?.execute({ command: cmd }, ctx);
      const text = stringifyToolResult(out!);
      expect(text).not.toContain('abcdefghijklmnopqrstuvwxyz123456');
      expect(text).toContain('[redacted:openai-style-api-key]');
    },
  );

  it.skipIf(!sandbox.available)('leaves ordinary output untouched (IMP-018)', async () => {
    const cmd = 'echo hello world';
    const out = await byName().get('bash')?.execute({ command: cmd }, ctx);
    expect(stringifyToolResult(out!)).toContain('hello world');
  });
});
