# Helion Codebase Audit & Update Report

Project: Helion  
Stack: Bun/TypeScript monorepo, React/Ink CLI, Tauri/Rust desktop app, local daemon, MCP servers, provider adapters  
Inspected: 2026-08-27  
Scope: ~619 repository files, including 560 source files under `packages/`, `apps/`, `scripts/`, `evals/`, `examples/`, and `website/`.

## Deployment Verdict

**BLOCKED**

The current `main` worktree is not release-ready: typecheck fails, Biome reports 72 errors, the test suite has four failures, and multiple security/reliability controls are incomplete or bypassable.

## Executive Summary

The highest-risk issue is that the normal quality gates are already red, so a release cannot be reproduced confidently. The optional filesystem MCP server performs lexical path checks but follows symlinks, allowing a path inside the configured root to escape outside it. The reach command runner inherits the parent process environment, which can expose provider credentials to external CLIs, and its SSRF protection does not cover DNS rebinding, alternate IP encodings, or redirects. The daemon and session/headless paths also accept unbounded input or silently discard persistence failures, creating denial-of-service and data-loss risks. The report below separates immediate blockers from hardening and product/documentation gaps.

## Evidence and Method

- Read repository guidance (`AGENTS.md`), architecture and plans, package manifests, CI workflows, and the previous `improvement.md` audit.
- Ran `bun run typecheck` (failed), `bun run test` (failed 4 tests), and `bun run check` (failed with 72 errors and 7 warnings).
- Reviewed changed areas from recent commits so already-fixed findings were not duplicated.
- No source files were modified during this audit; this report is the only artifact created.

## P0 — Critical Release Blockers

### P0-001 — Typecheck/build is broken on `main`

**Evidence:** `bun run typecheck` exits 2.

- `packages/cli/src/commands/chat.tsx:1088-1100` accesses `item.role` and related fields on an autocomplete union that is not narrowed.
- `packages/cli/src/commands/headless.ts:119,134,148,170,182,236,240` treats `stderr` as a writable stream although its inferred union includes `ReadableStream`.
- `packages/cli/src/components/permission-bridge.ts:43-55` has no return path for the newer `PermissionAction` variant `kind: "other"`.

**Impact:** The strict TypeScript build cannot pass; packaging and deployment would ship unverified code or fail in CI.

**Fix strategy:** Narrow autocomplete entries by discriminant before reading role-specific fields; use a concrete writable stderr type or a small adapter at the process boundary; add an explicit `other` rendering/default branch and a test for it.

**Effort:** S–M.  
**Affected files:** the three paths above plus their adjacent tests.

### P0-002 — CI quality gates are red and test contracts are out of sync

**Evidence:**

- `bun run check` reports 72 errors and 7 warnings across 465 files, including import-order, formatting, and unused-symbol errors in `packages/cli/src/commands/chat.tsx`, `packages/cli/src/commands/headless.ts`, `packages/cli/src/commands/run.ts`, and several UI/agent-core files.
- `bun run test` fails `packages/tools/test/builtin.test.ts:256-260` (bash timeout test leaves a locked temp directory) and three assertions in `packages/cli/test/phase8-commands.test.ts:9-50`.
- The Phase 8 failures expect 12 command categories, a `workspace-save` command, and `[Workspace]` help text, while `packages/cli/src/commands/slash.ts:120-152` currently defines 11 categories and no workspace command.
- `packages/sessions/test/session-store.test.ts:209` emits an unawaited `expect(...).resolves` warning.

**Impact:** CI cannot provide a trustworthy green signal; the workspace feature contract is ambiguous and Windows process cleanup is flaky.

**Fix strategy:** Repair the source/lint failures first, then decide whether workspace commands are missing or the Phase 8 tests are stale; make the Windows timeout test deterministic by asserting child termination and cleanup; await the async assertion. Keep the chosen command contract documented in the plan/tests.

**Effort:** M.  
**Affected files:** paths above, `.github/workflows/ci.yml`, and the Phase 8 plan/tests.

## P1 — High-Risk Security and Reliability Issues

