import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AutoApprovePermissionEngine,
  type ToolContext,
  stringifyToolResult,
} from '@helion/agent-core';
import { FileStore, GroundingTracker } from '@helion/fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBuiltinTools } from '../src/index.js';
import { executeAuthorized } from './authorized-execute.js';

let tmpDir: string;
let fs: FileStore;
let grounding: GroundingTracker;
let tools: ReturnType<typeof createBuiltinTools>;

const byName = (): Map<string, ReturnType<typeof createBuiltinTools>[number]> =>
  new Map(
    tools.map((tool) => [
      tool.name,
      { ...tool, execute: (args, context) => executeAuthorized(tool, args, context) },
    ]),
  );

function ctx(): ToolContext {
  return {
    cwd: tmpDir,
    env: process.env as Record<string, string>,
    abortSignal: new AbortController().signal,
    permissions: new AutoApprovePermissionEngine(),
  };
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-ground-tools-'));
  fs = await FileStore.create(tmpDir);
  grounding = new GroundingTracker(tmpDir);
  tools = createBuiltinTools({ fs, grounding });
});

afterEach(async () => {
  await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('grounded tools — write', () => {
  it('does not write if the run is aborted while reading the previous content', async () => {
    let releaseRead!: (value: string | null) => void;
    const readGate = new Promise<string | null>((resolve) => {
      releaseRead = resolve;
    });
    vi.spyOn(fs, 'read').mockReturnValueOnce(readGate);
    const applyEdit = vi.spyOn(fs, 'applyEdit');
    const controller = new AbortController();
    const context = { ...ctx(), abortSignal: controller.signal };
    const pending = byName()
      .get('write')
      ?.execute({ path: 'cancelled.txt', content: 'nope' }, context);

    await vi.waitFor(() => expect(fs.read).toHaveBeenCalledWith('cancelled.txt'));
    controller.abort();
    releaseRead(null);

    await expect(pending).rejects.toThrow('run was cancelled');
    expect(applyEdit).not.toHaveBeenCalled();
    await expect(fs.exists('cancelled.txt')).resolves.toBe(false);
  });

  it('allows creating a brand-new file without a prior read', async () => {
    const out = await byName().get('write')?.execute({ path: 'n.txt', content: 'hi' }, ctx());
    expect(stringifyToolResult(out!)).toContain('wrote n.txt');
    expect(await fs.read('n.txt')).toBe('hi');
  });

  it('refuses overwriting an existing file before reading it', async () => {
    await fs.write('o.txt', 'old');
    const out = await byName().get('write')?.execute({ path: 'o.txt', content: 'new' }, ctx());
    expect(stringifyToolResult(out!)).toContain('You must call read');
    expect(await fs.read('o.txt')).toBe('old'); // not touched
  });

  it('allows overwrite after reading the file', async () => {
    await fs.write('o.txt', 'old');
    await byName().get('read')?.execute({ path: 'o.txt' }, ctx());
    const out = await byName().get('write')?.execute({ path: 'o.txt', content: 'new' }, ctx());
    expect(stringifyToolResult(out!)).toContain('wrote o.txt');
    expect(await fs.read('o.txt')).toBe('new');
  });

  it('refuses overwrite when the file changed on disk after the read (stale)', async () => {
    await fs.write('o.txt', 'old');
    await byName().get('read')?.execute({ path: 'o.txt' }, ctx());
    // external edit — bump mtime deterministically by rewriting via the store
    await sleep(5);
    await fsp.writeFile(path.join(tmpDir, 'o.txt'), 'external', 'utf8');
    const out = await byName().get('write')?.execute({ path: 'o.txt', content: 'new' }, ctx());
    expect(out?.type).toBe('error');
    if (out?.type === 'error') expect(out.code).toBe('E_STALE_GROUNDING');
    expect(stringifyToolResult(out!)).toContain('re-read');
    expect(await fs.read('o.txt')).toBe('external');
  });
});

describe('grounded: edit', () => {
  it('does not edit if the run is aborted while reading the previous content', async () => {
    await fs.write('cancelled-edit.txt', 'before');
    grounding.recordRead('cancelled-edit.txt', await fs.stat('cancelled-edit.txt'));
    let releaseRead!: (value: string) => void;
    const readGate = new Promise<string>((resolve) => {
      releaseRead = resolve;
    });
    vi.spyOn(fs, 'read').mockReturnValueOnce(readGate);
    const applyEdit = vi.spyOn(fs, 'applyEdit');
    const controller = new AbortController();
    const pending = byName()
      .get('edit')
      ?.execute(
        { path: 'cancelled-edit.txt', old: 'before', new: 'after' },
        {
          ...ctx(),
          abortSignal: controller.signal,
        },
      );

    await vi.waitFor(() => expect(fs.read).toHaveBeenCalledWith('cancelled-edit.txt'));
    controller.abort();
    releaseRead('before');

    await expect(pending).rejects.toThrow('run was cancelled');
    expect(applyEdit).not.toHaveBeenCalled();
    await expect(fs.read('cancelled-edit.txt')).resolves.toBe('before');
  });

  it('refuses editing a file that was never read', async () => {
    await fs.write('e.ts', 'const x = 1;');
    const out = await byName()
      .get('edit')
      ?.execute({ path: 'e.ts', old: 'x = 1', new: 'x = 2' }, ctx());
    expect(out?.type).toBe('error');
    if (out?.type === 'error') expect(out.code).toBe('E_STALE_GROUNDING');
    expect(stringifyToolResult(out!)).toContain('You must call read');
    expect(await fs.read('e.ts')).toBe('const x = 1;');
  });

  it('applies after reading once', async () => {
    await fs.write('e.ts', 'const x = 1;');
    await byName().get('read')?.execute({ path: 'e.ts' }, ctx());
    const out = await byName()
      .get('edit')
      ?.execute({ path: 'e.ts', old: 'const x = 1;', new: 'const x = 99;' }, ctx());
    expect(stringifyToolResult(out!)).toContain('edited e.ts');
    expect(await fs.read('e.ts')).toBe('const x = 99;');
  });

  it('a successful write then edit works without another read', async () => {
    await byName().get('write')?.execute({ path: 'e.ts', content: 'alpha' }, ctx());
    const out = await byName()
      .get('edit')
      ?.execute({ path: 'e.ts', old: 'alpha', new: 'beta' }, ctx());
    expect(stringifyToolResult(out!)).toContain('edited e.ts');
    expect(await fs.read('e.ts')).toBe('beta');
  });

  it('forces a re-read when the file changed externally', async () => {
    await fs.write('e.ts', 'const v = 1;');
    await byName().get('read')?.execute({ path: 'e.ts' }, ctx());
    // The replacement is deliberately a different length: with the full
    // fingerprint (mtime + size + ctime) even a same-tick rewrite is stale,
    // so the test does not depend on timestamp resolution.
    await fsp.writeFile(path.join(tmpDir, 'e.ts'), 'const v = 222;', 'utf8');
    const out = await byName()
      .get('edit')
      ?.execute({ path: 'e.ts', old: 'v = 2', new: 'v = 3' }, ctx());
    expect(stringifyToolResult(out!)).toContain('re-read');
    expect(await fs.read('e.ts')).toBe('const v = 222;');
  });

  it('a failed edit does not refresh grounding (TOCTOU race stays gated)', async () => {
    // Simulates: gate stat sees V1 (grounded) → disk moves to V2 mid-edit →
    // applyEdit fails on the new bytes. The tracker must keep V1 so the next
    // attempt is `stale` (must re-read), not silently grounded on unseen bytes.
    const V1 = { mtimeMs: 1_000, size: 10, ctimeMs: 1_000 };
    const V2 = { mtimeMs: 2_000, size: 10, ctimeMs: 2_000 };
    grounding.recordRead('race.ts', V1);
    let stats = 0;
    const fakeFs = {
      exists: async () => true,
      stat: async () => {
        stats += 1;
        return stats === 1 ? V1 : V2;
      },
      read: async () => 'new-bytes',
      applyEdit: async () => ({
        ok: false as const,
        path: 'race.ts',
        error: 'not_found' as const,
        details: 'no match',
      }),
    };
    const { createEditTool } = await import('../src/builtin/edit.js');
    const tool = createEditTool(fakeFs as unknown as FileStore, { grounding });
    const args = { path: 'race.ts', old: 'x', new: 'y' };
    const out = await executeAuthorized(tool, args, ctx());
    expect(stringifyToolResult(out)).toContain('no match');
    expect(grounding.tracked('race.ts')?.fingerprint?.mtimeMs).toBe(V1.mtimeMs);
    expect(grounding.statusFor('race.ts', V2).kind).toBe('stale');
  });
});

describe('grounding off', () => {
  it('tools behave as before when no tracker is wired', async () => {
    const bare = createBuiltinTools({ fs });
    await fs.write('o.txt', 'old');
    const args = { path: 'o.txt', content: 'new' };
    const out = await executeAuthorized(
      new Map(bare.map((t) => [t.name, t])).get('write'),
      args,
      ctx(),
    );
    expect(stringifyToolResult(out!)).toContain('wrote o.txt');
  });
});
