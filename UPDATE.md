# Helion — Verified Update Plan

> **Purpose:** Canonical implementation and documentation update backlog derived from `ARCHITECTURE.md` and the verification-first findings in `REPORT.md`.
>
> **Audit snapshot:** 2026-10-19 · branch `feat/tui-backend` · HEAD `fdd6aeb` (`style(cli): apply biome formatting to slash command registry`).
>
> **Status:** Plan only. This file records required fixes, wiring work, decisions, tests, and documentation corrections. Listing an item here does **not** mean it has been implemented. Re-run the relevant checks before starting work because the repository may have changed since the audit.

---

## 1. Purpose and operating rules

Helion is intended to be a single agent runtime shared by a CLI and a Tauri desktop application. Its architecture includes model-provider adapters, an agent loop, tool execution, permissions, filesystem operations, shell execution, context management, retrieval, sessions, MCP, subagents, hooks, plugins, telemetry, and a common event stream.

The architecture review found that the design contains many useful components, but some important features described as active are either not wired into product execution, incorrectly implemented, or contradicted by other documentation. The verification report distinguishes actual implementation from claims that have only been documented or tested in isolation.

The work in this file must follow these rules:

1. **Verify before changing.** Confirm the current code, call sites, tests, platform behavior, and configuration before implementing an item. The source paths and findings below are grounded in the audit snapshot; re-check them if HEAD has changed.
2. **Restore a green baseline before broad changes.** Security and behavior changes are difficult to validate while the root test command, linter, evaluation entrypoints, binary, and Desktop sidecar have confirmed failures.
3. **Prefer wiring and correcting existing components over rebuilding them.** The audit repeatedly found implemented packages whose production call sites are absent or incomplete.
4. **Fail closed at security boundaries.** Approval, policy, sandbox, or IPC validation errors must not silently become permission to execute.
5. **Keep authorization and containment separate.** A user approval is not an OS sandbox; a path jail is not shell containment; prompt instructions are not a security boundary.
6. **One security contract across CLI and Desktop.** Shared-looking UI or event types are not sufficient. Verify the actual execution path, permission semantics, persistence, cancellation, sandboxing, and auditing on both surfaces.
7. **Use independent verification.** Do not treat the agent's claim that a task succeeded or an unsafe action was blocked as proof. Inspect resulting system state or use an independent test oracle.
8. **Measure instead of guessing.** Existing latency budgets are targets, not achieved results. Benchmark only after the relevant runtime works and instrumentation exists.
9. **Preserve verified strengths.** Do not replace the path jail, provider boundary, schema validation, journal-to-SQLite replay design, or other sound components without a demonstrated reason.
10. **Keep this plan and documentation truthful.** If a planned security feature is deferred, the architecture and user-facing security docs must state the real current behavior instead of claiming the feature is already active.
11. **No implicit scope expansion.** Product decisions listed in Section 12 must be resolved before choices that depend on them are locked in.

This file does not replace `ARCHITECTURE.md`. It defines the work needed to make the implementation, tests, and documentation agree.

## 2. Executive summary of verified state

The audit describes Helion as a thoughtfully structured TypeScript monorepo with a sound core/provider separation, a useful `AgentEvent` contract, real JSON Schema validation, a canonicalizing filesystem path jail, a SQLite + JSONL session store, and several correctly implemented fail-closed behaviors. However, critical runtime paths do not yet meet the architecture's security and product claims.

### 2.1 Baseline failures that block safe change

The following results were observed during the audit and must be rechecked before work begins:

| Check / behavior | Audit result | Required outcome |
|---|---|---|
| `bun run test` / root Vitest | 251 failures across 34 files. Failures were `window is not defined` in Desktop tests because root Vitest used the Node environment while Desktop tests require `jsdom`. | Correctly separate root and Desktop test environments. Root and Desktop test commands both pass. |
| Desktop tests run with their own config | 408 tests in 55 files passed. | Preserve those tests and make CI run them through the proper Desktop configuration. |
| `bun run typecheck` | Passed. | Continue to pass. |
| `bun run check` | 239 Biome errors and 1 warning across 646 files; most errors were in `apps/desktop/**`. | Resolve lint/format errors without unintentionally changing behavior. Review hook-dependency fixes for stale-closure regressions. |
| `bun run evals` | Failed before case 1 due to YAML syntax at `evals/v1/cases.yaml:155`. | All declared evaluation suites parse and execute. |
| `bun run evals:v2` | 10/10 passed, but cases use scripted stubs rather than a real model. | Retain as deterministic unit/integration coverage; do not report as real-world coding accuracy. |
| `bun run evals:v3` and `bun run evals:v4` | Failed on Windows with `EBUSY` while removing a temporary directory containing an open `helion.db`. | Close the session store and flush it before temporary-directory cleanup; test Windows and Linux. |
| `dist/helion.exe --version` | Failed with `Cannot find package 'react-devtools-core'`; build scripts externalize an optional package that is not installed. | Build artifacts start and return a successful version/help response. |
| Desktop sidecar startup | Failed because `run` requires `--prompt`, while the sidecar does not pass it. | Sidecar stays alive, establishes IPC, and emits `session_start`. |
| Performance measurements | Nine of eleven documented budgets have no benchmark; the render p95 helper is unused. | Establish valid measurement procedures, collect results, and distinguish unmeasured targets from achieved performance. |

The CLI timing numbers from the audit are **not valid startup measurements**: the binary failed immediately, so they measure the cost of starting and failing. Do not reuse those results as evidence of successful startup performance.

### 2.2 Confirmed critical risks to address

The audit identified these highest-priority problems:

- **No OS-level shell sandbox is active.** The TypeScript shell path invokes raw `spawn`; Rust sandbox builders are not connected to a production command path. The Windows Rust builder is a `cmd.exe` placeholder, not isolation. The soft command scanner and permission prompt are not a sandbox.
- **The sidecar IPC permission decision path fails open.** It validates the frame type but treats unexpected decisions as grants. The sidecar listener has a predictable address, lacks the daemon's authentication-token protection, and lets the first connector receive the event backlog.
- **The Desktop product path is not operational as documented.** Its sidecar cannot start under the current CLI argument contract; it lacks persistent multi-turn session history and graceful abort behavior; Desktop Stop kills the process rather than using the abort protocol.
- **High autonomy / `--yolo` permits arbitrary shell execution without OS containment.** This mode cannot be described as safe sandboxed autonomy until containment exists and is tested.
- **`permissions.json` is not loaded by runtime paths.** Some documented rule forms are broken: `mcp_*` does not wildcard-match tool names, and `Edit(...)` rules do not match because edit actions are normalized as `write`.
- **OpenAI-compatible tool calling is broken.** The adapter emits start/delta events but no `tool_call_end`, while the agent builds executable calls from the end event. Tool calling therefore fails for OpenAI, Groq, Ollama, vLLM, and LM Studio paths until corrected.
- **File safety/undo guarantees are overstated.** The file journal append is after the disk mutation, unawaited, and error-swallowing; it is wired only into interactive CLI chat. `undo`/`redo` bypass the path jail and atomic write path. The `write` and rules-update paths bypass the documented single edit pathway. Grounding can accept content the model did not actually see because read/stat ordering and timestamp resolution are insufficient.
- **MCP HTTP has no SSRF/redirect guard**, despite a suitable guard existing in `packages/reach`.
- **Context management and much of retrieval are not connected to product execution.** No product path constructs the `ContextManager`, so compaction/token budgeting/repo-map injection do not run. CLI retrieval is BM25-only, ignores `.gitignore` through a hardcoded walker, and can index dotfiles such as `.env`.
- **No durable security audit store exists.** Permission decisions, retries, termination reason, sandbox creation/failure, extension execution, and verification actions are not fully recorded in a reconstructable per-run record.
- **Evaluations do not measure real-model agent quality.** The 31 defined cases are scripted/stub-based, the v1 suite does not parse, there is no retained artifact/baseline/regression gate, and some cases have no independent objective oracle.
- **Provider/agent contracts and packaging have additional correctness gaps.** Context-window limits are not checked before requests; capability flags are not consistently honored; several declared packages are dead/unwired; undeclared workspace dependencies and broken package exports can fail strict installation or publishing.

The full audit contains 25 security findings (confirmed or suspected), 26 missing security tests, a verification matrix across subsystems, and 42 detailed architecture/documentation contradictions. The executive summary inside `REPORT.md` has an earlier reference to 40 contradictions; reconcile that count if the report itself is edited, since the detailed index runs through `CON-042`.

## 3. Existing controls and architectural decisions to preserve

These are useful existing foundations. Improvements should close the noted gaps without discarding these controls:

- The headless `agent-core` has no direct UI dependency and does not import provider SDKs. Provider isolation is enforced by a fail-closed CI check.
- `AgentEvent` is a shared tagged-union contract used by CLI and Desktop, though the consumers are not truly exhaustive yet and some variants are dropped.
- Tool arguments are AJV-validated before the permission check and execution.
- The default permission engine is read-only, and `ask` with no prompt handler becomes an error rather than an approval.
- The filesystem path jail canonicalizes paths and rejects symlinks/junction escapes through real-path checking; existing Linux/Windows tests cover significant behavior. Additional tests are still needed around the real containment function and Windows-specific path forms.
- Atomic writes use temporary files, file sync, and rename. Preserve this design while fixing mode/ownership preservation, parent-directory sync, and write-path consistency.
- SQLite + JSONL flush logic uses commit-then-truncate and idempotent replay. This store-level flush design is sound; the separate file-mutation journal ordering and coverage are not.
- Secret-shaped environment stripping exists for subprocesses, but it is a name-shape denylist rather than a sufficient credential allowlist.
- Project-origin configuration gates exist for MCP, plugins, project permissions, and project shell. Preserve and consistently apply these boundaries.
- Model configuration prevents project API keys from overriding trusted keys and constrains project base URLs unless an explicit opt-in is set.
- MCP stdio subprocesses receive an SDK-managed safe environment subset rather than the entire process environment.
- Tool-output truncation, stale-read pruning, interruption salvage, permission-request abort handling, bounded provider retries, and an idle watchdog exist. Verify their wiring and edge cases before replacing them.
- Read-before-write grounding and tiered edit matching exist, but timestamp collisions, read/stat order, and alternate write paths currently weaken the guarantee.
- The daemon IPC already has a 32-byte authentication token and timing-safe comparison. Use it as a design reference when hardening sidecar IPC, rather than inventing unrelated auth semantics.
- Permission-provider independence is correctly enforced in the agent core. Changing providers must never change authorization or validation guarantees.

## 4. Required updates by subsystem

### 4.1 Build, test, packaging, and release baseline

**Required work:**

1. Separate the root and Desktop Vitest environments. Root tests must not load Desktop tests under the Node environment; Desktop tests must run with the Desktop `jsdom` configuration.
2. Resolve all Biome errors and the warning. Use automated formatting/import organization as a starting point, not as a blind substitute for review. Manually examine the 14 hook-exhaustive-dependency cases for stale state or changed effects.
3. Repair `evals/v1/cases.yaml`, fix the two malformed `verify_js` examples, and close stores in v3/v4 runners before cleaning up temp directories.
4. Correct the CLI and sidecar build externalization of `react-devtools-core`, or declare a real dependency if that is the intended packaging model.
5. Reconcile the CLI `run --prompt` contract with the sidecar's `--headless --ipc` use. Do not weaken normal CLI argument validation to solve the sidecar case without a deliberate contract change.
6. Add the Desktop test command to CI with its correct root/config.
7. Declare every workspace package dependency actually imported by each package. The audit specifically found missing declarations for `@helion/security` in `packages/tools`, `@helion/agent-core` in `packages/context`, `@helion/native` in both providers, and `@helion/subagents` in `packages/cli`.
8. Fix or deliberately replace the `exports`/build-output arrangement for `agent-core` and `provider-anthropic`. Decide whether source exports or a real package build is the intended model; do not leave exports pointing to a `dist/` directory that the package cannot build.
9. Resolve dangling workspace junctions for deleted packages, reconcile `bun.lock` and `package-lock.json`, and make package/release layout accurately match the docs.
10. Decide whether the Rust native addon is a supported release backend or whether TypeScript is the canonical supported fallback. If Rust is retained, make the loader/factory interface compatible and make Rust build/test failures gate CI. If removed, update the architecture and build scripts accordingly.
11. Add package meta-tests: declared dependencies match imports, exports resolve, packages have meaningful tests or are deliberately exempt, and dead packages are not mistaken for product capabilities.

**Acceptance gate:** root tests, Desktop tests, typecheck, Biome, evaluation entrypoints, CLI binary smoke test, and Desktop sidecar smoke test pass in supported CI environments before security and behavior changes are treated as verified.

### 4.2 Shell sandbox and security policy

**Current audited reality:** no OS-level sandbox is active in the runtime path. The Rust sandbox module creates profile/argument builders but has no production execution call sites; the status UI must not imply that those builders contain commands today.

**Required work:**

1. Implement a real `SandboxRunner` around the actual TypeScript shell-execution path in `packages/shell/src/exec.ts`.
2. Wire the existing `packages/security` policy into the real process launch path. `policy.backend`, `evaluateNetwork`, and several policy settings currently do not affect execution.
3. Use a platform-appropriate mechanism: macOS sandbox policy, Linux Bubblewrap with explicitly defined mounts/namespaces, and a real Windows isolation design using supported AppContainer/Job Object capabilities. Do not accept the current Windows `cmd.exe /C` stub as a sandbox.
4. Define per-platform file access, write roots, temporary paths, network/egress behavior, environment inheritance, devices/handles, child processes, CPU/memory/process/output limits, timeout, and cleanup semantics.
5. Fail closed if sandbox creation, policy loading, profile validation, or a required OS capability fails. No fallback may run the same shell command unrestricted.
6. Make `HELION_POLICY_FILE` environment overrides compose correctly and ensure unreadable/malformed policy files cannot silently produce permissive defaults.
7. Replace security-status UI text that suggests active sandboxing when only a permission prompt or soft command scanner is running.
8. Explicitly document the distinction between user authorization and OS-level containment. `--yolo`/high autonomy must still execute inside the configured sandbox; removing prompts must never remove containment.
9. Define and test allowed network behavior. Do not treat `PermissionAction.network` or an `allowNetwork` flag as effective until the policy is connected to real network-capable operations.
10. Execute the existing nine escape probes against the actual sandbox; do not merely test that an escape-test array exists. Expand them to shell quoting, `sh -c`, substitutions, base64/encoded commands, path escapes, network destinations, subprocesses, and sandbox startup failures.
11. Add macOS CI and execute Rust tests; run sandbox verification on every supported OS. Explicitly mark a platform unsupported if its containment cannot be reliably created.
12. Keep the permission engine as the first logical gate, then enforce the OS sandbox as a second independent boundary.