### P1-001 — Filesystem MCP jail is symlink-escapable and reads are unbounded

**Evidence:** `packages/mcp-servers/filesystem/src/index.ts:23-28` validates a lexical `path.resolve` prefix. `read_file:38-40`, `write_file:51-54`, and `delete_file:142-150` then operate on the path without canonicalizing or rejecting symlink components. `read_file` has no maximum byte count or output cap.

**Impact:** A symlink placed under the configured root can redirect reads, writes, or deletes outside the jail. A large file can exhaust memory or the model/tool transport.

**Fix strategy:** Canonicalize the root and target (`realpath`) and reject targets whose canonical path leaves the root; reject symlink components or use OS-level no-follow/openat semantics where available. Add maximum file size, streaming/pagination, and regression tests for symlinks and oversized files.

**Effort:** M.  
**Affected files:** `packages/mcp-servers/filesystem/src/index.ts` and its tests/configuration.

### P1-002 — Oversized daemon frames can terminate the server

**Evidence:** `packages/daemon/src/protocol.ts:39-43` throws when a line exceeds 1 MiB without a newline. `packages/daemon/src/server.ts:95-97` calls the decoder from the socket `data` handler without catching that exception; `packages/daemon/src/client.ts:64-65` has the same pattern.

**Impact:** A local client can send one oversized frame before authentication and crash the daemon process, causing denial of service.

**Fix strategy:** Catch decoder errors at each socket boundary, destroy only the offending connection, and return a bounded protocol error. Add malformed-frame and oversized-frame tests, including fragmented input.

**Effort:** S.  
**Affected files:** `packages/daemon/src/protocol.ts`, `server.ts`, `client.ts`, and protocol tests.

### P1-003 — Windows shell timeout leaves child processes/handles behind

**Evidence:** `packages/shell/src/exec.ts:123-167` handles timeout termination; the Windows branch at `:171-182` invokes synchronous `taskkill`. The failing test `packages/tools/test/builtin.test.ts:256-260` times out at Vitest's 10-second limit and cleanup receives `EBUSY` while removing the temp directory.

**Impact:** Timed-out commands can keep running, lock files, and accumulate orphaned processes; repeated calls can exhaust resources.

**Fix strategy:** Use a verified Windows process-tree/job-object strategy, close all stdio handles, make timeout resolution idempotent, and wait for process exit before returning. Add a regression test that confirms no descendant remains and the temp directory can be removed.

**Effort:** M.  
**Affected files:** `packages/shell/src/exec.ts`, shell tests, and the bash built-in test.

### P1-004 — External reach commands inherit provider/API secrets

**Evidence:** `packages/reach/src/run.ts:31-35` spawns commands with `{ ...process.env, ...options.env }` and does not call the existing child-environment sanitizer. This runner is used by `web-read.ts`, `social.ts`, `rss.ts`, and `youtube.ts` to invoke curl/gh/social tooling.

**Impact:** A child process or third-party CLI can read `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, and other credentials from its environment.

**Fix strategy:** Reuse `sanitizeChildEnv` with a minimal explicit keep-list; pass only task-specific variables and never inherit secrets by default. Add a test that sets fake provider keys in the parent and verifies they are absent from child output.

**Effort:** S.  
**Affected files:** `packages/reach/src/run.ts` plus all reach tool callers/tests.

### P1-005 — Reach SSRF checks miss alternate addresses and redirects

**Evidence:** `packages/reach/src/run.ts:84-107` blocks a small textual set (`localhost`, selected IPv4 ranges, `::1`, and `.local`) before execution. It does not resolve and validate every DNS answer, cover IPv6 ULA/link-local or decimal/hex IPv4 forms, or re-check redirects. `packages/reach/src/web-read.ts:45` sends the URL through `https://r.jina.ai/${url}`, which also discloses the requested URL/content to a third party.

**Impact:** DNS rebinding, alternate IP notation, or an HTTP redirect can reach internal services. The proxy path adds an unannounced third-party data disclosure risk.

