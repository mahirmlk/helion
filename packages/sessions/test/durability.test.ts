import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Message } from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionStore } from '../src/index.js';
import * as journal from '../src/journal.js';
import { readJournalEntries } from '../src/journal.js';

/**
 * Every database the store opens.
 *
 * The count is what shows a leaked connection: on POSIX an open file can
 * still be unlinked, so the lock a leak leaves behind is invisible there.
 */
const { openedDatabases, closedDatabases, databaseOpenGate, databaseInitFailure } = vi.hoisted(
  () => ({
    openedDatabases: [] as string[],
    closedDatabases: [] as string[],
    databaseOpenGate: { promise: null as Promise<void> | null },
    databaseInitFailure: { enabled: false },
  }),
);

vi.mock('../src/db.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/db.js')>();
  return {
    ...actual,
    openDatabase: async (dbPath: string) => {
      openedDatabases.push(dbPath);
      if (databaseOpenGate.promise) await databaseOpenGate.promise;
      const db = await actual.openDatabase(dbPath);
      const exec = db.exec.bind(db);
      const close = db.close.bind(db);
      db.exec = (sql: string) => {
        if (databaseInitFailure.enabled) {
          databaseInitFailure.enabled = false;
          throw new Error('forced database initialization failure');
        }
        exec(sql);
      };
      db.close = () => {
        closedDatabases.push(dbPath);
        close();
      };
      return db;
    },
  };
});

const { openDatabase } = await import('../src/db.js');

let tmpDir: string;
let store: SessionStore;

/** The store module, as a URL a child process can import. */
const storeModuleUrl = pathToFileURL(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'index.ts'),
).href;

/**
 * The runtime for a child process.
 *
 * Bun runs the TypeScript source directly. Node cannot: the store uses
 * parameter properties, which its type-stripping mode does not support.
 */
const childRuntime = process.platform === 'win32' ? 'bun.exe' : 'bun';

beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-sessions-durability-'));
  openedDatabases.length = 0;
  closedDatabases.length = 0;
  databaseOpenGate.promise = null;
  databaseInitFailure.enabled = false;
  store = new SessionStore(tmpDir);
});

