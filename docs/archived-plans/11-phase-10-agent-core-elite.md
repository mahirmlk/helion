> **ARCHIVED** — This document is a historical plan from the Helion project. It is retained for reference only and may contain outdated information.

---

> **DELIVERY STATUS: ✅ DELIVERED** — Phase 10 was completed as planned. All seven features are fully implemented: loop & hallucination circuit breaker (`LoopDetector`), stale-context auto-pruning (`pruneStaleReads`), dynamic tool selection (`selectToolsForTurn`), graceful interruption & context salvage, sub-agent delegation via small model, episodic project memory (`.helion/rules`), and tool output truncation (`limitToolOutput`). Additional interface hardening: `ToolResult` discriminated union, `PermissionEngine.check()` always async, `finish_reason` required on assistant messages, error retry policies, RAG fallback events, sidecar auto-restart, and `ProviderTokenizer` adapter. See `packages/agent-core/src/loop-detector.ts`, `packages/agent-core/src/stale-context.ts`, `packages/agent-core/src/tool-select.ts`, `packages/agent-core/src/subagent.ts`, `packages/agent-core/src/tool-output.ts`, and `packages/tools/src/builtin/rules.ts` for the current implementations.

---

# Phase 10 — Elite Agent Core: Self-Regulation & Context Protection

**Goal:** Turn `packages/agent-core` from a "dumb chat loop" into an intelligent,
self-regulating runtime. The core must actively manage its own cognitive load,
recover from its own mistakes, and protect its context window — so it never gets
stuck in a loop, never hallucinates from stale file content, never blows up the
window with one bad tool call, and degrades gracefully when interrupted.

**Scope:** `packages/agent-core` is the primary surface. Companion changes land
in `packages/tools` (rules tool) and `packages/cli` (rules loading, tool
registration). No provider SDKs are imported by the core (constraint 1); no
`any` / `as unknown as X` in the core (constraint 2).

**Non-negotiable constraints honored:** every `AgentEvent` remains a tagged union
(we only *add* optional fields), tool args stay validated by the registry,
file mutations keep flowing through `FileStore`, and the provider boundary stays
clean.

---

## What ships in this phase

| # | Feature | Home | New/changed files |
|---|---------|------|-------------------|
| 1 | Loop & hallucination circuit breaker | `agent-core` | `src/loop-detector.ts` (new), `src/agent.ts`, `src/events.ts`, `src/index.ts` |
| 2 | Stale-context auto-pruning | `agent-core` | `src/stale-context.ts` (new), `src/agent.ts`, `src/index.ts` |
| 3 | Dynamic tool selection | `agent-core` | `src/tool-select.ts` (new), `src/agent.ts`, `src/index.ts` |
| 4 | Graceful interruption & context salvage | `agent-core` | `src/agent.ts`, `src/events.ts` |
| 5 | Sub-agent delegation via a small model | `agent-core` | `src/subagent.ts`, `src/index.ts` |
| 6 | Episodic project memory (`.helion/rules`) | `agent-core` + `tools` + `cli` | `src/agent.ts`, `packages/tools/src/builtin/rules.ts` (new), `packages/tools/src/index.ts`, `packages/cli/src/lib/built-in-tools.ts`, `packages/cli/src/hooks/use-agent.ts` |
| 7 | Tool output truncation & lazy loading | `agent-core` | `src/tool-output.ts` (new), `src/agent.ts`, `src/index.ts` |

Every feature ships with unit tests in `packages/agent-core/test/` (and
`packages/tools/test/` for the rules tool).

---

## Phase 1 — Loop & hallucination circuit breaker

### Problem
The agent re-issues the *same* failing tool call (a `bash` test that keeps
failing, an `edit` with the same wrong search string), burning tokens and
freezing the UI.

### Design
New `src/loop-detector.ts`:

- `callKey(call)` — stable hash of `name + arguments` (arguments serialized with
  a deterministic, key-sorted stringifier so semantically-equal args hash equal).