**Fix strategy:** Resolve hostnames and reject all private, loopback, link-local, multicast, and reserved addresses; pin/check the resolved destination across redirects; use a hardened HTTP client or disable redirects. Make the Jina proxy explicit opt-in with user-facing disclosure and tests for every blocked address class.

**Effort:** M.  
**Affected files:** `packages/reach/src/run.ts`, `web-read.ts`, and SSRF tests.

### P1-006 — Session persistence failures are silently discarded

**Evidence:** `packages/sessions/src/index.ts:321-334` swallows `flushJournal`/`flushAllJournals` errors; `:362-370` catches and ignores replay append errors, and delete/remove paths also suppress disk failures. The journal idempotency change (`:175-178`) fixes duplicate inserts but not this failure visibility problem.

**Impact:** A session can appear saved while its journal or replay data was never persisted, causing silent data loss after a crash or disk-full/permission event.

**Fix strategy:** Track a degraded persistence state, emit structured diagnostics, retry transient failures with bounded backoff, and make callers able to fail/notify when durability is not achieved. Add disk-error and recovery tests.

**Effort:** S–M.  
**Affected files:** `packages/sessions/src/index.ts`, journal helpers, and session-store tests.

## P2 — Important Hardening and Product Gaps

### P2-001 — Tool permission classification trusts names instead of provenance

`packages/agent-core/src/agent.ts:131-135,1333-1356` classifies tools by names such as `read`, `write`, and `bash`. A custom or MCP tool can collide with a built-in name and receive the wrong permission category. Classify using trusted metadata/source, namespace external tools, and reject reserved-name collisions. Effort S–M.

### P2-002 — Daemon/session/headless queues have no backpressure

`packages/daemon/src/session-runner.ts:35,55-66` queues messages without a maximum; `packages/cli/src/commands/headless.ts:109,218-227` has the same shape. Authenticated local clients can enqueue unbounded content and exhaust memory. Add queue/message limits, rejection or drop policy, and backpressure tests. Effort S.

### P2-003 — Project rules are injected as highest-priority system text

`packages/cli/src/lib/built-in-tools.ts:133-151` loads `.helion/rules.md`/`AGENTS.md`; `packages/cli/src/chat-runtime.ts:163-172` passes them as `rules`, and the agent contract places them above the base system prompt. A cloned repository can therefore prompt-inject the model into unsafe recommendations. Delimit as untrusted project context, prevent policy overrides, and require explicit opt-in for executable instructions. Effort M.

### P2-004 — Sandbox claims do not match execution wiring

`packages/security/src/policy.ts:66-80,198-226` defines policy logic but has no active importer in the tool path; `apps/desktop/src-tauri/src/sandbox.rs:93-144` builds/status-checks a sandbox without invoking it; `packages/tools/src/builtin/bash.ts:50-58` uses `@helion/shell` directly. Meanwhile `ARCHITECTURE.md:940` and README describe shell commands as sandboxed, while `packages/cli/src/lib/built-in-tools.ts:48-50` says they run unsandboxed. Wire policy/backends into execution or revise the docs/status to accurately describe permission-only behavior. Effort L.

### P2-005 — `--yolo`, autonomy badges, and model cycling are misleading

`packages/cli/src/program.ts:26` advertises `--yolo` as auto-approving all prompts, but `packages/cli/src/commands/chat-runtime.ts:178-181` only changes exit handling and agents use `StaticPermissionEngine({})` (`chat.tsx:405,458`, `hooks/use-agent.ts:71`). UI cycling in `packages/cli/src/commands/chat.tsx:197-218` changes store state, while provider switching has no active caller. Wire flags/UI to the actual permission engine/provider factory or remove the misleading controls. Effort M.

### P2-006 — Session metadata and sequence updates are not fully transactional

`packages/sessions/src/index.ts:268-285` upserts metadata before `BEGIN`; a later rollback can leave metadata changed. `:397-405` computes `nextSeq` and inserts without per-session serialization, so concurrent appends can collide. Move metadata into the transaction and use an atomic sequence/serialized writer. Effort S–M.

### P2-007 — Project model configuration precedes user configuration

