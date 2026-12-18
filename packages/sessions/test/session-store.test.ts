import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Message } from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db.js';
import { SessionStore } from '../src/index.js';

let tmpDir: string;
let store: SessionStore;

beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-sessions-'));
  store = new SessionStore(tmpDir);
});

afterEach(async () => {
  await store.close();
  await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const sampleMessages: Message[] = [
  { role: 'system', content: 'be brief' },
  { role: 'user', content: 'hello' },
  { role: 'assistant', content: 'hi there' },
];

describe('SessionStore — create / save / load', () => {
  it('creates a new session and persists it', async () => {
    const rec = await store.create({ title: 'Test', cwd: '/tmp', model: 'm1' });
    expect(rec.metadata.title).toBe('Test');
    expect(rec.messages).toEqual([]);
    const loaded = await store.load(rec.metadata.id);
    expect(loaded).not.toBeNull();
    expect(loaded?.metadata.id).toBe(rec.metadata.id);
  });

  it('persists git branch metadata on create and load', async () => {
    const rec = await store.create({
      title: 'branchy',
      originalBranch: 'main',
      currentBranch: 'helion/session-sess_abc',
    });
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.metadata.originalBranch).toBe('main');
    expect(loaded?.metadata.currentBranch).toBe('helion/session-sess_abc');
  });

  it('keeps original_branch stable across saves', async () => {
    const rec = await store.create({ originalBranch: 'main', currentBranch: 'helion/session-x' });
    await store.save({ ...rec, messages: sampleMessages });
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.metadata.originalBranch).toBe('main');
    expect(loaded?.metadata.currentBranch).toBe('helion/session-x');
  });

  it('saves messages', async () => {
    const rec = await store.create({ title: 'Test' });
    await store.save({ ...rec, messages: sampleMessages });
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.messages).toHaveLength(3);
    expect(loaded?.messages[2]?.content).toBe('hi there');
  });

  it('load returns null for missing session', async () => {
    expect(await store.load('nope')).toBeNull();
  });

  it('updates the updatedAt timestamp on save', async () => {
    const rec = await store.create({});
    const first = rec.metadata.updatedAt;
    await new Promise((r) => setTimeout(r, 5));
    await store.save(rec);
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.metadata.updatedAt).toBeGreaterThan(first);
  });

  it('rolls metadata back when saving the transcript fails', async () => {
    const rec = await store.create({ title: 'before' });
    await store.appendMany(rec.metadata.id, sampleMessages);
    const db = await openDatabase(path.join(tmpDir, 'helion.db'));
    try {
      db.exec(`CREATE TRIGGER fail_message_insert BEFORE INSERT ON messages
        BEGIN SELECT RAISE(ABORT, 'forced message save failure'); END`);
    } finally {
      db.close();
    }

    await expect(
      store.save({
        ...rec,
        metadata: { ...rec.metadata, title: 'after' },
        messages: [{ role: 'user', content: 'replacement' }],
      }),
    ).rejects.toThrow('forced message save failure');

    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.metadata.title).toBe('before');
    expect(loaded?.messages.map((message) => [message.role, message.content])).toEqual(
      sampleMessages.map((message) => [message.role, message.content]),
    );
  });
});

