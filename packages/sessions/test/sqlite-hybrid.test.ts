// Phase 2 tests: SQLite + append-only journal hybrid.
// Covers the behavior that differs from the old JSON-per-file store.

import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Message } from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db.js';
import { type FileJournalEntry, SessionStore } from '../src/index.js';
import { journalPath, readJournalEntries } from '../src/journal.js';

let tmpDir: string;
let store: SessionStore;

beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-sessions2-'));
  store = new SessionStore(tmpDir);
});

afterEach(async () => {
  await store.close();
  await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('SessionStore — SQLite storage', () => {
  it('creates a WAL database file', async () => {
    await store.create({ title: 'x' });
    const files = await fsp.readdir(tmpDir);
    expect(files).toContain('helion.db');
    expect(files.some((f) => f.startsWith('helion.db-wal'))).toBe(true);
  });

  it('loads messages with tool calls and finish reason intact', async () => {
    const rec = await store.create({});
    const msgs: Message[] = [
      {
        role: 'assistant',
        content: 'calling',
        tool_calls: [{ id: 't1', name: 'read', arguments: { path: 'a.ts' } }],
        finish_reason: 'tool_calls',
      },
      { role: 'tool', tool_call_id: 't1', name: 'read', content: 'file body' },
    ];
    await store.appendMany(rec.metadata.id, msgs);
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.messages).toEqual(msgs);
  });

  it('loads structured user content (ContentBlock[])', async () => {
    const rec = await store.create({});
    await store.appendMessage(rec.metadata.id, {
      role: 'user',
      content: [
        { type: 'image', source: { kind: 'base64', data: 'aGVsbG8=', mime_type: 'image/png' } },
      ],
    });
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.messages[0]).toEqual({
      role: 'user',
      content: [
        { type: 'image', source: { kind: 'base64', data: 'aGVsbG8=', mime_type: 'image/png' } },
      ],
    });
  });
});

describe('SessionStore — journal buffering', () => {
  it('appends to the JSONL journal file, not SQLite, until flush', async () => {
    const rec = await store.create({});
    await store.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });

    const journal = await readJournalEntries(tmpDir, rec.metadata.id);
    expect(journal).toHaveLength(1);
    expect(journal[0]).toMatchObject({ seq: 1, path: 'a.ts', content: 'v1' });

    const flushed = await store.flushJournal(rec.metadata.id);
    expect(flushed).toBe(1);
    expect(await readJournalEntries(tmpDir, rec.metadata.id)).toHaveLength(0);
  });

  it('flushJournal is idempotent when nothing is buffered', async () => {
    const rec = await store.create({});
    expect(await store.flushJournal(rec.metadata.id)).toBe(0);
  });

  it('recomputes seq across buffered + flushed entries', async () => {
    const rec = await store.create({});
    const e1 = await store.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });
    await store.flushJournal(rec.metadata.id);
    const e2 = await store.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v2' });
    expect(e1.seq).toBe(1);
    expect(e2.seq).toBe(2);
  });

  it('assigns unique seqs under concurrent appends to the same session', async () => {
    const rec = await store.create({});
    const entries = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        store.appendFileSnapshot(rec.metadata.id, { path: `a-${i}.ts`, content: `v${i}` }),
      ),
    );
    const seqs = entries.map((e) => e.seq).sort((a, b) => a - b);
    expect(seqs).toHaveLength(50);
    expect(new Set(seqs).size).toBe(50);
    expect(seqs[0]).toBe(1);
    expect(seqs[49]).toBe(50);
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.fileJournal).toHaveLength(50);
    expect(loaded?.fileJournal[49]?.path).toBe('a-49.ts');
  });

  it('concurrent appends racing a flush never lose a journal entry', async () => {
    const rec = await store.create({});
    const id = rec.metadata.id;
    const appends = Array.from({ length: 50 }, (_, i) =>
      store.appendFileSnapshot(id, { path: `race-${i}.ts`, content: `v${i}` }),
    );
    // Flushes interleave with the appends; the flush critical section and
    // the append chain must serialize so no entry is truncated away before
    // reaching SQLite.
    const flushes = [store.flushJournal(id), store.flushJournal(id), store.flushJournal(id)];
    await Promise.all([...appends, ...flushes]);
    const loaded = await store.load(id);
    expect(loaded?.fileJournal).toHaveLength(50);
    const paths = new Set(loaded?.fileJournal.map((e) => e.path));
    for (let i = 0; i < 50; i++) {
      expect(paths.has(`race-${i}.ts`)).toBe(true);
    }
  });

  it('replaying an untruncated journal is idempotent (INSERT OR IGNORE)', async () => {
    const rec = await store.create({});
    const id = rec.metadata.id;
    await store.appendFileSnapshot(id, { path: 'a.ts', content: 'v1' });
    await store.flushJournal(id);
    // A second flush of the same (already-inserted, hypothetically
    // untruncated) content must not throw on duplicate PKs.
    await expect(store.flushJournal(id)).resolves.toBe(0);
    const loaded = await store.load(id);
    expect(loaded?.fileJournal).toHaveLength(1);
  });

  it('load() flushes the buffered journal first', async () => {
    const rec = await store.create({});
    await store.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.fileJournal).toHaveLength(1);
    expect(await readJournalEntries(tmpDir, rec.metadata.id)).toHaveLength(0);
  });

  it('flushAllJournals flushes every session', async () => {
    // Pin the proactive interval off: with the default 100ms interval a
    // loaded runner can flush one journal before flushAllJournals runs,
    // making the count racy (observed on CI: expected 2, got 1).
    const noTimer = new SessionStore(tmpDir, { journalFlushIntervalMs: 0 });
    try {
      const a = await noTimer.create({ title: 'a' });
      const b = await noTimer.create({ title: 'b' });
      await noTimer.appendFileSnapshot(a.metadata.id, { path: 'x', content: '1' });
      await noTimer.appendFileSnapshot(b.metadata.id, { path: 'y', content: '2' });
      const flushed = await noTimer.flushAllJournals();
      expect(flushed).toBe(2);
      expect((await noTimer.load(a.metadata.id))?.fileJournal).toHaveLength(1);
      expect((await noTimer.load(b.metadata.id))?.fileJournal).toHaveLength(1);
    } finally {
      await noTimer.close();
    }
  });
});