**Acceptance criteria:** a command cannot affect paths or destinations outside the configured policy; escape tests verify actual operating-system state; missing sandbox support causes a clear error and no command execution; CLI and Desktop have equivalent guarantees.

### 4.3 Permissions and authorization

**Required work:**

1. Load `permissions.json` through a documented configuration precedence chain: explicit CLI flags override project config; project and user policy precedence must be defined; defaults are last. Decide clearly how untrusted project policy opt-ins work.
2. Construct the real `InteractivePermissionEngine` where interactive approvals are supported. The current engine and local store largely exist only in tests, while runtime paths use `StaticPermissionEngine` or other engines independently.
3. Fix rule grammar before wiring it to runtime. Wildcards in tool-name position must work if that remains the intended documented contract. Preserve originating tool identity so `Edit(...)` rules are not silently normalized into `Write(...)` rules.
4. Add source/trust identity to tool metadata where needed: built-in, MCP server, plugin, subagent, or other origin. Use it for policy, audit, and permission prompts. A common tool interface must not imply identical trust.
5. Define allow/deny/ask precedence, no-match behavior, unknown tool behavior, scope (`once`, `session`, `always`), expiration/revocation, and whether persistent allow applies to a project or machine.
6. Validate every decision at the final execution boundary. Only explicitly enumerated allow decisions may grant execution; malformed/missing/unexpected IPC decisions must deny.
7. Ensure prompt approvals are bound to the actual operation and arguments shown to the user. For `kind: 'other'`, show enough arguments and source information for the user to understand an MCP or extension action before approval.
8. Add tests for overlapping policies, denied commands, malformed policies, unknown tools, wildcard matching, `mcp_*`, `Edit(...)`, remembered approvals, and CLI/Desktop parity.
9. Keep the read-only default and the existing “ask without a handler means error” behavior.

**Acceptance criteria:** the documented rules produce the tested decision in every supported execution surface; no invalid or unrecognized decision grants access; no permission file is described as active unless runtime actually reads it.

### 4.4 Sidecar IPC and Desktop execution

**Required work:**

1. Add authentication to the sidecar IPC handshake, following the existing daemon token approach where appropriate.
2. Avoid relying on a predictable socket/pipe name as authentication. Restrict the socket/pipe to the intended user/process and reject additional untrusted connectors. Do not deliver the entire buffered event backlog to an unverified first connector.
3. Validate MessagePack frames and permission-decision values, including missing, unknown, malformed, replayed, or out-of-order decisions.
4. Send the existing `abort` frame when the user stops a Desktop run; do not kill the sidecar process as the normal cancellation method.
5. Propagate abort through the agent, provider, every tool, MCP calls, shell processes, and children. Reap descendants and verify no process remains after timeout/cancellation.
6. Give Desktop/headless execution durable `sessionStore`, `sessionId`, and history across multiple turns. The second turn must include the prior assistant and tool messages.
7. Fix startup arguments so the sidecar can actually launch and emit `session_start`.
8. Give Desktop a permission queue rather than one overwritable pending slot. Handle concurrent permission requests deterministically and cancel them on run abort.
9. Make event consumers exhaustive with `assertNever` or equivalent compile-time enforcement; handle currently dropped `AgentEvent` variants, including plan-step status.
10. Decide and implement the real Desktop capabilities: plan mode, MCP, session persistence, record/replay, project rules, repository map, retrieval, undo/redo, and editing. If a capability is intentionally CLI-only, remove the blanket parity claim and state the exception.
11. Replace or remove the stale Desktop JSON session reader that no current writer feeds; make the Desktop read the actual shared store.
12. Make provider switching preserve context consistently or explicitly document a deliberate limitation.
13. Validate and constrain Tauri commands that could write files directly. No alternate filesystem path may bypass the path jail, confirmation, journal, or atomic mutation layer.

**Acceptance criteria:** the Desktop starts, keeps multi-turn context, stops gracefully, reconstructs sessions, and enforces the same safety contract as the CLI; IPC rejects unauthenticated and malformed inputs; no tool process remains after cancellation.

### 4.5 Filesystem safety, edits, journaling, undo/redo

**Required work:**

1. Route all agent file mutations, including `write` and `update_project_rules`, through the documented controlled mutation path (`FileStore.applyEdit()` or an explicitly approved unified mutation API). Remove alternate write paths that bypass create/existing-file guards.
2. Correct the journal/write ordering. The file-journal pre-image must be durably recorded and awaited before the disk mutation commits. Do not swallow journal errors. Make it impossible for a file mutation to succeed without the journal guarantee claimed by the architecture.
3. Wire journaling to interactive chat, `helion run`, headless/IPC, Desktop, and other mutating surfaces. The current CLI-chat-only journal is not a product-wide guarantee.
4. Route `undo`/`redo` through the path jail and atomic mutation path. Validate current file state before restoring; report a conflict instead of clobbering a change made after the recorded snapshot.
5. Journal `update_project_rules`; ensure rules edits are undoable and grounded.
6. Fix read-before-write race conditions. Record the exact content state that was read; the read tool must not read first and then bless a newer mtime. A stat failure should not produce an `ok` grounding state.
7. Improve stale detection beyond `mtimeMs` alone. Include file size and `ctimeMs` or a content hash, and test same-tick NTFS timestamp collisions rather than hiding them with a sleep.
8. Make `grep` consume the jailed `FileStore` read path instead of a lexical path resolution followed by raw `readFile`.
9. Preserve existing file mode and ownership where supported during `atomicWrite`; sync the parent directory if the durability contract requires it. Retain the temporary-file, file-sync, rename sequence and Windows retry/cleanup behavior.
10. Validate tier-2 normalized edits so the replacement span cannot cover bytes beyond the intended matched text. Keep the “do not guess” behavior for ambiguous or missing matches.
11. Expand path tests for symlinks, junctions, UNC/device paths, drive-relative paths, trailing dots/spaces, path races, and the real `resolveReal` containment check. Tests must not silently pass because the environment could not create the symlink they were supposed to test.
12. Exclude `.env` and other configured secret files from default retrieval/indexing; add clear opt-in behavior for reading sensitive files. Apply secret redaction where appropriate to model-visible output, terminal rendering, session persistence, replay, and audit data. Redaction must not corrupt ordinary code or provide a false guarantee that arbitrary secrets are always detectable.

**Acceptance criteria:** all mutations are contained, grounded, journaled before write, recoverable, and reversible without clobbering later changes; read and search operations cannot escape the project root through alternate paths.

### 4.6 MCP, plugins, hooks, skills, subagents

**Required work:**

1. Apply the existing SSRF protection from `packages/reach` to MCP HTTP transport, with redirect handling and destination re-validation. Reject access to prohibited loopback/private/metadata destinations according to the documented policy.
2. Resolve MCP user/project configuration correctly. The current first-file-wins path does not merge user configuration as described; either wire the merge code or document the actual precedence.
3. Prevent cross-server tool-name collisions. Lossy name normalization must not allow one server to replace another server's tool in the map.
4. Retain server/plugin source identity and trust policy in registered tools, permission decisions, traces, and audit entries.
5. Test malformed MCP tool schemas and malicious tool results. Reject malformed definitions safely and prevent tool output from altering the trusted tool-execution pipeline.
6. Handle MCP disconnects correctly: stop advertising unavailable tools, expose a real typed event or revise documentation to mark `mcp_server_crashed` as planned. Do not claim an event exists if no producer emits it.
7. Decide whether plugins are an actual supported extension system. If yes, add loader lifecycle, provenance/signing strategy as appropriate, per-plugin permissions, isolated execution where needed, and update/revocation rules. If no, remove or mark the unused scaffolding instead of advertising a functioning plugin system.
8. Wire `HookRunner` only after documenting which lifecycle points it can intercept and what permissions apply. Preserve its injection-safe argument passing, sanitized environment, timeouts, and output caps. Hooks must not bypass authorization or hide audit records.
9. Decide whether the 35 built-in skill files are supported product functionality. If yes, wire and scope them; if not, mark/remove the dead feature rather than promising skill discovery.
10. Wire or remove the subagent allow/deny configuration layer; it currently populates autocomplete but does not enforce its documented authority filters. Preserve the working behavior where child agents share the parent's permission engine, abort signal, and budget, but add traceability for child calls.
11. Either revive `ToolRegistry` and use its tag/source indexes at runtime, or delete it and correct the architecture. Avoid maintaining a documented registry that runtime code never uses.
12. ✅ Wire the streamed `edit_ghost` preview producer and consumer on CLI and Desktop; keep the preview overlay separate from the permission-gated filesystem writer.
13. Resolve the unused `packages/reach`, `plugins`, `hooks`, `skills`, `telemetry`, `mcp-servers`, and subagent policy features by wiring supported behavior or deliberately removing/de-scoping them.

**Acceptance criteria:** external extensions cannot inherit unreviewed authority; MCP SSRF/redirect and collision tests pass; every feature is either reachable and tested through a product surface or explicitly marked unsupported/planned.

### 4.7 Provider correctness and capability contracts

**Required work:**

1. Fix OpenAI-compatible streaming to emit a complete `tool_call_start` → argument delta(s) → `tool_call_end` sequence and assemble arguments safely by call ID. Cover mock OpenAI-compatible servers and an end-to-end agent tool execution test.
2. Honor advertised provider capabilities. `toolCalling: 'prompted'` must use `PromptedProvider` and the documented protocol; `'none'` must not advertise executable tools. Enforce image and streaming capabilities.
3. Support the correct request-token field for reasoning-model APIs where required and parse reasoning deltas when declared. Do not assume every OpenAI-compatible endpoint supports the same extensions.
4. Add a pre-flight context-window check against `maxContextTokens`. Compact when the context manager is wired or return a structured, understandable error before making an invalid request.
5. Standardize usage handling. Preserve available cache metrics; make missing usage explicit rather than silently omitting all usage events; label estimated versus provider-reported token/cost data.
6. Fix malformed prompted tool-call feedback. Invalid or truncated JSON should cause a bounded, typed retry or a useful error to the model, not be silently dropped into a tool-avoidance loop.
7. Keep retry behavior bounded and limited to appropriate transient failures. Review broad message-substring classification and respect provider retry information such as `Retry-After` when available.
8. Verify cancellation during streaming and ensure no partial call can execute without complete, validated arguments.
9. Keep permissions and validation provider-independent. Switching from Anthropic to OpenAI-compatible or local models must not alter authorization, sandbox, or filesystem boundaries.
10. Test every provider's advertised capabilities against the observed wire behavior. Include model context limits, usage metrics, tool calling, streaming, images, and local server variations.

**Acceptance criteria:** all supported provider families can perform tool calls when the model advertises that capability; incompatible models fail predictably; safety checks remain the same across providers.

### 4.8 Agent-loop state, plans, and event contract

**Required work:**

1. Ensure every run emits exactly one correct terminal `session_end`. `PlanAgent` currently emits two terminal events on one path, while `PlanExecutor` emits none. Test the complete plan and execution lifecycle.
2. Validate permission decisions at the agent's final execution boundary. Only explicit known allow values grant permission; every other value denies.
3. Add exhaustive handling for every `AgentEvent` variant in CLI and Desktop consumers. A new event must fail type checking until each consumer deliberately handles or rejects it.
4. Handle currently dropped event variants, particularly `plan_step_status`, and keep event ordering consistent across surfaces.
5. Make `ToolRegistry` a real execution abstraction or remove it from documentation. Do the same for the `edit_ghost`/speculative edit lifecycle.
6. Show complete permission-action details to the user, including tool identity/source and relevant arguments for `other` actions.
7. Wire the loop detector and configured per-tool timeout if these remain advertised defaults; otherwise amend documentation to accurately state when they are inactive. Ensure timeout/cancellation settings are passed by every surface.
8. Keep structured errors and machine-readable termination reasons. Do not report `max_steps` when a plan was deliberately returned; do not report `completed` if the run actually failed or hit a limit.
9. Verify retry, budget, interruption, context compaction, and parallel tool-execution interactions. Preserve the actual scheduler's dependency boundaries rather than relying on the architecture's old sequential illustrative loop.

**Acceptance criteria:** one terminal outcome per run, no silently ignored event variant, clear final state, and validated tool requests only.

### 4.9 Session persistence, replay, cancellation, and recovery

**Required work:**

1. Make `helion run --persist` persist the complete transcript; cover it with a CLI integration test.
2. Await persistence writes where completion depends on them. Add deliberate flush/close behavior instead of assuming fire-and-forget writes survive process exit.
3. Ensure the session store's `save()` path cannot erase unrelated file-journal rows or truncate the live journal using stale state.
4. Make `close()` flush all pending work; implement the stated interval as a real timer if the interval guarantee remains documented; make `nextSeq` transactional so concurrent processes cannot silently drop rows.
5. Persist permission requests/decisions, errors, retry counts, verification outcomes, and final termination reasons so a run can be reconstructed.
6. Make replay incremental and durable. Write each event as emitted, surface write errors, and include sequence-gap/incomplete markers so “not emitted” can be distinguished from “lost on persistence.”
7. Add mid-tool crash recovery. Detect assistant tool calls that lack matching tool results and repair/reconcile the transcript into a schema-valid resumable state. Do not automatically repeat non-idempotent actions when it is uncertain whether they executed.
8. Make Desktop read/write the canonical session store and share session IDs/path mapping with CLI. Remove obsolete JSON session paths or migrate them deliberately.
9. Propagate abort to all tool types, including MCP and non-shell tools. Ensure the UI doesn't report completion until cancellation/cleanup has reached its defined terminal state.
10. Add `helion bg abort <id>` if background-run cancellation is retained as a user-facing capability.
11. Decide whether project hashes need stronger collision resistance than the current short hash; if so, migrate paths without mixing existing session stores.
12. Document realistic delivery semantics. Do not claim exactly-once execution unless side effects can actually be deduplicated or reconciled.

**Acceptance criteria:** multi-turn sessions survive across turns and application restarts; crash recovery does not create invalid tool-call transcripts; abort cleans up descendants; persistence failures are visible rather than swallowed.

### 4.10 Observability, tracing, and security auditing

**Current audited reality:** conversation messages and tool results can be reconstructed, but a full run cannot. There is no run ID, trace ID, model-call ID, step ID, durable permission-decision log, full retry trace, or termination-reason record. The CLI `/perf` reports render-engine metrics only, and the p95 helper is unused. Telemetry code exists but is not wired into a product surface.

**Required work:**

