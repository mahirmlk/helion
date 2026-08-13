> **ARCHIVED** — This document is a historical plan from the Helion project. It is retained for reference only and may contain outdated information.

---

> **DELIVERY STATUS: ✅ DELIVERED** — Phase 9 was completed as planned. All seven features (9-A through 9-G) are fully implemented: parallel safe tool execution, speculative tool execution, streaming edit application, git-native session branches, smart context inclusion, deterministic replay & sharing, and background agent monitoring. See `packages/agent-core/src/scheduler.ts`, `packages/agent-core/src/speculative.ts`, `packages/tools/src/stream-edit.ts`, `packages/cli/src/lib/git.ts`, `packages/context/src/related.ts`, `packages/agent-core/src/replay.ts`, and `packages/cli/src/bg-runtime.ts` for the current implementations.

---

# Helion — Phase 9: Pre-Ship Feature Execution

> **Status:** complete (9-A, 9-B, 9-C, 9-D, 9-E, 9-F, 9-G all done). This plan is the source
> of truth for delivering the differentiation / performance features. It defines the
> order, files, and exit criteria for each feature.

---

## Scope

The pre-ship feature roadmap lists seven differentiation / performance
features. This plan breaks them into executable phases, ordered by dependency
so each builds on stable, tested primitives:

| # | Feature | Package(s) | Priority |
|---|---|---|---|
| 3 | Parallel Safe Tool Execution | agent-core | high |
| 1 | Speculative Tool Execution (PASTE) | agent-core | high |
| 2 | Streaming Edit Application | agent-core, fs, ui | high |
| 4 | Git-Native Session Branches | sessions, cli, fs | high |
| 6 | Smart Context Inclusion | context, agent-core | medium |
| 8 | Deterministic Replay & Sharing | sessions, cli | medium |
| 11 | Background Agent Monitoring (`/bg`) | cli, daemon | medium |

See [`ARCHITECTURE.md`](../ARCHITECTURE.md) for the non-negotiable constraints:
every file mutation through `FileStore`, no provider SDK in `agent-core`, tagged
union events, strict TypeScript.

---

## Phase 9-A — Parallel Safe Tool Execution (Feature 3)

### Goal
Execute the independent tool calls of a turn concurrently instead of
sequentially, using a dependency-aware scheduler. `PermissionEngine` still gates
every call; writes to the same path and shell commands stay sequential.

### Deliverables
- `packages/agent-core/src/scheduler.ts` — `executionBatches(calls, tools)`
- Reuse patterns: `READ_ONLY_TOOLS`, `WRITE_TOOLS`, `SHELL_TOOLS` already exist
  in `agent.ts`; hoist into scheduler.
- Wire into `runLoop`'s `pendingCalls` execution.

### Status: ✅ COMPLETE
- `scheduler.ts` exported `executionBatches`, `toolCategory`, `isSafeToParallelize`,
  `READ_ONLY_TOOLS`, `WRITE_TOOLS`, `SHELL_TOOLS`, `NETWORK_TOOLS`;
  `SchedulerOptions` with `parallelBashPatterns`.
- Wired into `runLoop`; added `mergeToolExecutions` concurrent-merge generator.
- Tests: `test/scheduler.test.ts` (7), `test/parallel.test.ts` (2).

### Exit Criteria
- Unit tests: independent reads run concurrently (timing), same-path writes
  sequence, bash never runs in parallel, permission gating is preserved.
- Full suite + typecheck + biome pass.

---

## Phase 9-B — Speculative Tool Execution (Feature 1)

### Goal
Mine historical session patterns and pre-execute predicted read-only tools
while the LLM is still streaming, caching results to yield <1 ms when the real
call arrives.

### Deliverables
- `packages/agent-core/src/speculative.ts` — `SpeculativeExecutor`
- Classify tools `safe-to-speculate` vs `never-speculate`.
- Wire into the tool execution path in `runLoop`.