- `LoopDetector`:
  - `record(call, isError)` — push the key into a rolling window (default last
    6 executed calls) and remember the most recent error status per key.
  - `check(call): 'ok' | 'warn' | 'stop'`:
    - identical key appears **≥ 2** times in the window **and** the last
      identical execution **failed** → `'warn'`
    - identical key appears **≥ 3** times in the window (last one failed) →
      `'stop'`
    - otherwise `'ok'`
  - Read-only calls (`read`, `glob`, `grep`, `lsp_*`) are only ever flagged when
    they previously *failed* — a successful repeated read is a legitimate
    re-check (e.g. after an edit), not a loop.
- Configurable via `LoopDetectorOptions` (`windowSize`, `maxOccurrences`).
- Optional: a `skip` predicate to exempt tools (default: none).

### Wiring (`src/agent.ts` → `runLoop`)
1. `AgentOptions.loopDetector?: LoopDetector | false` (default `false` — opt-in,
   so existing `max_steps` behaviour is untouched unless the host enables it).
2. Inside the tool-execution loop, before each batch runs:
   - any `check()` → `'stop'`: flush pending compaction, then
     `yield { type: 'session_end', reason: 'error', message: "Agent stuck in tool-call loop." }`
     and return.
   - any `check()` → `'warn'`: that call is **not executed**; instead a synthetic
     `tool_result` (`is_error: true`) is emitted with the loop admonition, and a
     system message is appended to history
     (*"You are in a loop. You have tried this exact tool call before and it failed. Stop, analyze the error message, and try a completely different approach."*).
     The synthetic `tool_result` keeps the `tool_call → tool_result` schema valid
     so the provider does not crash on the next turn.
3. After each batch merges, `record(call, isError)` for every call that actually
   executed (error flag harvested from the `tool_result` event).

### Events
`session_end` gains an optional `message?: string` (backward-compatible; the
discriminated union is unchanged otherwise).

### Tests — `test/loop-detector.test.ts`
- `callKey` stability & argument-order insensitivity.
- Same call fails twice in a row → second attempt `'warn'`, third → `'stop'`.
- Successful repeated read stays `'ok'`.
- Window eviction (old identical keys stop matching).
- Integration: `Agent` with a failing tool + `loopDetector` ends `'error'` with
  the loop message and never re-executes the tool after the first warn.
- Integration: without a loop detector, `max_steps` behaviour is unchanged.

---

## Phase 2 — Tool output truncation & lazy loading

### Problem
`cat huge.json` or a noisy `npm test` returns tens of thousands of tokens and
permanently damages the context window.

### Design
New `src/tool-output.ts`:

- `limitToolOutput(output, opts): Promise<{ content, truncated, omittedLines, omittedTokens }>`
  - Fast path: if `output.length <= maxCharsFast` (default `maxTokens * 4`
    chars ≈ token estimate) return unchanged **without** calling the tokenizer.
  - Token check: use an injected `countTokens` (the provider's local tokenizer;
    never an exact-count API call) to decide if the output exceeds
    `maxTokens` (default 2000).
  - Middle-truncation: keep the head (~40%) and tail (~60%) of the allowed
    budget, join with
    `\n...[N lines / M tokens truncated]...\nUse the 'read' tool with line ranges if you need to see more.\n`
- Pure, dependency-free; exported and unit-tested independently of the loop.

### Wiring (`src/agent.ts` → `Agent.executeToolCall`)
- `AgentOptions.maxToolOutputTokens?: number` (default 2000; `0` disables).
- After a tool executes (success or failure), pass the result through
  `limitToolOutput` before the `tool_result` event *and* before the `tool` role
  message is appended to history. Subagent reports pass through the same gate
  automatically because they are tool results.

### Tests — `test/tool-output.test.ts`
- Under-limit output unchanged; over-limit truncated with the marker.
- Token-based decision (injected counter) vs char fast-path.
- Wires into the `Agent` loop: a tool returning a huge string is truncated in
  both the event and the `tool` message; history length bounded.

---

## Phase 3 — Stale-context auto-pruning

### Problem
A 1,000-line file read at step 1 stays in the window after the file is edited at
step 4; the model can misread old code.

### Design
New `src/stale-context.ts`:

- `pruneStaleReads(history, opts?): Message[]` — returns a *copy* of history with
  stale `read` results replaced by
  `[System: Previous version of '<path>' omitted for context. It has since been edited. Use the 'read' tool again if you need to see it.]`
