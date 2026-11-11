# Performance & Scalability Decision Log

This page records **every performance/scalability decision made so far** against the
concerns raised in [`SCALING.md`](../SCALING.md) (a competitive review of Helion vs
comparable CLI agents). It is the audit trail for the V1 hardening
phase: what was flagged, what we decided, and why.

The source of truth for delivery status lives in the
[SCALING delivery tracker](../docs/archived-plans/08-phase-7-hardening.md).

> **Note on item numbering.** This page follows `SCALING.md`'s official numbering
> (1–15, as it was originally written). The hardening-plan tracker uses its own
> renumbered/re-scoped list (e.g. tracker item 5 = repo map, 6 = tokenizer) that
> folds some concerns together. Where the two differ, `SCALING.md`'s numbering is
> authoritative here.

---

## Guiding principles (the meta-decisions)

These decisions shaped every item below:

| Decision | Rationale |
|---|---|
| **Stay TypeScript-first** | The Rust/Go rewrite (item 1) was cancelled because the dev environment has no Rust toolchain — `rustc`/`cargo` and the MSVC `link.exe` (Microsoft C++ Build Tools) are missing. Nothing in a napi-rs crate tree could compile or be verified here. |
| **Native-flavored TS in `@helion/native`** | Instead of a language rewrite, compute-heavy paths (tokenizer, tool-call parser, repo map) live in `@helion/native` as Bun-optimized TypeScript. |
| **Ship a standalone binary** | `bun build --compile` produces a self-contained `dist/helion.exe` (item 2), avoiding the "require Bun installed" distribution problem. |
| **One logical change per commit** | Conventional commits; every deliverable updates `CHANGELOG.md`, `ARCHITECTURE.md`, and the tracker. |
| **Type-safety is a feature** | Strict TS (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), no `any`, no `as unknown as X` in `agent-core`. |
| **A feature without a test is not complete** | Full suite currently at **1218 tests** (129 test files); typecheck + Biome must stay clean. |

---

## Item-by-item decisions

### 1. TypeScript core is a performance ceiling — **CANCELLED**

**Flagged:** Migrate `agent-core`, `context`, `repo-map` to Rust/Go via napi-rs/FFI to
match comparable Rust and Go agents. Evidence: repo-map 5s p95 (10k files),
compaction 10s p95.

**Decision:** Cancelled — blocked by missing Rust toolchain (`link.exe`). **Instead:**
- Moved tokenizer, streaming tool-call parser, and repo map into `@helion/native` (TS).
- Repo map became **parallel + mtime-cached** (item 5) to close the 10x gap without a rewrite.
- Compaction became **async, hierarchical, non-blocking** (item 4).

**Trade-off accepted:** absolute performance ceiling vs comparable agents remains; we bet on
"fast enough in practice" plus a clean seam (`NativeTokenizer` interface) for a future
Rust core. The `NativeTokenizer` interface in `@helion/native` is exactly what a
napi-rs addon will implement.

---

### 2. Bun distribution & startup time — **DONE**

**Flagged:** Bun isn't self-contained; distributing requires bundling the runtime
(~100MB+) or forcing users to install Bun.

**Decision:** Use `bun build --compile` → `scripts/build-cli.mjs` emits
`dist/helion.exe`. Added `build:cli` and `bench:cold-start` scripts. Compiled binary
is self-contained; source still runs via `bun run packages/cli/src/bin/helion.ts`.

**Resolved:** the compiled binary used to fail at startup with
`Cannot find package 'react-devtools-core'`. The build no longer externalizes
that optional Ink peer dependency — `scripts/lib/build.mjs` resolves it to a
local stub through a Bun build plugin so the import is bundled. The shipped
binary now starts cleanly (`--version` → `0.1.0`), verified by
`bun run smoke:cli`.

---

### 3. No persistent server architecture — **DONE**

**Flagged:** agent loop runs inside the CLI/Desktop process; closing the terminal kills
the running task. Recommendation: a persistent `heliond` daemon.

**Decision:** Added `packages/daemon/` with a client/server protocol
(`client.ts`, `server.ts`, `session-runner.ts`, `protocol.ts`) and a headless
JSON-lines mode (item 11) so the Desktop app can attach to a long-lived process.
Sessions survive reconnects.