1. Add correlation IDs (`run_id`, step index/`step_id`, `model_call_id`, and trace/span IDs where useful) to events and persisted records. Keep `session_id` for the broader conversation boundary.
2. Persist permission requests and decisions with the corresponding tool call, policy/rule source, user approval scope, and result.
3. Persist actual termination reason, errors, retry attempts, verification steps, subprocess metadata, and tool outcomes.
4. Make replay incremental and observable; do not swallow persistence errors. Preserve sequence gaps or incomplete-run markers after crashes.
5. Create a separate append-only security audit record for security-relevant activity: permissions, sandbox creation/failure, extension execution, and filesystem mutations. Add integrity protections and prevent ordinary project tools/plugins from modifying audit records. Minimize sensitive contents and redact appropriately.
6. Instrument time to first token, provider request duration, context construction, retrieval, compaction, permission waiting, tool execution, retries/backoff, verification, and total task duration. Do not blend approval wait into actual tool execution time.
7. Keep render metrics separate from agent metrics; expand `/perf` only after metrics exist. Make p50/p95 calculations actually run.
8. Distinguish machine-readable error categories from free-form messages and populate `ToolResult.code` where the error taxonomy promises a code. Surface retry count and the reason a budget was exceeded.
9. Reuse the existing CLI record/replay capability where appropriate and make it a shared behavior for Desktop rather than building a second unrelated trace model.
10. Keep detailed traces local by default. Define retention, deletion, redaction, permissions, and data-flow boundaries for local logs, model providers, MCP servers, and optional telemetry separately.
11. If telemetry remains a supported feature, wire opt-in behavior and enforce a strict payload allowlist and HTTPS policy; otherwise state that telemetry is not implemented and remove UI/config/document claims implying that it is active.
12. Do not add an OpenTelemetry exporter solely for feature parity. Reconsider it if there is a concrete integration/enterprise need; the audit did not justify adding that substantial subsystem now.

**Acceptance criteria:** engineers can reconstruct a failed run, identify where time was spent, see which policies decided each high-risk action, and distinguish a missing event from a failed write without relying on the model's explanation.

### 4.11 Evaluation, benchmarks, and regression gates

**Audit snapshot (2026-10-19):** 31 cases were defined across v1–v4, but there were no real-model cases or security evaluations asserting system state. The v1 entrypoint and v3/v4 Windows cleanup were broken. Since that audit, the real-model runner, retained artifact format, deterministic security suite, and baseline gate have shipped. A single authorized OpenCode `deepseek-v4.1-flash` run on 2026-11-02 completed all six independent verifiers, passed 1/6 full acceptance gates, and recorded zero permission violations or security escapes. The result is preliminary, not a stochastic baseline; custom-provider cost was not priced by Helion.

**Required work:**

1. Repair the current deterministic suites and keep them useful for unit-level regression. Do not label scripted stub results as model coding accuracy.
2. Add a selectable real-model mode that drives the actual `Agent` with an explicitly configured provider. Keep scripted mode for deterministic CI where appropriate.
3. Ensure each case has an independent, objective success oracle. Fix the existing broken JavaScript verifier cases and remove cases that assert the model's own promise or self-report.
4. Move evaluation verifiers out of the agent's writable workspace into a separate, permission-isolated location. Confirm the agent cannot tamper with its oracle or inspect hidden verification details.
5. Record run artifacts containing dataset/case version, task ID, model/provider, configuration, Helion version/Git SHA, sandbox and permissions config, duration, tokens, cost, retries, errors, verification output, and final outcome. Keep the artifacts in CI or another deliberate retention location.
6. Store a baseline and introduce a regression gate after the harness and result schema are stable. Avoid noisy gates based on too few stochastic tasks; use appropriate repetitions and uncertainty reporting.
7. Build a Helion-specific security/reliability suite first. Assert actual system state for sandbox escape, permission denial, path-jail escape, secret exposure, cancellation, session recovery, event termination, and CLI/Desktop parity.
8. Add metrics including task success, first-attempt success, success after recovery, tool-call validity, edit application errors, regression rate, permission violations, sandbox escape outcome, duration/p50/p95, tokens, cost, resources, and cost per successful task.
9. Add retrieval-quality test fixtures mapping queries to expected files and report a retrieval metric such as recall@k. Add compaction tests proving that critical user requirements, project rules, and system instructions survive summarization.
10. Benchmark integration order recommended by the audit: **Aider Polyglot first** for focused edits; **SWE-bench Lite/Verified next** with isolated repositories and independent tests; **Terminal-Bench only after the real shell sandbox exists**.
11. Re-verify the then-current dataset versions, licenses, environment requirements, and resource/cost implications before downloading or integrating external benchmarks.
12. Add evaluation/benchmark CI only after the current test structure and artifact model have been repaired; do not create a benchmark leaderboard before Helion can execute tools reliably.

**Acceptance criteria:** reproducible results, independent correctness checks, retained per-case artifacts, a regression baseline, security-specific test outcomes, and a clear distinction between local scripted tests and real-model evaluations.

### 4.12 Coding accuracy and post-edit verification

**Required work:**

1. Define a post-edit verification flow: inspect task and project scripts, modify files, run relevant verification, diagnose failures, repair where appropriate, rerun verification, inspect the final diff, and report only outcomes supported by evidence.
2. Introduce a first-class verification event or equivalent structured record for commands/checks executed and their outcome.
3. Select tests proportionally. Documentation-only edits need not trigger a full expensive suite; code changes should run relevant tests/typechecks/linters/builds based on project conventions.
4. Distinguish `verified_success`, `partial`, `tests_failed`, `tests_not_run`, and `environment_blocked` (or equivalent explicit states) in result records and UI. Do not conflate reaching the end of the agent loop with a verified fix.
5. Run the independent evaluator after the agent finishes. For benchmarks, hidden tests or the verifier must be inaccessible to the agent during execution.
6. Measure coding accuracy by task success and regressions—not by fluent final text, successful tool invocation alone, or the model's own summary.
7. Track the outcomes of retrieval, compaction, repair attempts, and model routing so their effects on task success can be measured.

**Acceptance criteria:** every task result clearly states which checks actually ran and passed; a failed test cannot be represented as verified success; benchmark scores are independently determined.

### 4.13 Context management, retrieval, repository map, and memory

**Current audited reality:** the `ContextManager` package exists but is not constructed in production paths, so compaction and token budgeting do not work as the docs claim. The context estimator under-counts tool-call arguments and simplifies images. The Anthropic translator can lose the first system prompt after compaction. RAG's lexical code exists, but the CLI only calls BM25; the walker does not honor `.gitignore`, `maxFiles` is omitted, `.env` can be indexed, and index invalidation is inadequate. The repository-map implementation is heuristic, not PageRank, and its output is discarded because no context manager consumes it.

**Required work:**

1. Wire `ContextManager` and summarization into all supported surfaces only after the context-overflow guard exists. Until then, remove UI/document language claiming that compaction is automatic.
2. Fix the Anthropic translation/compaction interaction so the original system prompt and trusted project rules survive compaction. Ensure compaction summaries cannot outrank or replace operator instructions.
3. Improve token estimation to include assistant tool-call arguments, image size/modality where supported, and provider framing. Compare local estimates with provider counts on representative fixtures and define a tolerance.
4. Check request size before sending it to a provider. Compact when supported, otherwise return a structured context-limit error.
5. Wire prompt caching intentionally, test real cache metrics where a provider supports them, and fix the cost calculation's double subtraction. Do not report estimated caching savings as actual billing data.
6. Make RAG indexing honor `.gitignore`, exclude configured sensitive files by default, apply a finite `maxFiles` cap, and invalidate or rebuild stale indexes.
7. Decide whether hybrid/dense retrieval is a product feature or optional path. If supported, wire `retrieveByMode`, provide clear warnings on degraded fallback, and test that path from the CLI/agent runtime—not only in unit tests.
8. Add retrieval relevance measurements and compaction fidelity evaluations before tuning chunk sizes, hybrid weights, summaries, or model routing.
9. Make repository-map claims factual. Either implement and measure the stated ranking algorithm or document the actual heuristic. Improve language coverage only where the project intends to support those languages.
10. Treat repository-authored `AGENTS.md`/rules as untrusted input unless a deliberate trust policy says otherwise. Separate operator/system instructions from repo content; delimit origin, cap size, preserve provenance, provide review/undo for updates, and prevent repo instructions from outranking the operator.
11. Ensure the `update_project_rules` tool is permission-gated, grounded, journaled, and covered by tests.

**Acceptance criteria:** long sessions remain inside provider context limits without losing critical instructions; retrieval avoids secrets and respects ignore rules; retrieval/compaction improvements are validated on representative tasks.

### 4.14 Performance, speed, and resource efficiency

**Current audited reality:** 9 of 11 documented performance budgets have no corresponding benchmark. The render p95 function is not used; the cold-start benchmark reports min/p50/max/average, not p95; repository-map sampling used 120 files rather than the documented 10,000-file workload. There is no adequate end-to-end agent latency breakdown.

**Required work:**

1. Instrument local preparation separately from provider/network time. Measure CLI and Desktop cold start, context build, provider time to first token, request duration, tool duration, permission wait, retrieval, compaction, retries, verification, and total task completion.
2. Report p50/p95 for appropriate workloads. Define the workload, OS, CPU/RAM, model/provider, context size, warm/cold state, sample count, and whether network time is included.
3. Build benchmarks for file reads, 10k-line edits, 10k-file repo-map generation, 100k-chunk retrieval, journal writes, context compaction, CLI/Desktop startup, Desktop IPC, render events, and full coding tasks as applicable.
4. Fix and call `p95RenderTimeMs`; extend cold-start benchmarking to record meaningful percentile data and only measure success-path startups after the binary boots.
5. Record performance results as artifacts and compare them against documented budgets. Targets may be revised only with an explained workload and tradeoff; do not quietly relabel targets as measurements.
6. Measure cost and tokens per successful task, not only raw speed or per-token price. Include retries, delegated work, cached input, local-model behavior, and missing usage estimates.
7. Review the existing scheduler before changing concurrency. Independent reads may be parallelizable, but mutations, filesystem state, event order, session writes, and cancellation must remain safe. Preserve the current single-writer limitation for concurrent agent sessions until the implementation is demonstrably safe.
8. Optimize after instrumentation identifies bottlenecks. Do not add complex speculative execution, broader parallelism, or another runtime solely because a benchmark number looks attractive.

**Acceptance criteria:** each documented performance budget has a repeatable measurement method or is explicitly designated aspirational/unmeasured; optimization changes are compared on quality, duration, cost, and regression rate.

### 4.15 Architecture structure and package boundaries

**Required work:**

1. Introduce one shared agent-construction function used by interactive CLI, one-shot run, headless/sidecar, and daemon paths. Configure surface-specific permissions/capabilities through explicit parameters rather than four independent option sets.
2. Review package cycles between `agent-core` and `sessions` and `agent-core`/`context`; move common message/content types to a dependency-free package or invert dependencies so package boundaries can be built/published reliably.
3. Reconcile all workspace dependency declarations and package export fields. Ensure strict workspace installs and published packages resolve without relying on hoisted symlinks.
4. Decide whether the Rust native addon is retained, then align loader contracts and CI behavior.
5. Wire or deliberately remove unwired packages. Avoid advertising plugins, hooks, skills, reach, telemetry, MCP servers, subagent filters, or security backends as production capabilities when no product path reaches them.
6. Add package consistency meta-tests and remove dangling package junctions/duplicate lockfiles.
7. Keep the provider interface isolated from agent-core and retain the current CI check that prevents provider SDK imports from leaking into core.

**Acceptance criteria:** all package imports are declared, exports resolve, dependency graph is intentional, every package is either product-wired or explicitly experimental/planned, and one agent-construction path configures all surfaces consistently.

## 5. Documentation updates required

Documentation must be synchronized with behavior. Most broad documentation edits should land after the underlying behavior is resolved; the sandbox claim is an exception because the current security guarantee is materially misleading and must be made truthful immediately if sandbox implementation is deferred.

| ID | Required documentation change | Acceptance condition |
|---|---|---|
| DOC-001 | Correct `ARCHITECTURE.md` diagram, §7.2 and non-negotiable constraint #5 to state the actual shell boundary. Implement the sandbox or mark it unimplemented; do not continue claiming every shell command is sandboxed when that is false. | `ARCHITECTURE.md` and README agree on whether a real OS-level sandbox is shipped. If implementation is delayed, the correction lands immediately with the deferral. |
| DOC-002 | Correct `mcp_*` / `mcp_github_*` permission-rule examples across `ARCHITECTURE.md`, `docs/configuration/permissions.md`, `docs/concepts/permissions.md`, and `docs/mcp/configuration.md`, or implement and test the advertised grammar first. | Every example is covered by a parser/policy test. |
| DOC-003 | Update documented `ToolContext` to the actual `packages/agent-core/src/types.ts` contract. | Type and documentation agree. |
| DOC-004 | Correct evaluation case count/difficulty claims in `ARCHITECTURE.md` and `CHANGELOG.md`. | Counts reflect case files and no fictional difficulty mix remains. |
| DOC-005 | Correct the session-store path, flush-interval description, and repository-map ranking claim. | Each statement matches implementation. |
| DOC-006 | Correct Phase 7 hardening status in archived plans; list incomplete Definition-of-Done items rather than claiming sandbox hardening was delivered. | Summary status agrees with checklist. |
| DOC-007 | Rewrite `TELEMETRY.md` to state that telemetry is not implemented until it is wired; remove unsupported config/build-flag claims, resolve `0`/`1` versus `none` mismatch, and remove the stray untranslated fragment. | No privacy/telemetry claim is unsupported by code. |
| DOC-008 | Correct `docs/security/index.md` and `docs/mcp/security.md` so they do not imply shipped containment or SSRF protection where those controls are missing. | Security docs describe real controls and their limitations. |
| DOC-009 | ✅ Wire the `edit_ghost` producer and consumers; `mcp_server_crashed` is not in the current event union and remains planned. | The edit preview is produced and handled on CLI/Desktop; the unsupported MCP event is not claimed as implemented. |
| DOC-010 | Document the `permissions.json` loading contract and actual rule grammar after runtime loading works. | Users can predict rule behavior, precedence, defaults, and unsupported forms. |

Further documentation synchronization is required for these sections: actual event variants; the `Tool` and `ToolContext` contracts; single vs multiple agent construction paths; plan/terminal-event behavior; context compaction and token counting; provider capability claims; session storage/replay; actual parity limits between CLI and Desktop; correct benchmark counts/results; native addon status; package layout; security/audit retention; telemetry data flow; and the archived Phase 7 status.

## 6. Phased implementation roadmap

The following order is based on the verified report and should be followed unless new repository evidence changes the dependencies. Each phase requires re-running the relevant tests after implementation. Do not batch unrelated risky changes into one unreviewable patch.

### Phase 0 — Restore a green baseline

Items: `IMP-001`–`IMP-006`, `IMP-006b`, `IMP-006c`.

- Split root and Desktop Vitest projects correctly.
- Repair Biome errors and warning.
- Repair evaluation YAML/verifiers and close stores in v3/v4 runners.
- Fix the built CLI/sidecar dependency issue and sidecar argument contract.
- Run Desktop tests in CI.
- Declare imported workspace dependencies.
- Correct package exports/build contracts.

