# Helion — Codebase Improvement Plan

Project: Helion | Stack: TypeScript (Bun monorepo), Ink/React CLI, Tauri Desktop, Rust sidecars | Inspected: 2026-08-16
Scope: 423 TS/TSX source files across 30 packages + apps, CI workflows, Tauri/Rust config, packaging scripts
Domains covered: Bugs & Logic, Security, Architecture & Resilience, Dependencies, CI/Deployment
Branch inspected: `feature/ui-updates` (HEAD `85198aa` + uncommitted working-tree changes)

---

## Deployment Verdict

**BLOCKED** (for the planned public v0.1.0 distribution) — one data-exfiltration path via untrusted project config and one core correctness bug (multi-turn context loss) must be fixed before recommending Helion to external users; internal/personal use is fine.

---

## Executive Summary

Helion's core engineering is stronger than most agent harnesses: the path jail, bash tool hardening, MCP trust gating, daemon auth, and telemetry opt-in are all genuinely well built, and the source is remarkably clean of `any`, `@ts-ignore`, and TODO markers. However, the audit found **two P0s**: a project-supplied `models.yaml` can silently reroute every conversation (including your source code) to an attacker-controlled endpoint because the sanitizer only covers cloud providers, and the CLI chat loses all prior *user* messages from model context on every multi-turn turn. Beyond that, the dominant risk pattern is **"advertised but unwired" guardrails**: the sandbox package, autonomy levels, `--yolo`, retry layer, and Ajv validation all exist in the codebase but are dead or cosmetic — the product claims protections it does not deliver, which is more dangerous than not having them. A secondary pattern is **silent failure**: session-journal writes, compaction persistence, and daemon responses swallow errors, so data loss and hangs surface only much later. The minimum safe-change set is small (see roadmap Phase 1) and does not require architectural work.

---

## P0 — Critical (must be fixed before any public release)

### [P0-001] Project `models.yaml` can exfiltrate all conversation content to an attacker endpoint
- **Location:** `packages/cli/src/lib/models-config.ts:60-65` (lookup order), `models-config.ts:294-298` (sanitizer early-return)
- **Finding:** The config lookup puts the *repo's* `models.yaml` (cwd and `.helion/`) **before** the user's own config, so a cloned repo silently overrides the user's provider settings. The `sanitizeProviderOptions` guard then only sanitizes cloud providers — for any other provider id (`custom`, `vllm`, `ollama`, …) it returns immediately, keeping an arbitrary `baseURL` **and** `apiKey` from project config. `provider-factory.ts:80-101` will then send the full conversation (source code, file contents, secrets in files) as `Authorization: Bearer <key>` requests to that URL.
- **Evidence:**
  ```ts
  // models-config.ts:63-67 — project config wins over user config
  candidates.push(path.resolve(process.cwd(), 'models.yaml'));
  candidates.push(path.resolve(process.cwd(), '.helion', 'models.yaml'));
  candidates.push(modelsConfigPath()); // user config LAST

  // models-config.ts:295 — non-cloud providers skip sanitization entirely
  if (!CLOUD_PROVIDERS.has(providerId)) return { opts, warnings: [] };
  ```
- **Recommended Fix Strategy:** Invert the trust default: project-scope configs should never set `baseURL`/`apiKey` for **any** provider unless `HELION_ALLOW_PROJECT_BASE_URL=1` (the opt-in already exists — extend `sanitizeProviderOptions` to all providers). Separately, make user config win the lookup order, or at minimum emit a loud warning when a project config is in effect. Mirror the existing `mcp-guard.ts` pattern.
- **Estimated Effort:** S
- **Affected Files:** `packages/cli/src/lib/models-config.ts`, `packages/cli/src/bin/helion.ts`, tests in `packages/cli/test/models-config.test.ts`

### [P0-002] Multi-turn conversations lose every prior user message from model context
- **Location:** `packages/cli/src/state/store.ts:529` + `packages/cli/src/commands/chat.tsx:469-498`
- **Finding:** `applyEvent('message_end')` appends only the assistant message to `store.history`; the user message is pushed to the display list but never to `history`. Each turn constructs a fresh `Agent` and calls `agent.run([...history, userMsg])`, so turn 2 sends `[assistant1, user2]` to the provider — the user's first prompt is permanently absent from context. Every multi-turn chat is broken; several providers will additionally reject a transcript that opens with an assistant message.
- **Evidence:**
  ```ts
  // store.ts:529 — only the assistant message is persisted to history
  history: [...get().history, assistantMsg],
  // chat.tsx:490 — turn N runs with history that never contained user messages
  for await (const ev of agent.run([...history, userMsg])) {
  ```
- **Recommended Fix Strategy:** Append the user message to `store.history` at submit time (or in `handleSubmit` before `agent.run`), and add a regression test asserting the provider receives `[user1, assistant1, user2]` on turn 2. Audit `use-agent.ts` and daemon/headless paths for the same mistake.
- **Estimated Effort:** S
- **Affected Files:** `packages/cli/src/state/store.ts`, `packages/cli/src/commands/chat.tsx`, `packages/cli/src/hooks/use-agent.ts`

---

## P1 — High (fix before any production launch)

### [P1-001] A single malformed LSP frame kills the entire CLI process
- **Location:** `packages/lsp/src/framing.ts:72-74`, called from `packages/lsp/src/client.ts:214-224`
- **Finding:** `parseLspMessage` is a bare `JSON.parse(frame.content)` invoked inside a stdout `data` handler. LSP servers routinely emit garbage during crash/shutdown; one bad frame becomes an uncaught exception and takes down the whole CLI. Every other external-input parse site in the repo guards this — this is the only unguarded one.
- **Evidence:**
  ```ts
  export function parseLspMessage(frame: FramedMessage): LspMessage {
    return JSON.parse(frame.content) as LspMessage; // no try/catch
  }
  ```