---

### 4. Context compaction blocks the agent loop — **DONE**

**Flagged:** synchronous summarization freezes the loop for ~10s.

**Decision:** `ContextManager` now separates concerns:
- `planCompaction()` is **synchronous** — the loop truncates context immediately and continues.
- `summarizeHierarchy()` runs **in the background** (a `PendingCompaction` promise) while the conversation proceeds with the truncated window.
- **Hierarchical summaries**: chunk every `summaryInterval` (default 10) messages, summarize chunks, then summarize summaries bottom-up.
- `needsCompaction()` triggers at 90% of the context budget; `compact()` applies the merged summary.

The agent loop continues the model call while the summarizer runs; the summary is
applied when it resolves.

---

### 5. Ink + React TUI may not scale — **ADDRESSED**

**Flagged:** React reconciliation in a terminal may drop frames during heavy streaming.

**Decision (initial):** Moved all pure rendering (markdown, diffs, token/cost formatting) into
`@helion/ui` as plain-DOM components (`Markdown`, `DiffView`) usable by both the Ink
CLI and the React Desktop app. Benchmarked via `bench:` scripts.

**Decision (Phase 8 / rendering engine):** Built a dedicated rendering engine in
`@helion/native/src/render/` that owns every terminal-reproduction concern — unicode
width, ANSI/SGR styling, a double-buffered `Screen` with incremental `CellPatch` diffs,
an LRU `RenderCache`, a `FrameScheduler` (idle/streaming/animation/none), motion
design (`Tween`/`Spring`/easing), and time-driven animations (`Spinner`/`Blink`/`Pulse`/
`Typewriter` driven by a shared `AnimationClock`). The same engine ships as a **Rust
napi-rs addon** in `@helion/native/native/` (`helion-native.<platform>-<arch>.node`,
built by `bun run build:native`) and as a functionally identical **TypeScript
fallback** (`TsRenderCore`), selected transparently by `loadRenderCore()`. The TUI
(`@helion/cli`) consumes the engine through one `AnimationLoop`/`renderCore` seam: a
-‑loop drives spinners, caret blink, panel slides (`useAnimatedWidth`) and status
pulse, markdown parsing is cached per content hash, and `/perf` reports backend, fps,
frame latency, dirty rows, and cache hit-rate. Core business logic stays TypeScript; the
engine owns low-level terminal rendering. (Verified via 47 engine unit tests + a new
7-test `AnimationLoop` suite; the Rust crate passes `rustfmt`/`rustc` parse on the
msvc target but the addon cannot link here without MSVC `link.exe`.)

---

### 6. Missing LSP integration — **DONE**

**Flagged:** no LSP client for real-time diagnostics, goto-definition, code actions.

**Decision:** Added `packages/lsp/` (message framing + manager). Covered by
`packages/lsp/test/framing.test.ts` and `packages/lsp/test/manager.test.ts`.

---

### 7. No subagent / verification architecture — **DONE**

**Flagged:** single agent loop, no child agents for review/testing.

**Decision:** Added subagent primitives (spawn isolated agents with fresh context) and
a reviewer path (`subagent`, `review` tools). The agent loop itself gained `PlanAgent`
(item 14) for read-only plan mode.

---

### 8. Prompted provider regex is fragile — **DONE**

**Flagged:** `/tool_call>...<\/tool_call>/` regex breaks on nested JSON, streaming
partials, and markdown fences.

**Decision:** Replaced with `ToolCallStreamParser` in `@helion/native` — a streaming
state machine that recognizes `<tool_call>` blocks (including fence variants) as
tokens arrive, tracks non-tool prose via `takeProse()`, and handles truncated blocks
with re-prompting (capped at 2 re-prompts). Used by `provider-prompted`.

---

### 9. No systematic prompt caching — **DONE**

**Flagged:** no strategy for cacheable breakpoints, cache-aware counting, or metrics.

