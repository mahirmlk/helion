import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileStore, SpeculativeVfs } from '../src/index.js';

let tmpRoot: string;
let fs: FileStore;
let vfs: SpeculativeVfs;

beforeEach(async () => {
  tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-vfs-'));
  fs = await FileStore.create(tmpRoot);
  vfs = new SpeculativeVfs(fs);
});

afterEach(async () => {
  await fsp.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('SpeculativeVfs', () => {
  it('applies an edit to the overlay without touching disk', async () => {
    await fs.write('a.txt', 'one two');
    const result = await vfs.apply({ kind: 'replace', path: 'a.txt', old: 'one', new: '1' });
    expect(result.ok).toBe(true);
    // Disk unchanged.
    expect(await fs.read('a.txt')).toBe('one two');
    // Overlay reflects the change.
    expect(await vfs.read('a.txt')).toBe('1 two');
    expect(vfs.dirty).toBe(true);
  });

  it('commit persists the speculative change and journals via FileStore', async () => {
    await fs.write('a.txt', 'one two');
    await vfs.apply({ kind: 'replace', path: 'a.txt', old: 'one', new: '1' });
    const results = await vfs.commit();
    expect(results[0]?.ok).toBe(true);
    expect(await fs.read('a.txt')).toBe('1 two');
    expect(vfs.dirty).toBe(false);
  });

  it('discard leaves the filesystem untouched', async () => {
    await fs.write('a.txt', 'one two');
    await vfs.apply({ kind: 'replace', path: 'a.txt', old: 'one', new: '1' });
    await vfs.apply({ kind: 'create', path: 'new.txt', content: 'fresh' });
    vfs.discard();
    expect(await fs.read('a.txt')).toBe('one two');
    expect(await fs.exists('new.txt')).toBe(false);
    expect(vfs.dirty).toBe(false);
  });

  it('creates a new file in the overlay and commits it', async () => {
    await vfs.apply({ kind: 'create', path: 'new.txt', content: 'hello' });
    expect(await fs.exists('new.txt')).toBe(false);
    const results = await vfs.commit();
    expect(results[0]?.ok).toBe(true);
    expect(await fs.read('new.txt')).toBe('hello');
  });

  it('lists pending changes as ghost previews', async () => {
    await fs.write('a.txt', 'foo');
    await vfs.apply({ kind: 'replace', path: 'a.txt', old: 'foo', new: 'bar' });
    const changes = vfs.changes();
    expect(changes).toHaveLength(1);
    expect(changes[0]?.original).toBe('foo');
    expect(changes[0]?.current).toBe('bar');
  });
});