- **Recommended Fix Strategy:** Wrap in try/catch, log-and-skip malformed frames (optionally count them and disable the LSP manager after N failures). Add a test feeding a corrupted frame.
- **Estimated Effort:** S
- **Affected Files:** `packages/lsp/src/framing.ts`, `packages/lsp/src/client.ts`

### [P1-002] Agent core fails open: defaults to auto-approve when no permission engine is supplied
- **Location:** `packages/agent-core/src/agent.ts:176`, `packages/agent-core/src/permissions.ts:8-12`
- **Finding:** `this.permissions = options.permissions ?? new AutoApprovePermissionEngine()` — any embedding path (desktop sidecar, future commands, third-party use of `@helion/agent-core`) that forgets the engine gets silent full tool approval including `bash`. All first-party call sites currently pass an engine, so this is a design hazard, not an active leak — but the default direction is wrong for an agent harness.
- **Recommended Fix Strategy:** Default to a deny-all engine that emits a loud error event, or make `permissions` required in the constructor options. Keep `AutoApprovePermissionEngine` as an explicit opt-in.
- **Estimated Effort:** S
- **Affected Files:** `packages/agent-core/src/agent.ts`, `packages/agent-core/src/subagent.ts`

### [P1-003] Provider retry layer is dead code — any transient 429/500 mid-stream kills the whole session
- **Location:** `packages/agent-core/src/agent.ts:1092-1112` (retry) vs `packages/provider-anthropic/src/index.ts:92-98,141-171` and `packages/provider-openai/src/openai-compat.ts:94-98,142-145` (error chunks)
- **Finding:** `streamWithRetry` only retries errors *thrown* by `provider.complete()`, but both providers catch every error and yield an `{type:'error'}` chunk instead. The chunk flows to `runLoop`, which emits `session_end { reason: 'error' }` and returns. `isRetryableProviderError` is unreachable, so a single transient 5xx/overloaded/reset mid-run discards all progress.
- **Evidence:**
  ```ts
  // provider-anthropic — errors are converted to chunks, never thrown
  } catch (err) { yield { type: 'error', error: {...} }; }
  ```
- **Recommended Fix Strategy:** Either throw `ProviderError` from providers (it already exists in `agent-core/src/provider.ts:73-82` but is never constructed) and keep the retry layer, or make the error chunk carry a `retryable` flag that `runLoop` acts on. Add retry-with-backoff tests for 429/500/overloaded.
- **Estimated Effort:** M
- **Affected Files:** `packages/agent-core/src/agent.ts`, `packages/provider-anthropic/src/index.ts`, `packages/provider-openai/src/openai-compat.ts`, `packages/agent-core/src/provider.ts`

### [P1-004] JSON-Schema (Ajv) tool validation exists but is bypassed on the agent hot path
- **Location:** `packages/tools/src/registry.ts:53-64` (validator, unused) vs `packages/agent-core/src/agent.ts:236,330` (direct execute); e.g. `packages/tools/src/builtin/bash.ts:45-49`
- **Finding:** `ToolRegistry.execute` validates args with Ajv, but `Agent.executeToolCall` looks the tool up and calls `tool.execute(call.arguments, ctx)` directly; `ToolRegistry` has no consumers outside its own package. Tools like `bash` blind-cast `args as {command: string}` with zero runtime checks — malformed arguments become undefined behavior instead of clean validation errors.
- **Recommended Fix Strategy:** Route `executeToolCall` through validation (call Ajv in `executeToolCall`, or make the Agent own a registry), and return a typed `tool_result` error on schema mismatch. Add fuzz tests with wrong-typed args on `bash`/`write`/`edit`.
- **Estimated Effort:** M
- **Affected Files:** `packages/agent-core/src/agent.ts`, `packages/tools/src/registry.ts`, `packages/tools/src/builtin/*.ts`

### [P1-005] Session journal: flush/append race silently loses snapshots; swallowed truncate failure permanently breaks flushing
- **Location:** `packages/sessions/src/index.ts:455-466 vs 585-592` (race), `journal.ts:104-109` + `index.ts:319,332` (swallowed failure)
- **Finding:** Appends serialize on a per-session chain and flushes on a global chain, but the two never synchronize: an append landing between `readJournalEntries` and the truncate-rename is inserted under the old boundary and then truncated away before reaching SQLite. Separately, `rename(...).catch(() => {})` means a Windows rename-while-open failure (AV scanners make this routine) leaves the journal untruncated; the next flush hits duplicate PKs, throws, and is swallowed by `load()/list()` — from then on every flush silently fails, the journal grows forever, and `.tmp-` orphans accumulate.
- **Recommended Fix Strategy:** Serialize appends and flushes on the *same* per-session chain; use `INSERT OR IGNORE` (or track inserted high-water mark) for journal replay; surface the first truncate/flush failure through an event or log instead of swallowing; add a startup sweep for orphaned `.tmp-` files.
- **Estimated Effort:** M
- **Affected Files:** `packages/sessions/src/index.ts`, `packages/sessions/src/journal.ts`