**Decision:** Added `CacheStrategy` in `packages/agent-core/src/cache.ts` — inserts
`cache_control: { type: 'ephemeral' }` breakpoints on stable prefixes (system prompt,
tools, conversation). `provider-anthropic` streams through the beta prompt-caching
client and reads cache usage from `message_start`; `cache_read_input_tokens` /
`cache_creation_input_tokens` flow through `usage` into `UsageTracker`, priced via
`cacheReadUsdPer1M` / `cacheWriteUsdPer1M`.

---

### 10. File journal is a write bottleneck — **DONE**

**Flagged:** every write appends to SQLite's `file_journal`, blocking on high-frequency edits.

**Decision:** Switched to an **append-only JSONL journal** plus a **proactive flush**
(50 buffered ops or 100ms, both configurable: `journalFlushThreshold` /
`journalFlushIntervalMs`). `appendFileSnapshot` resolves the next `seq` once per
session and caches it (O(1) hot path). Session `touch` is deferred and drained on the
same flush cycle. Flushes are serialized to prevent interleaved batch inserts.

---

### 11. No headless / CI mode — **DONE**

**Flagged:** no `-p` non-interactive mode, no GitHub Actions / PR-review integration.

**Decision:** Added `--headless` — a JSON-lines protocol (`packages/cli/src/commands/headless.ts`)
that reads user messages and permission decisions from stdin and writes `AgentEvent`
JSON to stdout. When a `--ipc <path>` is provided alongside `--headless`, the same
loop serves over a Unix domain socket / Named Pipe instead, encoding every event as a
MessagePack frame via `packages/daemon/src/ipc/`. This is the integration seam for CI,
pre-commit hooks, and the Tauri sidecar.

---

### 12. Context manager lacks RAG — **DONE**

**Flagged:** repo map can exceed the context window on large codebases; no retrieval.

**Decision:** Added `packages/rag/`: `chunkText` (overlapping line chunks with 1-based
`startLine`/`endLine`), `tokenizeCode` (camelCase/snake_case term splitting), `RagIndex`
(sparse BM25 via `bm25Scores`), `buildIndexFromDir` (gitignore-aware, `maxFiles` cap),
`formatRetrievedSnippets` (`<file … lines="1-60">` blocks), and JSON
`serialize()`/`deserialize()`. `ContextManager.build()` accepts a `retrieved` string
and embeds it as `<retrieved_snippets>` in the system prompt, counted in the estimate.
A pluggable `Embedder` interface is the seam for a future dense model (Ollama/OpenAI).

---

### 13. No connection pooling for LLM clients — **DONE**

**Flagged:** new HTTP connection per request adds ~100-300ms TLS handshake per turn.

**Decision:** Added `@helion/provider-shared`:
- `createPooledAgent()` — a keep-alive `agentkeepalive.HttpsAgent` with a bounded socket pool (`maxSockets`, `maxFreeSockets`, `keepAliveMsecs`, `freeSocketTimeout`, all configurable).
- `DEFAULT_AGENT` — a process-wide shared instance.
- `provider-anthropic` and `provider-openai` accept `httpAgent` (defaulting to `DEFAULT_AGENT`); the OpenAI-compat provider only injects it for `https:` endpoints (local `http://` Ollama/vLLM/LM Studio keep the SDK default).
- Providers already create one SDK client per session and reuse it every turn.

---

### 14. Missing agent modes (plan vs build) — **DONE**

**Flagged:** single `Agent` class, no mode switching.

**Decision:** Added `PlanAgent` (read-only: no writes, no shell) and a `--plan` flag;
`PlanAgent` composes with the plan agent event type. Build mode keeps full tool access
with permission checks. A future `review` mode (diffs must be approved) is noted.

---

### 15. Token counting is approximate — **DONE**

**Flagged:** `gpt-tokenizer` cl100k_base counting drifts from real tokenization → window
overflows or wasted tokens.

**Decision (three parts):**
1. **Accurate local counting**: `BpeTokenizer` in `@helion/native` wraps `gpt-tokenizer`'s
   bundled OpenAI BPE vocabularies (`cl100k_base` via `gpt-tokenizer/encoding/cl100k_base`,
   `o200k_base` for newer models). No external data files — works offline and bundles
   into the compiled binary. `createTokenizer(encoding)` picks BPE or the fast
   `UnicodeTokenizer` heuristic. `encode` selects the encoding via **subpath import**,
   not a string argument.
