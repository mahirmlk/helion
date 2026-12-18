# Observability, Traces, and Audit

A run is more than what it printed. Helion records three related things:

- **Correlation** — every event belongs to a run, a step, and (where one exists) a model call.
- **A trace** — an opt-in, durable JSONL replay of the event stream.
- **A security audit log** — an append-only, hash-chained record of permission decisions and side effects.

All three live in `packages/agent-core/src/observability.ts`; the storage lives in `packages/sessions/`.

## Correlation

Live runs attach these fields to every `AgentEvent` (they are optional on the type so old replays and hand-built test events stay valid):

| Field | Meaning |
|---|---|
| `run_id` | One call to `Agent.run()` (one turn). |
| `trace_id` | The trace that run belongs to; defaults to a fresh id per run. |
| `event_id` | Unique within the run, in emission order. |
| `span_id` / `step_id` | The loop iteration (one model call plus its tool batch). |
| `step_index` | Zero-based step number. |
| `model_call_id` | The provider request that produced the surrounding assistant/tool events. |

`session_id` is the broader conversation boundary and stays on `session_start` (it is not repeated on every event).

The wrapper is run-level, not branch-level: normal turns, aborts, context overflows, budget stops, provider failures, and `PlanExecutor` all pass through it. A new branch that emits events does not need to remember to add correlation.

## Traces and deterministic replay

Tracing is **opt-in**. A session store keeps the transcript; it does not fsync an event file for every chat turn.

- CLI: `helion run --record` or `helion run --persist` records a trace.
- Library: pass `traceStore` to `Agent` or `runLoop`.
- Audit only: pass `sessionStore` (or `auditStore`) without `traceStore`.

Each event is appended to `<data-dir>/<session-id>.replay` (JSONL) and awaited before the next event is produced. Every record carries a per-run `seq` and a millisecond offset. A failed write is not swallowed: the run continues and emits an `error` event with `code: "trace_write_failed"`, and the missing record is visible as a sequence gap.

The terminal `run_metrics` event is persisted immediately before `session_end`, so a trace that ends with metrics is complete.

`helion replay <id>` checks the trace before playback and warns about:

- corrupt JSONL lines,
- sequence gaps,
- runs with no `session_end` (interrupted or failed while recording).

It does not abort playback: a partial trace is still useful.

## Security audit log

The audit log is deliberately separate from the trace (`<session-id>.audit.jsonl`):

- It records security decisions and side effects, not text deltas.
- It is written even when tracing is off, whenever a session store is available.
- It is outside the project workspace (under the user-data session directory), so the file tools cannot reach it.

Each record is linked to the previous one with SHA-256 (`prev_hash`), and the record body is hashed (`hash`). Verification checks sequence order, previous-hash linkage, and each record hash. Editing or deleting a middle record breaks verification.

Recorded categories:

| Category | Examples |
|---|---|
| `permission` | Every policy decision (including auto-allows) and every prompt answer, with its policy source and rule. |
| `sandbox` | Shell/verify lifecycle: a `planned` record at call time, then a terminal record carrying the OS backend that enforced it (`sandbox_backend`) and the lifecycle phase (`planned` → `spawn_failed` / `timeout` / `exited`), plus command, cwd, outcome, duration. |
| `extension` | A tool supplied by an extension/MCP server, with its origin. |
| `file` | Write/edit paths. |
| `session` | Terminal reason, error code, duration, usage, verification status. |

Audit failures also surface as an `error` event (`code: "audit_write_failed"`) instead of disappearing.

### Inspect and verify

```bash
helion sessions audit <id>          # readable records
helion sessions audit <id> --json   # { id, verification, records }
helion sessions audit <id> --verify # exit 1 if the chain is broken
```

Deleting a session deletes its trace and audit log with it. There is no separate retention sweep; the audit log is a per-session artifact, not a global feed. Back up the data directory if you need audit records after deleting a session.

### Retention and deletion policy

Traces and audit logs are local-only artifacts under the per-project session directory (user-data root, outside the workspace). Nothing uploads them; the only ways data leaves the machine are explicit user exports (`helion sessions share`, transcript export), which redact credential shapes and omit sensitive-file content.

- **Default:** retained indefinitely. There is no automatic background deletion.
- **Prune:** `helion sessions prune --older-than-days <n>` (default 90; `--dry-run` previews) deletes unpinned sessions idle past the window — transcript, file journal, replay, and audit log together. `helion sessions pin <id>` exempts a session from pruning (`unpin` reverses it).
- **Delete:** `helion sessions delete <id>` removes one session and all of its artifacts immediately.
- **Redaction:** audit records pass through credential-shape redaction (`[redacted:<kind>]`); secret detection is best-effort over known shapes, not a guarantee for arbitrary secrets. Replay traces are **not** redacted (see below) — treat the data directory as sensitive, and prune/delete it accordingly.
- **Direct agent-core embeddings** without a session store write no trace or audit log (`traceStore`/`auditStore` unset); `traceStore: false` is the explicit opt-out when a store exists for the transcript.

### Redaction

Audit messages and subjects are passed through the same credential redaction rules as tool output (`@helion/security`). Private keys, API keys, and token-shaped values are replaced with `[redacted:<kind>]`. Raw tool output is never written to the audit log.

**Traces are not redacted.** A replay is a debugging artifact and may contain prompts, model output, and tool output verbatim. Treat the data directory as sensitive; it is created with user-only permissions where the platform supports them.

## Run metrics

`run_metrics` is emitted before `session_end` when a trace or audit store is configured, or when `emitRunMetrics: true` is passed. It aggregates:

- model calls, wall time, request time, TTFT, retries, tokens, cost;
- context builds, retrieval time, compactions;
- tool calls, execution time, approval wait, errors;
- permission checks, prompts, denials, and wait time;
- verification runs and the last status.

Latency fields include nearest-rank `p50`/`p95`. The CLI keeps the latest metrics and shows them in `/perf`; the native renderer reports its own frame-time `p95RenderTimeMs`.

Benchmarks:

```bash
bun run bench:cold-start
bun run bench:repomap-10k
```

The cold-start benchmark prints nearest-rank p50/p95 and the workload metadata. The repo-map benchmark generates a 10k-file tree, measures a cold build and a warm build, and prints p50/p95 for each.

## What is *not* telemetry

This is all local. `packages/telemetry` is not connected to a product surface, so Helion currently sends no telemetry. If a surface is wired later, the opt-in, allowlisted payload and its data-flow boundary must be reviewed and documented before release; traces, audit records, prompts, paths, and file contents are not part of that intended payload.
