import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionMutationJournal, SessionStore } from '../src/index.js';

// IMP-053b/c: the journal carries the post-image (nextContent) beside the
// pre-image, through the JSONL fast path and into SQLite, so undo/redo can
// verify the file's state before restoring.

let dir: string;
beforeEach(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-postimage-'));
});
afterEach(async () => {
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('file journal post-image (IMP-053b)', () => {
  it('appendFileSnapshot persists the post-image through flush and load', async () => {
    const store = new SessionStore(dir);
    await store.init();
    await store.create({ id: 's1', cwd: '/p', model: 'm' });
    await store.appendFileSnapshot('s1', {
      path: 'a.txt',
      content: 'pre',
      nextContent: 'post',
    });
    const rec = await store.load('s1');
    expect(rec?.fileJournal).toHaveLength(1);
    expect(rec?.fileJournal[0]?.content).toBe('pre');
    expect(rec?.fileJournal[0]?.nextContent).toBe('post');
    await store.close();
  });

  it('legacy entries without a post-image load with nextContent undefined', async () => {
    const store = new SessionStore(dir);
    await store.init();
    await store.create({ id: 's2', cwd: '/p', model: 'm' });
    await store.appendFileSnapshot('s2', { path: 'old.txt', content: 'pre-only' });
    const rec = await store.load('s2');
    expect(rec?.fileJournal[0]?.nextContent).toBeUndefined();
    await store.close();
  });

  it('a v3 database (no next_content column) migrates and keeps its rows', async () => {
    // Simulate an old database by creating one with the store, dropping the
    // column v4 adds, and reopening.
    const store = new SessionStore(dir);
    await store.init();
    await store.create({ id: 's3', cwd: '/p', model: 'm' });
    await store.appendFileSnapshot('s3', { path: 'keep.txt', content: 'legacy' });
    await store.close();
    // Drop the column the only way SQLite allows: rebuild the table.
    const { openDatabase } = await import('../src/db.js');
    const db = await openDatabase(path.join(dir, 'helion.db'));
    db.exec(`
      CREATE TABLE file_journal_v3 AS
        SELECT session_id, seq, path, content, recorded_at FROM file_journal;
      DROP TABLE file_journal;
      ALTER TABLE file_journal_v3 RENAME TO file_journal;
    `);
    db.close();
    const reopened = new SessionStore(dir);
    await reopened.init();
    const rec = await reopened.load('s3');
    expect(rec?.fileJournal).toHaveLength(1);
    expect(rec?.fileJournal[0]?.content).toBe('legacy');
    expect(rec?.fileJournal[0]?.nextContent).toBeUndefined();
    // New entries on the migrated table carry the post-image again.
    await reopened.appendFileSnapshot('s3', {
      path: 'keep.txt',
      content: 'legacy',
      nextContent: 'updated',
    });
    const rec2 = await reopened.load('s3');
    expect(rec2?.fileJournal).toHaveLength(2);
    expect(rec2?.fileJournal[1]?.nextContent).toBe('updated');
    await reopened.close();
  });

  it('SessionMutationJournal records the pre-image with its post-image', async () => {
    const store = new SessionStore(dir);
    await store.init();
    await store.create({ id: 's4', cwd: '/p', model: 'm' });
    const journal = new SessionMutationJournal(store, 's4');
    await journal.recordPreImage({ path: 'x.ts', prevContent: null, nextContent: 'created' });
    await journal.recordPreImage({ path: 'x.ts', prevContent: 'created', nextContent: 'edited' });
    const rec = await store.load('s4');
    expect(rec?.fileJournal.map((e) => [e.content, e.nextContent])).toEqual([
      ['', 'created'],
      ['created', 'edited'],
    ]);
    expect(rec?.fileJournal.map((e) => [e.previousExists, e.nextExists])).toEqual([
      [false, true],
      [true, true],
    ]);
    await store.close();
  });
});