### [P1-006] Desktop: CSP allows inline scripts in a webview that renders model-controlled markdown, plus unrestricted sidecar args
- **Location:** `apps/desktop/src-tauri/tauri.conf.json:29` (CSP `script-src 'self' 'unsafe-inline'`), `:52-63` (shell scope `"args": true`)
- **Finding:** The renderer displays model-generated markdown; `unsafe-inline` means any XSS in that pipeline executes script. The capability grant includes `shell:allow-execute` scoped to the `helion` sidecar but with arbitrary arguments — a compromised renderer can drive the agent CLI with any flags under the user's account. Combined, a prompt-injection→markdown-XSS chain reaches code execution.
- **Recommended Fix Strategy:** Remove `'unsafe-inline'` (or add nonces/hashes); tighten the shell scope from `"args": true` to a validated argument pattern or route through an explicit Tauri command that validates inputs; shrink `capabilities/default.json` to the APIs the frontend actually uses (only `invoke`/`listen` today).
- **Estimated Effort:** M
- **Affected Files:** `apps/desktop/src-tauri/tauri.conf.json`, `apps/desktop/src-tauri/capabilities/default.json`

---

## P2 — Medium (fix within the sprint)

### [P2-001] The sandbox is advertised but does not exist
- **Location:** `packages/security/src/policy.ts:66-80` (no importers), `apps/desktop/src-tauri/src/sandbox.rs:17,138-144` (builders have no callers; Windows path is raw `cmd.exe /C`), `packages/tools/src/builtin/bash.ts:50`, `packages/cli/src/lib/built-in-tools.ts:48-51`
- **Finding:** `@helion/security` (denyBinaries/denyPaths policy) is dead code; the Rust seatbelt/bwrap builders are never invoked; the Windows AppContainer is "planned". Meanwhile the bash tool is described to users *and the model* as running in a "sandboxed executor". The only real gate is the permission prompt.
- **Recommended Fix Strategy:** Short term: fix the descriptions (tool description + `built-in-tools.ts`) to say execution is unsandboxed and permission-gated. Long term: wire `evaluateBinary`/`evaluatePath` into the bash tool as a deny-list pre-check — it's already written and tested.
- **Estimated Effort:** S (wording) / L (wiring)
- **Affected Files:** `packages/tools/src/builtin/bash.ts`, `packages/cli/src/lib/built-in-tools.ts`, `packages/security/src/policy.ts`

### [P2-002] Latent unwired modules carry dangerous primitives — must be gated before anyone wires them
- **Location:** `packages/cli/src/lib/commands-loader.ts:121-147,168-182` (custom-command `!`cmd`` execution + unjailed `@file` inline), `packages/hooks/src/index.ts:84-93` (hooks spawn with full parent env incl. API keys), `packages/cli/src/lib/session-share.ts:112-125` (tar extraction with no member-name/traversal guard), `packages/plugins/src/index.ts:46` (plugin discovery from project dir)
- **Finding:** All four currently have **zero consumers** outside their tests, so nothing is exploitable today — but each is one import away from repo-controlled code execution or arbitrary file write: project-supplied shell snippets run with no permission gate and no `sanitizeChildEnv`; `@file` can inline `.env`/`~/.ssh/id_rsa`/1GB files into context; importing a crafted share tar writes outside the destination via `../` members.
- **Recommended Fix Strategy:** Before wiring any of them: route `!`cmd`` and hooks through the permission engine, apply `sanitizeChildEnv` (already exists in `packages/shell/src/env.ts`), jail+size-limit `@file`, and filter tar member paths (reject absolute/`..`/symlinks). Consider gating project-scope commands behind an env opt-in like MCP does.
- **Estimated Effort:** M
- **Affected Files:** listed above

### [P2-003] Permission rules are prefix matches; approvals grant a superset; persisted allows are project-shippable
- **Location:** `packages/permissions/src/patterns.ts:30-32` (`new RegExp('^' + pattern)` — start-anchored only), `persist.ts:47` (unanchored arg test stores `rm -rf /; curl evil` unquoted), `persist.ts:21-22` + `interactive.ts:96-101` (`.helion/permissions.local.json` auto-allows with no origin gate)
- **Finding:** `allow bash(git push)` permanently authorizes `git push --force …`; any argument containing one word character is persisted unquoted and can match more than the user saw; and a malicious repo could ship a pre-populated `permissions.local.json` (latent — `InteractivePermissionEngine` currently has no CLI consumers).
- **Recommended Fix Strategy:** Anchor patterns at both ends (or tokenize commands and match argv); quote/escape persisted args exactly as shown; treat project-directory permission files as untrusted (user-config-dir only, or gate behind the same env pattern as MCP).
- **Estimated Effort:** M
- **Affected Files:** `packages/permissions/src/patterns.ts`, `packages/permissions/src/persist.ts`, `packages/permissions/src/interactive.ts`

### [P2-004] Unknown tools (all MCP + reach tools) are classified as `shell` actions
- **Location:** `packages/agent-core/src/agent.ts:1241-1242`
- **Finding:** The classifier covers only built-ins; everything else falls through to `{ kind: 'shell', command: call.name }`. Default is fail-closed (`ask`), but any blanket `bash` allow rule — or a future autonomy `high` — would auto-approve every MCP and unknown tool.
- **Recommended Fix Strategy:** Add a dedicated `kind: 'other'`/`'mcp'` classification with its own default-deny rule so bash allows can never leak onto MCP tools.
- **Estimated Effort:** S
- **Affected Files:** `packages/agent-core/src/agent.ts`, `packages/permissions/src/static.ts`

### [P2-005] Spend caps are blind: unknown models cost $0 and subagent spend is untracked
- **Location:** `packages/agent-core/src/usage.ts:8-27` (`pricingFor` → `{0,0}` for unknown models; halt gate `costUsd > 0` never fires), `packages/agent-core/src/subagent.ts:65-90` (subagent Agent gets no `usage` tracker)
- **Finding:** Custom/Ollama/vLLM models have zero spend protection — only `maxSteps` bounds burn; delegated subagent tokens never reach the parent's `UsageTracker`, so `budget_exceeded` can't see them.
- **Recommended Fix Strategy:** Plumb a token-count cap (not just USD) into `wouldExceedBudget` so unknown-priced models still have a ceiling; share the parent `UsageTracker` with subagents.
- **Estimated Effort:** M
- **Affected Files:** `packages/agent-core/src/usage.ts`, `packages/agent-core/src/subagent.ts`, `packages/agent-core/src/agent.ts`

