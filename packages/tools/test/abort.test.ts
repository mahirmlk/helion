import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AutoApprovePermissionEngine, type ToolContext } from '@helion/agent-core';
import { FileStore, GroundingTracker } from '@helion/fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBuiltinTools, createUpdateRulesTool } from '../src/index.js';

// IMP-052: cancellation reaches every tool, not only bash. A cancelled run
// must not keep walking a tree or mutate a file it is no longer waiting on.
// The tool throws; the agent's execution wrapper maps that onto the run-abort
// error code — these tests pin the throw at the tool boundary.

let tmpDir: string;
let fs: FileStore;

beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-abort-'));
  fs = await FileStore.create(tmpDir);
  for (let i = 0; i < 20; i++) {
    await fsp.writeFile(path.join(tmpDir, `f${i}.txt`), `needle ${i}\n`, 'utf8');
  }
});

afterEach(async () => {
  await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function ctx(signal: AbortSignal): ToolContext {
  return {
    cwd: tmpDir,
    env: process.env as Record<string, string>,
    abortSignal: signal,
    permissions: new AutoApprovePermissionEngine(),
  };
}

const tools = (): Map<string, ReturnType<typeof createBuiltinTools>[number]> =>
  new Map(
    createBuiltinTools({ fs, grounding: new GroundingTracker(tmpDir) }).map((t) => [t.name, t]),
  );

describe('abort propagation (IMP-052)', () => {
  it('grep refuses to start when the run is already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(
      tools().get('grep')?.execute({ pattern: 'needle' }, ctx(ac.signal)),
    ).rejects.toThrow('aborted');
  });

  it('read refuses to start when the run is already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(tools().get('read')?.execute({ path: 'f0.txt' }, ctx(ac.signal))).rejects.toThrow(
      'aborted',
    );
  });

  it('write refuses to start when the run is already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(
      tools().get('write')?.execute({ path: 'new.txt', content: 'x' }, ctx(ac.signal)),
    ).rejects.toThrow('aborted');
    const names = await fsp.readdir(tmpDir);
    expect(names.some((n) => n.startsWith('new.txt'))).toBe(false);
  });

  it('update_project_rules refuses to start when the run is already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    const tool = createUpdateRulesTool(fs);
    await expect(tool.execute({ rule: 'never persisted' }, ctx(ac.signal))).rejects.toThrow(
      'aborted',
    );
    expect(await fs.exists('.helion/rules.md')).toBe(false);
  });
});
