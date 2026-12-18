// SQLite + append-only log hybrid session store.
//
// Phase 2 of SCALING.md (item 10): replaces the JSON-per-session file store
// with:
//   - SQLite (WAL mode) as the durable, queryable store for sessions,
//     messages, and compaction events
//   - an append-only JSONL journal for the high-frequency file-snapshot path
//     (batch-flushed into SQLite either proactively — every N buffered writes
//     or every `journalFlushIntervalMs` — or on `flush()` / `load()` / `close()`)
//
// The journal is the store's own log: `appendFileSnapshot` writes to it and
// `flushJournal` moves it into the database. `save()` writes the transcript
// and merges the record's journal rows in; it does not consume the file.
//
// This keeps the same public API as the old file-backed store, so existing
// callers and tests keep working. Old `<id>.json` session files are left
// untouched on disk (migration is out of scope for this phase).

import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ContentBlock, Message } from '@helion/agent-core';
import {
  type AuditVerification,
  type SecurityAuditEvent,
  type SecurityAuditRecord,
  appendAuditRecord,
  readAuditRecords,
  deleteAuditLog as removeAuditLog,
  verifyAuditLog,
} from './audit.js';
import { type SqliteDatabase, type SqliteRow, type SqliteStatement, openDatabase } from './db.js';
import {
  appendJournalEntry,
  isJournalFile,
  journalSessionId,
  readJournalEntries,
  removeJournal,
  rewriteJournal,
} from './journal.js';
import type {
  CompactionEvent,
  CreateOptions,
  FileJournalEntry,
  SessionMetadata,
  SessionOutcomeInput,
  SessionRecord,
} from './types.js';

export type {
  CompactionEvent,
  CreateOptions,
  FileJournalEntry,
  SessionMetadata,
  SessionOutcomeInput,
  SessionRecord,
};
export { SessionMutationJournal } from './file-journal.js';
export type {
  AuditCategory,
  AuditOutcome,
  AuditState,
  AuditVerification,
  SecurityAuditEvent,
  SecurityAuditRecord,
} from './audit.js';

export type SessionStoreOptions = {
  /** Proactively flush a session's journal once this many entries are buffered. Default 50. */
  journalFlushThreshold?: number;
  /**
   * Proactively flush a session's journal when entries have been buffered for
   * at least this many milliseconds. Set to 0 to disable interval flushes.
   * Default 100.
   */
  journalFlushIntervalMs?: number;
};

const SCHEMA_VERSION = 5;

const DEFAULT_FLUSH_THRESHOLD = 50;
const DEFAULT_FLUSH_INTERVAL_MS = 100;

const CREATE_SQL = `
  CREATE TABLE IF NOT EXISTS schema_version (
    version INTEGER PRIMARY KEY
  );
  INSERT INTO schema_version (version) VALUES (${SCHEMA_VERSION})
    ON CONFLICT(version) DO NOTHING;

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    cwd TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    summary TEXT,
    original_branch TEXT,
    current_branch TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    last_outcome TEXT,
    last_outcome_reason TEXT,
    last_checks TEXT,
    last_outcome_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS messages (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    tool_calls TEXT,
    tool_call_id TEXT,
    tool_name TEXT,
    finish_reason TEXT,
    PRIMARY KEY (session_id, seq)
  );

  CREATE TABLE IF NOT EXISTS compaction_events (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    before_tokens INTEGER NOT NULL,
    after_tokens INTEGER NOT NULL,
    summary TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, seq)
  );

  CREATE TABLE IF NOT EXISTS file_journal (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    path TEXT NOT NULL,
    content TEXT NOT NULL,
    previous_exists INTEGER NOT NULL DEFAULT 1,
    next_content TEXT,
    next_exists INTEGER NOT NULL DEFAULT 1,
    recorded_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, seq)
  );

  CREATE TABLE IF NOT EXISTS journal_seq (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    next_seq INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, seq);
  CREATE INDEX IF NOT EXISTS idx_file_journal_session ON file_journal(session_id, seq);
  CREATE INDEX IF NOT EXISTS idx_compaction_session ON compaction_events(session_id, seq);
`;

type Statements = {
  upsertSession: SqliteStatement;
  touchSession: SqliteStatement;
  updateSummary: SqliteStatement;
  insertMessage: SqliteStatement;
  insertCompaction: SqliteStatement;
  insertJournal: SqliteStatement;
  deleteMessages: SqliteStatement;
  deleteCompaction: SqliteStatement;
  deleteSession: SqliteStatement;
  /**
   * The sequence-number queries.
   *
   * They are prepared once, like every other statement: a statement
   * prepared per call is never finalized, and an unfinalized statement
   * keeps the database open — the file stays locked after `close()`.
   */
  nextMessageSeq: SqliteStatement;
  nextJournalSeq: SqliteStatement;
  nextCompactionSeq: SqliteStatement;
  /**
   * The journal's sequence counter.
   *
   * The counter is what makes a journal entry's number unique across
   * processes: it is reserved in the database, under the write lock,
   * before the entry is written to the file. Reading the file's maximum
   * instead would race — two processes could compute the same number, the
   * file would hold two entries with one number, and the flush would
   * silently drop one of them.
   */
  getJournalSeq: SqliteStatement;
  setJournalSeq: SqliteStatement;
};

export class SessionStore {
  private db: SqliteDatabase | null = null;
  private stmt: Statements | null = null;

  private readonly opts: { journalFlushThreshold: number; journalFlushIntervalMs: number };
  private readonly pendingTouch = new Map<string, number>();
  private readonly pendingJournal = new Map<string, number>();
  private readonly lastJournalFlush = new Map<string, number>();
  private readonly journalSeq = new Map<string, number>();
  private readonly journalAppendChains = new Map<string, Promise<unknown>>();
  /** Serializes audit appends per session; each append reads the tail under the file lock. */
  private readonly auditChains = new Map<string, Promise<unknown>>();
  private flushChain: Promise<void> = Promise.resolve();
  /** The in-flight initialization, shared by concurrent callers. */
  private initPromise: Promise<void> | null = null;
  /** The timer that keeps the documented flush interval. */
  private flushTimer: NodeJS.Timeout | null = null;
  /** The directory the store was asked to use. */
  private readonly requestedDir: string;
  /** The directory it ended up using, when the requested one was unusable. */
  private activeDir: string | null = null;

