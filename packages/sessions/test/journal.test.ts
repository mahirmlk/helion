import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  appendJournalEntry,
  journalPath,
  parseJournalLine,
  readJournalEntries,
  removeJournal,
  truncateJournal,
} from '../src/journal.js';

let dir: string;
let seq: number;
beforeEach(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-journal-'));
  seq = 0;
});
afterEach(async () => {
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const nextSeq = (): number => {
  seq += 1;
  return seq;
};

describe('journal durability', () => {
  it('appends and reads back entries in order', async () => {
    await appendJournalEntry(dir, 's1', { path: 'a.ts', content: 'one' }, nextSeq);
    await appendJournalEntry(dir, 's1', { path: 'b.ts', content: 'two' }, nextSeq);
    const entries = await readJournalEntries(dir, 's1');
    expect(entries.map((e) => e.path)).toEqual(['a.ts', 'b.ts']);
    expect(entries.map((e) => e.seq)).toEqual([1, 2]);
  });

  it('returns [] for a session with no journal file', async () => {
    await expect(readJournalEntries(dir, 'missing')).resolves.toEqual([]);
  });

  it('skips corrupt lines instead of failing the read', async () => {
    await appendJournalEntry(dir, 's1', { path: 'a.ts', content: 'ok' }, nextSeq);
    await fsp.appendFile(journalPath(dir, 's1'), 'this is not json\n{"seq":', 'utf8');
    const entries = await readJournalEntries(dir, 's1');
    expect(entries).toHaveLength(1);
    expect(entries[0]!.path).toBe('a.ts');
  });

  it('parseJournalLine rejects malformed input', async () => {
    expect(parseJournalLine('')).toBeNull();
    expect(parseJournalLine('nope')).toBeNull();
    expect(parseJournalLine('{"seq":1}')).toBeNull();
  });

  it('truncateJournal empties the log without throwing', async () => {
    await appendJournalEntry(dir, 's1', { path: 'a.ts', content: 'x' }, nextSeq);
    await truncateJournal(dir, 's1');
    await expect(readJournalEntries(dir, 's1')).resolves.toEqual([]);
  });

  it('truncateJournal on a missing log does not throw', async () => {
    await expect(truncateJournal(dir, 'nope')).resolves.toBeUndefined();
  });

  it('removeJournal deletes the log file', async () => {
    await appendJournalEntry(dir, 's1', { path: 'a.ts', content: 'x' }, nextSeq);
    await removeJournal(dir, 's1');
    await expect(readJournalEntries(dir, 's1')).resolves.toEqual([]);
  });
});