`packages/cli/src/lib/models-config.ts:56-64` searches cwd and `.helion/models.yaml` before the user config. Although `:308-336` sanitizes project API keys/base URLs, a repository can still select a provider/model slot and cause unexpected cost or model usage. Prefer user config, require explicit project opt-in/allowlist, and show the source prominently. Effort S.

### P2-008 — Runtime and dependency reproducibility is weak

The root and package manifests use floating `^` ranges (`package.json:39-48`, `packages/mcp/package.json:23-24`), both `bun.lock` and `package-lock.json` are tracked, CI uses floating `bun-version: 1.1` (`.github/workflows/ci.yml:15-18`), and there is no `.nvmrc`/Bun pin. Choose one package manager/lockfile, pin runtimes, and add dependency auditing/update automation. Effort S–M.

### P2-009 — CI and deployment coverage is incomplete

`.github/workflows/ci.yml` runs the main verification on Ubuntu only; desktop `cargo check` is `continue-on-error: true`, and no root build/package artifact is verified. There are no Docker/deployment manifests or health/readiness checks in the repository. Add blocking Rust checks, a cross-platform test matrix, build artifacts/checksums, and an explicit deployment/health contract if the daemon is operated as a service. Effort M.

### P2-010 — Repo-context MCP output is unbounded

`packages/mcp-servers/repo-context/src/index.ts:44-70` gives `git` a timer but no output cap and only sends `SIGTERM`; `git_diff` (`:102-118`) can return an arbitrarily large diff. Cap bytes/lines, paginate, and kill the process tree on timeout. Effort M.

### P2-011 — Provider construction swallows configuration errors

`packages/cli/src/bin/helion.ts:27-56` catches every provider factory error and returns `null`, turning invalid credentials, malformed config, and network/setup errors into a generic “No provider configured.” Catch only expected absence and surface source/path-specific diagnostics. Effort S.

### P2-012 — Headless and daemon protocol validation is shallow

`packages/cli/src/commands/headless.ts:85-89,164-169` checks only `type` and then casts; `packages/daemon/src/protocol.ts:72-82` similarly casts unknown input. Non-string content, invalid switch-model payloads, or oversized message fields can enter queues. Add full discriminated runtime validation and bounded strings. Effort M.

### P2-013 — Local-model context defaults are too optimistic

`packages/provider-openai/src/openai-compat.ts:37-40,63-65` defaults to a 128k context, while `packages/cli/src/provider-factory.ts:98-110` passes `maxContextTokens` only when configured. An 8k local model can overflow before compaction. Require model metadata or use a conservative unknown-model default and token estimator. Effort M.

## P3 — Lower-Risk Cleanup and Maintainability

- Remove dead placeholder code in `packages/cli/src/lib/completion.ts:84` (`void (null as unknown as Shell)`).
- Replace the Unix-only clean script at `package.json:50` (`rm -rf`) with a cross-platform implementation.
- Eliminate avoidable boundary casts in `packages/mcp/src/client.ts:154` and the Anthropic adapter thinking-delta path; validate transport/provider payloads instead.
- Harden the TOCTOU symlink check in `packages/fs/src/path-jail.ts:61-93` by validating at open time where the OS permits.
- Quote/escape the root path interpolated into the seatbelt profile in `apps/desktop/src-tauri/src/sandbox.rs:99-108` before sandbox wiring lands.
- Complete or remove the workspace layout TODO in `packages/cli/src/components/workspace-panel.tsx:42`; align it with the command contract in P0-002.
- Keep the audit roadmap current: `improvement.md` predates several fixes and should link to this report or be marked historical.

## Implementation Roadmap

### Phase 0 — Restore a trustworthy signal (P0, 1–2 days)

1. Fix the three TypeScript error groups and run `bun run typecheck`.
2. Resolve Biome errors/warnings and run `bun run check`.
3. Reconcile the workspace command/test contract; fix Windows timeout cleanup and await the session assertion.
4. Make CI fail on the same commands locally and remove any `continue-on-error` masking for required checks.

### Phase 1 — Close exploitable boundaries (P1, 2–4 days)