afterEach(async () => {
  await store.close();
  await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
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

async function setJournalInsertFailure(enabled: boolean): Promise<void> {
  const db = await openDatabase(path.join(tmpDir, 'helion.db'));
  try {
    db.exec(
      enabled
        ? `CREATE TRIGGER fail_journal_insert BEFORE INSERT ON file_journal
           BEGIN SELECT RAISE(ABORT, 'forced journal flush failure'); END;`
        : 'DROP TRIGGER IF EXISTS fail_journal_insert',
    );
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

  it('close waits for an in-flight initialization before releasing the store', async () => {
    let releaseOpen: (() => void) | undefined;
    databaseOpenGate.promise = new Promise<void>((resolve) => {
      releaseOpen = resolve;
    });
    const initializing = store.init();
    while (openedDatabases.length === 0) await sleep(1);

    const closing = store.close();
    releaseOpen?.();
    await Promise.all([initializing, closing]);
    databaseOpenGate.promise = null;

    await store.create({ title: 'reopened' });
    expect(openedDatabases).toHaveLength(2);
  });

  it('closes the database when initialization fails after opening it', async () => {
    databaseInitFailure.enabled = true;

    await expect(store.init()).rejects.toThrow('forced database initialization failure');

    expect(closedDatabases).toEqual([path.join(tmpDir, 'helion.db')]);
    await expect(store.init()).resolves.toBeUndefined();
    expect(openedDatabases).toHaveLength(2);
  });

  it('keeps the message rows it wrote', async () => {
    const rec = await store.create({ title: 'T' });
    await store.appendMessage(rec.metadata.id, msg('hello'));
    await store.close();

    expect(await countRows('messages', rec.metadata.id)).toBe(1);
  });

  it('reports a failed journal flush and keeps the durable append log', async () => {
    const rec = await store.create({ title: 'T' });
    await store.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });
    await setJournalInsertFailure(true);

    await expect(store.close()).rejects.toThrow('forced journal flush failure');

    expect(await readJournalEntries(tmpDir, rec.metadata.id)).toHaveLength(1);
    expect(await countRows('file_journal', rec.metadata.id)).toBe(0);
    await setJournalInsertFailure(false);

    store = new SessionStore(tmpDir);
    const recovered = await store.load(rec.metadata.id);
    expect(recovered?.fileJournal.map((entry) => entry.path)).toEqual(['a.ts']);
  });

  it('load surfaces a journal flush error instead of returning stale data', async () => {
    const rec = await store.create({ title: 'T' });
    await store.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });
    await setJournalInsertFailure(true);

    await expect(store.load(rec.metadata.id)).rejects.toThrow('forced journal flush failure');
    await expect(store.list()).rejects.toThrow('forced journal flush failure');
    expect(await readJournalEntries(tmpDir, rec.metadata.id)).toHaveLength(1);
    await setJournalInsertFailure(false);
  });

  it('commits journal rows before attempting to truncate the append log', async () => {
    const rec = await store.create({ title: 'T' });
    await store.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });
    vi.spyOn(journal, 'rewriteJournal').mockRejectedValue(new Error('forced truncate failure'));

    await expect(store.flushJournal(rec.metadata.id)).rejects.toThrow('forced truncate failure');

    expect(await countRows('file_journal', rec.metadata.id)).toBe(1);
    expect(await readJournalEntries(tmpDir, rec.metadata.id)).toHaveLength(1);
    vi.restoreAllMocks();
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
    // Two *processes*, not two connections in one process: the read of the
    // maximum and the insert that uses it have to be separated by the
    // operating system, or nothing races at all.
    const rec = await store.create({ title: 'T' });
    const script = path.join(tmpDir, 'append.mjs');
    await fsp.writeFile(
      script,
      [
        `import { SessionStore } from ${JSON.stringify(storeModuleUrl)};`,
        `const store = new SessionStore(${JSON.stringify(tmpDir)});`,
        `const id = ${JSON.stringify(rec.metadata.id)};`,
        'const count = Number(process.argv[2]);',
        'for (let i = 0; i < count; i++) {',
        "  await store.appendMessage(id, { role: 'assistant', content: 'm' + i, finish_reason: 'stop' });",
        '}',
        'await store.close();',
      ].join('\n'),
      'utf8',
    );

    const run = (count: number): Promise<void> =>
      new Promise((resolve, reject) => {
        const child = spawn(childRuntime, [script, String(count)], {
          stdio: ['ignore', 'ignore', 'pipe'],
        });
        let stderr = '';
        child.stderr?.on('data', (chunk: Buffer) => {
          stderr += chunk.toString();
        });
        child.on('error', reject);
        child.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`child exited with ${code}: ${stderr}`));
        });
      });

    // Both children append at the same time, and this process appends too.
    await Promise.all([run(25), run(25)]);
    await Promise.all(
      Array.from({ length: 25 }, (_, i) => store.appendMessage(rec.metadata.id, msg(`m${i}`))),
    );

    const loaded = await store.load(rec.metadata.id);
    // Every row is there: none was dropped on a sequence collision.
    expect(loaded?.messages).toHaveLength(75);

    // The sequence numbers are contiguous: a collision would have left a
    // gap where the second insert failed on the primary key.
    const db = await openDatabase(path.join(tmpDir, 'helion.db'));
    try {
      const rows = db
        .prepare('SELECT seq FROM messages WHERE session_id = ? ORDER BY seq')
        .all(rec.metadata.id) as Array<{ seq: number }>;
      expect(rows.map((r) => r.seq)).toEqual(Array.from({ length: 75 }, (_, i) => i + 1));
    } finally {
      db.close();
    }
  });

  it('gives every journal entry its own sequence number', async () => {
    const rec = await store.create({ title: 'T' });
    const script = path.join(tmpDir, 'snapshot.mjs');
    await fsp.writeFile(
      script,
      [
        `import { SessionStore } from ${JSON.stringify(storeModuleUrl)};`,
        `const store = new SessionStore(${JSON.stringify(tmpDir)});`,
        `const id = ${JSON.stringify(rec.metadata.id)};`,
        'const count = Number(process.argv[2]);',
        'for (let i = 0; i < count; i++) {',
        "  await store.appendFileSnapshot(id, { path: 'f' + i + '.ts', content: 'v' + i });",
        '}',
        'await store.close();',
      ].join('\n'),
      'utf8',
    );

    const run = (count: number): Promise<void> =>
      new Promise((resolve, reject) => {
        const child = spawn(childRuntime, [script, String(count)], {
          stdio: ['ignore', 'ignore', 'pipe'],
        });
        let stderr = '';
        child.stderr?.on('data', (chunk: Buffer) => {
          stderr += chunk.toString();
        });
        child.on('error', reject);
        child.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`child exited with ${code}: ${stderr}`));
        });
      });

    await Promise.all([run(8), run(8)]);

    const loaded = await store.load(rec.metadata.id);
    // Two entries with the same sequence number would be dropped by the
    // flush, so the count is the check: every snapshot survived.
    expect(loaded?.fileJournal).toHaveLength(16);
    const seqs = loaded?.fileJournal.map((e) => e.seq) ?? [];
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  it('opens one connection when several callers initialise at once', async () => {
    const fresh = new SessionStore(tmpDir);
    await Promise.all([fresh.init(), fresh.init(), fresh.init(), fresh.init()]);
    await fresh.close();

    // A connection that was opened and then dropped keeps a lock on the
    // file for the life of the process. On Windows that means the file
    // cannot be removed; on POSIX the file can be unlinked, so the lock is
    // invisible there. The count is the check that holds everywhere: one
    // initialization, one connection.
    expect(openedDatabases).toHaveLength(1);
    await expect(fsp.rm(path.join(tmpDir, 'helion.db'), { force: true })).resolves.toBeUndefined();
  });
});