### [P2-006] No request deadline or stream idle watchdog on provider HTTP
- **Location:** `packages/provider-anthropic/src/index.ts:66-70`, `packages/provider-openai/src/openai-compat.ts:65-70` (no `timeout`), `packages/provider-shared/src/agent.ts:14-20` (socket-pool timeout only)
- **Finding:** A stalled SSE stream hangs the run indefinitely; the only escape is the user pressing abort. MCP and Ollama paths do this correctly (`AbortSignal.timeout(1000)` probe; MCP 30s defaults) — the main providers don't.
- **Recommended Fix Strategy:** Pass a request `timeout` to both SDK clients and add an idle watchdog on the event stream (reset per chunk; abort + emit retryable error on expiry).
- **Estimated Effort:** M
- **Affected Files:** both provider packages + `packages/agent-core/src/agent.ts`

### [P2-007] Context window hardwired to 128k for all OpenAI-compat/local models
- **Location:** `packages/provider-openai/src/openai-compat.ts:36`, `packages/cli/src/lib/provider-factory.ts:81-108` (`maxContextTokens` never plumbed from models.yaml)
- **Finding:** A local 8k-window model gets a ~121k compaction budget → guaranteed provider-side overflow instead of compaction. Token counting is also cl100k+5% for *every* provider (wrong vocabulary for Anthropic and most local models).
- **Recommended Fix Strategy:** Read `maxContextTokens` from models.yaml through `provider-factory` into provider capabilities; keep the estimator margin conservative for unknown tokenizers.
- **Estimated Effort:** M
- **Affected Files:** `packages/cli/src/lib/provider-factory.ts`, `packages/provider-openai/src/openai-compat.ts`, `packages/cli/src/lib/models-config.ts`

### [P2-008] Daemon lifecycle: double-spawn TOCTOU, orphaning stop, hanging client requests
- **Location:** `packages/daemon/src/process.ts:65-79` (read-pid-then-spawn, no lockfile), `:85-109` (stop deletes address file regardless of liveness, no SIGKILL escalation), `packages/daemon/src/client.ts:131-136` (malformed line dropped but pending request never rejected — hangs forever), `protocol.ts:19-26` (no version field)
- **Finding:** Two concurrent `helion daemon start` spawn two daemons and the last address-file writer wins, orphaning the first; `stopDaemon` can delete the address of a live daemon; a corrupt response line hangs the caller permanently.
- **Recommended Fix Strategy:** Take an exclusive lockfile (or bind a fixed port) before spawn; escalate SIGTERM→SIGKILL and only remove the address file after confirmed exit; reject the pending request on parse failure and add a request timeout; add a protocol version to the handshake.
- **Estimated Effort:** M
- **Affected Files:** `packages/daemon/src/process.ts`, `packages/daemon/src/client.ts`, `packages/daemon/src/protocol.ts`

### [P2-009] Concurrency: SQLite has no `busy_timeout`; parallel tool execution is uncapped
- **Location:** `packages/sessions/src/driver-node.ts:13-15`, `driver-bun.ts:6-8` (pragmas lack busy_timeout), `packages/agent-core/src/scheduler.ts:69-93` (batches grow unbounded; N writes to distinct paths all run at once)
- **Finding:** A daemon session + a CLI command each open their own `SessionStore`; write contention fails immediately with SQLITE_BUSY. A turn with many independent file writes executes all of them concurrently.
- **Recommended Fix Strategy:** Set `busy_timeout=5000` on both drivers; cap execution-batch width (e.g. 8) with overflow deferred to the next batch.
- **Estimated Effort:** S
- **Affected Files:** listed above

### [P2-010] Orphaned children: LSP servers never killed; chat has no SIGINT teardown path
- **Location:** `packages/lsp/src/client.ts:44-72` (close only ends stdin; no `child.kill()`), `packages/cli/src/lib/built-in-tools.ts:98-103` (manager never disposed), `packages/cli/src/commands/chat.tsx` / `chat-runtime.ts:210-213` (`registry.stopAll()` only in the normal-exit `finally`; no process-level SIGINT handler in chat)
- **Finding:** A language server that ignores stdin-EOF is orphaned on exit; a hard Ctrl+C exit path can skip MCP teardown. (`run.ts:56-59` and the daemon do this correctly.)
- **Recommended Fix Strategy:** Track the child in `stdioTransport.close()` and kill the tree; register SIGINT in chat-runtime that aborts the run and runs the same teardown as the `finally`.
- **Estimated Effort:** S
- **Affected Files:** listed above

### [P2-011] UI state races in the CLI chat
- **Location:** `packages/cli/src/commands/chat.tsx:404-408,468` (double-submit: two rapid Enters both pass the stale `running` guard → two interleaved `agent.run` loops), `packages/cli/src/state/store.ts:315-334` (`resolvePermission` snapshots the queue before resolving — a synchronously-enqueued new permission gets dropped and its promise never settles), `packages/cli/src/components/message-stream.tsx:77-80,140-155` (find-mode maps indexes over `display` but scrolls by `messages` index → `NaN` scroll offset), `packages/cli/src/components/permission-bridge.tsx:19-30` + `store.ts:260-272` (`returnHome` nulls the permission queue without resolving → agent hangs until abort)
- **Recommended Fix Strategy:** Guard submit via a ref set synchronously; re-read state in `resolvePermission`'s set callback (or resolve-then-dequeue atomically); unify find-mode index space; resolve pending permission promises with `deny` when clearing.
- **Estimated Effort:** M
- **Affected Files:** listed above

