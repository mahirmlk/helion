import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileStore, SpeculativeVfs } from '@helion/fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StreamingEditCoordinator } from '../src/stream-coordinator.js';

let tmpRoot: string;
let fs: FileStore;
let vfs: SpeculativeVfs;
let coordinator: StreamingEditCoordinator;

beforeEach(async () => {
  tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-stream-'));
  fs = await FileStore.create(tmpRoot);
  vfs = new SpeculativeVfs(fs);
  coordinator = new StreamingEditCoordinator(vfs);
});

afterEach(async () => {
  await fsp.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('StreamingEditCoordinator', () => {
  it('applies a search/replace to the VFS as soon as it streams in', async () => {
    await fs.write('a.txt', 'one two three');

    const previews: string[] = [];
    coordinator.onPreview((p) => {
      if (p.path) previews.push(`${p.path}:${p.ready}`);
    });

    await coordinator.onDelta({ id: 'tc_1', name: 'edit', argumentsBuffer: '{"path": "a.txt", ' });
    expect(vfs.dirty).toBe(false);

    await coordinator.onDelta({
      id: 'tc_1',
      name: 'edit',
      argumentsBuffer: '"old": "one", "new": "1"}',
    });
    expect(vfs.dirty).toBe(true);
    expect(await vfs.read('a.txt')).toBe('1 two three');
    expect(previews).toContain('a.txt:true');
  });

  it('accepts cumulative provider buffers and previews only the changed block', async () => {
    await fs.write('a.txt', 'secret surrounding text');
    const first = '{"path":"a.txt","old":"secret","new":"public"';
    const preview = await coordinator.onDelta({
      id: 'tc_cumulative',
      name: 'edit',
      argumentsBuffer: first,
    });
    expect(preview?.preview).toBe('- secret\n+ public');
    expect(preview?.preview).not.toContain('surrounding text');
    await coordinator.onDelta({
      id: 'tc_cumulative',
      name: 'edit',
      argumentsBuffer: `${first}}`,
    });
    const final = await coordinator.onEnd({
      id: 'tc_cumulative',
      name: 'edit',
      arguments: { path: 'a.txt', old: 'secret', new: 'public' },
    });
    expect(final).toBeNull();
    expect(vfs.dirty).toBe(false);
    expect(await fs.read('a.txt')).toBe('secret surrounding text');
  });

  it('discards the streamed ghost overlay on end', async () => {
    await fs.write('a.txt', 'hello world');
    const deltaPreview = await coordinator.onDelta({
      id: 'tc_1',
      name: 'edit',
      argumentsBuffer: '{"path": "a.txt", "old": "hello", "new": "hi"}',
    });
    expect(deltaPreview?.ready).toBe(true);
    const ghost = await coordinator.onEnd({
      id: 'tc_1',
      name: 'edit',
      arguments: { path: 'a.txt', old: 'hello', new: 'hi' },
    });
    expect(ghost).toBeNull();
    expect(vfs.dirty).toBe(false);
    expect(await fs.read('a.txt')).toBe('hello world');
  });

  it('uses the final arguments if the streamed block never completed', async () => {
    await fs.write('a.txt', 'abc');
    // Only a partial buffer arrived before tool_call_end.
    await coordinator.onDelta({ id: 'tc_1', name: 'edit', argumentsBuffer: '{"path": "a.t' });
    const ghost = await coordinator.onEnd({
      id: 'tc_1',
      name: 'edit',
      arguments: { path: 'a.txt', old: 'abc', new: 'xyz' },
    });
    expect(ghost?.ready).toBe(true);
    expect(ghost?.preview).toBe('- abc\n+ xyz');
    expect(vfs.dirty).toBe(false);
    expect(await fs.read('a.txt')).toBe('abc');
  });

  it('does nothing for non-edit tools', async () => {
    await coordinator.onDelta({ id: 'tc_1', name: 'bash', argumentsBuffer: '{"command": "ls"}' });
    expect(vfs.dirty).toBe(false);
    const ghost = await coordinator.onEnd({
      id: 'tc_1',
      name: 'bash',
      arguments: { command: 'ls' },
    });
    expect(ghost).toBeNull();
  });

  it('reset drops in-flight streams', async () => {
    await coordinator.onDelta({ id: 'tc_1', name: 'edit', argumentsBuffer: '{"path": "a.txt"' });
    coordinator.reset();
    const ghost = await coordinator.onEnd({
      id: 'tc_1',
      name: 'edit',
      arguments: { path: 'a.txt', old: 'x', new: 'y' },
    });
    expect(ghost).toBeNull();
  });

  it('uses authoritative final arguments and never mutates the real file', async () => {
    await fs.write('a.txt', 'x y z');
    // A complete block streams in and applies, but with stale text.
    await coordinator.onDelta({
      id: 'tc_1',
      name: 'edit',
      argumentsBuffer: '{"path": "a.txt", "old": "x", "new": "1"}',
    });
    expect(await vfs.read('a.txt')).toBe('1 y z');
    // The host's final parsed arguments are authoritative and differ.
    const ghost = await coordinator.onEnd({
      id: 'tc_1',
      name: 'edit',
      arguments: { path: 'a.txt', old: 'x', new: '2' },
    });
    expect(ghost?.preview).toBe('- x\n+ 2');
    expect(vfs.dirty).toBe(false);
    expect(await fs.read('a.txt')).toBe('x y z');
  });

  it('reverts a stale ghost after a mid-stream revision and leaves commit to the tool', async () => {
    await fs.write('a.txt', 'foo foo');
    await coordinator.onDelta({
      id: 'tc_1',
      name: 'edit',
      argumentsBuffer: '{"path": "a.txt", "old": "foo", "new": "bar", "replace_all": true}',
    });
    expect(await vfs.read('a.txt')).toBe('bar bar');
    // Buffer goes incomplete (revision in progress) — the ghost must revert to base.
    await coordinator.onDelta({
      id: 'tc_1',
      name: 'edit',
      argumentsBuffer: '{"path": "a.txt", "old": "f',
    });
    // Final arguments target the ORIGINAL content, not the stale ghost.
    const ghost = await coordinator.onEnd({
      id: 'tc_1',
      name: 'edit',
      arguments: { path: 'a.txt', old: 'foo', new: 'baz', replace_all: true },
    });
    expect(ghost?.preview).toBe('- foo\n+ baz');
    expect(vfs.dirty).toBe(false);
    expect(await fs.read('a.txt')).toBe('foo foo');
  });
});