describe('SessionStore — appendMessage / appendMany', () => {
  it('appends a single message', async () => {
    const rec = await store.create({});
    await store.appendMessage(rec.metadata.id, { role: 'user', content: 'hi' });
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.messages).toHaveLength(1);
  });

  it('appends many messages atomically', async () => {
    const rec = await store.create({});
    await store.appendMany(rec.metadata.id, sampleMessages);
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.messages).toHaveLength(3);
  });

  it('appendMany with empty array is a no-op', async () => {
    const rec = await store.create({});
    await store.appendMany(rec.metadata.id, []);
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.messages).toEqual([]);
  });

  it('appendManyIfUnchanged appends when the loaded snapshot is still current', async () => {
    const rec = await store.create({});
    await store.appendMany(rec.metadata.id, sampleMessages);
    const loaded = await store.load(rec.metadata.id);
    const synthetic: Message = { role: 'tool', tool_call_id: 't1', name: 'read', content: 'x' };

    const appended = await store.appendManyIfUnchanged(rec.metadata.id, loaded?.messages ?? [], [
      synthetic,
    ]);

    expect(appended).not.toBeNull();
    const after = await store.load(rec.metadata.id);
    expect(after?.messages.at(-1)).toEqual(synthetic);
  });

  it('appendManyIfUnchanged refuses to append after a concurrent turn', async () => {
    const rec = await store.create({});
    await store.appendMany(rec.metadata.id, sampleMessages);
    const loaded = await store.load(rec.metadata.id);
    await store.appendMessage(rec.metadata.id, { role: 'user', content: 'newer turn' });

    const appended = await store.appendManyIfUnchanged(rec.metadata.id, loaded?.messages ?? [], [
      { role: 'tool', tool_call_id: 't1', name: 'read', content: 'x' },
    ]);

    expect(appended).toBeNull();
    const after = await store.load(rec.metadata.id);
    expect(after?.messages).toHaveLength(sampleMessages.length + 1);
    expect(after?.messages.at(-1)?.content).toBe('newer turn');
  });

  it('replaces a transcript only when the expected snapshot is still current', async () => {
    const rec = await store.create({});
    const original: Message[] = [
      { role: 'user', content: 'run tool' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'call-1', name: 'write', arguments: {} }],
      },
    ];
    await store.appendMany(rec.metadata.id, original);
    const loaded = await store.load(rec.metadata.id);
    const repaired: Message[] = [
      { role: 'user', content: 'run tool' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'call-1', name: 'write', arguments: {} }],
      },
      { role: 'tool', tool_call_id: 'call-1', name: 'write', content: 'interrupted' },
    ];

    expect(
      await store.replaceMessagesIfUnchanged(rec.metadata.id, loaded?.messages ?? [], repaired),
    ).toBe(true);
    await store.appendMessage(rec.metadata.id, { role: 'user', content: 'newer turn' });
    expect(
      await store.replaceMessagesIfUnchanged(rec.metadata.id, loaded?.messages ?? [], original),
    ).toBe(false);
    expect(
      (await store.load(rec.metadata.id))?.messages.map((message) => [
        message.role,
        message.content,
      ]),
    ).toEqual([
      ['user', 'run tool'],
      ['assistant', ''],
      ['tool', 'interrupted'],
      ['user', 'newer turn'],
    ]);
  });

  it('appendMessage auto-creates the session if it does not exist', async () => {
    await store.appendMessage('missing', { role: 'user', content: 'x' });
    const loaded = await store.load('missing');
    expect(loaded).not.toBeNull();
    expect(loaded?.messages).toHaveLength(1);
  });

  it('does not flush the buffered file journal when appending messages', async () => {
    const thick = new SessionStore(tmpDir, {
      journalFlushThreshold: 50,
      journalFlushIntervalMs: 0,
    });
    try {
      const rec = await thick.create({});
      await thick.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });
      await thick.appendMessage(rec.metadata.id, { role: 'user', content: 'hi' });
      await thick.appendMany(rec.metadata.id, [{ role: 'user', content: 'x' }]);

      const journalRaw = await fsp.readFile(
        path.join(tmpDir, `${rec.metadata.id}.journal`),
        'utf8',
      );
      expect(journalRaw).toContain('a.ts');
      expect(journalRaw).toContain('v1');

      const loaded = await thick.load(rec.metadata.id);
      expect(loaded?.messages).toHaveLength(2);
      expect(loaded?.fileJournal).toHaveLength(1);
      expect(loaded?.fileJournal[0]?.path).toBe('a.ts');
    } finally {
      await thick.close();
    }
  });
});

describe('SessionStore — file journal', () => {
  it('records file snapshots with auto-incrementing seq', async () => {
    const rec = await store.create({});
    const e1 = await store.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v1' });
    const e2 = await store.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'v2' });
    expect(e1.seq).toBe(1);
    expect(e2.seq).toBe(2);
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.fileJournal).toHaveLength(2);
  });
});