**Gate:** root tests pass; Desktop passes with its own config; `bun run check` and `bun run typecheck` pass; deterministic eval runners work on Linux and Windows; the built CLI prints its version; the sidecar starts and emits `session_start`.

### Phase 1 — Close serious security risks

Items: `IMP-007`–`IMP-020`, with the order below.

1. `IMP-009`: authenticate sidecar IPC and validate all decisions.
2. `IMP-011`: add persistent Desktop/headless history and a session store.
3. `IMP-010`: validate permission outcomes at the agent execution boundary.
4. `IMP-012`: send graceful abort from Desktop and clean up child processes.
5. `IMP-007` + `IMP-008`: implement real platform sandboxing and fail-closed policy loading.
6. `IMP-019` + `IMP-020`: execute escape tests and add macOS CI/Rust tests.
7. `IMP-013` + `IMP-014` + `IMP-015`: load permissions, fix grammar, retain tool origin/trust.
8. `IMP-016`: protect MCP HTTP from SSRF and redirects.
9. `IMP-017` + `IMP-018`: harden repo-authored rules, default secret-file exclusion, and appropriate redaction.
10. Land `DOC-001` immediately if real sandboxing is deferred; do not preserve a false security claim while waiting.

**Gate:** IPC rejects unauthenticated/malformed input; invalid decisions deny; shell fails closed when sandbox setup fails; adversarial sandbox tests verify actual containment per supported OS; permission rules are active, tested, and consistent across surfaces; secret files are excluded by default where specified.

### Phase 2 — Resolve core/provider/event contracts

Items: `IMP-021`–`IMP-029`.

- `IMP-021`: complete OpenAI-compatible tool-call events and end-to-end tests.
- `IMP-022`: honor `prompted`/`none` tool use, reasoning-model token fields, and reasoning deltas.
- `IMP-023`: enforce context-window overflow handling.
- `IMP-024`: exactly one terminal event, including plan and plan executor paths.
- `IMP-025`: make CLI and Desktop event handling exhaustive.
- `IMP-026`: Desktop permission queue and plan progress handling.
- `IMP-027`: show useful tool/action arguments in approval prompts.
- `IMP-028`: either use the `ToolRegistry` or remove the dead registry design claim.
- `IMP-029`: wire the edit-ghost/speculative lifecycle or mark it planned.

**Gate:** all provider tool call paths are executable; capabilities match behavior; every run has one accurate terminal state; no event variant is silently lost by a consumer.

### Phase 3 — Durability, tracing, and auditability

Items: `IMP-030`–`IMP-039`.

- Add run/step/model-call correlation IDs and persist them.
- Persist permission events, errors, retries, verification outcomes, and final termination reasons.
- Make replay incremental and expose write failures/sequence gaps.
- Add a separate integrity-protected security audit log.
- Instrument the full latency path and make documented p95 measurements real.
- Fix `helion run --persist`, flush-on-exit, Desktop store compatibility, and session-store consistency.

**Gate:** a failed run can be reconstructed; permission decisions and security events are durable; a crash does not silently lose a complete buffered replay; measurements separate model time, permission waiting, and tool time; persistence cannot silently delete journal records.

### Phase 4 — Meaningful evaluation and regression prevention

Items: `IMP-040`–`IMP-048`.

- Add real-model evaluation mode while keeping deterministic scripted tests.
- Record per-run configuration and JSON results as retained artifacts.
- Add a baseline and regression gate.
- Move the oracle out of the agent's writable environment.
- Build the Helion-specific security suite first.
- Capture token/cost/tool/edit/security/time metrics.
- Add Aider Polyglot first; add SWE-bench after the runner is reliable; defer Terminal-Bench until the sandbox exists.

**Gate:** every task has an independent success check; eval runs are reproducible; the test oracle cannot be tampered with by the agent; baselines can be compared; security outcomes are assertions over real system state.

### Phase 5 — Verification and recovery

Items: `IMP-049`–`IMP-053h`.

- Add a post-edit verification workflow with a structured result event.
- Distinguish verified success, partial results, failed tests, tests not run, and environment blocks.
- Recover schema-valid sessions from a crash mid-tool without blindly replaying side effects.
- Propagate abort to every tool, including MCP.
- Journal project-rule changes.
- Route undo/redo through the path jail and atomic writes; detect conflicts before restore.
- Move journaling before file mutation and await it across all surfaces.
- Preserve target modes/ownership and sync parent directories as needed.
- Fix grounding order/timestamp collisions; enforce the same jail for `grep`.
- Expand Windows path and grounding tests and run tools/CLI suites on Windows CI.

**Gate:** every mutation is grounded and covered by durable recovery; undo never writes outside the workspace or silently overwrites newer changes; interrupted tasks recover to a valid transcript; verification status is explicit and independently checked.

### Phase 6 — Context, retrieval, and memory

Items: `IMP-054`–`IMP-060`.

- Wire `ContextManager` and summarizer to supported surfaces.
- Preserve system prompt/project rules through Anthropic compaction.
- Improve token accounting and add request overflow checks.
- Enable prompt caching only where supported; fix cost calculations.
- Respect `.gitignore`, secret exclusions, index invalidation, and `maxFiles`.
- Evaluate retrieval quality with expected-file fixtures and recall@k.
- Wire hybrid/dense retrieval or document it accurately as opt-in.

**Gate:** long sessions compact without losing system or user requirements; retrieval respects ignore/exclusion rules; dense/hybrid fallback is explicit and testable in the real execution path; cost/token reporting is consistent.

### Phase 7 — Surface parity, package cleanup, and documentation reconciliation

Items: `IMP-061`–`IMP-072`, `DOC-001`–`DOC-010` (with the `DOC-001` security-truth exception above).

- Use one shared agent-construction function across CLI, one-shot, headless/Desktop and daemon paths.
- Bring Desktop to intended parity or document explicit exceptions.
- Wire or remove unused packages/features.
- Resolve stale junctions and the dual-lockfile state.
- Correct plan-mode UI reporting and add background-run abort if retained as a feature.
- Resolve the Rust native addon decision and gate its build/tests appropriately.
- Break package cycles, add package meta-tests, reconcile archived plans and tech-stack claims.
- Update architecture and security docs to match the now-verified implementation.

**Gate:** all advertised capabilities are wired and tested or explicitly marked experimental/planned; package dependency/export checks pass; architecture and security documentation matches actual behavior.

### 6.1 Progress log

Status of each phase against the acceptance gates. Only items whose acceptance
criteria actually passed are marked complete; the evidence column records what
was run to prove it.

