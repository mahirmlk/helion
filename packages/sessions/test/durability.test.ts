import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Message } from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db.js';
import { SessionStore } from '../src/index.js';
import { readJournalEntries } from '../src/journal.js';

let tmpDir: string;
let store: SessionStore;

beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-sessions-durability-'));
  store = new SessionStore(tmpDir);
});

afterEach(async () => {
  await store.close();
  await fsp.rm(tmpDir, { recursive: true, force: true });
});

const msg = (text: string): Message => ({
  role: 'assistant',
  content: text,
  finish_reason: 'stop',
});

/** The rows in a table, read directly — without the store's implicit flush. */
async function countRows(table: string, sessionId: string): Promise<number> {
  const db = await openDatabase(path.join(tmpDir, 'helion.db'));
  try {
    const row = db
      .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE session_id = ?`)
      .get(sessionId);
    return typeof row?.n === 'number' ? row.n : 0;
  } finally {
    db.close();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

describe('SessionStore — save() must not lose journal rows (IMP-039)', () => {
  it('does not erase file-journal rows when saving a stale record', async () => {
    const rec = await store.create({ title: 'T' });
    await store.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });
    await store.flushJournal(rec.metadata.id);

    // A record loaded before the second snapshot was taken.
    const stale = await store.load(rec.metadata.id);
    await store.appendFileSnapshot(rec.metadata.id, { path: 'b.ts', content: 'v2' });

    await store.save(stale!);

    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.fileJournal.map((e) => e.path)).toEqual(['a.ts', 'b.ts']);
  });

  it('does not truncate the live journal when saving a stale record', async () => {
    const rec = await store.create({ title: 'T' });
    const stale = await store.load(rec.metadata.id);

    await store.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });
    await store.save(stale!);

    // The entry is still in the journal file: a save must not consume it.
    const entries = await readJournalEntries(tmpDir, rec.metadata.id);
    expect(entries.map((e) => e.path)).toEqual(['a.ts']);
  });
});

describe('SessionStore — close() must flush pending work (IMP-039)', () => {
  it('flushes the buffered journal into the database on close', async () => {
    const rec = await store.create({ title: 'T' });
    await store.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });

    await store.close();

    // Read the database directly: `load()` would flush the journal itself and
    // hide the missing flush.
    expect(await countRows('file_journal', rec.metadata.id)).toBe(1);
  });

  it('keeps the message rows it wrote', async () => {
    const rec = await store.create({ title: 'T' });
    await store.appendMessage(rec.metadata.id, msg('hello'));
    await store.close();

    expect(await countRows('messages', rec.metadata.id)).toBe(1);
  });
});

describe('SessionStore — the flush interval is a real timer (IMP-039)', () => {
  it('flushes the journal without another append', async () => {
    const timed = new SessionStore(tmpDir, {
      journalFlushIntervalMs: 50,
      journalFlushThreshold: 1000,
    });
    try {
      const rec = await timed.create({ title: 'T' });
      await timed.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });

      // No further appends: the interval guarantee must still hold.
      await sleep(400);

      const entries = await readJournalEntries(tmpDir, rec.metadata.id);
      expect(entries).toHaveLength(0);
    } finally {
      await timed.close();
    }
  });
});

describe('SessionStore — sequence numbers are transactional (IMP-039)', () => {
  it('does not drop rows when two processes append at once', async () => {
    const other = new SessionStore(tmpDir);
    try {
      const rec = await store.create({ title: 'T' });
      const batch = async (s: SessionStore): Promise<unknown[]> =>
        Promise.all(
          Array.from({ length: 15 }, (_, i) => s.appendMessage(rec.metadata.id, msg(`m${i}`))),
        );

      // Two processes, one database: neither may silently drop a row.
      await Promise.all([batch(store), batch(other)]);

      const loaded = await store.load(rec.metadata.id);
      expect(loaded?.messages).toHaveLength(30);
    } finally {
      await other.close();
    }
  });

  it('opens one connection when several callers initialise at once', async () => {
    const fresh = new SessionStore(tmpDir);
    await Promise.all([fresh.init(), fresh.init(), fresh.init(), fresh.init()]);
    await fresh.close();

    // A connection that was opened and then dropped keeps a lock on the
    // file for the life of the process: the database would still be locked
    // here, and the session directory could never be removed.
    await expect(fsp.rm(path.join(tmpDir, 'helion.db'), { force: true })).resolves.toBeUndefined();
  });
});