1. Harden filesystem MCP canonicalization, no-follow behavior, and read limits.
2. Make daemon frame errors connection-local and bound all protocol/message sizes.
3. Fix Windows process-tree termination and add descendant-cleanup tests.
4. Sanitize reach child environments and implement DNS/IP/redirect-safe SSRF handling.
5. Expose persistence degradation instead of swallowing journal errors.

### Phase 2 — Align product behavior and defenses (P2, 1–2 weeks)

Wire the sandbox policy, permission metadata, yolo/provider switching, queue backpressure, transactional session writes, config precedence, and conservative model context defaults. Update README/ARCHITECTURE/docs to match the actual security boundary.

### Phase 3 — Reproducibility and polish (P2/P3, 2–5 days)

Pin runtimes and dependencies, choose one lockfile, expand CI/desktop coverage, add deployment health checks, cap MCP output, improve provider diagnostics, and remove dead code/casts/TODOs.

## Deployment Readiness Checklist

- [ ] `bun run typecheck` passes.
- [ ] `bun run check` passes with no errors.
- [ ] `bun run test` passes on Windows and Linux; no cleanup warnings.
- [ ] Required Rust/desktop checks are blocking in CI.
- [ ] Filesystem MCP jail has symlink/size-limit tests.
- [ ] Daemon rejects malformed and oversized frames without process termination.
- [ ] Child processes receive a sanitized environment.
- [ ] SSRF validation covers DNS answers, all reserved ranges, and redirects.
- [ ] Session durability failures are observable and recoverable.
- [ ] Sandbox documentation and actual execution wiring agree.
- [ ] Runtime/lockfile/dependency policy is pinned and documented.

## Summary Table

| ID | Area | Severity | Effort | Status |
|---|---|---:|---:|---|
| P0-001 | Typecheck/build | Critical | S–M | Open |
| P0-002 | CI/tests/contracts | Critical | M | Open |
| P1-001 | MCP filesystem escape | High | M | Open |
| P1-002 | Daemon crash DoS | High | S | Open |
| P1-003 | Windows process leak | High | M | Open |
| P1-004 | Secret environment leak | High | S | Open |
| P1-005 | SSRF/redirect bypass | High | M | Open |
| P1-006 | Silent persistence loss | High | S–M | Open |
| P2-001–P2-013 | Hardening/product/reproducibility | Medium | S–L | Open |
| P3 | Cleanup/maintainability | Low | S–M | Open |

## Recheck Addendum — 2026-08-27

The worktree was rechecked after the first report. It contains uncommitted desktop UI changes (`apps/desktop/src/**`) and a new `apps/desktop/test/file-tree.test.tsx`; those changes were preserved and included in this pass.

### Current verification results

- `bun run typecheck`: **fails** with the same 15 TypeScript diagnostics in `chat.tsx`, `headless.ts`, and `permission-bridge.ts`.
- `bun run build`: **fails** because it invokes the same failing TypeScript build.
- `bun run check`: **fails** with **72 errors and 7 warnings** across 466 files, including new/dirty desktop import-order and formatting diagnostics.
- Full `bun run test`: **fails**. A focused rerun of the six failing areas reports **12 failed tests**: three Phase 8 workspace contract assertions, one sessions-list `EPERM`, one session-branch `EPERM`, four StreamPainter constructor failures, two shell timeout/abort hangs, and one bash timeout hang (the latter also reports `EBUSY` cleanup).
- `bunx vitest run apps/desktop`: **passes** (21 tests), so the browser/jsdom layer is green; this does not prove the Rust/Tauri binary works.
- `cargo check --offline --manifest-path apps/desktop/src-tauri/Cargo.toml`: cannot compile on this host because the MSVC `link.exe` toolchain is unavailable. The online check is also unable to reach crates.io. Rust compilation therefore remains unverified, and CI currently masks it with `continue-on-error`.

### Newly confirmed findings

#### P1-007 — Desktop session IPC permits path traversal and unbounded session-file reads

**Location:** `apps/desktop/src-tauri/src/sessions.rs:41-45,89-99,129-149`.