  constructor(requestedDir: string, opts: SessionStoreOptions = {}) {
    this.requestedDir = requestedDir;
    this.opts = {
      journalFlushThreshold: opts.journalFlushThreshold ?? DEFAULT_FLUSH_THRESHOLD,
      journalFlushIntervalMs: opts.journalFlushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS,
    };
  }

  /**
   * Where the store's files actually live.
   *
   * This is the directory the store was asked for, unless that directory
   * could not be created — see `initInner`.
   */
  get dir(): string {
    return this.activeDir ?? this.requestedDir;
  }

  /**
   * True when the store could not use the directory it was asked for and
   * fell back to a temporary one. The surface tells the user, because a
   * session that lives somewhere else is a session that will not be there
   * next time.
   */
  get usedFallbackDir(): boolean {
    return this.activeDir !== null && this.activeDir !== this.requestedDir;
  }

  static forDirectory(dir: string): SessionStore {
    return new SessionStore(dir);
  }

  async init(): Promise<void> {
    if (this.db) return;
    // Concurrent callers share one initialization. Opening the database
    // twice would leave the first connection open — it is never closed,
    // because `this.db` only holds the last one — and an open connection
    // keeps a lock on the file for the life of the process.
    this.initPromise ??= this.initInner();
    try {
      await this.initPromise;
    } catch (err) {
      // A failed initialization may be retried.
      this.initPromise = null;
      throw err;
    }
    // The store may have been closed while the initialization was in
    // flight; a closed store has to be able to open again.
    if (!this.db) this.initPromise = null;
  }

