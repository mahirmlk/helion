# Sessions

Session persistence lives in `packages/sessions/` — a **hybrid store**: SQLite (WAL mode) for durable, queryable session data plus an **append-only JSONL journal** for the high-frequency file-snapshot path.

## Two write paths

- **Messages, compaction events, and session metadata** are written directly into SQLite.
- **File snapshots** (every mutation, for undo/redo) are appended to `<dir>/<id>.journal` — a cheap sequential write — and batch-inserted into the `file_journal` table on flush.

This is deliberate: under rapid edits (an agent making dozens of edits in a row), a synchronous SQLite write per snapshot is a bottleneck. The journal is the fast path and the durable record; SQLite is the queryable snapshot.

## Proactive flush

The journal is flushed to SQLite automatically on either:

- **Threshold** — after 50 buffered snapshots (`journalFlushThreshold`), or
- **Interval** — once entries have sat in the journal for 100ms (`journalFlushIntervalMs`, disable with `0`).

The interval is a real timer, not a check performed on the next append: entries buffered at the end of a run still reach the database when nothing else happens. The timer is armed only while something is buffered, so an idle store does not wake up.

`load()` / `list()` / `close()` also flush first, and the log is truncated only after a successful batch insert, so no data is ever lost. A deferred "touch" (session `updated_at`) is batched into the same flush cycle instead of writing to SQLite per snapshot.

The sequence numbers are allocated in the database, under the write lock: the messages' and the journal's alike. Two processes appending to the same session must not compute the same number — the file would then hold two journal entries with one number, and the flush would silently drop one of them. `save()` writes the transcript and merges the record's journal rows in; it does not consume the journal file, which is the flush path's job.

```ts
const store = new SessionStore(projectSessionsDir(cwd));
await store.init();
await store.appendMessage(sessionId, { role: 'user', content: 'hi' });
const rec = await store.load(sessionId); // flushes any pending journal
```

## Reading a session from elsewhere

The store is the CLI's, so the CLI is what reads it. `helion sessions list --json` and `helion sessions show <id> --json` report the store's own records, and the Desktop asks the binary that owns them rather than reading the store's files itself — one implementation of "what the sessions are", not two that disagree.

## Traces and audit logs

Each session directory can also hold two sidecars next to the SQLite database and journal:

- `<id>.replay` — an opt-in JSONL trace of the run's events. It is written incrementally and fsynced per record; see [Observability & Audit](./observability).
- `<id>.audit.jsonl` — an append-only, SHA-256 hash-chained security audit log. It is written independently of the trace and is deleted with the session.

Neither sidecar is part of the transcript: `load()` does not read them, and the model never sees them.

## Schema

`sessions`, `messages`, `compaction_events`, `file_journal`, `journal_seq` (plus `schema_version`). Old `<id>.json` session files are left untouched on disk; migration is out of scope for the current phase.

## Undo & share

The file journal is what powers `undo-redo.ts` in the CLI and portable session exports (`helion session share` / `import`).