- Algorithm:
  1. Correlate assistant `tool_calls` (by `id`) → `{ name, args }`.
  2. Walk history: for `write`/`edit` calls record `path → history index` (last
     write index wins). For `tool` messages named `read`, resolve the path via
     the matching assistant call.
  3. A `read` result is stale when the same path was written *after* that read
     in the timeline.
  4. Only replace results longer than `minPruneChars` (default 500) to avoid
     churning small reads.

### Wiring (`src/agent.ts` → `runLoop` / `callModel`)
- `AgentOptions.staleReadPruning?: boolean` (default `true`).
- `callModel` receives a pruned copy of history; the raw history is still what
  gets persisted to the session store (audit/undo stays intact). Because the
  pruning runs at the provider-request boundary, the model never sees the old
  content and the token bill reflects the smaller window.

### Tests — `test/stale-context.test.ts`
- Read → edit → read sequence: the pre-edit read is pruned, the post-edit read
  is kept.
- Unrelated-file edits do not prune other files' reads.
- Non-read tool messages untouched; small reads untouched.
- Integration: a provider request after an edit does not contain the stale read
  body but keeps the fresh read.

---

## Phase 4 — Dynamic tool selection

### Problem
Shipping every tool schema on every turn wastes tokens, adds latency, and makes
the model pick irrelevant tools.

### Design
New `src/tool-select.ts`:

- `ToolPhase = 'planning' | 'execution'`.
- `isPlanningPhase(history)` — scan messages *after the last `user` message*; if
  any assistant tool call names an execution tool (`write`, `edit`, `bash`,
  `network`, `subagent`, `review`) the phase is `'execution'`, else
  `'planning'`. No `user` message in scope → treat as `'execution'` (safe).
- `activeFile(history)` — the most recent file path referenced by a
  read/write/edit call in history.
- `selectToolsForTurn({ tools, history, phase?, activeFile? }, opts): Tool[]`:
  - planning phase hides execution tools (default: the set above),
  - active file ending in `.md` hides a configurable extra set (default: `[]`;
    mechanism in place for e.g. hiding test/compile tooling in docs),
  - **schema-consistency guard:** any tool whose name appears in history's
    assistant `tool_calls` (or `tool` messages) is *always* kept — providers
    reject conversations that reference undeclared tools, so a tool used earlier
    can never be hidden retroactively.
- `DynamicToolSelectionOptions` (`enabled`, `hideInPlanning`, `hideForMarkdown`).

### Wiring (`src/agent.ts` → `runLoop`)
- `AgentOptions.dynamicTools?: DynamicToolSelectionOptions | false` (default
  `false`).
- Each iteration: compute `activeTools = selectToolsForTurn(...)` and pass that
  list to `callModel` (tools + cache annotation). The registry still validates
  whatever the model actually calls.

### Tests — `test/tool-select.test.ts`
- Planning phase hides `bash`/`edit`/`write`, keeps `read`/`glob`/`grep`.
- Phase flips to execution after a `bash` call in history.
- Tools referenced in history are never hidden (schema guard).
- `.md` active file hides the configured extra set.
- Integration: with `dynamicTools` enabled, the provider's request tools are the
  filtered set; without it, all tools are passed.

---

## Phase 5 — Graceful interruption & context salvaging

### Problem
`Ctrl+C` mid-stream or mid-tool leaves broken session state; the next prompt
confuses the model (orphan `tool_call`s, partial assistant messages).

### Design (`src/agent.ts`)
1. **Mid-stream abort:** in `callModel`, when the provider loop throws *because
   the abort signal fired*, mark the result `aborted` and discard the partial
   assistant message (no event replay, no history push). The run emits
   `session_end { reason: 'aborted' }` and appends a salvage system message to
   history + session store:
   *"User interrupted the previous step. Please wait for their new instructions."*
2. **Mid-tool abort:** the per-call `AbortController` now aborts with a
   *reason*: `Error: Process interrupted by user.` (run abort) vs
   `Error: tool call timed out.` (per-tool timeout). `runToolWithTimeout` rejects
   with that reason, so `executeToolCall` surfaces the exact synthetic
   `tool_result` (`is_error: true`) instead of a generic message. Atomic tool
   operations (`FileStore.applyEdit` tmpfile→rename) complete regardless.