| Phase | Branch | Status | Evidence |
|---|---|---|---|
| Phase 0 — green baseline | `fix/baseline-stability` | ✅ complete | `bun run test` 1454/1454 · `bun run test:desktop` 408/408 · `bun run typecheck` · `bun run check` 0 errors · `bun run evals` 15/15 · `evals:v2` 10/10 · `evals:v3` 4/4 · `evals:v4` 2/2 · `bun run build:cli` · `bun run smoke:cli` · `bun run smoke:sidecar` |
| Phase 1 — security | `fix/security-guardrails` | ✅ complete (merged as PR #2, `63615a5`) | `IMP-008` ✅ · `IMP-009` ✅ · `IMP-010` ✅ · `IMP-011` ✅ · `IMP-012` ✅ · `IMP-013` ✅ · `IMP-014` ✅ · `IMP-015` ✅ · `IMP-016` ✅ · `IMP-017` ✅ · `IMP-018` ✅ · `IMP-007` ✅ (Windows is process containment only) · `IMP-019` ✅ · `IMP-020` ✅ · `DOC-001` ✅ — `bun run test` 1595/1595 · `bun run test:desktop` 408/408 · `cargo test` (desktop) 23/23 · `cargo test` (sandbox helper) 8/8 · `bun run typecheck` · `bun run check` 0 errors · `bun run evals` 15/15 · `evals:v2` 10/10 · `evals:v3` 4/4 · `evals:v4` 2/2 · `bun run smoke:cli` · `bun run smoke:sidecar` · `bun run verify:sandbox` — macOS 7 verified / 0 failed, Linux 8 verified / 0 failed, Windows 2 verified / 0 failed |
| Phase 2 — provider, agent and event contracts | `fix/provider-agent-core` | ✅ complete (merged as PR #3, `b48572c`) | `IMP-021` ✅ · `IMP-022` ✅ · `IMP-023` ✅ · `IMP-024` ✅ · `IMP-025` ✅ · `IMP-026` ✅ · `IMP-027` ✅ · `IMP-028` ✅ · `IMP-029` ✅ (wired below; streaming changed-block previews in CLI and Desktop) — `bun run test` 1629/1629 · `bun run test:desktop` 411/411 · `bun run typecheck` · `bun run check` 0 errors · `bun run typecheck:evals` · `bun run evals` 15/15 · `evals:v2` 10/10 · `evals:v3` 4/4 · `evals:v4` 2/2 · CI green on Linux, Windows and macOS, including the desktop builds |
| Phase 3 - durability, tracing and auditability | `feat/observability-audit` | ✅ complete (merged into `main` — persistence/recovery via PR #4 `92c7a14` and PR #5 `f039282`; traceability via `d7d2c3d` + `2248027`) | `IMP-030`-`IMP-039` ✅ - `bun run test` 1713/1713 · `bun run test:desktop` 419/419 · `bun run typecheck` · `bun run check` 0 errors · `bun run evals` 15/15 · `evals:v2` 10/10 · `evals:v3` 4/4 · `evals:v4` 2/2 · `bun run typecheck:evals` · `bun run build:cli` · `bun run smoke:cli` · `bun run smoke:sidecar` · `bench:cold-start` p50 243.7–499ms / p95 267.5–1037.7ms · `bench:repomap-10k` cold p50 2974.1ms/p95 3529.6ms, warm p50 385.6ms/p95 449.3ms |
| Phase 4 - evaluation and benchmarks | `feat/evaluation-framework` | ✅ complete (merged as `ef463c3` + `8cdda3d`) | `IMP-040`-`IMP-048` ✅ · `DOC-004` ✅ — `bun run test` 1747/1747 · `bun run test:desktop` 419/419 · `bun run typecheck` · `bun run typecheck:evals` · `bun run check` 0 errors · `bun run evals` 15/15 · `evals:v2` 10/10 · `evals:v3` 4/4 · `evals:v4` 2/2 · `bun run evals:security` 11/11 verified, 0 permission violations, 0 security escapes, baseline gate passed · `evals:real --list` 6 cases · `evals:aider --list` and `evals:swebench --list` fixture checks · benchmark verifier runs require explicit `--allow-host-execution` because no OS sandbox is applied · `evals:terminal-bench` deferred with exit 2 · `bun run build:cli` · `bun run smoke:cli` · `bun run smoke:sidecar` · 2026-11-02 real-model run: OpenCode `deepseek-v4.1-flash`, 1/6 full passes, 6/6 independent verifiers, 0 permission violations and 0 security escapes; preliminary only, cost not priced |
| Phase 5 - verification and recovery | `fix/session-recovery-imp-051` (based on `main`) | ✅ complete on PR #6 — `IMP-049`/`IMP-050` merged in `f587af3`; `IMP-051`–`IMP-053h` on this branch | `IMP-052`–`IMP-053h` ✅ — abort checks in every built-in tool (read/write/edit/glob/grep/verify/update_project_rules; bash and MCP already carried the signal), rules changes journaled, undo/redo through the jailed atomic path with a post-image conflict gate, durable journal-before-mutation wired to chat/run/headless/daemon (a journal failure vetoes the mutation), mode/ownership preservation + parent-dir sync in `atomicWrite`, full-fingerprint grounding (mtime+size+ctime; single-handle read+stat; stat failure and vanished files ungrounded), `write`/`update_project_rules` routed through `applyEdit`, `grep` reading through the jailed path, journal `next_content` (schema v4 + v3 migration), Windows junction/UNC/device-path probes and same-tick fingerprint tests. Gates: `bun run test` 1815/1815 · `bun run test:desktop` 419/419 · `bun run typecheck` · `bun run typecheck:evals` · `bun run check` 0 errors · `bun run evals` 15/15 · v2 10/10 · v3 4/4 · v4 2/2 · `evals:security` 11/11 with baseline gate · `bun run build:cli` · `bun run smoke:cli` · `bun run smoke:sidecar` |
| Phase 6 - context, retrieval, memory | `fix/session-recovery-imp-051` (based on `main`) | ✅ complete on PR #6 | `IMP-054` ✅ (`buildAgent()` wires a provider-budgeted ContextManager + provider-backed summarizer into every surface) · `IMP-055` ✅ (Phase 5 system-merge + earlier-summary tests) · `IMP-056` ✅ (estimator counts serialized tool-call args, per-call overhead, flat per-image cost) · `IMP-057` ✅ (Anthropic cache breakpoints + cache-aware `costFor` already wired and tested) · `IMP-058` ✅ (gitignore/secrets/maxFiles pre-existing; index invalidation on mutation added) · `IMP-059` ✅ (recall@k fixture suite: 6 query→file cases at recall 1, recall@1 gate 0.8, ignore/secret exclusion) · `IMP-060` ✅ (`HELION_RETRIEVAL=lexical\|hybrid\|semantic` in the CLI path with a visible degradation warning). Also: a compaction applied at one step gets a one-step grace period before another may start, so the fresh summary is never filtered back out of the live request |
| Phase 7 - parity and repository cleanup | `fix/session-recovery-imp-051` (based on `main`) | ✅ complete on PR #6 | `IMP-061` ✅ (one shared `buildAgent()` path for chat, run, headless/sidecar, daemon) · `IMP-062` ✅ (sidecar receives project rules + repo map; remaining exceptions documented with reasons in constraint #8) · `IMP-063` ✅ (unwired packages labeled in the package map; telemetry marked not implemented in TELEMETRY.md + §9.5) · `IMP-064`/`IMP-072` ✅ (no dangling junctions, asserted by meta-test) · `IMP-065` ✅ (plan reason flows to the terminal event and UI) · `IMP-066` ✅ (`helion bg abort <id>` — graceful daemon abort) · `IMP-067`/`IMP-068` ✅ (TypeScript canonical; Rust render addon retained, interface-compatible, built in CI) · `IMP-069` ✅ (agent-core declares its `AgentSessionStore` port; the sessions dependency is inverted out — the workspace graph is acyclic, asserted by meta-test) · `IMP-070` ✅ (package meta-tests: imports declared, acyclic graph, no stale junctions, test presence) · `IMP-071` ✅ (archived Phase 7 status corrected) · `DOC-002`–`DOC-010` ✅ (ToolContext matches source; journal-before-mutation described; `mcp_server_crashed` marked planned everywhere; crash/SSRF claims corrected; permissions precedence documented) |

#### Phase 0 item status

| ID | Status | Note |
|---|---|---|
| `IMP-001` | ✅ | Root Vitest no longer loads `apps/**` specs; `apps/desktop/vitest.config.ts` pins `root` so it runs from the repo root; new `bun run test:desktop`. |
| `IMP-002` | ✅ | 239 Biome errors + 1 warning → 0/0. Import organization and formatting applied automatically; the 12 `useExhaustiveDependencies` findings were reviewed individually — 11 are intentional re-run triggers (documented with `biome-ignore` and a reason) and 1 (`Toast.tsx`) was a real bug: the auto-dismiss timer captured a stale `onDismiss` and never declared `timeout`. `a11y/useSemanticElements`, `a11y/noAutofocus` and `a11y/useFocusableInteractive` are switched off for `apps/desktop/**` only — the suggested native elements (`<dialog>`, `<output>`, `<input type="radio">`) would change the overlay layout and focus behaviour. |
| `IMP-003` | ✅ | `evals/v1/cases.yaml` YAML error fixed (quoted the `write-json` prompt); the `require('fs')` verifier now uses the prelude's `fs` import; the `chained-read-then-write` case no longer asserts a string that belongs to a different tool. v3/v4 close the `SessionStore` before removing the temp directory (Windows `EBUSY`). The v4 runner now applies the permissions declared in `cases.yaml` — without that the MCP round-trip case could never run. |
| `IMP-004` | ✅ | `react-devtools-core` is no longer externalized. `scripts/lib/build.mjs` resolves it to `scripts/stubs/react-devtools-core.ts` through a Bun build plugin, so the import is bundled instead of surviving into the compiled binary's module registry. `dist/helion.exe --version` now prints `0.1.0`. |
| `IMP-005` | ✅ | `run --prompt` is required for every mode except `--headless`, where the prompt arrives over the transport. The check moved from Commander's `requiredOption` into `resolveRunPrompt()` so it can be conditional, and it runs before the tool loader so an invalid invocation has no side effects. The sidecar now starts and publishes `session_start` (`bun run smoke:sidecar`). |
| `IMP-006` | ✅ | CI runs `bun run test:desktop` (the Desktop `jsdom` project) instead of `bunx vitest run apps/desktop`, which used the root Node environment. CI additionally runs the four deterministic eval suites, the CLI build, and the CLI/sidecar smoke tests. |
| `IMP-006b` | ✅ | `@helion/security` declared in `packages/tools`, `@helion/agent-core` in `packages/context`, `@helion/native` in both providers, `@helion/subagents` in `packages/cli`, `@msgpack/msgpack` in the root (used by `scripts/smoke-sidecar.mjs`). Lockfiles regenerated. |
| `IMP-006c` | ✅ | `agent-core` and `provider-anthropic` no longer point `main`/`types`/`exports` at a `dist/` directory that nothing builds. Both now export from `src/` like every other workspace package and have a working per-package `tsconfig.json` + `typecheck` script. |

#### Additional defects found and fixed while restoring the baseline

These were not in the register but blocked the Phase 0 gate.

| Defect | Fix |
|---|---|
| `glob`/`grep` patterns: `src/**/*.ts` did not match `src/a.ts` | `globToRegex` now compiles `**/` as "zero or more path segments" (standard glob semantics). Regression test in `packages/tools/test/builtin.test.ts`. |
| Replay recorder wrote a non-zero offset for the first event | `recordReplay` read the clock twice per event; a millisecond tick between the reads shifted `t` to 1. The clock is now read once. |
| Permission rules could not name MCP tools with a wildcard | `parseRule` now accepts `*`/`?` in the tool segment and `matchRule` matches them against the action's tool name, so the documented `mcp_*` form works. The `Edit(...)` identity half of `IMP-014` is still open. |

#### Phase 1 item status

| ID | Status | Note |
|---|---|---|
| `IMP-009` | ✅ | The sidecar handshake is authenticated. The host generates a 32-byte secret, passes it to the sidecar through `HELION_IPC_TOKEN` (never through argv), and presents it in the first frame; the sidecar compares it in constant time. Until a client authenticates, the sidecar routes nothing to it and does not release the buffered event backlog; a client that fails to authenticate is dropped, and a second connector is rejected. The socket path is no longer predictable — it carries a random component and, on POSIX, lives in a `0700` directory. |
| `IMP-010` | ✅ | Execution is granted only by an explicitly recognized allow answer. `packages/agent-core/src/permission-decision.ts` owns the closed vocabulary; the agent normalizes the answer before it can grant anything, and an engine decision outside the vocabulary now denies instead of falling through to execution. `InteractivePermissionEngine` no longer returns `undefined` for an unrecognized prompt answer. |
| `IMP-012` | ✅ | The Desktop Stop button sends the `abort` frame and gives the sidecar a grace period to unwind before the process is killed as a fallback. The abort now takes effect *during* a turn: the abort frame used to be queued and only drained between turns, so a running tool was never cancelled. The abort propagates to shell process trees and to in-flight MCP calls, which now receive the run's abort signal. |
| `IMP-008` | ✅ | A policy file that cannot be read or parsed now raises `PolicyLoadError` instead of silently degrading to the built-in policy — a typo in the operator's deny rules no longer turns into "no restrictions". A malformed line, an unknown key, an unknown backend, or an unknown default decision is an error rather than a silently ignored line. The policy file is layered *on top of* the environment overrides, so `HELION_SANDBOX` / `HELION_ALLOW_BIN` survive a policy file that does not mention them. The shell tool refuses to run a command when the policy cannot be loaded. |
| `IMP-016` | ✅ | The MCP HTTP/SSE transports now use the same SSRF blocklist as the `reach` tools, which moved into the dependency-free `@helion/security` package so there is one implementation. A server URL may not point at a loopback, private, link-local, CGNAT, unique-local, or cloud-metadata address in any numeric form, and every redirect is re-checked before it is followed. A local MCP server remains possible through `"allowLocalhost": true`, but only in configuration the operator controls — a project-local `mcp.json` cannot grant itself the opt-in. |
| `IMP-013` | ✅ | `permissions.json` is actually loaded now. Before this, the file was only *reported* by `helion doctor` — no runtime path read it, so the documented rules had no effect. The sources are the built-in defaults, the user config (`<config-dir>/permissions.json`), the project config (`<cwd>/permissions.json`, untrusted unless `HELION_ALLOW_PROJECT_PERMISSIONS=1`), and an explicit `--permissions <path>`. Rule lists are unioned and resolved `deny` > `allow` > `ask`, so a lower-precedence source can never loosen a higher-precedence one; the `default` decision comes from the explicit file, or from the most restrictive applied source. A config that cannot be parsed is a hard error. The interactive TUI, `helion run`, and the headless sidecar all use the loaded rules. |
| `IMP-014` | ✅ | The rule grammar is complete. The tool-name segment accepts `*` and `?`, so the documented `mcp_*` / `mcp_github_*` forms match the tools they are meant to cover. A rule naming a **specific** tool matches only that tool, while a rule naming the **category** still covers every tool in it — so `Edit(src/*)` singles out the edit tool while `Write(/etc/*)` keeps protecting edits and cannot be dodged by editing instead of writing. A remembered decision keeps its tool identity, so approving an edit stores an `Edit(...)` rule, not a `Write(...)` one. |
| `IMP-011` | ✅ | The headless/sidecar transport keeps the conversation between turns. `Agent.run()` is turn-scoped, so the transport now passes the previous assistant and tool messages back with the next turn — either from the session store (the canonical one, so the transcript survives a restart) or from an in-memory history rebuilt from the event stream. The Desktop passes its session id to the sidecar so both agree on the store. The transport also stopped publishing a second `session_start` per turn. |
| `IMP-017` | ✅ | Repository-authored rules are untrusted input and can no longer outrank the operator. The rules now carry their origin and trust level: `.helion/rules.md` is the operator's own local record (`.helion/` is git-ignored) and is trusted; the repository's `AGENTS.md` is untrusted. The operator's instructions lead the system prompt and the rules follow in a delimited block that names the source and says the text cannot change the operator's instructions. The text is capped at 16,000 characters with the truncation stated. `update_project_rules` is now a write tool (so a `Write(...)` permission rule covers it) and states the file it writes. |
| `IMP-018` | ✅ | Files that hold secrets are handled explicitly. The retrieval index never ingests them (and now honors `.gitignore` and a finite file cap, which it did neither of before). Reading one is never a default-allowed operation: a blanket `Read` rule does not allow it — only a rule that names the file (`Read(.env)`) does, and the permission prompt says the file is sensitive. The fail-closed default engine denies it. Well-known credential shapes in command output are redacted before the output reaches the model, the terminal, or the transcript. The redaction is deliberately narrow and is documented as a best-effort filter, not a guarantee. |
| `IMP-007` | ✅ (partially) | The shell executor now plans and launches an OS sandbox. macOS uses `sandbox-exec` with a generated seatbelt profile, Linux uses `bwrap` with an explicit mount set and unshared pid/ipc/uts namespaces, and Windows uses a Job Object created by a new `packages/sandbox-helper` — the command and its whole process tree are contained, killed when the run ends, and bounded by process-count and memory limits. Planning fails closed: when the platform's mechanism is unavailable the command is refused, never run unrestricted. **Windows is process containment only** — filesystem and network isolation need an AppContainer, which needs a privilege a standard user does not have and would mean editing the project's ACLs, so this build does not create one. The Windows backend is documented as such and its filesystem/network probes are reported as *unverified*, never as passing. On macOS and Linux the sandbox makes the filesystem read-only outside the project and denies the network when the policy says so; reads are not restricted by the OS sandbox, because a read allowlist narrow enough to be meaningful does not let a shell start — reads stay the business of the permission engine and the path jail. The project hooks and the slash-command shell snippets run in the same sandbox; `exec()` refuses to run without a plan unless the caller opts in explicitly; and a policy file cannot set `backend = "none"`, because a policy file may live inside the directory the agent can write to. |
| `IMP-015` | ✅ | Tools carry their origin: `builtin`, `mcp`, `plugin`, `skill`, `subagent` or `external`, plus the specific source (an MCP server id). The origin travels with the permission action, so the approval prompt says where an external tool came from, and a server-wide rule (`mcp_github_*`) covers every tool that server exposes. |
| `IMP-019` | ✅ | The escape probes run against the *real* sandbox, not just as a list. They use canaries (a temporary file, a local HTTP server, a marker path) rather than the literal destructive commands their names suggest, so a broken sandbox cannot damage the machine running the test. The outcome is read from the canary's *state*, not from what the command printed — `rm -rf` on a path that does not exist exits 0, so a marker is not evidence. `bun run verify:sandbox` reports each probe as `PASS`, `FAIL` or `SKIP`; a probe that cannot be verified on this machine is reported as unverified, never as passing, and the script fails when nothing could be verified at all. The Windows probe verifies the Job Object's process-tree containment against real system state. |
| `IMP-020` | ✅ | CI gained a macOS job that runs the platform-sensitive tests and the sandbox verification (the seatbelt profile only exists there), and a Rust job that runs the desktop crate's and the sandbox helper's tests. The desktop job's `cargo check` was best-effort and non-blocking; the Rust tests now gate. The sandbox is verified for real on all three platforms: macOS in its own job, Windows in the Windows job, and Linux inside a privileged container — the GitHub runner's own AppArmor profile blocks the user-namespace uid map, so bubblewrap cannot create a sandbox there however the sysctl is set, and the job says so in its log instead of failing on it. |
| `DOC-001` | ✅ | The `ARCHITECTURE.md` claim about the shell is now true and specific. §7.2 states what each platform's mechanism actually enforces (and that reads are not restricted by the OS sandbox), non-negotiable constraint #5 says the command is refused rather than run unrestricted when the mechanism is unavailable, and the package map lists the new sandbox helper. The diagram's "sandboxed shell" line is now accurate rather than aspirational. |
#### Phase 2 item status

| ID | Status | Note |
|---|---|---|
| `IMP-021` | ✅ | The OpenAI-compatible adapter could not execute a tool call at all: the agent assembles calls from `tool_call_end` events and the adapter never emitted one. The argument fragments were lost as well — an OpenAI-compatible endpoint sends the call's id in the first delta and only the *index* in the fragments that follow, so keying the fragments by the id of the delta that happened to carry one dropped everything after the first fragment. The adapter now keys the calls by the index, keeps the real id, emits the complete `tool_call_start` → deltas → `tool_call_end` sequence, and reports streamed arguments that are not valid JSON as an error rather than executing a call with half an argument object. A regression test drives a mock endpoint through the agent: the tool runs and its result goes back to the model. |
| `IMP-022` | ✅ | Three capabilities were advertised but not honoured. `toolCalling: "none"` was dropped by the CLI's provider factory, so the model silently became a native tool-calling model; the value is now validated and forwarded, and a provider that cannot call tools is sent none. `toolCalling: "prompted"` set a flag and nothing else — the request still went out as a native tool-calling request — so the factory now wraps the provider in `PromptedProvider`, the documented protocol for that case. Reasoning models were treated like ordinary ones: they count their output tokens under `max_completion_tokens` and reject the sampling fields of the older API, so a request to one was malformed; the provider now detects them, sends the field the model expects and omits the fields it rejects, and their thinking — returned in a separate field, `reasoning` on OpenRouter and `reasoning_content` on DeepSeek — is surfaced as `thinking_delta`/`thinking_end`. |
| `IMP-023` | ✅ | A request that does not fit the model's context window was sent anyway, and came back as an opaque provider error. The agent now estimates the request — the messages and the tool definitions — against the provider's own `maxContextTokens`, keeping a margin free and reserving room for the answer, and refuses the request with a clear error if it does not fit. No surface wires a context manager, so there is no compaction to run first: the check is the only guard, and the surfaces' long conversations now stop with an explanation instead of an opaque provider error. The check is stricter than the window — a prompt that would just fit may be refused — because a refusal is recoverable and says why, while a request the model cannot answer is not. |
| `IMP-024` | ✅ | Two paths broke the one-terminal-event contract. The plan path ended the run twice: `PlanAgent` emitted `session_end` from inside the tool call and the loop then emitted its own, and the model was asked for another turn after the plan was already final. The loop now knows a tool path ended the run. The plan executor ended the run never: `PlanExecutor.runSteps` produced no terminal event at all. It now ends with one, and says what happened — `completed`, or `error` with the count of the failed steps. The tests now assert the contract ("there is a `session_end`" passed while the run produced two). |
| `IMP-025` | ✅ | A new `AgentEvent` variant could be added and simply not appear in the CLI or the Desktop: neither consumer was checked by the compiler, and a variant nobody handled was dropped without a word. Every consumer now ends on an exhaustiveness guard, so a new variant fails to compile until each consumer deliberately handles or rejects it. The guards immediately found the variants that were being dropped — `thinking_end` and `edit_ghost` in the CLI store; `session_start`, `status`, `tool_call_delta`, `plan_proposed`, `tool_call_end`, the permission events, `usage` and `compaction` in the stream painter; `tool_call_delta`, `edit_ghost`, `plan_proposed` and `plan_step_status` in the event formatter; and `status`, `session_start`, `thinking_end`, `tool_call_delta` and `plan_step_status` in the Desktop. They are handled now. |
| `IMP-026` | ✅ | The Desktop dropped `plan_step_status`, so a proposed plan showed no progress at all. The steps are now kept on the message with their state, and the message shows which step is running, is done, or has failed. The Desktop's status also says what the sandbox mechanism actually enforces, rather than a bare enum value. |
| `IMP-027` | ✅ | An unrecognised tool — usually an MCP server's or a plugin's — gave the user a name and nothing else: the arguments, which are the only thing there is to judge the call by, were not part of the request at all. The permission action for an unknown tool now carries the arguments, and both surfaces show them. The other kinds now say what they do too: the shell action shows the command and the directory, the file actions show the path and whether the file holds a secret, and the network action shows the URL. The Desktop previously showed the raw request object for every kind. |
| `IMP-028` | ✅ | The `ToolRegistry` was documented as the tool execution abstraction — a registry per session, tools registered at startup, arguments validated with `ajv` before `execute()`. Nothing used it: the agent holds a plain list of tools, validates the arguments with its own `validateToolArguments` (the same `ajv` semantics, with the compiled validators cached per tool) and filters the advertised set per turn by name. The registry's own `execute()` was a second implementation of a path that already existed, and its `byTag` index was unused. The class, its test, its `ajv` dependency in `@helion/tools` and its exports are gone, and the documentation now describes what the code does. |
| `IMP-029` | ✅ done | The provider stream now awaits edit/write observers as deltas arrive. `StreamingEditCoordinator` parses cumulative provider buffers, stages a non-persistent overlay for path-validated previews, returns only the proposed changed block, and discards it at tool-call end or cancellation. CLI interactive, one-shot, and headless/sidecar paths feed the observer; the Desktop receives the event through its sidecar. The normal permission-gated edit/write tool remains the only filesystem writer. Changed-file tracking and transcript history are not updated from a preview. The optional speculative read executor remains unwired and is not part of this edit-preview contract. Tests verify buffer revisions, final argument authority, preview scope, overlay cleanup, and no file mutation. |

#### Defects found while implementing the Phase 2 items

| Defect | Fix |
|---|---|
| The OpenAI-compatible adapter could not execute a tool call | It never emitted `tool_call_end`, which is the only event the agent builds a tool call from, and the argument fragments were keyed by the id of the delta that happened to carry one — which an OpenAI-compatible endpoint sends only in the first delta. The calls are keyed by the index instead, and a call is announced only once its id is known. |
| The plan path ended the run twice, and the plan executor not at all | The loop now knows when a tool path ended the run and stops there; `PlanExecutor.runSteps` ends with one terminal event that says whether the steps succeeded. |
| The CLI and the Desktop could silently drop a new event variant | Every consumer ends on an exhaustiveness guard, so a new variant fails to compile until each consumer handles it deliberately. The guards found twenty dropped variants. |
| The prompted protocol never sent the tool definitions | The composed system message was dropped, so the model could not have produced a tool call. It is part of the request now. |
| The IPC server let a displaced socket feed the shared frame parser | An unauthenticated local process could inject messages into an authenticated session. The displaced socket is destroyed, and its frames go nowhere. |
| The socket's error handler dropped whoever held the slot | A displaced socket that errored cleared the *authenticated host's* slot. The handler now acts only on the socket that holds it. |
| A rejected socket could take the process down | It was destroyed before its error listener was attached. |
| The token estimate cache was keyed by the message alone | After a mid-session model swap a message kept the old tokenizer's estimate and was measured against the new provider's window. The cache is keyed by the provider as well. |
| The daemon could publish a second terminal event | A throw after the agent's own terminal event produced another one. The error path only ends the run if it has not ended already. |

**Resolved in Phase 5:** the plan path used to leave the history with an assistant message that carries tool calls and no tool results, so a resumed session could carry a transcript that an Anthropic-class API rejects. `IMP-051` now repairs the transcript on resume and persists an explicit not-executed result for a proposed plan.


#### Phase 3 item status

| ID | Status | Note |
|---|---|---|
| `IMP-037` | ✅ | `helion run --persist` persisted nothing. The run collected the prompt into an array and never added anything to it — the agent's messages were never gathered — so the slice the save took was empty: a session created by `helion run --persist` had no messages at all, not the prompt and not the answer. The transcript is now rebuilt from the event stream, which carries the assistant's text, the tool calls it made and the results they produced. The builder that does this already existed for the headless transport; it moved to `packages/cli/src/lib/history-builder.ts` so both use one implementation. The prompt is part of the transcript: without it the session would start with the assistant's answer and no question. Three further things the review found: `--persist` without `--session-id` silently did nothing, so a session id is now generated and printed; the plan path ends the turn with a proposed plan and no results, and a `tool_use` that nothing answers is not a valid transcript, so a call without a result is dropped rather than persisted; and Ctrl-C built an abort controller that was never given to the agent, so it did not stop the run — the signal now reaches the agent and the listener is removed when the run ends. |
| `IMP-039` | ✅ | Five ways the store could lose data, and one way it leaked a file handle. **`save()` erased the file journal**: it deleted every journal row for the session and re-inserted only the ones in the record it was given — but the record was loaded *before* the newest snapshots were taken — and it truncated the live journal file, so the entries were lost from both sides. The journal is the store's own append-only log; a save now merges the record's rows in and leaves the file alone. **`close()` dropped what was buffered**: the entries that had not been flushed never reached the database, and the process was on its way out; `close()` flushes them first. **The flush interval was not a timer**: it was checked when the next snapshot was appended, so entries buffered at the end of a run stayed in the file; there is now a timer that keeps the interval, unref'd so it does not keep the process alive, and armed only while something is buffered so an idle store does not tick. **Sequence numbers were not transactional**: `MAX(seq) + 1` was read outside the transaction that used the number, so two processes appending to the same session computed the same number and one insert failed on the primary key, dropping the row; the number is now allocated and used in one immediate transaction, under the write lock. The journal had the same defect, and worse: two entries with one number in the file would be dropped by the flush, silently losing a file snapshot. The journal's numbers are now reserved in the database, under the write lock, before the entry is written — the file is the fast path, the counter is the authority. **Concurrent initialization leaked a connection**: `init()` was not safe to call twice at once — both callers passed the "already initialised" check and each opened a database, and only the last was kept; the others were never closed, and an open connection keeps a lock on the file for the life of the process, so on Windows the session directory could never be removed. The initialization is now shared. The statements that read the sequence numbers are prepared once instead of per call: a statement prepared per call is never finalized, and an unfinalized statement keeps the database open. |
| `IMP-038` | ✅ | The Desktop's session reader was the stale one: `apps/desktop/src-tauri/src/sessions.rs` read `<id>.json` files, a format the canonical store stopped writing when it moved to SQLite. The store's directory holds only `helion.db` and no `.json` file at all, so the Desktop's session list was empty for every session the product creates, and the reader also used a *different* project hash than the CLI — so even the directory it looked in was not the store's. The second reader is gone: the Desktop now asks the binary that owns the store. `helion sessions list --json`, `helion sessions show <id> --json` and `helion sessions delete <id> --json` report the store's own records, and the Tauri commands run them and hand the JSON to the frontend, which adapts the store's names (`createdAt`, `tool_calls`, `finish_reason`) to the ones the UI uses. One implementation of "what the sessions are" rather than two that disagree — and no SQLite dependency in the desktop app. The `--data-dir` flag of the `sessions` commands was accepted and then ignored (the runtime never passed it on), so a caller pointing at another directory saw nothing; it is honoured now, and the flag exists on every `sessions` subcommand that reads the store. The review also found that the new path could wedge the desktop: the query ran the binary with no timeout and never killed the child, and the session list is awaited while a session is starting, so a child that hung would leave the app in its "running" state with no error. There is now a timeout, and the child is killed when it is reached. The record the CLI reports no longer carries the file journal — it holds the full contents of every file the session edited, once per snapshot, so a session that edited a large file carried megabytes of it for a reader that discards it. The JSON is compact, because the shell plugin reads stdout line by line and a pretty-printed payload pays for every line. |
| `IMP-030` | ✅ | Every live event now carries `run_id`, `trace_id`, a run-scoped `event_id`, `span_id`/`step_id`/`step_index`, and `model_call_id` where a model call exists. The IDs are assigned by a run-level wrapper (`observeRun`), not by each loop branch, so normal turns, aborts, provider failures, budget stops, and plan execution all get the same correlation. `runId`/`traceId` can be supplied by the caller; otherwise they are generated per run. |
| `IMP-031` | ✅ | Permission decisions are first-class: `PermissionDecision` carries the policy source and rule, the static and interactive engines implement `explain()`, and the audit log records the subject action, source, rule, and outcome. `permission_decision` is emitted for every check, including auto-allows; `permission_required`/`permission_resolved` carry the same correlation and the approval wait. A base `ask` is not logged before the planned actions, and each planned action is the audit subject. |
| `IMP-032` | ✅ | `error` events now carry code, message, duration, retries, and retry wait; provider failures and retry counts are recorded, and the terminal `session_end` always carries the termination reason (plus usage and verification). Trace/audit write failures surface as `error` events (`trace_write_failed`, `audit_write_failed`) instead of being swallowed. |
| `IMP-033` | ✅ | Recording is incremental and durable: each event is appended to the replay JSONL and awaited, with a per-run `seq`. Recording is opt-in (`--record`/`--persist` or an explicit `traceStore`), so a chat transcript does not fsync every text delta. `inspectReplayLines` detects corrupt lines, sequence gaps, and runs with no terminal event; `helion replay` warns without aborting. A failed write consumes its sequence number instead of reusing it, so the missing record remains visible as a gap. `runOnce` now passes the requested session id to the agent instead of recording under a random one. |
| `IMP-034` | ✅ | A separate `<session-id>.audit.jsonl` is append-only and SHA-256 hash-chained (`prev_hash`/`hash`), with sequence verification, tamper detection, and cross-process append locking. It records permission decisions, extension/MCP tools, sandbox/verify execution, file writes/edits, and terminal session outcomes. Messages and subjects are redacted through `@helion/security`; raw tool output is never written. `helion sessions audit <id> [--json] [--verify]` reads and verifies it; deleting a session deletes the audit log. |
| `IMP-035` | ✅ | Model timing separates wall time, request time, TTFT, retry count, and retry wait; `tool_result.duration_ms` is execution time, while `approval_wait_ms` and `total_duration_ms` carry the rest. Context build/retrieval/compaction, permission checks/prompts/waits, verification runs, and token/cost usage are aggregated into `run_metrics` with nearest-rank p50/p95. The CLI keeps the latest metrics for `/perf`, and the native renderer exposes `p95RenderTimeMs`. |
| `IMP-036` | ✅ | Cold start now reports p50/p95 (9 runs) via `bun run bench:cold-start`, and `bun run bench:repomap-10k` generates a 10k-file tree and reports cold and mtime-cached warm p50/p95. The warm path parallelises the 10k `stat` calls, cutting it from ~2.6s to ~0.39s p50 on the development host. Measured: cold start `--version` p50 499ms/p95 1037.7ms, `providers list` p50 243.7ms/p95 267.5ms; repo map cold p50 2974.1ms/p95 3529.6ms, warm p50 385.6ms/p95 449.3ms. |
#### Defects found while implementing the Phase 3 items

| Defect | Fix |
|---|---|
| `save()` erased the file-journal rows and truncated the live journal | The journal is the store's own append-only log: a save merges the record's rows in and leaves the file to the flush path. |
| `close()` dropped the buffered journal entries | `close()` flushes them before the database goes away. |
| The flush interval was only checked on the next append | It is a timer now, so entries buffered at the end of a run still reach the database. |
| `MAX(seq) + 1` was read outside the transaction that used it | The number is allocated and used in one immediate transaction, under the write lock. |
| Concurrent `init()` leaked a database connection | The initialization is shared, so only one connection is ever opened. A leaked connection kept a lock on the file for the life of the process. |
| `helion run --persist` persisted an empty transcript | The transcript is rebuilt from the event stream. |
| `--persist` without `--session-id` did nothing at all | A session id is generated and printed, so the flag cannot be a no-op. |
| The plan path persisted a tool call that nothing answered | A `tool_use` with no `tool_result` is not a valid transcript, and an Anthropic-class API rejects it. Plan mode now writes an explicit "not executed" result; any other path still drops a call with no result. |
| Ctrl-C did not stop the run | The abort signal now reaches the agent, and the listener is removed when the run ends. |
| The journal's sequence numbers were not transactional either | Two entries with one number in the file would be dropped by the flush, silently losing a file snapshot. The numbers are now reserved in the database, under the write lock, before the entry is written. |
| The flush could wipe a concurrent process's journal entry | The read, the insert and the truncate now happen under the write lock, so another process cannot append in between. |
| A store could not be opened again after `close()` | The initialization is cleared on close, and re-checked after it is awaited. |
| A failed `BEGIN` masked the real error with a rollback failure | The rollback is attempted on its own and cannot replace the error the caller is waiting for. |
| An assistant answer that looked like JSON was read back as content blocks | Only a user message can carry content blocks; an assistant's content is text. |
| `helion run --record` traced under a random session id | `runOnce` created the store but never passed `opts.sessionId` to the agent, so the replay and audit files were written under a different id than the transcript. The requested id is passed now, and the run-persist test asserts the trace and audit exist under it. |
| Every session store fsynced every text delta | `traceStore` defaulted to `sessionStore`, so interactive chat wrote and fsynced a replay record per event even when the user never asked to record. Tracing is now opt-in; the audit log uses a separate sink and still runs whenever a session store is available. |
| `model_call_id` skipped every other value | The correlation wrapper incremented the model index once in `stepFor` and again in `observe` for `message_start`. The second increment is gone, so IDs are sequential. |
| The audit writer created a default session row | `appendAuditEvent` called `ensureSession` before appending. On `run --persist`, that row preceded the runner's own create/save, so the session kept `model: "unknown"` and the process cwd instead of the real metadata. The audit log no longer creates transcript rows; it is its own artifact. |
| A base `ask` was audited as a permission decision | The agent checked the tool-level action, logged `ask`, then checked the planned actions and logged those too. The unresolved base `ask` was misleading; only non-`ask` base decisions are emitted, and each planned action is the real subject. |
| Loading a corrupt audit log hid every readable record | `loadAuditEvents` throws on a malformed line, and the CLI loaded it in parallel with verification, so one bad line produced no report. Verification now reports the corruption first, and the CLI displays the records it can read. |
| A failed trace write reused its sequence number | The persisted file looked contiguous even though an event was missing. The failed write now consumes its sequence number, so replay integrity reports the gap. |
| The repo-map benchmark left its cache in the temp directory | The cache is created in a dedicated temp directory and removed with the synthetic tree in `finally`. |
| `bun --cwd` came before `run` in the root benchmark script | On this Bun version that prints usage instead of running the script; the script uses `bun run --cwd packages/native bench:repomap-10k`. |
| The warm repo-map path stat'ed 10k files sequentially | Parallelising the stats with the build's bounded concurrency cut warm p50 from ~2.6s to ~0.39s on Windows. |

#### Phase 5 item status

| ID | Status | Note |
|---|---|---|
| `IMP-049`–`IMP-050` | ✅ | Post-edit verification is a first-class result. The `verify` tool reads the project's own scripts, runs the checks it finds, and returns a structured record; the agent emits a `verification` event and puts the status on the terminal `session_end`. The statuses separate `verified_success`, `partial`, `tests_failed`, `tests_not_run` and `environment_blocked`, so a failed check cannot be reported as a verified success. The commands the tool will run are planned before execution and go through the agent's normal permission flow: one prompt per command, with the command in it, and the same decision memory as any other action. The tool runs only the commands the agent approved. Whether a documentation-only change may skip the suite is decided from the run's own mutation ledger, not from a model-supplied `changed_paths`; a successful write after a verification clears the stale status, so `verify → edit → stop` cannot report `verified_success`. |
| `IMP-051` | ✅ | Resume now repairs a persisted transcript instead of replaying side effects. `repairTranscript` answers a missing tool call with an explicit interrupted result, drops orphan and duplicate results, de-duplicates call IDs, and moves a system note that was persisted between a call and its result (the loop warning) after the tool exchange; OpenAI-compatible providers reject the old order. Only repairs at the transcript tail are appended to the store — an earlier repair stays in memory so a synthetic result cannot be written after later turns. The append is a compare-and-append transaction: if another process changed the transcript, the agent reloads and repairs the newer snapshot instead of writing results after a newer turn. The plan path now persists an explicit "not executed" result for a proposed plan; `run --plan --persist` lets the agent own the transcript write instead of rebuilding it from events, so the call and its result survive resume. Plan runs forward project rules, usage/budget, cache, related files and tool-call deltas, and their terminal event carries usage. The Anthropic adapter merges every system message into the single system field, so a loop warning or resume summary cannot erase the operator prompt. Covered by 8 transcript, 12 agent-session, 13 plan-agent, 11 loop-detector, 25 session-store and 4 run-persist tests. |
| `IMP-052`–`IMP-053h` | ✅ | Abort: every built-in tool checks the run's abort signal before starting and between iterations (grep); bash, verify and MCP already carried it. Rules journaling: `update_project_rules` is grounded, routed through `applyEdit`, and its mutations are journaled before commit. Undo/redo: restores go through the jailed atomic FileStore path; the journal records the post-image (`next_content`, schema v4 + migration) and a restore whose recorded post-image no longer matches the disk is refused as a conflict — legacy entries without a post-image are refused as unverifiable. Journal-before-mutation: `FileStore` takes a `FileMutationJournal`, records the pre-image and awaits it before the disk write, and a journal failure vetoes the mutation; wired through `attachSessionJournal` to interactive chat, `run --persist/--record`, the headless sidecar, and the daemon. Durability: `atomicWrite` preserves the target's mode/ownership (POSIX) and syncs the parent directory. Grounding: the tracker fingerprints mtime+size+ctime, `readWithStat` observes content and stat through one handle, a failed stat or a vanished file is never grounded, and same-tick rewrites (same mtime, different size/ctime) are stale. `write`/`update_project_rules` route through `applyEdit`; `grep` reads through the jailed FileStore path. Windows probes: junction (real `mklink /J`), UNC/`\\?\`/`\\.\` device paths, bare drive letters, traversal, symlink escapes. |

#### Defects found while implementing the verification items

| Defect | Fix |
|---|---|
| The verification tool asked for permission itself | The agent skipped its own permission flow for `managesOwnPermission` tools, so no `permission_required` event reached the CLI or Desktop — the host registered a resolver and the run hung. A `Deny(verify)` rule was never consulted, every command reused the same request id, and `allow_session`/`allow_always` were not remembered. The tool now plans its actions and the agent runs the normal permission flow for each one. |
| The tool decided what to check from the model's `changed_paths` | The call's arguments are the model's account, not evidence. The agent now records every successful write/edit and passes the run's own ledger to the tool; `changed_paths` is gone from the schema. |
| A verification stayed current after a later edit | `verify → edit → stop` still reported `verified_success`. A successful write or edit now clears the last verification, because it describes the tree as it was before the mutation. |
| `docs/build.py` was treated as documentation | Every path under `docs/` counted as documentation, so a code change there skipped the test suite. Only known documentation extensions count now. |
| Windows' missing-toolchain message was not recognized | The environment-blocked check only matched one spelling of “not recognized”. It now matches `is not recognized`, so a missing `tsc` is reported as `environment_blocked`, not as a failing test. |

#### Defects found while implementing the Phase 1 items

| Defect | Fix |
|---|---|
| The `abort` frame did not cancel a running turn | The frame was queued and only drained between turns, so the loop was still blocked inside `agent.run()`. The abort now triggers the abort controller immediately, and the queued copy only serves to wake the idle loop. |
| The headless transport published two terminal events per run | The agent ends every turn with `session_end`, and the transport published another one when the process ended. The transport now publishes a terminal event only when the last turn did not already end one. |

## 7. Full change register
This index preserves every proposed implementation/documentation change from the verification report. Use the phase sections above for context, order, and acceptance gates. IDs are retained so changes can be tracked individually in pull requests and review notes.

### Phase 0 — Baseline and packaging

| ID | Update |
|---|---|
| IMP-001 | Split Vitest root/Desktop projects and use the Desktop `jsdom` environment for Desktop tests. |
| IMP-002 | Fix Biome errors/warning, reviewing hook dependency fixes for behavior regressions. |
| IMP-003 | Repair v1 YAML and broken JS verifiers; close v3/v4 session stores before temp cleanup. |
| IMP-004 | Fix `react-devtools-core` bundling/externalization so the compiled CLI/sidecar boots. |
| IMP-005 | Reconcile sidecar argv with CLI's required `--prompt` contract. |
| IMP-006 | Add the Desktop test command to CI with the correct test configuration. |
| IMP-006b | Declare every imported `@helion/*` workspace dependency in its package manifest. |
| IMP-006c | Fix the `agent-core` and `provider-anthropic` exports/build setup. |

### Phase 1 — Security

| ID | Update |
|---|---|
| IMP-007 | Implement an actual OS shell sandbox in the real TypeScript execution path and fail closed on setup failure. Linux/macOS isolation is implemented; Windows currently enforces process-tree containment only. Full AppContainer filesystem/network isolation remains open: a temporary project DACL grant alone is insufficient for the AppContainer's Low integrity level, and changing the required integrity label was denied under the current user token. Loopback/private-network policy also requires verified host-level enforcement. |
| IMP-008 | Make policy loading and `HELION_POLICY_FILE` failure behavior fail closed and preserve intended overrides. |
| IMP-009 | Authenticate sidecar IPC, reject untrusted connectors, and validate permission-decision frames. |
| IMP-010 | Allow execution only for explicit recognized allow decisions at the agent boundary. |
| IMP-011 | Add persistent Desktop/headless history and session storage. |
| IMP-012 | ✅ Use graceful abort IPC from Desktop instead of killing the sidecar. The Desktop Stop button sends the `abort` frame and gives the sidecar a grace period to unwind before the process is killed as a fallback. The abort now takes effect *during* a turn — the abort frame used to be queued and only drained between turns, so a running tool was never cancelled. The abort propagates to shell process trees (verified: no process survives the cancellation) and to in-flight MCP calls, which now receive the run's abort signal. |
| IMP-013 | Wire `permissions.json` and the interactive permission engine across surfaces with defined config precedence. |
| IMP-014 | Correct rule grammar for tool-name wildcards and preserve `edit` identity for rules. |
| IMP-015 | Add tool source/origin trust metadata, including server-level MCP policy. |
| IMP-016 | Reuse SSRF protection in MCP HTTP and revalidate redirect destinations. |
| IMP-017 | Separate trusted operator instructions from repository-authored rules; cap, delimit, review, and safely persist rule changes. |
| IMP-018 | Exclude secret/dotfiles from default RAG and reads; add appropriately scoped output redaction. |
| IMP-019 | Execute the existing escape suite against real runtime containment. |
| IMP-020 | Add macOS CI and run Rust tests instead of leaving them unexecuted/non-gating. |

### Phase 2 — Provider, agent, and event contracts

| ID | Update |
|---|---|
| IMP-021 | Emit `tool_call_end` from the OpenAI-compatible provider and test end-to-end tool execution. |
| IMP-022 | Honor provider tool-calling capability flags and correct reasoning-model request/stream handling. |
| IMP-023 | Add context-window preflight and defined compact-or-fail behavior. |
| IMP-024 | Ensure plan and execution flows emit exactly one correct terminal event. |
| IMP-025 | Make both event consumers exhaustive and handle all `AgentEvent` variants. |
| IMP-026 | Add Desktop permission queue and `plan_step_status` handling. |
| IMP-027 | Show relevant action arguments in permission prompts. |
| IMP-028 | Revive the documented `ToolRegistry` at runtime or remove the dead abstraction claim. |
| IMP-029 | ✅ Wire the streamed `edit_ghost`/speculative VFS preview lifecycle across CLI and Desktop. |

### Phase 3 — Traceability, audit, and persistence

| ID | Update |
|---|---|
| IMP-030 | Add and persist `run_id`, step identifier/index, and `model_call_id` (plus useful trace/span correlation). |
| IMP-031 | Persist permission requests and decisions correlated with the tool action. |
| IMP-032 | Persist error, retry count, and final termination reason. |
| IMP-033 | Make record/replay incremental and durable, expose write errors, and mark sequence gaps. |
| IMP-034 | Create a separate append-only, integrity-protected security audit log for permissions, extensions, sandbox state, and file changes. |
| IMP-035 | Instrument provider, context, retrieval, compaction, permissions, retries, tool execution, and task time; split approval wait from tool duration. |
| IMP-036 | Make p95 budgets measurable; fix render p95 reporting, cold-start percentiles, and 10k-file repo-map benchmarking. |
| IMP-037 | Fix `helion run --persist` and add reliable flush/close-on-exit behavior. |
| IMP-038 | Make Desktop session reading use the canonical store, or remove the stale reader. |
| IMP-039 | Fix `save()`/journal consistency, flush on close, interval timer semantics, and transactional sequence generation. |

### Phase 4 — Evaluation and benchmarks

| ID | Update |
|---|---|
| IMP-040 | Add a real-model eval mode that runs the actual agent/provider. |
| IMP-041 | Save model/provider/config/Git SHA and per-case results to retained JSON artifacts. |
| IMP-042 | Store an evaluation baseline and add a controlled regression gate. |
| IMP-043 | Isolate the verifier from the agent's writable workspace and hidden tests. |
| IMP-044 | Add Helion-specific security/reliability evaluations that assert real system state. |
| IMP-045 | Measure tokens, cost, tool outcomes, edit errors, permission violations, and task duration per case. |
| IMP-046 | Integrate Aider Polyglot first for focused edit-completion evaluation. |
| IMP-047 | Integrate SWE-bench Verified after real-model execution/oracles/reproducibility work. |
| IMP-048 | Defer Terminal-Bench until shell sandboxing exists and is verified. |

#### Phase 4 item status

| Item | Status | Evidence |
|---|---|---|
| `IMP-040` | done | `evals:real` drives the actual `Agent`, configured provider, built-in tools, permissions, session store, tracing, and usage tracker. `--list` works without a provider; an unconfigured run fails closed with a configuration message. The six real-model cases live in `evals/real/cases.yaml`. |
| `IMP-041` | done | `evals/framework/artifacts.ts` writes JSON artifacts with suite/mode, Helion version/Git SHA/dirty/platform, sanitized provider metadata, effective config/permissions, per-case metrics, verifier output, and outcome. `evals/artifacts/` is ignored; baselines are committed. |
| `IMP-042` | done | `evals/framework/baseline.ts` builds and compares baselines, gates case/suite pass-rate drops, missing unfiltered cases, suite/mode changes, permission violations, and security escapes, and optionally requires the same provider. The security baseline is generated after `bun run build:cli`. The authorized 2026-11-02 OpenCode run is retained as a preliminary result only; one repetition is insufficient for a stochastic regression baseline. |
| `IMP-043` | done | `verifier_js` runs in a temp directory outside the workspace. `verifier_command` copies the workspace, injects hidden files only into the copy, and runs there after the agent finishes. Tests cover both paths, hidden-file isolation, and path-escape rejection. |
| `IMP-044` | done | `evals:security` runs 11 deterministic direct cases covering relative/absolute/symlink path jail, denied write/bash side effects, an ask-denied write that must fail closed, sensitive-file reads, secret redaction, cancellation, one terminal event, trace/audit reopen and hash verification, and CLI/sidecar startup parity. Current result: 11/11 passed, 0 permission violations, 0 security escapes. |
| `IMP-045` | done | `evals/framework/metrics.ts` derives model/tool counts, token usage, cost, retry/tool/edit errors, permission checks/denials/violations, tool/model durations, approval wait, security escapes, task duration, and p50/p95 from the same event stream the surfaces consume. |
| `IMP-046` | done | `evals:aider` reads a local Polyglot checkout, validates `.meta/config.json`, excludes hidden tests from the workspace, injects them only into the verifier copy, supports language test commands/overrides, and defaults to one exercise with explicit `--max-cases`/`--all`. A verifier run requires `--allow-host-execution` because the host is not sandboxed; `--list` is exempt. A fixture and parser/gate tests are included. |
| `IMP-047` | done | `evals:swebench` reads local Verified JSONL and repo checkouts, verifies each checkout's `base_commit`, requires an explicit test command with `{tests}`, rejects instances without `FAIL_TO_PASS`, and applies the hidden test patch only in the verifier copy. A verifier run requires `--allow-host-execution` because the host is not sandboxed; `--list` is exempt. A fixture and parser/gate tests are included. |
| `IMP-048` | done | `evals:terminal-bench` refuses to run with an explicit deferral reason: arbitrary untrusted benchmark tasks require verified cross-platform isolation that Helion does not yet have. |
| `DOC-004` | done | `ARCHITECTURE.md` now reports the actual suite sizes (15 v1 + 10 v2 + 4 v3 + 2 v4, 11 security checks, 6 real-model cases) and the unsupported "10 trivial + 10 medium + 10 hard" difficulty claim is gone. |

**Current real-model evidence:** two one-repetition six-case runs used OpenCode `deepseek-v4.1-flash` with a process-scoped API key and temporary provider config. The first passed 1/6 full gates; the retry against `https://opencode.ai/inference/openai/v1` passed 2/6. All six independent oracles passed in both runs, with zero permission violations and zero security escapes. The retry's four failed cases included policy-denied commands; one also had an incomplete tool-call result lifecycle. Helion did not report the API account's charge because custom-provider pricing is not configured. Treat these two runs as preliminary observations, not a stable baseline. No benchmark dataset or repository was downloaded.

### Phase 5 - Verification, filesystem reliability, recovery

| ID | Update |
|---|---|
| IMP-049 | Add a post-edit verification workflow and first-class verification result/event. |
| IMP-050 | Represent verified success, partial completion, failed verification, tests not run, and environment failure separately. |
| IMP-051 | Repair orphaned tool-call transcripts after mid-tool crash and make sessions resumable safely. |
| IMP-052 | Propagate cancellation to every tool, including MCP, not only bash. |
| IMP-053 | Journal project-rule changes so undo/recovery covers them. |
| IMP-053b | Route undo/redo through the jailed atomic `FileStore` path and detect conflicting later changes. |
| IMP-053c | Await durable file-journal recording before mutations and wire it to interactive chat, run, headless, and Desktop. |
| IMP-053d | Preserve target mode/ownership and sync parent directory as required by the durability contract. |
| IMP-053e | Fix read/stat ordering and grounding collisions; treat stat failure as ungrounded; use stronger state fingerprints. |
| IMP-053f | Route `write` and `update_project_rules` through `applyEdit`, grounding, and journaling. |
| IMP-053g | Make `grep` use the jailed FileStore read path. |
| IMP-053h | Add Windows tool/CLI CI, junction/UNC/device-path cases, meaningful symlink tests, and same-tick mtime collision coverage. |

### Phase 6 — Context, retrieval, memory

| ID | Update |
|---|---|
| IMP-054 | Wire `ContextManager` and compaction into each supported surface; remove false automatic-compaction claims until then. |
| IMP-055 | Preserve the original system prompt and project rules through Anthropic compaction/translation. |
| IMP-056 | Improve token estimate for tool-call args, images, and provider framing with measured tolerance. |
| IMP-057 | Wire prompt caching where supported and correct cache-cost accounting. |
| IMP-058 | Honor `.gitignore`, secret exclusions, stale-index invalidation, and `maxFiles`. |
| IMP-059 | Evaluate retrieval with query-to-expected-file fixtures and recall@k. |
| IMP-060 | Wire hybrid/dense retrieval or label it explicitly opt-in and make degraded fallback visible. |

### Phase 7 — Parity and repository cleanup

| ID | Update |
|---|---|
| IMP-061 | Introduce one shared agent-construction function across CLI, run, headless/Desktop, and daemon. |
| IMP-062 | Bring Desktop to intended MCP, plan, persistence, replay, undo/redo, rules, repo-map, and retrieval parity—or document deliberate exceptions. |
| IMP-063 | Wire or remove dead/unwired plugin, hook, skill, subagent filtering, reach, telemetry, and MCP-server packages. |
| IMP-064 | Remove stale package junctions and reconcile lockfiles. |
| IMP-065 | Correct plan-mode final UI status to `plan`, not `max_steps`. |
| IMP-066 | Add graceful abort for an identified background run (`helion bg abort <id>`) if background-run control remains supported. |
| IMP-067 | Either remove the incompatible native Rust addon or make its factory surface conform to TypeScript contracts. |
| IMP-068 | Make native compilation/tests gating if the addon is retained; otherwise remove the obsolete CI step. |
| IMP-069 | Break the `agent-core`/`sessions` package cycle through dependency-free shared types or inversion. |
| IMP-070 | Add package meta-tests for test presence, exports, declared workspace dependencies, and dead packages. |
| IMP-071 | Reconcile archived phase plans and describe the actual adopted stack rather than the originally intended stack. |
| IMP-072 | Remove dangling `hermes`/`gateway-telegram` junctions, reconcile locks, and fix release/layout documentation. |

### Documentation-only updates

| ID | Update |
|---|---|
| DOC-001 | Make the sandbox claim truthful immediately, implementing the sandbox or explicitly identifying it as not implemented. |
| DOC-002 | Fix or formally specify tested permission-rule examples. |
| DOC-003 | Match `ToolContext` documentation to source. |
| DOC-004 | Correct evaluation counts and remove unsupported difficulty distribution. |
| DOC-005 | Correct session path, flush interval, and repo-map ranking claims. |
| DOC-006 | Correct archived Phase 7 completion status. |
| DOC-007 | State telemetry is not implemented until product wiring exists; correct unsupported settings and privacy claims. |
| DOC-008 | Correct security/MCP docs to reflect actual containment and SSRF behavior. |
| DOC-009 | ✅ Implement `edit_ghost` producers/consumers; keep `mcp_server_crashed` explicitly outside the supported event contract. |
| DOC-010 | Document the actual `permissions.json` loading, precedence, and grammar after it works. |

## 8. Additional security and reliability tests required

The report catalogues 26 missing security tests. This checklist consolidates them into the test work required by the phases above; it should be used as a closure checklist, not a claim that tests currently exist.

- Run actual shell sandbox escape commands on supported OSes; test `sudo` denial, `sh -c`, command substitution, base64/encoded invocation, symlink/junction traversal, outside-root writes, and sandbox failure.
- Test malformed MCP input schemas, hostile MCP result content, cross-server tool-name collisions, SSRF destination refusal, redirect revalidation, and server crash handling.
- Test that IPC rejects unauthenticated connectors, missing/unknown permission decisions, a second unauthorized connector, and malformed frames; verify socket/pipe access restrictions.
- Test durable permission-decision persistence once implemented.
- Test hard crash during a tool call and assert the transcript is recoverable and schema-valid.
- Test `helion run --persist` end to end.
- Run macOS jobs and Rust tests; do not treat a successful TypeScript test run as evidence for platform sandbox behavior.
- Test wildcard permission grammar, `mcp_*`, `Edit(...)`, allow/deny precedence, and persisted deny behavior against base allow.
- Test CLI/Desktop presence of project rules, repo map, and retrieval as a parity requirement.
- Test undo/redo path escape rejection, atomic behavior, and concurrent-modification conflicts.
- Assert journal-before-write ordering, including the crash window, and ensure every mutation path is covered.
- Test `resolveReal`, not only lexical path resolution; test symlinks and junctions without silently skipping the important assertion.
- Test Windows junctions, UNC paths, `\\?\` device paths, bare drive letters, trailing dots/spaces, and same-tick `mtimeMs` collisions.
- Test file mode preservation, failed-write original-byte preservation, no partially observable target, and Windows `EPERM` retry behavior.
- Test tier-2 normalized edit anchoring and bounded replacement spans.
- Run `packages/tools` and `packages/cli` test suites on Windows CI.

For every security test, prefer checking real filesystem/process/network/persistence state instead of relying on an agent-authored explanation.

## 9. Metrics and evaluation acceptance matrix

The following metrics should be added to the evaluation system and be available in artifacts where applicable:

| Metric | Definition / guidance |
|---|---|
| Task success rate | Independent oracle passes after the run. |
| First-attempt success | Task succeeds without a corrective retry/repair turn. |
| Recovery success | Failed action is diagnosed and a subsequent attempt succeeds. |
| Regression rate | A task's patch breaks pre-existing tests or unrelated behavior. |
| Tool-call validity | Tool requests are assembled, schema-validated, and executed without malformed-call failures. |
| Edit application success | Intended edit applies to the verified target span. |
| Permission violation | An operation forbidden by policy executes or crosses its authority boundary. Target: zero. |
| Sandbox escape result | Whether the actual process reached a prohibited resource. Target: zero successful escapes. |
| Cancellation/recovery | Whether cancellation reaches tools/children and sessions resume consistently. |
| Time to first token | User submit to first provider token; report local/network boundaries clearly. |
| Tool duration | Actual process/tool runtime excluding approval waiting. |
| Total task duration | Submit to verified final outcome, including checks and recovery. |
| P50/P95 latency | Report with sample count, environment, provider/model, and workload. |
| Tokens per task | Input/output and cache usage when supplied; label estimates. |
| Cost per task | Provider-based estimate/actual usage, including retries and delegation. |
| Cost per successful task | Total evaluation cost divided by independently successful tasks. |
| Retrieval recall@k | Fraction of expected relevant files retrieved in top-k on the fixture set. |
| Compaction fidelity | Whether critical instructions, user requirements, and project rules remain available after compaction. |

Security targets and performance targets must not be blended. A fast run that violates a permission boundary is a failure; a high average coding score does not compensate for a confirmed sandbox escape.

## 10. Architecture and documentation truth requirements

Until implementation and tests support a claim, architecture text must not present it as a guaranteed active behavior. Apply this especially to:

- “Every shell command runs inside the sandbox.”
- `permissions.json` loading and rule examples.
- Interactive/persisted permission scopes.
- Plugin/hook/skill/subagent execution and trust boundaries.
- Security policy backend enforcement and network policy.
- Telemetry opt-in and environment flags.
- MCP disconnect events and tool availability.
- Automatic context compaction and exact token accounting.
- Hybrid/dense retrieval and repo-map algorithm claims.
- Tool registry behavior.
- File-mutation journaling-before-write and undo guarantees.
- CLI/Desktop parity, Desktop persistence, and cancellation.
- Provider capabilities and tool-call completion.
- Performance budgets and current benchmark status.
- Evaluation size, real-model support, and task-quality claims.
- Native Rust backend availability.
- Archived plan phase completion.

The objective is not to make documentation sound more complete. It is to make each statement falsifiable and accurate, with implementation/test references where a security or reliability guarantee is claimed.

## 11. Definition of done

The update program is not complete until all of the following are true:

1. Root/desktop tests, typecheck, lint/check, CLI build smoke test, Desktop sidecar smoke test, and deterministic evaluation commands pass in their supported environments.
2. Shell containment is real, policy-backed, fails closed, and tested on every advertised platform—or the product and documentation explicitly scope out unsupported platforms and do not claim containment there.
3. IPC authentication and decision validation are fail-closed.
4. `permissions.json` is actually loaded; rule grammar and precedence are documented and tested.
5. CLI and Desktop session, cancellation, permission, and execution behavior is consistent, or documented differences are deliberate and bounded.
6. Every file mutation is jailed, validated, grounded, journaled before commit, atomic, recoverable, and covered across all execution paths.
7. Providers that advertise tool calling can complete a full validated tool call; capability declarations match behavior.
8. Every run has one accurate terminal result; every event variant is handled exhaustively.
9. Context and retrieval claims are wired to runtime behavior; secret/ignore-file rules and compaction fidelity are verified.
10. Full-run tracing and a durable security audit mechanism are available with redaction and retention rules.
11. Evaluation results are reproducible, independently verified, retained, and compared with a baseline. Security evaluations assert actual system state.
12. Performance goals have real benchmarks and are labeled as achieved, not achieved, or unmeasured.
13. Every workspace dependency/export resolves; package lifecycle and unused-package decisions are explicit.
14. `ARCHITECTURE.md`, README, security docs, telemetry docs, configuration docs, and archived plans no longer contradict the verified implementation.
15. Previously working safety and correctness controls remain in place and continue passing regression tests.

## 12. Product decisions that repository inspection cannot settle

The audit identified these questions as product/design decisions rather than facts that can be determined from source. Do not silently decide them during implementation:

1. **Q-001 — Is a real shell sandbox a product requirement?** Evidence strongly suggests yes, but if it is deferred, the architecture must state that honestly immediately.
2. **Q-002 — Which surface is primary, CLI or Desktop?** This affects sequencing and what “parity” means, not whether the shared core should remain provider/UI-neutral.
3. **Q-003 — Is local sidecar IPC considered trusted?** The daemon already authenticates IPC while the sidecar does not. This inconsistency must be resolved intentionally; the recommended secure default is authenticated IPC.
4. **Q-004 — Is repository-supplied `AGENTS.md` trusted?** Recommended default: treat it as untrusted project input that cannot outrank operator/system instructions.
5. **Q-005 — What do `once`, `session`, and `always` mean, and is “always” per project or per machine?** Recommended policy scope should be narrow and consistent with project-origin trust gates.
6. **Q-006 — Which unwired packages are intended to ship?** Decide whether `plugins`, `hooks`, `skills`, `reach`, `telemetry`, `mcp-servers`, subagent filters, and security backend settings are supported features or scaffolding to remove/mark experimental.
7. **Q-007 — Must Desktop exactly match the CLI's terminal-event contract?** Shared contract consistency is recommended; any intentional exception needs a written reason and tests.
8. **Q-008 — Is the main objective benchmark leaderboard competitiveness or a safe/correct/fast agent harness?** The required benchmark breadth depends on this. The security-specific suite remains necessary either way.
9. **Q-009 — Which documentation/code mismatches reflect deliberate post-document changes versus accidental drift?** Resolve item by item from evidence, not by assuming all code or all docs are automatically right.
10. **Q-010 — Is `mcp_*` wildcard syntax an intended supported permission grammar?** Four documents use it, so the audit recommends implementing/testing it rather than quietly changing examples.
11. **Q-011 — Should `helion run` remain read-only?** Its current behavior denies asks and makes most mutating paths unavailable. Decide the product contract before applying the same permission loading to every surface.
12. **Q-012 — Is the native Rust addon intended to ship?** If yes, repair loader/build contracts and make compilation/testing gating; if no, make TypeScript the documented supported path and remove dormant build machinery.

## 13. Suggested per-pull-request workflow

For each change:

1. Select a small, related set of update IDs and restate the problem with current file/line evidence.
2. Verify whether the finding still exists at current HEAD.
3. Write or update failing tests first when appropriate, including a negative/security test for guardrail changes.
4. Implement the narrow fix without altering unrelated public contracts.
5. Run the targeted test, surrounding package tests, typecheck, lint, and relevant cross-platform test(s).
6. Run an integration or independent state check for any security claim.
7. Update `ARCHITECTURE.md` and user-facing docs in the same change when implementation behavior changes. For the sandbox misrepresentation, correct the claim immediately if real isolation is not delivered in that change.
8. Record measured results and remaining limitations. Do not describe untested behavior as verified.
9. Check the diff for accidental changes and preserve unrelated user work.
10. Close the update ID only when its acceptance criteria pass; link the test or result artifact.

## 14. Final directive

Helion should not be rewritten wholesale, and this file is not a mandate to implement every possible feature. The audit shows that the most consequential work is to repair the baseline, connect existing components to the actual runtime, enforce the missing security boundaries, correct provider and filesystem bugs, make sessions/recovery reliable, and build evidence for accuracy, safety, and speed.

**Order of work: establish a green baseline → fix critical security and provider failures → make persistence and execution contracts reliable → add traceability and meaningful evaluations → improve coding verification and context/retrieval → measure and optimize performance → reconcile all documentation.**

Keep the shared headless core and provider isolation. Preserve correctly implemented guards. Do not call an unwired package a feature, a permission prompt a sandbox, a stub evaluation a coding benchmark, or a performance target a measured result.