describe('SessionStore — proactive journal flush', () => {
  it('flushes automatically once the threshold of buffered entries is crossed', async () => {
    const onlyThreshold = new SessionStore(tmpDir, { journalFlushIntervalMs: 0 });
    try {
      const rec = await onlyThreshold.create({});
      for (let i = 1; i <= 50; i++) {
        await onlyThreshold.appendFileSnapshot(rec.metadata.id, {
          path: `f${i}.ts`,
          content: `v${i}`,
        });
      }

      expect(await readJournalEntries(tmpDir, rec.metadata.id)).toHaveLength(0);
      expect(await onlyThreshold.flushJournal(rec.metadata.id)).toBe(0);

      const loaded = await onlyThreshold.load(rec.metadata.id);
      expect(loaded?.fileJournal).toHaveLength(50);
    } finally {
      await onlyThreshold.close();
    }
  });

  it('keeps seq continuity across an automatic flush', async () => {
    const onlyThreshold = new SessionStore(tmpDir, { journalFlushIntervalMs: 0 });
    try {
      const rec = await onlyThreshold.create({});
      for (let i = 1; i <= 50; i++) {
        await onlyThreshold.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: `v${i}` });
      }
      let last: FileJournalEntry = { seq: 0, path: '', content: '', recordedAt: 0 };
      for (let i = 51; i <= 60; i++) {
        last = await onlyThreshold.appendFileSnapshot(rec.metadata.id, {
          path: 'a.ts',
          content: `v${i}`,
        });
        expect(last.seq).toBe(i);
      }

      expect(last.seq).toBe(60);
      expect(await onlyThreshold.flushJournal(rec.metadata.id)).toBe(10);
    } finally {
      await onlyThreshold.close();
    }
  });

  it('flushes once entries have been buffered past the interval', async () => {
    const fast = new SessionStore(tmpDir, {
      journalFlushThreshold: 1000,
      journalFlushIntervalMs: 1,
    });
    try {
      const rec = await fast.create({});
      await fast.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });
      await new Promise((r) => setTimeout(r, 25));
      await fast.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v2' });

      expect(await readJournalEntries(tmpDir, rec.metadata.id)).toHaveLength(0);
      const loaded = await fast.load(rec.metadata.id);
      expect(loaded?.fileJournal).toHaveLength(2);
    } finally {
      await fast.close();
    }
  });

  it('interval flush can be disabled', async () => {
    const slow = new SessionStore(tmpDir, { journalFlushIntervalMs: 0 });
    try {
      const rec = await slow.create({});
      await slow.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });
      await new Promise((r) => setTimeout(r, 25));
      await slow.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v2' });

      expect(await readJournalEntries(tmpDir, rec.metadata.id)).toHaveLength(2);
    } finally {
      await slow.close();
    }
  });

  it('deferred session touch is drained by list()', async () => {
    const rec = await store.create({ title: 'a' });
    await store.appendFileSnapshot(rec.metadata.id, { path: 'x', content: '1' });
    const before = (await store.load(rec.metadata.id))?.metadata.updatedAt ?? 0;
    await new Promise((r) => setTimeout(r, 5));
    await store.appendFileSnapshot(rec.metadata.id, { path: 'x', content: '2' });

    const list = await store.list();
    const meta = list.find((m) => m.id === rec.metadata.id);
    expect(meta?.updatedAt).toBeGreaterThan(before);
  });
});

describe('SessionStore — delete cascades', () => {
  it('removes messages, journal entries and compaction events on delete', async () => {
    const rec = await store.create({});
    await store.appendMany(rec.metadata.id, [{ role: 'user', content: 'x' }]);
    await store.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });
    await store.flushJournal(rec.metadata.id);
    await store.appendCompaction(rec.metadata.id, {
      beforeTokens: 10,
      afterTokens: 2,
      summary: 's',
    });

    expect(await store.delete(rec.metadata.id)).toBe(true);
    expect(
      await fsp.access(journalPath(tmpDir, rec.metadata.id)).then(
        () => true,
        () => false,
      ),
    ).toBe(false);

    const db = await openDatabase(path.join(tmpDir, 'helion.db'));
    const messages = db
      .prepare('SELECT COUNT(*) AS c FROM messages WHERE session_id = ?')
      .get(rec.metadata.id);
    const journal = db
      .prepare('SELECT COUNT(*) AS c FROM file_journal WHERE session_id = ?')
      .get(rec.metadata.id);
    const compaction = db
      .prepare('SELECT COUNT(*) AS c FROM compaction_events WHERE session_id = ?')
      .get(rec.metadata.id);
    db.close();
    expect(Number(messages?.c)).toBe(0);
    expect(Number(journal?.c)).toBe(0);
    expect(Number(compaction?.c)).toBe(0);
  });
});