3. The abort check at the top of the step loop and inside the batch loop share a
   single "salvage + `session_end aborted`" path (via a small local helper or an
   inline block) so every abort path leaves a schema-valid, resumable session.

### Events
No new variants needed; `session_end.reason: 'aborted'` already exists.

### Tests — `test/interruption.test.ts`
- Mid-stream abort: partial text is discarded (not in history / next request),
  `session_end` reason `'aborted'`, salvage system message persisted.
- Mid-tool abort: the tool still returns its result message; the final
  `tool_result` says "interrupted by user"; session ends `'aborted'`.
- Timeout path still reports "tool call timed out" when `toolTimeoutMs` fires.

---

## Phase 6 — Sub-agent delegation via a small model

### Problem
The main agent must delegate messy, context-heavy work (parsing a 5,000-line
log) without polluting its own window, and should use a cheap model for it.

### Design (`src/subagent.ts`)
Sub-agent isolation already exists (`runSubagent` spawns a fresh `Agent` with a
blank context; `createSubagentTool`/`createReviewTool` return only the final
summary). This phase adds the **small-model switch**:

- `SubagentToolOptions.provider?: ModelProvider` and
  `ReviewToolOptions.provider?: ModelProvider` — when set, the sub-agent runs on
  that provider instead of the parent's `ctx.provider`. This lets the host route
  delegated work to a `small` model while the main loop keeps the big one.
- `RunSubagentOptions` unchanged (it already takes `provider`); the tools simply
  resolve `opts.provider ?? ctx.provider`.

### Tests — `test/subagent.test.ts` (extend)
- `createSubagentTool({ provider: smallProvider })` uses `smallProvider` for the
  sub-agent request and never touches the parent context.
- Without an override, the parent provider is used (existing tests cover this).

---

## Phase 7 — Episodic project memory (`.helion/rules`)

### Problem
The agent forgets project conventions between sessions ("we use Tailwind", "do
not touch legacy auth").

### Design
1. **`agent-core` (`src/agent.ts`):** `AgentOptions.rules?: string`. `runLoop`
   composes the system message as
   `rules + '\n\n' + systemPrompt`, putting project rules at the *very top* of
   the system prompt (above repo map / retrieved snippets).
2. **`packages/tools/src/builtin/rules.ts` (new):**
   `createUpdateRulesTool(fs, { rulesPath? = '.helion/rules.md' })` — a
   `write`-tagged tool that appends (or replaces) a rule text in
   `.helion/rules.md` through `FileStore` (path-jailed, atomic). This is the
   self-updating half: when the user corrects the agent, it can persist the
   lesson for future sessions.
3. **`packages/tools/src/index.ts`:** export the new tool + params type.
4. **`packages/cli/src/lib/built-in-tools.ts`:** register
   `update_project_rules`; add `loadProjectRules(cwd)` reading `.helion/rules.md`
   then `AGENTS.md` (first found wins).
5. **`packages/cli/src/hooks/use-agent.ts`:** pass the loaded rules into the
   `Agent`.

### Tests
- `packages/tools/test/rules-tool.test.ts` — append, replace, missing-rule error,
  path jailed to `.helion/rules.md` under the project root.
- `packages/agent-core/test/agent.test.ts` (or a new rules test) — `rules` appear
  at the top of the system message.

---

## Cross-cutting concerns

- **No `any`, no `as unknown as X`** in `agent-core`. Argument shapes are
  narrowed at the tool boundary.
- **Biome** clean (`bun run check`); strict TS (`bun run typecheck`).
- All new options are backward-compatible (optional, with defaults that preserve
  existing behaviour — `loopDetector` and `dynamicTools` default `false`;
  pruning, truncation, interruption, rules default on but are behavior-safe).
- **Docs:** this plan + a short `ARCHITECTURE.md` note about the self-regulation
  layer (per AGENTS.md, architecture changes update that file).

## Definition of done
- [ ] All seven features implemented with unit tests in `packages/*/test/`.
- [ ] `bun run typecheck`, `bun run check`, `bun test` pass (no regressions in
      the existing 1000+ suite).
- [ ] `packages/agent-core` imports no provider SDK; no `any`/cast escapes.
- [ ] `CHANGELOG.md` entry added.
