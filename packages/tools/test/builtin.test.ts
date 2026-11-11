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
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBuiltinTools, createEditTool } from '../src/index.js';

let tmpDir: string;
let fs: FileStore;
let ctx: ToolContext;
let tools: ReturnType<typeof createBuiltinTools>;

const byName = (): Map<string, ReturnType<typeof createBuiltinTools>[number]> =>
  new Map(tools.map((t) => [t.name, t]));

beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-tools-'));
  fs = await FileStore.create(tmpDir);
  ctx = {
    cwd: tmpDir,
    env: process.env as Record<string, string>,
    abortSignal: new AbortController().signal,
    permissions: new AutoApprovePermissionEngine(),
  };
  tools = createBuiltinTools({ fs });
});

afterEach(async () => {
  // Windows can hold a directory handle briefly after a sandboxed child exits.
  await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('read tool', () => {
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

describe('write tool', () => {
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

  it('returns an error string for ambiguous match (not replace_all)', async () => {
    await fs.write('e.txt', 'foo foo foo');
    const out = await byName().get('edit')?.execute({ path: 'e.txt', old: 'foo', new: 'bar' }, ctx);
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
    const out = await edit.execute?.(
      { path: 'd.ts', old: 'const x: number = 2;', new: 'const x = "oops";' },
      ctx,
    );
    expect(stringifyToolResult(out!)).toContain('edited');
    expect(stringifyToolResult(out!)).toContain('[diagnostics]');
    expect(stringifyToolResult(out!)).toContain('type mismatch');
    expect(calls[0]).toMatchObject({ path: 'd.ts' });
    expect(calls[0]?.newContent).toContain('const x = "oops";');
  });

  it('leaves output unchanged when provider returns empty', async () => {
    await fs.write('x.ts', 'const x = 1;');
    const edit = createEditTool(fs, { diagnostics: async () => '' });
    const out = await edit.execute?.(
      { path: 'x.ts', old: 'const x = 1;', new: 'const x = 2;' },
      ctx,
    );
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
    const out = await edit.execute?.(
      { path: 'y.ts', old: 'const y = 1;', new: 'const y = 2;' },
      ctx,
    );
    expect(stringifyToolResult(out!)).toContain('edited');
    expect(stringifyToolResult(out!)).toContain('ls failed');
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
});

describe('grep tool', () => {
  it('finds matches with line numbers', async () => {
    await fs.write('a.ts', 'const a = 1;\nconst b = 2;\nconst c = a + b;');
    const out = await byName().get('grep')?.execute({ pattern: 'const' }, ctx);
    expect(stringifyToolResult(out!)).toContain('a.ts:1:');
    expect(stringifyToolResult(out!)).toContain('a.ts:2:');
    expect(stringifyToolResult(out!)).toContain('a.ts:3:');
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
  const sandbox = sandboxAvailable(defaultPolicy());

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
      const cmd = process.platform === 'win32' ? 'ping -n 30 127.0.0.1 > NUL' : 'sleep 30';
      const out = await byName().get('bash')?.execute({ command: cmd, timeout_ms: 0 }, ctx);
      expect(stringifyToolResult(out!)).toContain('timed out');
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
      expect(stringifyToolResult(out!)).toContain('truncated');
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
      const out = await byName().get('bash')?.execute({ command: cmd }, ctx);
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