2. **Exact API where available**: `provider-anthropic` gains `useExactCounting` →
   `countRequestTokens(request)` calls the official Anthropic count-tokens API (reusing
   `toAnthropicMessages`/`toAnthropicTools`) and returns real `input_tokens`, falling
   back to the local estimator on error. `ModelProvider` gains optional
   `countRequestTokens?` and a `supportsExactCount` capability. The provider interface
   now splits counting into two tiers: `estimateTokens(text): number` (sync, required)
   for hot-path budget checks, and `countTokens?(text): Promise<number>` (async,
   optional) for provider-specific exact counting.
3. **Safety margin**: `budgetForMaxContext(maxContextTokens, { marginRatio = 0.05 })`
   derives a `ContextBudget` keeping 5% of the provider's real window free;
   `countWithMargin`/`wouldExceedMaxTokens` apply the same per-string margin. When a
   provider advertises `supportsExactCount`, the agent confirms a local-estimate
   compaction trigger with the exact API before summarizing.

---

## Architectural fixes (2026) — four risks, four dispositions

A follow-up review of the SCALING.md items' *execution* flagged four structural risks.
Unlike the original item list, these are cross-cutting architecture decisions, so they
are logged here as a group. Two shipped as code now; two are decided but **deliberately
deferred** (structural changes to the repo and the runtime boundary, per `AGENTS.md`).

| # | Risk | Decision | Status |
|---|---|---|---|
| 1 | Custom terminal render engine runs on a React/Ink hot path — the very path we built the engine to replace | New **direct-buffer path** bypasses React: `render.StreamBuffer` (2D cell grid + painted snapshot) + `render.renderPatches` (ANSI blitter), consumed by a CLI `StreamPainter` on a ~60fps diff tick. Ink keeps only static chrome. | **DONE** (code + tests) |
| 2 | `agent-core` "in Rust" (napi-rs in Tauri) is a false seam — it runs in-process on the UI thread, not as the agent | **Sidecar is real**: the Node/TS agent stays in `agent-core`, ships as a standalone binary (`bun build --compile`) and runs as a separate process serving MessagePack frames over a Unix domain socket / Named Pipe (`--headless --ipc <path>`, `packages/daemon/src/ipc/`), with stdio JSON-lines as the fallback transport. No in-process FFI. | **DONE** (code + tests) |
| 3 | 25+ packages inflate build/lint/CI time and package-manager overhead | Defer consolidation to a focused follow-up: collapse to ~8 modules (agent, cli/daemon, native, rag, sessions, context, providers, ui/desktop) around existing boundaries; each module keeps a thin package.json so imports stay `@helion/<name>`. | **DECIDED — docs only** |
| 4 | BM25-only RAG is blind to paraphrase and out-of-vocabulary synonyms | **Hybrid retrieval**: BM25 fused with dense embeddings. `OllamaEmbedder` (local `/api/embeddings`), pure-TS in-memory cosine `VectorIndex` (exact kNN; HNSW-swappable surface), `hybridSearch` weight-fuses normalized scores. BM25 is the instant offline fallback. | **DONE** (code + tests) |

**Why the pure-TS vector index (fix 4):** `hnswlib-node` is a C++ addon that cannot be
built here (no MSVC `link.exe`, same blocker as the Rust rewrite, item 1). The flat
index gives exact results at repo-scale (≤ a few hundred K chunks) and exposes the
`add`/`query`/`serialize` surface a native HNSW build will implement, so swapping the
backend later changes nothing at the call sites.

**Why the sidecar over FFI (fix 2):** a native addon runs on the caller's thread and
blocks the UI; a sidecar process gets a real memory/time budget, survives UI crashes,
and already fits the daemon architecture (item 3). The TS agent → binary boundary is
exactly the existing `helion` executable, so the IPC contract is unchanged.

---

## Phase 10 — self-regulation layer (token & context protection)

Phase 10 (see `docs/archived-plans/11-phase-10-agent-core-elite.md`, delivered) added a defensive
layer around the agent loop whose primary job is keeping the context window bounded,
the reload cost low, and the run resumable. These are token-economics decisions as
much as stability ones:

