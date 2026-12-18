import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileStore, IgnoreMatcher, MissingFileMutationJournalError } from '../src/index.js';
import type { FileMutationRecord } from '../src/index.js';

let tmpRoot: string;
let matcher: IgnoreMatcher;

beforeEach(async () => {
  tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-fs-durability-'));
  matcher = await IgnoreMatcher.fromProject(tmpRoot);
});

afterEach(async () => {
  await fsp.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

type Seen = FileMutationRecord & { at: 'before-write' | 'after-write' };

/** A journal that records WHEN it saw each pre-image, relative to the disk mutation. */
function trackingJournal(existing: string) {
  const seen: Seen[] = [];
  return {
    seen,
    journal: {
      recordPreImage: async (record: FileMutationRecord) => {
        // Prove ordering: read the disk inside the journal call. If the
        // mutation already committed, the disk no longer holds `existing`.
        const disk = await fsp.readFile(path.join(tmpRoot, record.path), 'utf8').catch(() => null);
        seen.push({
          ...record,
          at: disk === existing ? 'before-write' : 'after-write',
        });
      },
    },
  };
}

describe('FileStore — journal-before-mutation (IMP-053c)', () => {
  it('applyEdit records the pre-image before the bytes move', async () => {
    await fsp.writeFile(path.join(tmpRoot, 'f.txt'), 'old', 'utf8');
    const { seen, journal } = trackingJournal('old');
    const store = new FileStore(tmpRoot, matcher, { mutationJournal: journal });

    await store.applyEdit({ kind: 'overwrite', path: 'f.txt', content: 'new' });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.at).toBe('before-write');
    expect(seen[0]?.prevContent).toBe('old');
    expect(seen[0]?.nextContent).toBe('new');
    expect(await fsp.readFile(path.join(tmpRoot, 'f.txt'), 'utf8')).toBe('new');
  });

  it('a journal failure vetoes the mutation: the disk is untouched', async () => {
    await fsp.writeFile(path.join(tmpRoot, 'veto.txt'), 'precious', 'utf8');
    const store = new FileStore(tmpRoot, matcher, {
      mutationJournal: {
        recordPreImage: async () => {
          throw new Error('disk full');
        },
      },
    });
    await expect(
      store.applyEdit({ kind: 'overwrite', path: 'veto.txt', content: 'x' }),
    ).rejects.toThrow('disk full');
    expect(await fsp.readFile(path.join(tmpRoot, 'veto.txt'), 'utf8')).toBe('precious');
    // No tmp file lingers from the refused write.
    const entries = await fsp.readdir(tmpRoot);
    expect(entries.some((e) => e.includes('helion-tmp'))).toBe(false);
  });

  it('a required but unattached journal vetoes the mutation', async () => {
    await fsp.writeFile(path.join(tmpRoot, 'guarded.txt'), 'before', 'utf8');
    const store = new FileStore(tmpRoot, matcher, { requireMutationJournal: true });

    await expect(
      store.applyEdit({ kind: 'overwrite', path: 'guarded.txt', content: 'after' }),
    ).rejects.toBeInstanceOf(MissingFileMutationJournalError);
    expect(await fsp.readFile(path.join(tmpRoot, 'guarded.txt'), 'utf8')).toBe('before');

    const seen: FileMutationRecord[] = [];
    store.setMutationJournal({ recordPreImage: async (record) => void seen.push(record) });
    await store.applyEdit({ kind: 'overwrite', path: 'guarded.txt', content: 'after' });
    expect(seen).toHaveLength(1);
    expect(await fsp.readFile(path.join(tmpRoot, 'guarded.txt'), 'utf8')).toBe('after');
  });

  it('write() records a null pre-image for a created file', async () => {
    const { seen, journal } = trackingJournal('__missing__');
    const store = new FileStore(tmpRoot, matcher, { mutationJournal: journal });
    await store.write('created.txt', 'hello');
    expect(seen).toHaveLength(1);
    expect(seen[0]?.prevContent).toBeNull();
    expect(seen[0]?.nextContent).toBe('hello');
  });

  it('remove() journals the existing pre-image before deleting the file', async () => {
    await fsp.writeFile(path.join(tmpRoot, 'remove.txt'), 'before', 'utf8');
    const { seen, journal } = trackingJournal('before');
    const store = new FileStore(tmpRoot, matcher, { mutationJournal: journal });

    await store.remove('remove.txt', 'before');

    expect(seen).toEqual([
      expect.objectContaining({
        path: 'remove.txt',
        prevContent: 'before',
        nextContent: null,
        at: 'before-write',
      }),
    ]);
    await expect(fsp.access(path.join(tmpRoot, 'remove.txt'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('setMutationJournal attaches after construction (late session wiring)', async () => {
    const store = new FileStore(tmpRoot, matcher);
    const seen: FileMutationRecord[] = [];
    store.setMutationJournal({ recordPreImage: async (r) => void seen.push(r) });
    await store.write('late.txt', 'x');
    expect(seen).toHaveLength(1);
    store.setMutationJournal(null);
    await store.write('late.txt', 'y');
    expect(seen).toHaveLength(1); // not journaled anymore
  });
});

describe('FileStore — mutation durability (IMP-053d)', () => {
  it('preserves the target mode across an overwrite', async ({ skip }) => {
    if (process.platform === 'win32') {
      // Windows chmod only toggles the read-only flag; mode preservation is
      // a POSIX guarantee.
      skip();
    }
    const file = path.join(tmpRoot, 'script.sh');
    await fsp.writeFile(file, '#!/bin/sh\necho hi\n', 'utf8');
    await fsp.chmod(file, 0o755);
    const store = new FileStore(tmpRoot, matcher);
    await store.write('script.sh', '#!/bin/sh\necho bye\n');
    const mode = (await fsp.stat(file)).mode & 0o777;
    expect(mode).toBe(0o755);
  });

  it('readWithStat returns content and stat from one handle', async () => {
    const store = new FileStore(tmpRoot, matcher);
    await store.write('rs.txt', 'one consistent observation');
    const { content, stat } = await store.readWithStat('rs.txt');
    expect(content).toBe('one consistent observation');
    expect(stat.size).toBe(content.length);
    expect(stat.isFile).toBe(true);
    expect(typeof stat.mtimeMs).toBe('number');
    expect(typeof stat.ctimeMs).toBe('number');
  });
});
