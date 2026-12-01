import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileStore, FileVersionConflictError, PathEscapeError } from '../src/index.js';

let tmpRoot: string;
let store: FileStore;

beforeEach(async () => {
  tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-fs-'));
  store = await FileStore.create(tmpRoot);
});

afterEach(async () => {
  await fsp.rm(tmpRoot, { recursive: true, force: true });
});

describe('FileStore — read/write', () => {
  it('writes and reads a file', async () => {
    await store.write('hello.txt', 'hi there\n');
    const got = await store.read('hello.txt');
    expect(got).toBe('hi there\n');
  });

  it('creates parent directories automatically', async () => {
    await store.write('a/b/c/deep.txt', 'x');
    expect(await store.exists('a/b/c/deep.txt')).toBe(true);
  });

  it('write is atomic: tmpfile does not linger on success', async () => {
    await store.write('atomic.txt', 'content');
    const entries = await fsp.readdir(tmpRoot);
    expect(entries.some((e) => e.includes('helion-tmp'))).toBe(false);
  });

  it('reports existence correctly', async () => {
    expect(await store.exists('nope.txt')).toBe(false);
    await store.write('exists.txt', 'x');
    expect(await store.exists('exists.txt')).toBe(true);
  });

  it('returns stat info', async () => {
    await store.write('s.txt', 'hello');
    const s = await store.stat('s.txt');
    expect(s.isFile).toBe(true);
    expect(s.isDirectory).toBe(false);
    expect(s.size).toBe(5);
  });

  it('rejects a write when the file changed after the grounded version was read', async () => {
    await fsp.writeFile(path.join(tmpRoot, 'race.txt'), 'before');
    const observed = await store.readWithStat('race.txt');
    expect(observed.stat.ino).toBeDefined();
    await fsp.writeFile(path.join(tmpRoot, 'race.txt'), 'after!');
    await expect(
      store.applyEdit(
        { kind: 'overwrite', path: 'race.txt', content: 'agent' },
        { expectedFingerprint: observed.stat },
      ),
    ).rejects.toBeInstanceOf(FileVersionConflictError);
    await expect(store.read('race.txt')).resolves.toBe('after!');
  });

  it('does not overwrite a file created after an absent-path observation', async () => {
    await fsp.writeFile(path.join(tmpRoot, 'created.txt'), 'outside');
    await expect(
      store.applyEdit(
        { kind: 'create', path: 'created.txt', content: 'agent' },
        { expectedFingerprint: null },
      ),
    ).rejects.toBeInstanceOf(FileVersionConflictError);
    await expect(store.read('created.txt')).resolves.toBe('outside');
  });

  it('serializes same-file compare-and-write operations across store instances', async () => {
    await fsp.writeFile(path.join(tmpRoot, 'contended.txt'), 'base');
    const observed = await store.readWithStat('contended.txt');
    const otherStore = await FileStore.create(tmpRoot);
    const outcomes = await Promise.allSettled([
      store.applyEdit(
        { kind: 'overwrite', path: 'contended.txt', content: 'first' },
        { expectedFingerprint: observed.stat },
      ),
      otherStore.applyEdit(
        { kind: 'overwrite', path: 'contended.txt', content: 'second' },
        { expectedFingerprint: observed.stat },
      ),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1);
    expect(['first', 'second']).toContain(await store.read('contended.txt'));
  });

  it('rechecks the fingerprint after journal latency before committing', async () => {
    await fsp.writeFile(path.join(tmpRoot, 'journal-race.txt'), 'before');
    const observed = await store.readWithStat('journal-race.txt');
    const journaledStore = new FileStore(store.root, store.ignore, {
      mutationJournal: {
        recordPreImage: async () => {
          await fsp.writeFile(path.join(tmpRoot, 'journal-race.txt'), 'external');
        },
      },
    });
    await expect(
      journaledStore.applyEdit(
        { kind: 'overwrite', path: 'journal-race.txt', content: 'agent' },
        { expectedFingerprint: observed.stat },
      ),
    ).rejects.toBeInstanceOf(FileVersionConflictError);
    await expect(store.read('journal-race.txt')).resolves.toBe('external');
  });
});

describe('FileStore — path jail', () => {
  it('rejects writes that escape root', async () => {
    await expect(store.write('../escape.txt', 'x')).rejects.toBeInstanceOf(PathEscapeError);
  });

  it('rejects reads that escape root', async () => {
    await expect(store.read('../etc/passwd')).rejects.toBeInstanceOf(PathEscapeError);
  });

  it('rejects absolute paths outside root', async () => {
    const abs =
      process.platform === 'win32' ? 'C:\\Windows\\System32\\drivers\\etc\\hosts' : '/etc/hosts';
    await expect(store.read(abs)).rejects.toBeInstanceOf(PathEscapeError);
  });

  it('rejects reads through a symlink that points outside root', async () => {
    const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-fs-outside-'));
    await fsp.writeFile(path.join(outside, 'secret.txt'), 'secret');
    try {
      await fsp.symlink(outside, path.join(tmpRoot, 'link'), 'dir');
    } catch {
      // symlink creation needs privileges/developer-mode on some platforms
      await fsp.rm(outside, { recursive: true, force: true });
      return;
    }
    try {
      await expect(store.read('link/secret.txt')).rejects.toBeInstanceOf(PathEscapeError);
      await expect(store.write('link/evil.txt', 'x')).rejects.toBeInstanceOf(PathEscapeError);
      await expect(store.stat('link')).rejects.toBeInstanceOf(PathEscapeError);
    } finally {
      await fsp.rm(outside, { recursive: true, force: true });
    }
  });
});

describe('FileStore — applyEdit', () => {
  it('applies a successful replace', async () => {
    await store.write('a.ts', 'const x = 1;');
    const r = await store.applyEdit({
      kind: 'replace',
      path: 'a.ts',
      old: 'const x = 1;',
      new: 'const x = 2;',
    });
    expect(r.ok).toBe(true);
    expect(await store.read('a.ts')).toBe('const x = 2;');
  });

  it('rejects a replace when the old text is missing', async () => {
    await store.write('a.ts', 'const x = 1;');
    const r = await store.applyEdit({
      kind: 'replace',
      path: 'a.ts',
      old: 'not there',
      new: 'whatever',
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('not_found');
    expect(await store.read('a.ts')).toBe('const x = 1;');
  });

  it('rejects an ambiguous replace (multiple matches)', async () => {
    await store.write('a.txt', 'foo foo foo');
    const r = await store.applyEdit({ kind: 'replace', path: 'a.txt', old: 'foo', new: 'bar' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('ambiguous');
  });

  it('replaces all when replace_all is true', async () => {
    await store.write('a.txt', 'foo foo foo');
    const r = await store.applyEdit({
      kind: 'replace',
      path: 'a.txt',
      old: 'foo',
      new: 'bar',
      replace_all: true,
    });
    expect(r.ok).toBe(true);
    expect(await store.read('a.txt')).toBe('bar bar bar');
  });

  it('creates a new file via create', async () => {
    const r = await store.applyEdit({ kind: 'create', path: 'new.txt', content: 'created' });
    expect(r.ok).toBe(true);
    expect(await store.read('new.txt')).toBe('created');
  });

  it('rejects create when file exists', async () => {
    await store.write('exists.txt', 'x');
    const r = await store.applyEdit({ kind: 'create', path: 'exists.txt', content: 'nope' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('file_exists');
  });

  it('overwrites via overwrite', async () => {
    await store.write('o.txt', 'old');
    const r = await store.applyEdit({ kind: 'overwrite', path: 'o.txt', content: 'new' });
    expect(r.ok).toBe(true);
    expect(await store.read('o.txt')).toBe('new');
  });

  it('rejects applyEdit on a path that escapes the root', async () => {
    await expect(
      store.applyEdit({ kind: 'create', path: '../escape.txt', content: 'x' }),
    ).rejects.toBeInstanceOf(PathEscapeError);
  });
});

describe('FileStore — list with .gitignore', () => {
  it('skips node_modules even without explicit .gitignore', async () => {
    await store.write('src/a.ts', 'a');
    await store.write('node_modules/dep/index.js', 'junk');
    const entries = await store.list('.');
    const paths = entries.map((e) => e.path);
    expect(paths.some((p) => p.startsWith('node_modules'))).toBe(false);
    expect(paths.some((p) => p.startsWith('src/'))).toBe(true);
  });

  it('skips .git directory', async () => {
    await store.write('.git/HEAD', 'ref: refs/heads/main');
    await store.write('src/a.ts', 'a');
    const entries = await store.list('.');
    const paths = entries.map((e) => e.path);
    expect(paths.some((p) => p.startsWith('.git'))).toBe(false);
  });

  it('respects a .gitignore file', async () => {
    await store.write('.gitignore', 'dist\n*.log\n');
    await store.write('src/a.ts', 'a');
    await store.write('dist/bundle.js', 'junk');
    await store.write('app.log', 'log content');
    await store.refreshIgnores();
    const entries = await store.list('.');
    const paths = entries.map((e) => e.path);
    expect(paths.some((p) => p.startsWith('dist/'))).toBe(false);
    expect(paths.some((p) => p === 'app.log')).toBe(false);
  });

  it('hides dotfiles unless includeHidden is true', async () => {
    await store.write('.hidden', 'h');
    await store.write('visible.txt', 'v');
    const defaultList = await store.list('.');
    expect(defaultList.some((e) => e.path === '.hidden')).toBe(false);
    const hiddenList = await store.list('.', { includeHidden: true });
    expect(hiddenList.some((e) => e.path === '.hidden')).toBe(true);
  });
});
