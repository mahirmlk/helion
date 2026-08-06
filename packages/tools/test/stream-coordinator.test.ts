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
  await fsp.rm(tmpRoot, { recursive: true, force: true });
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

  it('commits the ghost edit via the VFS on end', async () => {
    await fs.write('a.txt', 'hello world');
    await coordinator.onDelta({
      id: 'tc_1',
      name: 'edit',
      argumentsBuffer: '{"path": "a.txt", "old": "hello", "new": "hi"}',
    });
    const ghost = await coordinator.onEnd({
      id: 'tc_1',
      name: 'edit',
      arguments: { path: 'a.txt', old: 'hello', new: 'hi' },
    });
    expect(ghost?.ready).toBe(true);

    await vfs.commit();
    expect(await fs.read('a.txt')).toBe('hi world');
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
    expect(await vfs.read('a.txt')).toBe('xyz');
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

  it('commits the authoritative final arguments, not the streamed block', async () => {
    await fs.write('a.txt', 'x y z');
    // A complete block streams in and applies, but with stale text.
    await coordinator.onDelta({
      id: 'tc_1',
      name: 'edit',
      argumentsBuffer: '{"path": "a.txt", "old": "x", "new": "1"}',
    });
    expect(await vfs.read('a.txt')).toBe('1 y z');
    // The host's final parsed arguments are authoritative and differ.
    await coordinator.onEnd({
      id: 'tc_1',
      name: 'edit',
      arguments: { path: 'a.txt', old: 'x', new: '2' },
    });
    await vfs.commit();
    expect(await fs.read('a.txt')).toBe('2 y z');
  });

  it('reverts a stale ghost after a mid-stream revision, then commits the final edit', async () => {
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
    await coordinator.onEnd({
      id: 'tc_1',
      name: 'edit',
      arguments: { path: 'a.txt', old: 'foo', new: 'baz', replace_all: true },
    });
    await vfs.commit();
    expect(await fs.read('a.txt')).toBe('baz baz');
  });
});
