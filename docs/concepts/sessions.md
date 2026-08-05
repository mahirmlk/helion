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

`load()` / `list()` / `save()` / `close()` also flush first, and the log is truncated only after a successful batch insert, so no data is ever lost. A deferred "touch" (session `updated_at`) is batched into the same flush cycle instead of writing to SQLite per snapshot, and an in-memory sequence cache keeps the append path O(1).

```ts
const store = new SessionStore(projectSessionsDir(cwd));
await store.init();
await store.appendMessage(sessionId, { role: 'user', content: 'hi' });
const rec = await store.load(sessionId); // flushes any pending journal
```

## Schema

`sessions`, `messages`, `compaction_events`, `file_journal` (plus `schema_version`). Old `<id>.json` session files are left untouched on disk; migration is out of scope for the current phase.

## Undo & share

The file journal is what powers `undo-redo.ts` in the CLI and portable session exports (`helion session share` / `import`).