`get_session` and `delete_session` interpolate the caller-controlled `id` directly into a filename; values such as `../../other.json` are not rejected. `cwd` is also accepted without an absolute-directory/canonical-root check. `read_session` uses `read_to_end` with no byte limit. A compromised webview or malformed IPC call can read/delete files outside the intended session directory or exhaust memory with a large JSON file.

**Recommended Fix Strategy:** Enforce a strict session-id grammar, require and canonicalize a directory cwd, construct paths only after containment checks, reject symlinked session files, and stream/limit JSON reads. Add traversal, symlink, oversized-file, and invalid-cwd tests.

**Estimated Effort:** M.  
**Affected Files:** `apps/desktop/src-tauri/src/sessions.rs`, `bridge.rs`, and desktop IPC tests.

#### P1-008 — Tauri sidecar auto-restart loses the new process handle and writer

**Location:** `apps/desktop/src-tauri/src/sidecar.rs:164-203`.

On restart, `spawn_inner` creates a new `SidecarHandle`, but the caller clears the original writer slot and immediately drops `new_handle.child` instead of transferring both the child and writer into `BridgeState`. The UI can receive events from the restarted task but cannot send commands to it, and `stop_session` still owns only the dead child handle. Restarts can therefore create orphaned/uncontrollable sidecars.

**Recommended Fix Strategy:** Make restart ownership explicit: replace the shared child and writer atomically, cancel the old monitor, and ensure stop/close targets the current generation. Add a crash-and-restart integration test that sends a message after restart and verifies the child is reaped.

**Estimated Effort:** M–L.  
**Affected Files:** `apps/desktop/src-tauri/src/sidecar.rs`, `bridge.rs`, `ipc.rs`.

#### P1-009 — MessagePack frame length is not bounded on receive

**Location:** `packages/daemon/src/ipc/frame.ts:55-69` and `apps/desktop/src-tauri/src/ipc.rs:172-190`.

Both receivers trust the 32-bit declared payload length before allocating/retaining data. A peer can send a header declaring hundreds of megabytes and drip-feed bytes, causing the pending buffer to grow without bound. Rust defines `MAX_FRAME` for encoding but does not enforce it in `pump_frames`; TypeScript has no receive maximum.

**Recommended Fix Strategy:** Reject lengths above a small protocol maximum before buffering, clear/destroy the connection, and test fragmented oversized headers and recovery on a fresh connection.

**Estimated Effort:** S.  
**Affected Files:** `packages/daemon/src/ipc/frame.ts`, `apps/desktop/src-tauri/src/ipc.rs`, frame tests.

#### P2-014 — Core file tools allocate whole files before output capping

**Location:** `packages/fs/src/store.ts:47-55,79-83` and `packages/tools/src/builtin/grep.ts:120-130`.

`FileStore.read`, `readBytes`, edit preloads, and grep each call `readFile` without a size guard. Agent output truncation happens later in `agent.ts`, after the complete file has already been loaded and split. A very large workspace file can exhaust memory or stall the event loop.

**Recommended Fix Strategy:** Stat and enforce a configurable byte limit before reading, stream line ranges for `read`, and skip/limit oversized files during grep/edit. Add resource-limit tests.

**Estimated Effort:** M.  
**Affected Files:** `packages/fs/src/store.ts`, read/grep tools, agent output tests.

#### P2-015 — Session-share archives remain vulnerable to symlink reads and archive bombs

**Location:** `packages/cli/src/lib/session-share.ts:107-125,129-153,156-165`.

Member-name checks stop `../` and absolute paths but do not inspect tar entry types. An archive can contain a symlink named `session.json` that points outside the temporary directory; the subsequent `readFile` follows it. Listing and extraction also have no member-count, compressed-size, or expanded-size limits, enabling resource exhaustion.

**Recommended Fix Strategy:** Inspect archive metadata and reject symlink/hardlink/device entries, require exactly one regular `session.json`, enforce compressed/expanded/member limits, and read with no-follow semantics.

**Estimated Effort:** M.  
**Affected Files:** `packages/cli/src/lib/session-share.ts` and session-share tests.