describe('SessionStore — compaction events', () => {
  it('records compaction events and updates the session summary', async () => {
    const rec = await store.create({});
    await store.appendCompaction(rec.metadata.id, {
      beforeTokens: 100_000,
      afterTokens: 5_000,
      summary: 'Earlier the user wanted X.',
    });
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.compactionEvents).toHaveLength(1);
    expect(loaded?.metadata.summary).toBe('Earlier the user wanted X.');
  });
});

describe('SessionStore — list and delete', () => {
  it('lists sessions sorted by updatedAt desc', async () => {
    const a = await store.create({ title: 'a' });
    await new Promise((r) => setTimeout(r, 5));
    const b = await store.create({ title: 'b' });
    await new Promise((r) => setTimeout(r, 5));
    const c = await store.create({ title: 'c' });
    const list = await store.list();
    expect(list.map((m) => m.id)).toEqual([c.metadata.id, b.metadata.id, a.metadata.id]);
  });

  it('deletes a session', async () => {
    const rec = await store.create({});
    expect(await store.delete(rec.metadata.id)).toBe(true);
    expect(await store.load(rec.metadata.id)).toBeNull();
  });

  it('returns false when deleting a missing session', async () => {
    expect(await store.delete('nope')).toBe(false);
  });

  it('skips temp files in listing', async () => {
    const rec = await store.create({});
    const tmp = path.join(tmpDir, `${rec.metadata.id}.json.tmp-123-456`);
    await fsp.writeFile(tmp, '{}', 'utf8');
    const list = await store.list();
    expect(list).toHaveLength(1);
  });
});

describe('SessionStore — replaceMessages', () => {
  it('replaces the message list', async () => {
    const rec = await store.create({});
    await store.appendMany(rec.metadata.id, sampleMessages);
    const newMsgs: Message[] = [{ role: 'user', content: 'fresh' }];
    await store.replaceMessages(rec.metadata.id, newMsgs);
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.messages).toEqual(newMsgs);
  });
});

describe('SessionStore — replay persistence (Phase 9-F)', () => {
  it('appends and loads replay lines', async () => {
    const rec = await store.create({});
    await store.appendReplayLine(rec.metadata.id, '{"t":0,"event":"x"}');
    await store.appendReplayLines(rec.metadata.id, ['{"t":1,"event":"y"}', '{"t":2,"event":"z"}']);
    const lines = await store.loadReplayLines(rec.metadata.id);
    expect(lines).toHaveLength(3);
    await expect(store.hasReplay(rec.metadata.id)).resolves.toBe(true);
  });

  it('returns null for sessions without replay data', async () => {
    const rec = await store.create({});
    expect(await store.loadReplayLines(rec.metadata.id)).toBeNull();
    expect(await store.hasReplay(rec.metadata.id)).toBe(false);
  });

  it('deletes the replay file with the session', async () => {
    const rec = await store.create({});
    await store.appendReplayLine(rec.metadata.id, 'line');
    expect(await store.hasReplay(rec.metadata.id)).toBe(true);
    await store.delete(rec.metadata.id);
    expect(await store.hasReplay(rec.metadata.id)).toBe(false);
  });

  it('survives close and reopen', async () => {
    const rec = await store.create({});
    await store.appendReplayLine(rec.metadata.id, '{"t":0,"event":"x"}');
    const store2 = new SessionStore(tmpDir);
    const lines = await store2.loadReplayLines(rec.metadata.id);
    expect(lines).toEqual(['{"t":0,"event":"x"}']);
    await store2.close();
  });
});

describe('SessionStore — persistence roundtrip', () => {
  it('survives close and reopen', async () => {
    const rec = await store.create({ title: 'roundtrip' });
    await store.appendMany(rec.metadata.id, sampleMessages);
    await store.appendFileSnapshot(rec.metadata.id, { path: 'a.ts', content: 'x' });

    const store2 = new SessionStore(tmpDir);
    const loaded = await store2.load(rec.metadata.id);
    expect(loaded?.messages).toHaveLength(3);
    expect(loaded?.fileJournal).toHaveLength(1);
    expect(loaded?.metadata.title).toBe('roundtrip');
    await store2.close();
  });
});