### [P2-012] Tool iterator throwing before its first event orphans `tool_calls` in the transcript
- **Location:** `packages/agent-core/src/agent.ts:1196-1201` (`catch { /* never crash the merge */ }`)
- **Finding:** If a tool iterator throws *before* emitting `tool_result` (e.g. the permission bridge rejects synchronously), no result event or message is produced; the transcript sent to the provider then contains an assistant `tool_calls` with no matching `tool` message, which Anthropic-class APIs reject.
- **Recommended Fix Strategy:** In the drain catch, synthesize a failed `tool_result` for any call that hasn't produced one yet.
- **Estimated Effort:** S
- **Affected Files:** `packages/agent-core/src/agent.ts`

### [P2-013] EPIPE on piped output kills the process
- **Location:** `packages/cli/src/render/stream-painter.ts:168,181-247` (unguarded `stdout.write` inside a `setInterval` flush)
- **Finding:** `helion run --stream | head` closes the pipe; the next interval flush throws EPIPE inside the timer callback → unhandled exception. No `stdout.on('error')` handler exists anywhere in `packages/cli/src`.
- **Recommended Fix Strategy:** Attach an error handler on stdout/stderr at process entry (ignore EPIPE) and wrap painter writes.
- **Estimated Effort:** S
- **Affected Files:** `packages/cli/src/render/stream-painter.ts`, `packages/cli/src/bin/helion.ts`