### Status: ✅ COMPLETE
- `speculative.ts` exported `PatternIndex`, `SpeculativeExecutor`,
  `speculativeCandidates`, `namingPairs`, `callKey`, `isSpeculatable`.
- Wired via `speculative?: boolean` Agent option: `peek()` serves confirmed
  reads; `afterTurn` fires predicted reads per batch; reads gated by
  `permissions.check`.
- Tests: `test/speculative.test.ts` (8), `test/speculative-agent.test.ts` (1).

### Exit Criteria
- Unit tests: prediction precision, no side effects for discarded speculations,
  write/shell tools never speculated, cached results served instantly.

---

## Phase 9-C — Streaming Edit Application (Feature 2)

### Goal
Apply `edit` search/replace blocks to the VFS as they stream, render ghost
previews, roll back on revision, commit on `tool_call_end`.

### Deliverables
- `packages/tools/src/stream-edit.ts` — detect complete `search`/`replace`
  pairs in the delta stream using the existing `ToolCallParser`.
- Speculative VFS transaction + rollback in `fs`.

### Status: ✅ COMPLETE
- `stream-edit.ts` (`StreamingEditParser`, `scanObject`), `speculative-vfs.ts`
  (`SpeculativeVfs` overlay), `stream-coordinator.ts`
  (`StreamingEditCoordinator`). All exported from their package indexes.
- agent-core: `onToolCallDelta` threaded through run/runLoop/callModel; new
  `edit_ghost` event type added to `events.ts`.
- Tests: `tools/test/stream-edit.test.ts` (10), `fs/test/speculative-vfs.test.ts`
  (5), `tools/test/stream-coordinator.test.ts` (5).

### Exit Criteria
- Unit tests: partial match held, revision re-applied, cancellation discards.

---

## Phase 9-D — Git-Native Session Branches (Feature 4)

### Goal
Every session runs on `helion/session-{ulid}`; edits auto-commit; `session_end`
offers merge/diff/keep; `--resume` and `--fork` operate on branches.

### Deliverables
- `packages/sessions`: add `original_branch` / `current_branch` columns &
  metadata (bump `SCHEMA_VERSION`).
- `packages/cli/src/git/session-branches.ts` — git helper (spawn `git`).
- Slash commands `/git-status`, `/git-diff`, `/git-log`, `/git-commit`.
- Session end options (merge / diff / keep).

### Status: ✅ COMPLETE
- `sessions`: `original_branch`/`current_branch` columns + metadata,
  `SCHEMA_VERSION` 1 → 2, `original_branch` stable on update.
- `packages/cli/src/lib/git.ts`: `createSessionBranch`, `forkSessionBranch`,
  `checkoutSessionBranch`, `mergeSessionBranch`, `checkpoint`, `isDirty`,
  `diffSummary`/`diffFull`, `gitStatus`/`gitDiff`/`gitLog`/`gitCommit`,
  `listSessionBranches`, `currentBranch`, `isGitRepo`.
- Slash commands `/git-status`, `/git-diff`, `/git-log`, `/git-commit`
  wired in `chat.tsx`.
- `helion chat --fork <id>` / `--no-git-branches`; new session records
  original/current branch and persists metadata; `--resume` checks out branch.
- `helion sessions {merge,diff,keep,branches}` subcommands.
- Tests: `cli/test/git.test.ts` (8), `cli/test/session-branches.test.ts` (5),
  sessions metadata tests.

### Exit Criteria
- Unit/integration tests in a temp git repo: branch created on start, auto-commit
  before edit, resume/fork work.

---

## Phase 9-E — Smart Context Inclusion (Feature 6)

### Goal
Automatically inject related files (naming-pair, repo-map edge, session memory)
into the context window before the agent asks.

### Deliverables
- `packages/context/src/related.ts` — `RelatedFileResolver`
- Wire into the context manager `build()` and the agent loop.

### Status: ✅ COMPLETE
- `related.ts` exports `RelatedFileResolver`, `namingPairs`, `references`,
  `MAX_FILES` (3), `MAX_TOKENS` (2000), `RepoSnapshot`, `RelatedFile`.
  Naming pairs (test/spec/stories + style siblings + reverse test→source),
  relative-import references, repo-map edges, session-memory priority.
