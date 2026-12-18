// Append-only journal log for file snapshots.
//
// Item 10 of SCALING.md: "Every successful write also appends to the session's
// file_journal table" is a write bottleneck under rapid edits. Instead of a
// synchronous SQLite write per edit, each snapshot is appended to a JSONL log
// (a cheap sequential write) and the log is batched into SQLite on flush.
//
// Layout: one JSON object per line, `<dir>/<id>.journal`:
//   {"t":"fs","seq":1,"path":"a.ts","content":"v1","recordedAt":123}
//
// The log is the fast write path; SQLite is the durable queryable snapshot.
// `flush()` is idempotent and truncates the log only after a successful batch.

import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { FileJournalEntry } from './types.js';

export type JournalEntry = {
  seq: number;
  path: string;
  content: string;
  previousExists?: boolean;
  nextContent?: string;
  nextExists?: boolean;
  recordedAt: number;
};

const JOURNAL_SUFFIX = '.journal';
const JOURNAL_TMP_SUFFIX = '.journal.tmp-';

export function journalPath(dir: string, sessionId: string): string {
  return path.join(dir, `${sessionId}${JOURNAL_SUFFIX}`);
}

export function isJournalFile(name: string): boolean {
  return name.endsWith(JOURNAL_SUFFIX) && !name.includes(JOURNAL_TMP_SUFFIX);
}

export function journalSessionId(name: string): string {
  return name.slice(0, -JOURNAL_SUFFIX.length);
}

export function serializeJournalEntry(e: JournalEntry): string {
  return JSON.stringify({
    t: 'fs',
    seq: e.seq,
    path: e.path,
    content: e.content,
    ...(e.previousExists !== undefined ? { previousExists: e.previousExists } : {}),
    ...(e.nextExists !== undefined ? { nextExists: e.nextExists } : {}),
    ...(e.nextContent !== undefined ? { nextContent: e.nextContent } : {}),
    recordedAt: e.recordedAt,
  });
}

export function parseJournalLine(line: string): JournalEntry | null {
  const trimmed = line.trim();
  if (trimmed === '') return null;
  try {
    const obj = JSON.parse(trimmed) as {
      t?: unknown;
      seq?: unknown;
      path?: unknown;
      content?: unknown;
      previousExists?: unknown;
      nextExists?: unknown;
      nextContent?: unknown;
      recordedAt?: unknown;
    };
    if (obj.t !== 'fs') return null;
    if (
      typeof obj.seq !== 'number' ||
      typeof obj.path !== 'string' ||
      typeof obj.content !== 'string'
    ) {
      return null;
    }
    return {
      seq: obj.seq,
      path: obj.path,
      content: obj.content,
      ...(typeof obj.previousExists === 'boolean' ? { previousExists: obj.previousExists } : {}),
      ...(typeof obj.nextExists === 'boolean' ? { nextExists: obj.nextExists } : {}),
      ...(typeof obj.nextContent === 'string' ? { nextContent: obj.nextContent } : {}),
      recordedAt: typeof obj.recordedAt === 'number' ? obj.recordedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

/** Appends one entry to the journal log. Returns the entry (with assigned seq). */
export async function appendJournalEntry(
  dir: string,
  sessionId: string,
  entry: Omit<JournalEntry, 'seq' | 'recordedAt'>,
  nextSeq: () => number,
): Promise<FileJournalEntry> {
  const full: JournalEntry = { seq: nextSeq(), recordedAt: Date.now(), ...entry };
  const line = `${serializeJournalEntry(full)}\n`;
  const handle = await fsp.open(journalPath(dir, sessionId), 'a');
  try {
    await handle.writeFile(line, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  return full;
}

/** Reads all entries currently buffered in the log (not yet flushed to SQLite). */
export async function readJournalEntries(dir: string, sessionId: string): Promise<JournalEntry[]> {
  const p = journalPath(dir, sessionId);
  let raw: string;
  try {
    raw = await fsp.readFile(p, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  const out: JournalEntry[] = [];
  for (const line of raw.split('\n')) {
    const e = parseJournalLine(line);
    if (e) out.push(e);
  }
  return out;
}

/**
 * Rewrites the log atomically (write-tmp-then-rename). Used after a successful
 * SQLite flush to drop the consumed entries.
 *
 * A failed rename (e.g. Windows rename-while-open under an AV scanner) leaves
 * the journal untruncated — harmless, since replays are idempotent
 * (`INSERT OR IGNORE`) — but the tmp file is removed so orphans don't pile up.
 * Never throws: a truncate failure must not fail the flush that already
 * committed its rows.
 */
export async function truncateJournal(dir: string, sessionId: string): Promise<void> {
  await rewriteJournal(dir, sessionId, []);
}

/**
 * Atomically replaces the log with exactly `entries` (write-tmp-then-
 * rename). Used by the flush's second phase to drop only the entries it
 * just committed, preserving any a concurrent process appended in the
 * meantime — a blind truncate-to-empty would erase those. A failed
 * rename leaves the original log in place (replay is idempotent).
 */
export async function rewriteJournal(
  dir: string,
  sessionId: string,
  entries: readonly JournalEntry[],
): Promise<void> {
  const p = journalPath(dir, sessionId);
  const tmp = `${p}${JOURNAL_TMP_SUFFIX}${process.pid}-${Date.now()}`;
  const content = entries.map((e) => `${serializeJournalEntry(e)}\n`).join('');
  await fsp.writeFile(tmp, content, 'utf8');
  try {
    await fsp.rename(tmp, p);
  } catch {
    await fsp.unlink(tmp).catch(() => {});
  }
}

export async function removeJournal(dir: string, sessionId: string): Promise<void> {
  await fsp.unlink(journalPath(dir, sessionId)).catch(() => {});
}
