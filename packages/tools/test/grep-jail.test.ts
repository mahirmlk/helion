import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stringifyToolResult } from '@helion/agent-core';
import { AutoApprovePermissionEngine, type ToolContext } from '@helion/agent-core';
import { FileStore, IgnoreMatcher, PathEscapeError } from '@helion/fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createGrepTool } from '../src/index.js';
import { executeAuthorized } from './authorized-execute.js';

// IMP-053g: grep must search through the jailed FileStore read path. The old
// implementation resolved each entry lexically and read it with a raw
// readFile, which a symlink inside the tree could aim outside the root.

let tmpRoot: string;
let outside: string;
let store: FileStore;
let ctx: ToolContext;

beforeEach(async () => {
  tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-grep-jail-'));
  outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-grep-jail-out-'));
  store = new FileStore(tmpRoot, new IgnoreMatcher());
  ctx = {
    cwd: tmpRoot,
    env: process.env as Record<string, string>,
    abortSignal: new AbortController().signal,
    permissions: new AutoApprovePermissionEngine(),
  };
});

afterEach(async () => {
  await fsp.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  await fsp.rm(outside, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('grep — jailed read path (IMP-053g)', () => {
  it('finds matches in real files inside the root', async () => {
    await fsp.writeFile(path.join(tmpRoot, 'a.ts'), 'export const needle = 1;\n', 'utf8');
    const tool = createGrepTool(store);
    const out = await executeAuthorized(tool, { pattern: 'needle' }, ctx);
    expect(stringifyToolResult(out!)).toContain('a.ts:1:export const needle = 1;');
  });

  it.skipIf(process.platform === 'win32')(
    'cannot read through a symlink pointing outside the root',
    async () => {
      await fsp.writeFile(path.join(outside, 'secret.ts'), 'needle should never match\n', 'utf8');
      try {
        await fsp.symlink(path.join(outside, 'secret.ts'), path.join(tmpRoot, 'link.ts'), 'file');
      } catch {
        throw new Error('symlink creation unexpectedly failed on a supported platform');
      }
      const tool = createGrepTool(store);
      // The symlink is excluded by the walk, so the grep sees nothing; and the
      // jailed read would refuse it even if it were listed.
      const out = await executeAuthorized(tool, { pattern: 'needle should never match' }, ctx);
      expect(stringifyToolResult(out!)).toContain('(no matches)');
      // Direct proof of the jail on the read path the tool now uses.
      await expect(store.read('link.ts')).rejects.toBeInstanceOf(PathEscapeError);
    },
  );
});