- `ContextWindow.related` + `build({ related })`; rendered as `<related_files>`
  in the system message; counted in `estimate()`.
- agent-core: `AgentOptions.relatedFilesProvider` / `RunLoopOptions.relatedFilesProvider`
  threaded through `run()` → `runLoop()` → `buildWindow()` (now async).
- CLI: `@helion/context` dependency added; `lib/related-files.ts`
  `createRelatedFilesProvider` lazily walks the repo, seeds from tool-call
  paths in history, accumulates session memory; wired into `ChatApp`.
- Tests: `context/test/related.test.ts` (15), `context/test/manager.test.ts`
  related block (3), `cli/test/related-files.test.ts` (4).

### Exit Criteria
- Unit tests: naming pairs, repo-map edges, deduplication, cap at 3 files / 2000
  tokens.

---

## Phase 9-F — Deterministic Replay & Sharing (Feature 8)

### Goal
Record every event + LLM chunk as JSONL; replay step-by-step without API calls.

### Deliverables
- `packages/sessions`: replay log storage (`replay` table / `.replay` file).
- `packages/agent-core`: record `AgentEvent`s during `run`.
- `packages/cli`: `helion replay <id> [--speed] [--pause-on tool_call]`.

### Status: ✅ COMPLETE
- `packages/agent-core/src/replay.ts`: `recordReplay` (pass-through recorder,
  one JSONL line per event tagged with ms offset from start), `replayEvents`
  (step-by-step replay with `speed`/`pauseOn`/`onPause`/`sleep`), `replayAll`,
  `parseReplayLine`, `replayLine`. Exported from agent-core index.
- `packages/sessions`: `appendReplayLine`/`appendReplayLines`/`loadReplayLines`/
  `hasReplay`/`deleteReplay` (per-session `<id>.replay` JSONL, removed on delete).
- `helion run --record` (needs `--session-id`) wraps `recordReplay` and persists.
- `helion replay <id> [--speed n] [--pause-on types] [--json] [--data-dir]`.
- Tests: `agent-core/test/replay.test.ts` (8), `sessions` replay block (4),
  `cli/test/replay-runtime.test.ts` (3).

### Exit Criteria
- Unit tests: round-trip record → replay reproduces the same events.

---

## Phase 9-G — Background Agent Monitoring (Feature 11)

### Goal
`/bg "task"` starts a detached daemon session; `attach`/`bg-list` monitor it.

### Deliverables
- Daemon integration already exists (`@helion/daemon`).
- CLI `/bg`, `attach`, `bg-list` subcommands; `StatusBar` background indicator.

### Status: ✅ COMPLETE
- `packages/cli/src/commands/bg-runtime.ts`: `runBgStart` (auto-starts the
  daemon via `startDetached`, then `start`s a detached session), `runBgList`
  (returns daemon session summaries), `runBgAttach` (subscribes, streams live
  events until `session_end`/`error`, returns the persisted transcript for
  completed sessions). Client surface is injectable for tests.
- `packages/cli/src/lib/event-format.ts`: shared `formatEvent` (moved out of
  `replay-runtime.ts`) used by both `helion replay` and `helion bg attach`.
- CLI: `helion bg start <task>`, `helion bg attach <id>`, `helion bg list`.
- Slash commands: `/bg <task>`, `/attach <id>`, `/bg-list` wired in chat.tsx;
  `StatusBar` shows a `● N bg` indicator via the new `bgCount` store field.
- Tests: `cli/test/bg-runtime.test.ts` (4).

### Exit Criteria
- Integration is wired and typechecks; unit tests for the client additions.

---

## Definition of Done

- [x] All packages typecheck (`bun run typecheck`)
- [x] All unit tests pass (`bun test`)
- [x] Biome clean (`bun run check`)
- [x] Each feature has at least one focused unit test
- [x] CHANGELOG.md updated with new features under "Unreleased"