| Guardrail | Token/context impact |
|---|---|
| **Tool-output capping** (`tool-output.ts`, on by default) | Caps each tool result at `maxToolOutputTokens` (default 2000); middle-truncates with a "use read to see more" marker. Prevents one noisy call from permanently crowding out the window. |
| **Stale-context pruning** (`stale-context.ts`, on by default) | Read results that predate a later edit of the same file are replaced with a short notice before each request, so the model stops re-requesting files it believes it already has and never reasons from an old snapshot. |
| **Dynamic tool selection** (`tool-select.ts`, opt-in via `dynamicToolSelection`) | While planning, execution tools (`write`/`edit`/`bash`/network/subagents) are hidden from the advertised schema — smaller tool payload per turn. Tools already referenced are kept for provider schema consistency. |
| **Loop circuit breaker** (`loop-detector.ts`, opt-in via `loopDetector`) | Intercepts repeated identical-failed tool calls and hard-stops at the third attempt, avoiding multi-turn token burn on a stuck/hallucinating model. |
| **Small-model delegation** (`subagent.ts`) | `createSubagentTool`/`createReviewTool` accept a `provider` override so delegated research/review runs on a cheap `small` model instead of the parent's main model. |
| **Per-tool timeouts** (`toolTimeoutMs`) | A hung tool (parked permission prompt, blocking shell) aborts with a distinct reason instead of blocking the whole run indefinitely. |

Full suite: **1218 tests passing**, `tsc --noEmit` clean, Biome clean (Phase 10 added
38 tests across `loop-detector`, `tool-output`, `stale-context`, `tool-select`,
`interruption`, `rules-tool`, plus agent-core/subagent rules cases).

---

## Post-Phase 10 interface hardening

The interface changes below landed after Phase 10 to close gaps flagged in the
UPDATES.md review. They affect the provider contract, the tool-result surface, the
permission engine, and the agent event stream — all downstream of `agent-core`.

### `ToolResult` discriminated union

`ToolResult` was `string`; now a discriminated union (`text | json | image | error`).
`stringifyToolResult()` converts to string for the model; UIs can render structured
forms (collapsible JSON trees, image previews, error code badges). `isErrorToolResult()`
type-narrows errors. `textResult()`, `jsonResult()`, `errorResult()` constructors
standardize creation.

### `PermissionEngine.check()` is always async

`check()` now returns `Promise<PermissionDecision>` (was
`PermissionDecision | Promise<PermissionDecision>`). Callers no longer need conditional
`await` / `Promise.resolve()` wrapping. Static engines return
`Promise.resolve('allow')`.

### `finish_reason` required on assistant messages

`Message` assistant variant's `finish_reason` is now required (was optional). Defaults to
`'stop'` when the provider does not report one; persisted with the message so reloaded
sessions keep the metadata.

### Token-counting two-tier split

`estimateTokens(text): number` is a synchronous local heuristic on the hot path (context
budgets, tool-output truncation, cache breakpoints — no `await`). `countTokens?(text):
Promise<number>` is an optional async provider-specific method (e.g. Anthropic's exact
count-tokens API). Callers use `estimateTokens` for speed; the agent confirms compaction
triggers with `countTokens` when the provider advertises `supportsExactCount`.

### Thinking events

New `thinking_delta` and `thinking_end` event types in both `AgentEvent` and
`CompletionChunk`. The Anthropic provider maps extended-thinking blocks through these
events. The CLI renders `thinking_delta` as `… ` prefixed text in `formatEvent`.

### Mode-aware RAG retrieval

`retrieveByMode({ index, query, mode, ... })` accepts an explicit `RetrievalMode`
(`'lexical' | 'semantic' | 'hybrid'`). When semantic/hybrid is requested but no vector
index or embedder is available, it degrades to lexical with an `onWarning` callback
instead of silently self-degrading. Returns `{ chunks, mode, degraded }`.

### Loop breaker key includes error type