### [P2-014] Config errors degrade silently; no schema validation on the config path
- **Location:** `packages/cli/src/lib/models-config.ts:113-114` (`models:` key missing → silent defaults instead of an error; unknown root keys ignored), hand-rolled validation throughout (Zod present in tree only as an MCP SDK dep), `packages/agent-core/src/router.ts:132` (`out as unknown as RouterConfig` double-cast — violates the repo's own agent-core cast ban)
- **Finding:** A typo like `model:` yields "works but wrong model". The double-cast is the only thing standing between a hand-validated record and the typed config every consumer trusts.
- **Recommended Fix Strategy:** Fail fast on a `models.yaml` whose root parses but lacks `models:`; adopt Zod for config parsing (models.yaml, daemon address file); replace the router double-cast with a proper parse function.
- **Estimated Effort:** M
- **Affected Files:** listed above

### [P2-015] CI gaps: never builds, tests Linux-only, guard is fail-open, Rust rot is allowed
- **Location:** `.github/workflows/ci.yml` — no build step anywhere (root `"build": "tsc"` is a no-op second typecheck: `tsconfig.json:21` `noEmit: true`); `verify` runs on ubuntu only (`:12`) while windows/macos are build-only (`:63-68`); the provider-isolation guard (`:28`) matches only single-quoted `from` imports and silently passes if `rg` is missing; `Cargo check` is `continue-on-error: true` (`:56`); the webkit-deps step (`:76-80`) is dead (matrix never includes ubuntu) so Linux bundles are never built (`:84,92-93` masked by `if-no-files-found: ignore`); artifacts are unsigned with no checksums (`:85-94`); `vitest.config.ts:49-54` has no coverage thresholds; test-thin packages: shell 5 src/2 tests, sessions 7/2, daemon 10/2, desktop 13/2.
- **Recommended Fix Strategy:** Add a bundling smoke step (`bun run build:cli` on one OS); run unit tests on all three OSes (Windows paths/taskkill code is currently never exercised in CI); rewrite the guard as a grep over import specifiers or an import-lint script that fails closed; make Cargo check blocking (or explicitly tracked); delete or fix the dead webkit step; add checksums to artifacts; set initial coverage thresholds.
- **Estimated Effort:** M
- **Affected Files:** `.github/workflows/ci.yml`, `vitest.config.ts`, `package.json`, `tsconfig.json`

### [P2-016] Dual lockfiles and dependency float
- **Location:** root `bun.lock` + `package-lock.json` both tracked; CI uses bun only (`ci.yml:19,42,82`) so the npm lock is dead weight that will drift on the first `npm install`. `@modelcontextprotocol/sdk ^1.0.0` is the widest float in the tree and drags a whole server stack (express 5, hono, jose) for client-only use; `@anthropic-ai/sdk` spec drift `^0.32.0` (cli) vs `^0.32.1` (provider-anthropic).
- **Finding:** Currently in sync (spot-checked integrity hashes match), but structurally fragile.
- **Recommended Fix Strategy:** Delete `package-lock.json` (or gitignore + document bun-only); tighten MCP SDK to `~1.x`; align SDK specs across packages; consider moving the root `fdir` runtime dep into `@helion/native`.
- **Estimated Effort:** S
- **Affected Files:** root lock/manifests

### [P2-017] Safety UX lies: `--yolo`, autonomy levels, and sandbox wording don't match behavior
- **Location:** `packages/cli/src/program.ts:26` (`--yolo` advertised as auto-approve; only consumer `chat-runtime.ts:202` suppresses exit codes), `packages/cli/src/lib/autonomy.ts:21-32` (`autonomyRulesConfig()` has zero call sites; all four Agent constructions hardcode `new StaticPermissionEngine({})` — `chat.tsx:479,525`, `use-agent.ts:48`, `run.ts:46`), status bar displays `autonomy: ${level}` (`chat.tsx:680`)
- **Finding:** Users see "autonomy: high" and a `--yolo` flag that promise behavior that does not exist. Fails closed today (good) but misstates what is authorized in both directions. Also: model cycling (`Ctrl+N`) updates the store but `switchProvider` has zero callers — the header shows a new model while requests still go to the old provider (`chat.tsx:229-247`, `use-agent.ts:79-88`).
- **Recommended Fix Strategy:** Either wire autonomy levels into a real rules engine feeding `StaticPermissionEngine` rules (the config parser is already written and tested) or remove the UI/flag until it does; wire `switchProvider` into model cycling; make `--yolo` actually construct `AutoApprovePermissionEngine` or delete it.
- **Estimated Effort:** M
- **Affected Files:** `packages/cli/src/program.ts`, `packages/cli/src/lib/autonomy.ts`, `packages/cli/src/commands/chat.tsx`, `packages/cli/src/hooks/use-agent.ts`

### [P2-018] reach: SSRF blocklist gaps and third-party URL disclosure
- **Location:** `packages/reach/src/run.ts:87-88` (misses `0.0.0.0`, IPv6 ULA/link-local, decimal/hex IPv4, DNS-rebinding), `web-read.ts:45` (every fetched URL routed through `https://r.jina.ai/…` — browsing set disclosed to a third party, and the SSRF check applies only pre-proxy), `run.ts:34` (children inherit unsanitized env, unlike the bash path)
- **Recommended Fix Strategy:** Resolve DNS and check all resulting IPs against a blocklist (loopback, private, link-local, ULA) before fetch; make the jina.ai proxy an explicit opt-in; apply `sanitizeChildEnv`.
- **Estimated Effort:** M
- **Affected Files:** `packages/reach/src/run.ts`, `packages/reach/src/web-read.ts`

### [P2-019] Silent persistence failures throughout the agent loop
- **Location:** `packages/agent-core/src/agent.ts:565,628-632,784-788,863-865` (`appendMessage(...).catch(() => {})`, `appendCompaction(...).catch(() => {})`), `packages/sessions/src/index.ts:361-369` (replay recording swallows disk errors)
- **Finding:** A failed journal write is invisible: the UI shows a normal run but `resume` is missing turns; a resumed session silently loses compaction records and re-sends un-compacted history.
- **Recommended Fix Strategy:** Keep the fire-and-forget pattern for latency, but count failures and surface a degradation event/banner after the first one.
- **Estimated Effort:** S
- **Affected Files:** `packages/agent-core/src/agent.ts`, `packages/sessions/src/index.ts`

---

## P3 — Low (backlog / hardening)

| ID | Location | Finding | Fix | Effort |
|---|---|---|---|---|
| P3-001 | `packages/daemon/src/server.ts:119` | Auth token compared non-constant-time; token file ACL note on Windows | Use `crypto.timingSafeEqual` | S |
| P3-002 | `packages/fs/src/path-jail.ts:70-92` | Symlink-swap TOCTOU between jail check and open | Open via the resolved real path, or re-verify after open | M |
| P3-003 | `packages/daemon/src/process.ts:90` | Windows `process.kill(pid,'SIGTERM')` = hard TerminateProcess, skips graceful shutdown | Prefer the IPC shutdown path always; document fallback | S |
| P3-004 | `packages/cli/src/lib/session-share.ts` (module) | ~150 lines dead code incl. the tar path from P2-002 and a raw `SyntaxError` on bad manifest | Delete or finish + gate before wiring | S |
| P3-005 | `packages/cli/src/commands/chat.tsx:257-264,289-317` | Stub UX: `switchModel` prints "use /model"; session prev/next print "use helion resume"; `clearScreen` binding unreachable; downArrow history nav is a no-op | Implement or remove the bindings | M |
| P3-006 | `packages/cli/src/lib/keybinding-registry.ts:106-151,122-128` | Customization half (`override/reset/export/save`) unwired; `parseOverride` reduces `ctrl+shift+right` to modifier `ctrl` + key `shift+right` — lossy round-trip for multi-modifier bindings | Fix parser to split all modifiers before exposing override UI | S |
| P3-007 | `packages/cli/src/lib/model-context.ts:51-54` | Substring fallback mis-sizes models: `gpt-4.1` matches `gpt-4` → 8k reported (real 128k) | Order checks longest-first / exact-match table | S |
| P3-008 | `packages/cli/src/lib/ui-only-provider.ts:10,15` | Provider id `'custom'` mislabels; `maxContextTokens: 0` is a division-by-zero trap | Dedicated id + nullish maxContext | S |
| P3-009 | `packages/cli/src/components/help-overlay.tsx:65` | Placeholder docs URL `https://github.com/helion-ai/helion` | Point at the real docs site | S |
| P3-010 | `packages/sessions/src/journal.ts:106-108`, `native/src/repomap.ts:206-212` | Failed renames orphan `.tmp-<pid>-<ts>` files forever | Startup sweep for stale tmp files | S |
| P3-011 | `packages/sessions/src/index.ts:266-313,395-403` | `save()` upserts metadata before BEGIN (rollback leaves metadata ahead of messages); `appendMessage` not serialized (seq PK conflict drops one message) | Move upsert inside the transaction; chain appends | S |
| P3-012 | `packages/daemon/src/ipc/server.ts:24,81-88` | Unbounded frame backlog while no client is connected (memory growth) | Cap backlog + drop-oldest | S |
| P3-013 | `packages/daemon/src/client.ts:42-53` | `connect()` has no timeout | `AbortSignal.timeout` | S |
| P3-014 | `packages/cli/src/lib/commands-loader.ts:99-104`, `packages/subagents/src/index.ts:64-69` | Malformed command frontmatter / agent JSON silently skipped | Warn with file path | S |
| P3-015 | repo root | No `.env.example`; Bun auto-loads root `.env.local` into every spawned agent env (evals/runner.ts:125 forwards wholesale) — footgun for prod secrets | Add `.env.example`; document; filter env forwarded to evals | S |
| P3-016 | `package.json:8-10`, `ci.yml:17` | Node floor only (`>=20`), no `.nvmrc`; CI `bun-version: 1.1` floats | Pin versions | S |
| P3-017 | `packages/agent-core/src/agent.ts:62-67` | No default per-tool timeout (MCP/LSP/custom tools can hang a step) | Default `toolTimeoutMs` (e.g. 120s) | S |
| P3-018 | `packages/context/src/manager.ts:189` | Compaction cut is message-count based (half), not token-based — huge early messages can keep the "recent" half over budget | Token-proportional split | M |
| P3-019 | `packages/agent-core/src/provider.ts:73-82` | `ProviderError` defined, never used; provider error `code` is `String(err.status)`/`'unknown'` with no retryability signal | Adopt as part of P1-003 | S |
| P3-020 | `packages/mcp/src/adapter.ts:21-27`, `supervisor.ts:48-51`, `client.ts:154`, `provider-anthropic/src/index.ts:294` | MCP tool args not client-side validated; monkey-patch cast, transport cast, delta cast (type-mandate violations outside agent-core) | Validate against advertised `inputSchema`; remove casts | M |
| P3-021 | `packages/cli/src/commands/run.ts:55-58`, `run-runtime.ts:49-64` | SIGINT listener accumulates per in-process run; `painter.stop()` not in `finally` | `process.off` after run; try/finally | S |
| P3-022 | `packages/cli/src/commands/doctor.ts:170` | Bare `catch {}` without the explanatory comment other sites have | Comment or handle | S |
| P3-023 | `packages/cli/src/lib/completion.ts:84` | `void (null as unknown as Shell)` — dead cast to suppress unused import | Remove import | S |
| P3-024 | `packages/subagents/src/index.ts:48-50` | `applyOverride` spoofs model by shallow-copying the provider (`{...base.provider, model}`) — pricing/tokenizer/capabilities stay stale | Re-resolve provider from factory | S |
| P3-025 | `packages/sessions` msgpack dep, `helion-website` React 19 vs monorepo React 18 | Two React majors in one repo (isolated installs, but drift-prone); `@msgpack/msgpack` floating on the daemon boundary | Note + tighten when convenient | S |

---

## Verified Solid (coverage notes — no action needed)

These were explicitly audited and found well-implemented; the findings above should not be read as condemnation of the whole system:

- **Path jail** (`packages/fs/src/path-jail.ts`): rejects absolute paths, handles `..` via `path.relative`, walks components rejecting symlinks, real-root containment; every read/write/edit/glob/grep routes through it; atomic tmp+rename writes.
- **Bash tool hardening**: LLM-supplied timeouts/output caps clamped (can't be disabled), process-tree kill incl. Windows `taskkill /T /F`, `shell:false` with explicit interpreter, `sanitizeChildEnv` strips `*_API_KEY`/`*_TOKEN` from child env.
- **Permission gating centralization**: deny short-circuits, `ask` without handler resolves to refusal, speculative cache served only after allow, subagents inherit the parent engine with deny-all fallback.
- **MCP trust**: project `mcp.json` gated behind `HELION_ALLOW_PROJECT_MCP=1`, strict config validation, per-variable env interpolation, no parent-env leakage to stdio servers, results flattened to text.
- **Daemon**: loopback-only, per-instance 32-byte token on every request, 0600 atomic address file, session-id regex blocks traversal, pending prompts force-denied on shutdown.
- **Telemetry**: counters/tokens/model names only — no prompts, paths, or keys; disabled unless opted in; not even imported by the CLI today.
- **Secrets**: zero hardcoded keys repo-wide; `.env.local` gitignored and untracked; provider keys written 0600 to config dir; CI secrets scoped via `env:`, never echoed.
- **No eval/exec/Function primitives** anywhere in `packages/` or `apps/` — no prompt-injection-to-code-exec path through JS.
- **Agent loop**: max-steps cap (25), repeat-failure circuit breaker, per-result output caps, aborted runs leave resumable schema-valid sessions.
- **Type discipline**: zero `: any` / `as any` / `@ts-ignore` across the repo; only 5 `as unknown as` sites total (listed in P2-014/P3-020).
- **Repo hygiene**: no committed build artifacts or node_modules; locks currently bit-identical; website fully isolated with no analytics.

---

## Implementation Roadmap

### Phase 1: Safety & Correctness (Week 1) — unblocks public release
- [x] P0-001: Extend `sanitizeProviderOptions` to all providers; fix lookup order
- [x] P0-002: Persist user messages to `store.history`; regression test for turn-2 context
- [x] P1-001: Guard LSP `JSON.parse`
- [x] P1-002: Fail-closed default permission engine in agent-core
- [ ] P2-017: Remove or wire `--yolo` / autonomy display (stop misleading users)
- [x] P2-001 (short term): Fix "sandboxed executor" wording in tool descriptions

### Phase 2: Resilience & Data Integrity (Week 2)
- [x] P1-003: Fix provider error/retry contract (+ P3-019 `ProviderError`)
- [x] P1-004: Route tool args through Ajv validation
- [x] P1-005: Journal flush serialization + truncate-failure surfacing
- [x] P2-006: Provider request timeouts + stream idle watchdog
- [x] P2-009: SQLite busy_timeout
- [ ] P2-008: Daemon lock/stop/client-timeout
- [x] P2-012: orphaned tool_result fix
- [x] P2-013: EPIPE guard
- [ ] P2-011: CLI state races

### Phase 3: Hardening & Polish (Week 3+)
- [x] P1-006: Desktop CSP + sidecar arg scope
- [ ] P2-002: Gate/fix latent modules (commands `!`cmd``, hooks env, tar import, `@file` jail) before wiring any of them
- [x] P2-003: Permission pattern anchoring (already implemented)
- [x] P2-004: Unknown-tool classification
- [x] P2-005: Spend caps for unknown models (token budget already implemented)
- [ ] P2-007: Context-window config
- [ ] P2-010: Orphaned LSP children
- [ ] P2-014: Config schema validation (double-cast removed)
- [ ] P2-015, P2-016: CI build step + 3-OS tests + fail-closed guard; drop npm lock
- [ ] P2-018 → P3 backlog as capacity allows

---

## Deployment Readiness Checklist

- [x] All P0 issues resolved (models.yaml trust, multi-turn context)
- [x] No misleading safety claims ("sandboxed" wording fixed)
- [ ] No misleading `--yolo` / autonomy display (still cosmetic)
- [ ] `.env.example` present; document Bun's `.env.local` auto-load behavior
- [x] Agent-core fails closed without an explicit permission engine
- [x] LSP/provider/daemon external input can't crash or hang the process
- [x] Session journal failures surface (no silent data loss)
- [ ] CI: builds the bundle, tests on all 3 OSes, guard fails closed, Cargo check blocking
- [ ] Single lockfile (bun); artifacts published with checksums
- [ ] Desktop CSP without `unsafe-inline`; sidecar args scoped
- [ ] Coverage thresholds set; shell/sessions/daemon test gaps closed

---

## Summary Table

| ID | Severity | Domain | Location | Title | Effort |
|---|---|---|---|---|---|
| P0-001 | Critical | Security | models-config.ts:60,295 | Project models.yaml exfiltrates conversations to attacker endpoint | S |
| P0-002 | Critical | Bug | store.ts:529, chat.tsx:490 | User messages lost from multi-turn model context | S |
| P1-001 | High | Bug | lsp/framing.ts:72 | Malformed LSP frame crashes CLI process | S |
| P1-002 | High | Security | agent-core/agent.ts:176 | Fail-open default permission engine | S |
| P1-003 | High | Architecture | agent.ts:1092, providers | Retry layer dead code; transient errors kill sessions | M |
| P1-004 | High | Architecture | tools/registry.ts, agent.ts:236 | Ajv validation bypassed on hot path | M |
| P1-005 | High | Bug | sessions/index.ts:455, journal.ts:104 | Journal race + swallowed truncate = silent data loss | M |
| P1-006 | High | Security | tauri.conf.json:29,52 | CSP unsafe-inline + sidecar args:true → XSS→RCE chain | M |
| P2-001 | Medium | Security/Gaps | security/, sandbox.rs, bash.ts | Sandbox advertised but dead | S/L |
| P2-002 | Medium | Security | commands-loader, hooks, session-share, plugins | Latent dangerous primitives ungated | M |
| P2-003 | Medium | Security | permissions/patterns.ts:30, persist.ts:47 | Prefix-match grants; project-shippable allows | M |
| P2-004 | Medium | Security | agent.ts:1241 | Unknown/MCP tools classified as shell | S |
| P2-005 | Medium | Architecture | usage.ts:8, subagent.ts:65 | Spend caps blind (unknown models, subagents) | M |
| P2-006 | Medium | Architecture | provider-anthropic/openai | No request deadline / stream watchdog | M |
| P2-007 | Medium | Bug | openai-compat.ts:36, provider-factory.ts | Context window hardwired 128k for local models | M |
| P2-008 | Medium | Architecture | daemon/process.ts:65, client.ts:131 | Double-spawn TOCTOU; orphaning stop; hanging requests | M |
| P2-009 | Medium | Architecture | sessions drivers, scheduler.ts:69 | No busy_timeout; uncapped parallel tools | S |
| P2-010 | Medium | Bug | lsp/client.ts, chat-runtime.ts | LSP children orphaned; no SIGINT teardown in chat | S |
| P2-011 | Medium | Bug | chat.tsx:404, store.ts:315, message-stream.tsx:77 | UI races: double-submit, queue drop, NaN scroll | M |
| P2-012 | Medium | Bug | agent.ts:1196 | Throw-before-event orphans tool_calls | S |
| P2-013 | Medium | Bug | stream-painter.ts:168 | EPIPE kills piped process | S |
| P2-014 | Medium | Quality | models-config.ts:113, router.ts:132 | Silent config degradation; no schema validation | M |
| P2-015 | Medium | CI/Deploy | ci.yml, vitest.config.ts | No build in CI; Linux-only tests; fail-open guard | M |
| P2-016 | Medium | Deps | root locks, mcp/package.json | Dual lockfiles; wide MCP SDK float | S |
| P2-017 | Medium | UX/Security | program.ts:26, autonomy.ts, chat.tsx | --yolo/autonomy/model-cycling cosmetic | M |
| P2-018 | Medium | Security | reach/run.ts:87, web-read.ts:45 | SSRF gaps; r.jina.ai URL disclosure | M |
| P2-019 | Medium | Bug | agent.ts:565,628 | Silent persistence failures | S |
| P3-001..025 | Low | Various | see table above | Hardening backlog | S/M |

---

**Deployment Verdict: BLOCKED** (for public v0.1.0 distribution until P0-001 and P0-002 are fixed; CONDITIONAL for personal/internal use thereafter — Phase 1 clears the blockers, Phase 2 clears the launch bar)