#### P2-016 — Sidecar IPC backlog can grow without a cap before the host connects

**Location:** `packages/daemon/src/ipc/server.ts:20-22,75-84`.

`IpcServer.send` appends every pre-connect frame to `backlog` with no byte or count bound. A sidecar that starts before Tauri connects can accumulate unbounded events and retain them indefinitely.

**Recommended Fix Strategy:** Bound backlog bytes/count, coalesce or drop non-terminal telemetry, and always preserve only session-start/error/session-end control events. Add delayed-client stress coverage.

**Estimated Effort:** S.  
**Affected Files:** `packages/daemon/src/ipc/server.ts` and IPC tests.

#### P2-017 — Desktop session identity is cosmetic and command IDs are ignored

**Location:** `apps/desktop/src-tauri/src/bridge.rs:97-118,124-158`.

`start_session` returns `sess_<process id>` rather than the sidecar's actual session id, so every session in one desktop process shares the same displayed identifier. `send_user_message`, `grant_permission`, and `switch_model` explicitly discard the supplied `session_id`; stale UI calls can be applied to whichever sidecar currently owns the global writer.

**Recommended Fix Strategy:** Generate/return the real sidecar session id, store the active generation in `BridgeState`, and reject commands whose session id does not match the active generation. Add restart and stale-command tests.

**Estimated Effort:** M.  
**Affected Files:** `apps/desktop/src-tauri/src/bridge.rs`, sidecar protocol, frontend IPC/store tests.

#### P2-018 — Dirty desktop UI introduces accessibility and maintainability drift

**Location:** `apps/desktop/src/components/TitleBar.tsx`, `apps/desktop/src/components/FileTree.tsx`, `apps/desktop/src/styles.css`, and `apps/desktop/test/ipc.test.ts`.

The current dirty UI requires Biome fixes (import ordering/formatting and unused parameters in related CLI/UI files); the quick-settings dialog and tree interactions are not yet covered by focused accessibility checks (keyboard-expanded state, focus trap, modal dismissal), and the file tree has no loading/error announcement for assistive technology. These are not release-blocking security issues but increase regression risk.

**Recommended Fix Strategy:** Make the desktop lint target green, add semantic `aria-expanded`/live status and keyboard tests, and keep UI state transitions covered when the tree refreshes or the sidecar disconnects.

**Estimated Effort:** S–M.  
**Affected Files:** the paths above and desktop component tests.

### Recheck priority changes

The deployment verdict remains **BLOCKED**. Before any launch, the minimum safe set now includes P0-001/P0-002, P1-001 through P1-009, and a successful Rust/Tauri build on each supported target. The new P1 findings affect the desktop boundary directly and should be addressed before relying on the otherwise-green jsdom desktop tests.

## Updated Summary Table

| ID | Severity | Domain | Location | Title | Effort |
|---|---|---|---|---|---|
| P1-007 | High | Desktop security | `apps/desktop/src-tauri/src/sessions.rs:129-149` | Session IPC path traversal/unbounded reads | M |
| P1-008 | High | Desktop reliability | `apps/desktop/src-tauri/src/sidecar.rs:164-203` | Restart loses process ownership | M–L |
| P1-009 | High | IPC security | `packages/daemon/src/ipc/frame.ts:55-69` | Unbounded declared frame length | S |
| P2-014 | Medium | Resource safety | `packages/fs/src/store.ts:47-83` | Whole-file allocations before caps | M |
| P2-015 | Medium | Archive security | `packages/cli/src/lib/session-share.ts:107-165` | Symlink/archive-bomb import risk | M |
| P2-016 | Medium | IPC resilience | `packages/daemon/src/ipc/server.ts:75-84` | Unbounded pre-connect backlog | S |
| P2-017 | Medium | Desktop correctness | `apps/desktop/src-tauri/src/bridge.rs:97-158` | Cosmetic IDs and ignored command IDs | M |
| P2-018 | Medium | UI quality | `apps/desktop/src/components/*` | Accessibility/lint drift in dirty UI | S–M |

**Deployment Verdict: BLOCKED.**