  private async initInner(): Promise<void> {
    if (!this.requestedDir) throw new Error('SessionStore: dir is required');
    await this.ensureDir();
    // Best-effort on Windows, where mode bits are not enforced.
    await fsp.chmod(this.dir, 0o700).catch(() => {});
    const db = await openDatabase(path.join(this.dir, 'helion.db'));
    try {
      db.exec(CREATE_SQL);
      // v3 migration: existing databases lack the pinned column.
      try {
        const tableInfo = db.prepare('PRAGMA table_info(sessions)');
        try {
          const cols = tableInfo.all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === 'pinned')) {
            db.exec('ALTER TABLE sessions ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
          }
        } finally {
          tableInfo.finalize?.();
        }
      } catch {
        // best-effort: fresh DBs already have the column via CREATE_SQL
      }
      // v4 migration: last-turn outcome columns for Home/recents labels.
      try {
        const tableInfo = db.prepare('PRAGMA table_info(sessions)');
        try {
          const cols = tableInfo.all() as Array<{ name: string }>;
          const additions: Array<[string, string]> = [
            ['last_outcome', 'TEXT'],
            ['last_outcome_reason', 'TEXT'],
            ['last_checks', 'TEXT'],
            ['last_outcome_at', 'INTEGER'],
          ];
          for (const [name, ddl] of additions) {
            if (!cols.some((c) => c.name === name)) {
              db.exec(`ALTER TABLE sessions ADD COLUMN ${name} ${ddl}`);
            }
          }
        } finally {
          tableInfo.finalize?.();
        }
      } catch {
        // best-effort: fresh DBs already have the columns via CREATE_SQL
      }
      // New snapshots distinguish a known absent post-image from legacy rows
      // that predate post-image recording and therefore cannot be verified.
      try {
        const tableInfo = db.prepare('PRAGMA table_info(file_journal)');
        try {
          const cols = tableInfo.all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === 'next_exists')) {
            db.exec('ALTER TABLE file_journal ADD COLUMN next_exists INTEGER NOT NULL DEFAULT 1');
          }
        } finally {
          tableInfo.finalize?.();
        }
      } catch {
        // best-effort: fresh DBs already have the column via CREATE_SQL
      }
      // v5 migration: retain whether a mutation's pre-image was an absent file.
      // Older journal rows represent existing files and keep the default 1.
      try {
        const tableInfo = db.prepare('PRAGMA table_info(file_journal)');
        try {
          const cols = tableInfo.all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === 'previous_exists')) {
            db.exec(
              'ALTER TABLE file_journal ADD COLUMN previous_exists INTEGER NOT NULL DEFAULT 1',
            );
          }
        } finally {
          tableInfo.finalize?.();
        }
      } catch {
        // best-effort: fresh DBs already have the column via CREATE_SQL
      }
      // v4 migration: existing file_journal tables lack the post-image column
      // undo/redo verify against. Old rows keep NULL — undo then reports the
      // entry as unverifiable instead of clobbering a state it cannot check.
      try {
        const tableInfo = db.prepare('PRAGMA table_info(file_journal)');
        try {
          const cols = tableInfo.all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === 'next_content')) {
            db.exec('ALTER TABLE file_journal ADD COLUMN next_content TEXT');
          }
        } finally {
          tableInfo.finalize?.();
        }
      } catch {
        // best-effort: fresh DBs already have the column via CREATE_SQL
      }
      this.db = db;
      this.stmt = {
        upsertSession: db.prepare(
          `INSERT INTO sessions (id, title, cwd, model, created_at, updated_at, summary, original_branch, current_branch, pinned)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           cwd = excluded.cwd,
           model = excluded.model,
           updated_at = excluded.updated_at,
           summary = COALESCE(excluded.summary, sessions.summary),
           original_branch = COALESCE(excluded.original_branch, sessions.original_branch),
           current_branch = COALESCE(excluded.current_branch, sessions.current_branch),
           pinned = excluded.pinned`,
        ),
        updateSummary: db.prepare('UPDATE sessions SET summary = ? WHERE id = ?'),
        touchSession: db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?'),
        insertMessage: db.prepare(
          'INSERT INTO messages (session_id, seq, role, content, tool_calls, tool_call_id, tool_name, finish_reason)\n         VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ),
        insertCompaction: db.prepare(
          'INSERT INTO compaction_events (session_id, seq, before_tokens, after_tokens, summary, recorded_at)\n         VALUES (?, ?, ?, ?, ?, ?)',
        ),
        insertJournal: db.prepare(
          // OR IGNORE: a flush replays the same journal file after a failed
          // truncate, so a duplicate sequence number must not explode.
          'INSERT OR IGNORE INTO file_journal (session_id, seq, path, content, previous_exists, next_content, next_exists, recorded_at)\n         VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ),
        deleteMessages: db.prepare('DELETE FROM messages WHERE session_id = ?'),
        deleteCompaction: db.prepare('DELETE FROM compaction_events WHERE session_id = ?'),
        deleteSession: db.prepare('DELETE FROM sessions WHERE id = ?'),
        nextMessageSeq: db.prepare(
          'SELECT COALESCE(MAX(seq), 0) AS m FROM messages WHERE session_id = ?',
        ),
        nextJournalSeq: db.prepare(
          'SELECT COALESCE(MAX(seq), 0) AS m FROM file_journal WHERE session_id = ?',
        ),
        nextCompactionSeq: db.prepare(
          'SELECT COALESCE(MAX(seq), 0) AS m FROM compaction_events WHERE session_id = ?',
        ),
        getJournalSeq: db.prepare('SELECT next_seq FROM journal_seq WHERE session_id = ?'),
        setJournalSeq: db.prepare(
          'INSERT INTO journal_seq (session_id, next_seq) VALUES (?, ?)\n         ON CONFLICT(session_id) DO UPDATE SET next_seq = excluded.next_seq',
        ),
      };
      this.startFlushTimer();
    } catch (error) {
      if (this.flushTimer) {
        clearInterval(this.flushTimer);
        this.flushTimer = null;
      }
      this.stmt = null;
      if (this.db === db) this.db = null;
      try {
        db.close();
      } catch {
        // Preserve the initialization error for the caller.
      }
      throw error;
    }
  }

  /**
   * Starts the timer that keeps the documented flush interval.
   *
   * The interval is a guarantee about *time*, not about the next append:
   * entries buffered at the end of a run have to reach the database even
   * when nothing else happens. The timer is unref'd — it must not keep the
   * process alive — and `close()` stops it.
   */
  private startFlushTimer(): void {
    if (this.flushTimer) return;
    const interval = this.opts.journalFlushIntervalMs;
    if (interval <= 0) return;
    this.flushTimer = setInterval(() => {
      void this.flushPendingJournals();
    }, interval);
    this.flushTimer.unref?.();
  }

  /**
   * Stops the timer when there is nothing left to flush.
   *
   * The timer only exists to move buffered entries into the database. A
   * store with nothing buffered has no reason to wake up — an idle daemon
   * would otherwise tick ten times a second for the life of the process.
   */
  private stopFlushTimerIfIdle(): void {
    if (this.pendingJournal.size > 0) return;
    if (!this.flushTimer) return;
    clearInterval(this.flushTimer);
    this.flushTimer = null;
  }

  /** Flushes the sessions that have buffered journal entries. */
  private async flushPendingJournals(): Promise<void> {
    const ids = [...this.pendingJournal.keys()];
    for (const id of ids) {
      try {
        await this.flushJournal(id);
      } catch {
        // A failed flush is retried on the next tick; the entries are still
        // in the journal file.
      }
    }
    this.stopFlushTimerIfIdle();
  }

  private requireDb(): { db: SqliteDatabase; stmt: Statements } {
    if (!this.db || !this.stmt) throw new Error('SessionStore: init() not called');
    return { db: this.db, stmt: this.stmt };
  }

  private async ensureSession(id: string): Promise<void> {
    const { db } = this.requireDb();
    const row = queryGet(db, 'SELECT id FROM sessions WHERE id = ?', id);
    if (!row) {
      await this.create({ id });
    }
  }

  /**
   * Lightweight metadata-only read. Used by the append paths to avoid the
   * O(N) full-session reload (and its journal flush) that `load()` performs.
   * The caller must have ensured the session exists.
   */
  private async readMetadata(id: string): Promise<SessionMetadata> {
    const { db } = this.requireDb();
    const row = queryGet(db, 'SELECT * FROM sessions WHERE id = ?', id);
    if (!row) throw new Error(`SessionStore: session not found: ${id}`);
    return rowToMetadata(row);
  }

  private async lightRecord(id: string): Promise<SessionRecord> {
    return {
      metadata: await this.readMetadata(id),
      messages: [],
      fileJournal: [],
      compactionEvents: [],
    };
  }

  private async touch(id: string): Promise<void> {
    this.pendingTouch.set(id, Date.now());
  }

  private async drainTouch(id: string): Promise<void> {
    const at = this.pendingTouch.get(id);
    if (at === undefined) return;
    this.pendingTouch.delete(id);
    const { stmt } = this.requireDb();
    stmt.touchSession.run(at, id);
  }

  private async drainAllTouches(): Promise<void> {
    for (const id of this.pendingTouch.keys()) {
      await this.drainTouch(id);
    }
  }

  async create(opts: CreateOptions = {}): Promise<SessionRecord> {
    await this.init();
    const { stmt } = this.requireDb();
    const now = Date.now();
    const id = opts.id ?? generateId();
    const metadata: SessionMetadata = {
      id,
      title: opts.title ?? defaultSessionTitle(id, new Date(now)),
      cwd: opts.cwd ?? process.cwd(),
      model: opts.model ?? 'unknown',
      createdAt: now,
      updatedAt: now,
      ...(opts.originalBranch ? { originalBranch: opts.originalBranch } : {}),
      ...(opts.currentBranch ? { currentBranch: opts.currentBranch } : {}),
    };
    stmt.upsertSession.run(
      id,
      metadata.title,
      metadata.cwd,
      metadata.model,
      now,
      now,
      null,
      metadata.originalBranch ?? null,
      metadata.currentBranch ?? null,
      metadata.pinned ? 1 : 0,
    );
    return { metadata, messages: [], fileJournal: [], compactionEvents: [] };
  }

  async save(record: SessionRecord): Promise<void> {
    await this.init();
    const { db, stmt } = this.requireDb();
    const now = Date.now();
    const { metadata, messages, fileJournal, compactionEvents } = record;
    const summary = metadata.summary ?? null;
    db.exec('BEGIN IMMEDIATE');
    try {
      stmt.upsertSession.run(
        metadata.id,
        metadata.title,
        metadata.cwd,
        metadata.model,
        metadata.createdAt,
        now,
        summary,
        metadata.originalBranch ?? null,
        metadata.currentBranch ?? null,
        metadata.pinned ? 1 : 0,
      );
      stmt.deleteMessages.run(metadata.id);
      stmt.deleteCompaction.run(metadata.id);
      for (let i = 0; i < messages.length; i++) {
        const m = messages[i];
        if (m) insertMessageRow(stmt.insertMessage, metadata.id, i, m);
      }
      for (const e of compactionEvents) {
        stmt.insertCompaction.run(
          metadata.id,
          e.seq,
          e.beforeTokens,
          e.afterTokens,
          e.summary,
          e.recordedAt,
        );
      }
      // The file journal is the store's own append-only log: snapshots are
      // written to it by `appendFileSnapshot` and moved into the database by
      // `flushJournal`. The record's journal is a snapshot that may predate
      // the newest entries, so its rows are merged in — never used to erase
      // what is already stored — and the journal file is left alone:
      // consuming it is the flush path's job, not this one's.
      for (const e of fileJournal) {
        stmt.insertJournal.run(
          metadata.id,
          e.seq,
          e.path,
          e.content,
          e.previousExists === false ? 0 : 1,
          e.nextContent ?? null,
          e.nextExists === false ? 0 : 1,
          e.recordedAt,
        );
      }
      db.exec('COMMIT');
    } catch (err) {
      rollback(db);
      throw err;
    }
    this.pendingTouch.delete(metadata.id);
  }

  async load(id: string): Promise<SessionRecord | null> {
    await this.init();
    const { db } = this.requireDb();
    await this.flushJournal(id);
    const row = queryGet(db, 'SELECT * FROM sessions WHERE id = ?', id);
    if (!row) return null;
    const metadata = rowToMetadata(row);
    const messages = readMessages(db, id);
    const fileJournal = readFileJournal(db, id);
    const compactionEvents = readCompactionEvents(db, id);
    return { metadata, messages, fileJournal, compactionEvents };
  }

  async list(): Promise<SessionMetadata[]> {
    await this.init();
    const { db } = this.requireDb();
    await this.flushAllJournals();
    const rows = queryAll(db, 'SELECT * FROM sessions');
    const out = rows.map(rowToMetadata);
    return out.sort((a, b) => {
      const pin = Number(b.pinned ?? false) - Number(a.pinned ?? false);
      if (pin !== 0) return pin;
      return b.updatedAt - a.updatedAt;
    });
  }

  /** Set or clear the pinned flag without rewriting messages/journal. */
  async setPinned(id: string, pinned: boolean): Promise<boolean> {
    await this.init();
    const { db } = this.requireDb();
    try {
      queryRun(
        db,
        'UPDATE sessions SET pinned = ?, updated_at = ? WHERE id = ?',
        pinned ? 1 : 0,
        Date.now(),
        id,
      );
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Record the last finished turn's outcome (kind/reason/checks) without
   * rewriting messages/journal. Written by the CLI entry points at
   * session_end so Home/recents can label sessions from persisted facts.
   */
  async recordOutcome(id: string, outcome: SessionOutcomeInput): Promise<boolean> {
    await this.init();
    const { db } = this.requireDb();
    try {
      const at = outcome.at ?? Date.now();
      queryRun(
        db,
        'UPDATE sessions SET last_outcome = ?, last_outcome_reason = ?, last_checks = ?, last_outcome_at = ?, updated_at = ? WHERE id = ?',
        outcome.kind,
        outcome.reason,
        outcome.checks,
        at,
        at,
        id,
      );
      return true;
    } catch {
      return false;
    }
  }

  async delete(id: string): Promise<boolean> {
    await this.init();
    const { stmt } = this.requireDb();
    const result = stmt.deleteSession.run(id);
    await removeJournal(this.dir, id).catch(() => {});
    await this.deleteReplay(id).catch(() => {});
    await this.deleteAuditLog(id).catch(() => {});
    this.pendingTouch.delete(id);
    this.pendingJournal.delete(id);
    this.lastJournalFlush.delete(id);
    this.journalSeq.delete(id);
    this.auditChains.delete(id);
    const changed = countChanges(result);
    return changed > 0;
  }

  // Deterministic replay (Phase 9-F): per-session JSONL of recorded events.
  // The replay file lives alongside the per-session journal: `<id>.replay`.

  private replayPath(id: string): string {
    if (!this.dir) throw new Error('SessionStore: dir is required');
    return path.join(this.dir, `${id}.replay`);
  }

  /**
   * Append one pre-serialized JSONL line (a recorded event) to a session.
   *
   * This is on the durability path: each line is flushed to the filesystem
   * before the event is yielded to the caller. A write failure is surfaced —
   * never swallowed — so a trace that cannot be persisted is distinguishable
   * from a run that simply emitted fewer events.
   */
  async appendReplayLine(id: string, line: string): Promise<void> {
    await this.appendDurable(this.replayPath(id), `${line}\n`);
  }

  /** Append a batch of JSONL lines and flush. */
  async appendReplayLines(id: string, lines: string[]): Promise<void> {
    if (lines.length === 0) return;
    await this.appendDurable(this.replayPath(id), `${lines.join('\n')}\n`);
  }

  /** Read the recorded replay lines for a session (`null` if none recorded). */
  async loadReplayLines(id: string): Promise<string[] | null> {
    try {
      const raw = await fsp.readFile(this.replayPath(id), 'utf8');
      return raw
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  private async appendDurable(filePath: string, data: string): Promise<void> {
    const handle = await fsp.open(filePath, 'a', 0o600);
    try {
      await handle.writeFile(data, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  /** Whether a session has recorded replay data. */
  async hasReplay(id: string): Promise<boolean> {
    const lines = await this.loadReplayLines(id);
    return lines !== null && lines.length > 0;
  }

  /** Delete a session's replay file. */
  async deleteReplay(id: string): Promise<void> {
    await fsp.rm(this.replayPath(id), { force: true }).catch(() => {});
  }

  /**
   * Append a security-relevant record to the session's hash-chained audit log.
   *
   * Appends are serialized per session: two concurrent permission decisions
   * must not read the same tail and write two records with the same sequence
   * number or previous hash.
   */
  async appendAuditEvent(id: string, event: SecurityAuditEvent): Promise<SecurityAuditRecord> {
    await this.init();
    // Deliberately does not create a session row: the audit log is its own
    // artifact, and creating a default row here would race the caller that
    // knows the real cwd/model (e.g. `run --persist`).
    const run = async (): Promise<SecurityAuditRecord> => appendAuditRecord(this.dir, id, event);
    const previous = this.auditChains.get(id) ?? Promise.resolve();
    const next = previous.then(run, run);
    this.auditChains.set(
      id,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }

  /** Read the session's security audit records in append order. */
  async loadAuditEvents(id: string): Promise<SecurityAuditRecord[]> {
    await this.init();
    return readAuditRecords(this.dir, id);
  }

  /** Verify the audit log's sequence order and hash chain. */
  async verifyAuditLog(id: string): Promise<AuditVerification> {
    await this.init();
    return verifyAuditLog(this.dir, id);
  }

  /** Delete a session's audit log. */
  async deleteAuditLog(id: string): Promise<void> {
    await removeAuditLog(this.dir, id);
  }

  async appendMessage(id: string, message: Message): Promise<SessionRecord> {
    await this.init();
    await this.ensureSession(id);
    const { db, stmt } = this.requireDb();
    // The sequence number is allocated and used in one immediate
    // transaction. Two processes appending to the same session must not
    // compute the same number: a deferred transaction would let both read
    // the same maximum before either wrote, and the second insert would
    // fail on the primary key — dropping the row.
    db.exec('BEGIN IMMEDIATE');
    try {
      const seq = nextSeq(stmt, id, 'messages');
      insertMessageRow(stmt.insertMessage, id, seq, message);
      db.exec('COMMIT');
    } catch (err) {
      rollback(db);
      throw err;
    }
    await this.touch(id);
    return this.lightRecord(id);
  }

  async appendMany(id: string, messages: Message[]): Promise<SessionRecord> {
    await this.init();
    if (messages.length === 0) {
      await this.ensureSession(id);
      return this.lightRecord(id);
    }
    await this.ensureSession(id);
    const { db, stmt } = this.requireDb();
    // Immediate, for the same reason as `appendMessage`: the first sequence
    // number is read and used under the write lock.
    db.exec('BEGIN IMMEDIATE');
    try {
      let seq = nextSeq(stmt, id, 'messages');
      for (const m of messages) {
        insertMessageRow(stmt.insertMessage, id, seq, m);
        seq += 1;
      }
      db.exec('COMMIT');
    } catch (err) {
      rollback(db);
      throw err;
    }
    await this.touch(id);
    return this.lightRecord(id);
  }

  /**
   * Append only when the transcript still matches the snapshot the caller
   * repaired.
   *
   * A resume loads a transcript, synthesizes missing tool results, and then
   * appends them. Another process may append a newer turn in between. Writing
   * the synthetic results unconditionally would place them after that turn and
   * corrupt the order the repair was meant to restore. The compare and append
   * happen under one immediate transaction, so the check cannot go stale.
   *
   * Returns `null` when the transcript changed; the caller should reload and
   * repair the newer snapshot (or keep the repair in memory only).
   */
  async appendManyIfUnchanged(
    id: string,
    expected: readonly Message[],
    messages: Message[],
  ): Promise<SessionRecord | null> {
    await this.init();
    await this.ensureSession(id);
    const { db, stmt } = this.requireDb();
    db.exec('BEGIN IMMEDIATE');
    try {
      const current = readMessages(db, id);
      if (JSON.stringify(current) !== JSON.stringify(expected)) {
        db.exec('ROLLBACK');
        return null;
      }
      let seq = nextSeq(stmt, id, 'messages');
      for (const m of messages) {
        insertMessageRow(stmt.insertMessage, id, seq, m);
        seq += 1;
      }
      db.exec('COMMIT');
    } catch (err) {
      rollback(db);
      throw err;
    }
    await this.touch(id);
    return this.lightRecord(id);
  }

  /** Replaces a repaired transcript only if the loaded snapshot is still current. */
  async replaceMessagesIfUnchanged(
    id: string,
    expected: readonly Message[],
    messages: Message[],
  ): Promise<boolean> {
    await this.init();
    const { db, stmt } = this.requireDb();
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!queryGet(db, 'SELECT id FROM sessions WHERE id = ?', id)) {
        db.exec('ROLLBACK');
        return false;
      }
      const current = readMessages(db, id);
      if (JSON.stringify(current) !== JSON.stringify(expected)) {
        db.exec('ROLLBACK');
        return false;
      }
      stmt.deleteMessages.run(id);
      for (let seq = 0; seq < messages.length; seq++) {
        const message = messages[seq];
        if (message) insertMessageRow(stmt.insertMessage, id, seq, message);
      }
      db.exec('COMMIT');
    } catch (err) {
      rollback(db);
      throw err;
    }
    await this.touch(id);
    return true;
  }

  async appendFileSnapshot(
    id: string,
    entry: Omit<FileJournalEntry, 'seq' | 'recordedAt'>,
  ): Promise<FileJournalEntry> {
    await this.init();
    await this.ensureSession(id);
    const full = await this.runPerSession(id, () => this.appendFileSnapshotInner(id, entry));
    // Flush outside the per-session chain: flushJournalInner acquires the
    // same chain around its read → insert → truncate critical section, so
    // flushing from inside an append would deadlock.
    await this.maybeFlushJournal(id);
    return full;
  }

  private async appendFileSnapshotInner(
    id: string,
    entry: Omit<FileJournalEntry, 'seq' | 'recordedAt'>,
  ): Promise<FileJournalEntry> {
    const { db, stmt } = this.requireDb();
    // The number is reserved in the database, under the write lock,
    // before the entry is written to the file. Two processes appending to
    // the same session must not compute the same number: the file would
    // then hold two entries with one sequence number, and the flush would
    // silently drop one of them.
    db.exec('BEGIN IMMEDIATE');
    let full: FileJournalEntry;
    try {
      const seq = await this.allocateJournalSeq(id, stmt);
      full = await appendJournalEntry(this.dir, id, entry, () => seq);
      db.exec('COMMIT');
    } catch (err) {
      rollback(db);
      throw err;
    }
    await this.touch(id);
    this.pendingJournal.set(id, (this.pendingJournal.get(id) ?? 0) + 1);
    // The timer is armed only while something is buffered.
    this.startFlushTimer();
    return full;
  }

  /**
   * Reserves the next journal sequence number for a session.
   *
   * The counter lives in the database, so the reservation is visible to
   * every process. The first allocation for a session starts above
   * everything that already exists — the stored rows and the entries
   * still in the file.
   */
  private async allocateJournalSeq(id: string, stmt: Statements): Promise<number> {
    const row = stmt.getJournalSeq.get(id);
    if (row && typeof row.next_seq === 'number') {
      const next = row.next_seq;
      stmt.setJournalSeq.run(id, next + 1);
      return next;
    }
    const dbNext = nextSeq(stmt, id, 'file_journal');
    const buffered = await readJournalEntries(this.dir, id);
    let bufferedMax = 0;
    for (const e of buffered) bufferedMax = Math.max(bufferedMax, e.seq);
    const next = Math.max(dbNext, bufferedMax + 1);
    stmt.setJournalSeq.run(id, next + 1);
    return next;
  }

  /**
   * Serializes appends per session so concurrent callers can never compute the
   * same `seq` from a stale cache and write duplicate journal PKs.
   */
  private runPerSession<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.journalAppendChains.get(id) ?? Promise.resolve();
    const run = previous.then(fn);
    this.journalAppendChains.set(
      id,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  /**
   * Flushes a session's journal once the buffered count crosses the threshold
   * or the entries have been buffered for at least the configured interval.
   */
  private async maybeFlushJournal(id: string): Promise<void> {
    if ((this.pendingJournal.get(id) ?? 0) >= this.opts.journalFlushThreshold) {
      await this.flushJournal(id);
      return;
    }
    if (this.opts.journalFlushIntervalMs <= 0) return;
    let last = this.lastJournalFlush.get(id);
    const now = Date.now();
    if (last === undefined) {
      last = now;
      this.lastJournalFlush.set(id, now);
    }
    if (now - last >= this.opts.journalFlushIntervalMs) {
      await this.flushJournal(id);
    }
  }

  async appendCompaction(
    id: string,
    event: Omit<CompactionEvent, 'seq' | 'recordedAt'>,
  ): Promise<CompactionEvent> {
    await this.init();
    await this.ensureSession(id);
    const { db, stmt } = this.requireDb();
    // Immediate, for the same reason as `appendMessage`: the sequence
    // number is read and used under the write lock.
    db.exec('BEGIN IMMEDIATE');
    try {
      const seq = nextSeq(stmt, id, 'compaction_events');
      const full: CompactionEvent = { ...event, seq, recordedAt: Date.now() };
      stmt.insertCompaction.run(
        id,
        full.seq,
        full.beforeTokens,
        full.afterTokens,
        full.summary,
        full.recordedAt,
      );
      stmt.updateSummary.run(full.summary, id);
      db.exec('COMMIT');
      await this.touch(id);
      return full;
    } catch (err) {
      rollback(db);
      throw err;
    }
  }

  async replaceMessages(id: string, messages: Message[]): Promise<SessionRecord> {
    await this.init();
    await this.ensureSession(id);
    const { db, stmt } = this.requireDb();
    db.exec('BEGIN IMMEDIATE');
    try {
      stmt.deleteMessages.run(id);
      for (let i = 0; i < messages.length; i++) {
        const m = messages[i];
        if (m) insertMessageRow(stmt.insertMessage, id, i, m);
      }
      db.exec('COMMIT');
    } catch (err) {
      rollback(db);
      throw err;
    }
    await this.touch(id);
    return this.lightRecord(id);
  }

  /** Flushes a session's buffered journal log into SQLite (batch insert). */
  async flushJournal(id: string): Promise<number> {
    await this.init();
    return this.runExclusive(() => this.flushJournalInner(id));
  }

  private async flushJournalInner(id: string): Promise<number> {
    await this.drainTouch(id);
    const { db, stmt } = this.requireDb();
    // Two phases, because the cross-process write lock cannot span the
    // commit: phase 1 inserts the read snapshot under BEGIN IMMEDIATE and
    // commits (a failed commit leaves the log intact for replay). A
    // concurrent process may then append before phase 2 — its seq is
    // higher than every flushed seq (the DB counter is monotonic), so
    // phase 2, under a fresh write lock, rewrites the log keeping only
    // entries past the flushed maximum instead of truncating blindly.
    // (Truncating after COMMIT lost exactly such appends: observed on CI
    // as 15 of 16 entries surviving a two-process append test.)
    let remainingCount = 0;
    const entries = await this.runPerSession(id, async () => {
      db.exec('BEGIN IMMEDIATE');
      let journal: Awaited<ReturnType<typeof readJournalEntries>>;
      try {
        journal = await readJournalEntries(this.dir, id);
        for (const e of journal) {
          stmt.insertJournal.run(
            id,
            e.seq,
            e.path,
            e.content,
            e.previousExists === false ? 0 : 1,
            e.nextContent ?? null,
            e.nextExists === false ? 0 : 1,
            e.recordedAt,
          );
        }
        db.exec('COMMIT');
      } catch (err) {
        rollback(db);
        throw err;
      }
      const maxFlushedSeq = journal.reduce((max, e) => Math.max(max, e.seq), 0);
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = await readJournalEntries(this.dir, id);
        const remaining = current.filter((e) => e.seq > maxFlushedSeq);
        remainingCount = remaining.length;
        await rewriteJournal(this.dir, id, remaining);
        db.exec('COMMIT');
      } catch (err) {
        rollback(db);
        throw err;
      }
      return journal;
    });
    if (remainingCount > 0) {
      this.pendingJournal.set(id, remainingCount);
    } else {
      this.pendingJournal.delete(id);
    }
    this.lastJournalFlush.set(id, Date.now());
    return entries.length;
  }

  /** Serializes flush operations so two batches can never interleave. */
  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.flushChain.then(fn);
    this.flushChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Flushes every session's buffered journal (used by `list`). */
  async flushAllJournals(): Promise<number> {
    await this.init();
    await this.drainAllTouches();
    const names = await fsp.readdir(this.dir);
    let flushed = 0;
    for (const name of names) {
      if (isJournalFile(name)) {
        flushed += await this.flushJournal(journalSessionId(name));
      }
    }
    return flushed;
  }

  async close(): Promise<void> {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    let closeError: unknown;
    let closeFailed = false;
    const initialization = this.initPromise;
    if (initialization) {
      try {
        await initialization;
      } catch (error) {
        closeError = error;
        closeFailed = true;
      }
    }
    if (this.db) {
      // Flush what is pending before the database goes away: the buffered
      // journal entries would otherwise never reach SQLite.
      await Promise.all([...this.journalAppendChains.values()]);
      await Promise.all([...this.auditChains.values()]);
      try {
        await this.drainAllTouches();
        await this.flushAllJournals();
      } catch (error) {
        closeError = error;
        closeFailed = true;
      }
      // A timer callback may already have queued a flush before the timer was
      // cleared. It can still be running after the pending map becomes empty,
      // so drain the serialization chain before closing SQLite or allowing
      // callers to remove the store directory.
      await this.flushChain;
      for (const statement of Object.values(this.stmt ?? {})) {
        try {
          statement.finalize?.();
        } catch (error) {
          if (!closeFailed) closeError = error;
          closeFailed = true;
        }
      }
      this.stmt = null;
      const db = this.db;
      this.db = null;
      try {
        db.close();
      } catch (error) {
        if (!closeFailed) closeError = error;
        closeFailed = true;
      }
    }
    // The store can be opened again after a close.
    this.initPromise = null;
    this.pendingTouch.clear();
    this.pendingJournal.clear();
    this.lastJournalFlush.clear();
    this.journalSeq.clear();
    this.journalAppendChains.clear();
    this.auditChains.clear();
    if (closeFailed) throw closeError;
  }

  /**
   * Makes the store's directory exist, falling back to a temporary one.
   *
   * The directory the store was asked for is the one the user expects: it
   * is where `helion sessions` looks, where the Desktop's session list
   * comes from, and where a resumed session has to be found. Losing it is
   * bad, but losing the whole session store is worse: an unwritable
   * directory must not stop the agent from running.
   *
   * The fallback is a per-request-directory folder under the OS temporary
   * directory, so two projects do not share one store, and it is reported
   * through `usedFallbackDir` so the surface can say where the sessions
   * went.
   */
  private async ensureDir(): Promise<void> {
    try {
      await mkdirWithRetry(this.requestedDir);
      this.activeDir = null;
      return;
    } catch (err) {
      const fallback = path.join(os.tmpdir(), 'helion-sessions', shortHash(this.requestedDir));
      try {
        await mkdirWithRetry(fallback);
        this.activeDir = fallback;
      } catch {
        // The fallback failed too: the original error is the informative one.
        throw err;
      }
    }
  }
}

function queryGet(db: SqliteDatabase, sql: string, ...params: unknown[]): SqliteRow | null {
  const statement = db.prepare(sql);
  try {
    return statement.get(...params);
  } finally {
    statement.finalize?.();
  }
}

function queryAll(db: SqliteDatabase, sql: string, ...params: unknown[]): SqliteRow[] {
  const statement = db.prepare(sql);
  try {
    return statement.all(...params);
  } finally {
    statement.finalize?.();
  }
}

function queryRun(db: SqliteDatabase, sql: string, ...params: unknown[]): number {
  const statement = db.prepare(sql);
  try {
    return statement.run(...params);
  } finally {
    statement.finalize?.();
  }
}

/**
 * A short, stable digest of a path, used to name the fallback directory.
 */
function shortHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 12);
}

/**
 * Creates the store's directory, retrying the transient failures.
 *
 * On Windows a freshly written executable is scanned before it is allowed
 * to do anything, and the process can be refused a write while that
 * happens: `mkdir` fails with `EPERM` even though the directory could be
 * created a moment later. A single failed `mkdir` used to take the whole
 * CLI down — `helion sessions list`, `helion run` and the Tauri sidecar
 * all died on it, and the sidecar's transport never came up.
 *
 * The retry is bounded, and it only repeats the errors that mean "try
 * again": a path that is genuinely not creatable still fails, and still
 * says why.
 */
const MKDIR_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY']);
const MKDIR_RETRY_DELAYS_MS = [25, 75, 200, 500, 1200];

async function mkdirWithRetry(dir: string): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= MKDIR_RETRY_DELAYS_MS.length; attempt++) {
    try {
      await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
      return;
    } catch (err) {
      lastError = err;
      const code =
        typeof err === 'object' && err !== null ? (err as NodeJS.ErrnoException).code : undefined;
      if (code === undefined || !MKDIR_RETRY_CODES.has(code)) throw err;
      const delay = MKDIR_RETRY_DELAYS_MS[attempt];
      if (delay === undefined) break;
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastError;
}

/**
 * Rolls a transaction back, without masking the error that caused it.
 *
 * A rollback can itself fail — there may be no transaction to roll back
 * when the `BEGIN` was the statement that failed — and that failure must
 * not replace the informative error the caller is waiting for.
 */ function rollback(db: SqliteDatabase): void {
  try {
    db.exec('ROLLBACK');
  } catch {
    // Nothing to roll back, or the connection is gone.
  }
}

function insertMessageRow(stmt: SqliteStatement, sessionId: string, seq: number, m: Message): void {
  const role = m.role;
  let content: string;
  let toolCalls: string | null = null;
  let toolCallId: string | null = null;
  let toolName: string | null = null;
  let finishReason: string | null = null;

  if (typeof m.content === 'string') {
    content = m.content;
  } else {
    content = JSON.stringify(m.content satisfies ContentBlock[]);
  }
  if (m.role === 'assistant') {
    if (m.tool_calls) toolCalls = JSON.stringify(m.tool_calls);
    finishReason = m.finish_reason ?? null;
  } else if (m.role === 'tool') {
    toolCallId = m.tool_call_id;
    toolName = m.name;
  }
  stmt.run(sessionId, seq, role, content, toolCalls, toolCallId, toolName, finishReason);
}

function rowToMessage(row: SqliteRow): Message {
  const role = row.role as Message['role'];
  const rawContent = row.content;
  const content =
    // Only a user message can carry content blocks. An assistant's content is
    // text: parsing it as blocks would turn an answer like [1, 2, 3] into a
    // content array the provider would not accept.
    role === 'user' ? parseContent(rawContent) : String(rawContent);

  if (role === 'assistant') {
    const msg: {
      role: 'assistant';
      content: string;
      tool_calls?: unknown;
      finish_reason: string;
    } = {
      role,
      content: content as string,
      // Legacy rows predate finish_reason; default to 'stop' so a reloaded
      // session always carries the now-required canonical terminator.
      finish_reason: row.finish_reason ? String(row.finish_reason) : 'stop',
    };
    if (row.tool_calls) msg.tool_calls = parseJson(String(row.tool_calls));
    return msg as Message;
  }
  if (role === 'tool') {
    return {
      role,
      tool_call_id: String(row.tool_call_id),
      name: String(row.tool_name),
      content: content as string,
    };
  }
  if (role === 'system') {
    return { role, content: content as string };
  }
  return { role, content } as Message;
}

function parseContent(raw: unknown): string | ContentBlock[] {
  if (typeof raw === 'string') {
    if (raw.startsWith('[')) {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) return parsed as ContentBlock[];
      } catch {
        // fall through to string
      }
    }
    return raw;
  }
  return String(raw);
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function readMessages(db: SqliteDatabase, id: string): Message[] {
  const rows = queryAll(db, 'SELECT * FROM messages WHERE session_id = ? ORDER BY seq', id);
  return rows.map(rowToMessage);
}

function readFileJournal(db: SqliteDatabase, id: string): FileJournalEntry[] {
  const rows = queryAll(db, 'SELECT * FROM file_journal WHERE session_id = ? ORDER BY seq', id);
  return rows.map((row) => ({
    seq: Number(row.seq),
    path: String(row.path),
    content: String(row.content),
    previousExists: Number(row.previous_exists) !== 0,
    ...(Number(row.next_exists) === 0
      ? { nextExists: false }
      : typeof row.next_content === 'string'
        ? { nextContent: row.next_content, nextExists: true }
        : {}),
    recordedAt: Number(row.recorded_at),
  }));
}

function readCompactionEvents(db: SqliteDatabase, id: string): CompactionEvent[] {
  const rows = queryAll(
    db,
    'SELECT * FROM compaction_events WHERE session_id = ? ORDER BY seq',
    id,
  );
  return rows.map((row) => ({
    seq: Number(row.seq),
    beforeTokens: Number(row.before_tokens),
    afterTokens: Number(row.after_tokens),
    summary: String(row.summary),
    recordedAt: Number(row.recorded_at),
  }));
}

/**
 * The next sequence number for a session's table.
 *
 * The statement is prepared once and reused: a statement prepared per call
 * is never finalized, and an unfinalized statement keeps the database open.
 */
function nextSeq(
  stmt: Statements,
  id: string,
  table: 'messages' | 'file_journal' | 'compaction_events',
): number {
  const statement =
    table === 'messages'
      ? stmt.nextMessageSeq
      : table === 'file_journal'
        ? stmt.nextJournalSeq
        : stmt.nextCompactionSeq;
  const row = statement.get(id);
  return (typeof row?.m === 'number' ? row.m : 0) + 1;
}

function rowToMetadata(row: SqliteRow): SessionMetadata {
  const metadata: SessionMetadata = {
    id: String(row.id),
    title: String(row.title),
    cwd: String(row.cwd),
    model: String(row.model),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
  if (row.summary != null) metadata.summary = String(row.summary);
  if (row.original_branch != null) metadata.originalBranch = String(row.original_branch);
  if (row.current_branch != null) metadata.currentBranch = String(row.current_branch);
  if (row.pinned != null) metadata.pinned = Number(row.pinned) === 1;
  if (row.last_outcome != null) metadata.lastOutcome = String(row.last_outcome);
  if (row.last_outcome_reason != null) metadata.lastOutcomeReason = String(row.last_outcome_reason);
  if (row.last_checks != null) metadata.lastChecks = String(row.last_checks);
  if (row.last_outcome_at != null) metadata.lastOutcomeAt = Number(row.last_outcome_at);
  return metadata;
}

function countChanges(result: number): number {
  return result;
}

function generateId(): string {
  return `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Meaningful placeholder title for a session with no user title yet:
 * `Session · <Mon D> · <short id>` from local metadata only — never a
 * fabricated topic, and stable for a given id/date pair.
 */
export function defaultSessionTitle(id: string, at: Date = new Date()): string {
  const date = at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `Session · ${date} · ${id.slice(-6)}`;
}

function isNotFound(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'ENOENT'
  );
}