`LoopDetector.record(call, isError, errorType?)` accepts an optional error type string
(typically the tool error's `code`). The breaker signature is
`tool_name + canonicalized_args + last_error_type`, so a repeated call that now fails
with a *different* error type no longer counts against the loop.

---

## Performance budget reality check (as decided)

| Metric | Competitive reality | Helion decision / result |
|---|---|---|
| CLI startup: 200ms target | Comparable CLI ~80ms | `bun build --compile` binary; `bench:cold-start` tracks it |
| Repo map (10k files): 5s | Comparable CLI ~500ms | Parallel + mtime-cached repo map in `@helion/native` (item 5) |
| Context compaction: 10s | Ideal <2s | Async background compaction; loop never blocks (item 4) |
| Token counting | tiktoken-accurate | Real BPE cl100k/o200k + Anthropic exact API + 5% margin (item 15) |
| TLS handshake per turn | pooling | Shared keep-alive agent across providers (item 13) |
| TUI render: 16ms | ratatui ~1-2ms | Rendering moved to `@helion/ui` plain-DOM; Ink decoupling deferred |
| Streaming token output | Comparable CLI (Ink) | Direct-buffer `--stream` path (`render.StreamBuffer` + `StreamPainter`) bypasses React on the hot path; only changed ANSI runs are blitted (fix 1) |
| RAG retrieval recall | BM25 blind to synonyms | Hybrid: BM25 fused with Ollama/`VectorIndex` cosine scores; BM25 is the offline fallback (fix 4) |

Measured on the Windows development host (2026-11-06, 9 runs for cold start and
5 for the repo map):

- **Cold start** (`bun scripts/bench-cold-start.mjs`, minified `dist/helion.exe`):
  `--version` p50 449ms / p95 532ms; `--help` p50 480ms; `daemon status` p50
  488ms; `sessions list` p50 507ms; `providers list` p50 475ms.
- **Repo map, 10k files** (`bun packages/native/scripts/bench-repomap-10k.ts`,
  run via bun — the `node --import tsx` form is blocked on some sandboxed
  hosts): cold p50 2392ms / p95 2617ms; warm (mtime cache) p50 457ms /
  p95 622ms.

The cold-start numbers are still above the original 200ms target. Minification
(`HELION_MINIFY=1 bun scripts/build-cli.mjs`) cut the binary from 105.7MB to
103.8MB and p50 from ~515ms to ~449ms (~13%). A `bun --version` baseline on
the same host is 268–521ms (9 runs), so process-start plus image-load of a
~104MB single-file Bun binary is the floor here; the remaining gap needs a
lazy-init pass (deferring module top-levels off the `--version`/`--help` path),
not more minification. Within the 5s repo-map target, cold and warm. The warm
path parallelises the 10k `stat` calls and reads a ~3.2MB JSON cache; the
benchmark synthesizes a 10k-file/100-directory tree, so absolute numbers vary
with filesystem and antivirus.

That lazy-init pass has since been done for `--version`: the command registry
and the system prompt are imported dynamically, so `--version` never evaluates
them. On the compiled binary that is a modest saving — the image load dominates,
and the warm `--version` p50 went from ~359ms to ~301ms — but on the source
path it is the difference between ~3.3s and ~1.7s (`node --import tsx`).

---

## Final verdict status

SCALING.md's three "fundamental issues" and their disposition:

1. **Persistence** — daemon-based architecture: ✅ `packages/daemon/` + headless protocol.
2. **Performance** — native code for compute-heavy paths: ✅ partially, via
   `@helion/native` TS fast-path (Rust core cancelled on toolchain grounds, item 1).
3. **Intelligence** — LSP + subagents: ✅ `packages/lsp/` + subagent/review primitives.

Of the 15 items: **13 delivered ✅, 1 cancelled (blocked) ⛔, 1 addressed-as-scoped ✅.**
Full suite: **1218 tests passing**, `tsc --noEmit` clean, Biome clean.

---

## Related docs

- [`docs/archived-plans/08-phase-7-hardening.md`](../docs/archived-plans/08-phase-7-hardening.md) — delivery tracker & definition of done
- [`ARCHITECTURE.md`](../ARCHITECTURE.md) — §8 provider layer, §8.4 pooling, §8.5 token counting
- [`docs/concepts/providers.md`](./concepts/providers.md) — provider interface incl. `countRequestTokens` / `supportsExactCount`
- [`CHANGELOG.md`](../CHANGELOG.md) — per-item delivery notes
