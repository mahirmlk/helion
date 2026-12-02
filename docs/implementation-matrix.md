# Helion update implementation matrix

This matrix tracks the engineering and product update specifications in
[`updates/HELION_ENGINEERING_UPDATE.md`](../updates/HELION_ENGINEERING_UPDATE.md)
and [`updates/HELION_PRODUCT_RELEASE_UPDATE.md`](../updates/HELION_PRODUCT_RELEASE_UPDATE.md).
Statuses describe the repository at the start of implementation, not release
readiness. An existing subsystem counts as `partial` until its specification's
acceptance evidence is present.

## Baseline snapshot

| Field | Value |
|---|---|
| Review commit | `2cbc8017535211dd011c011187eee4779bdfeb49` (`docs/cli-tui-reference`) |
| Starting working tree | Clean except for the two supplied, untracked files in `updates/` |
| Runtime observed | Bun 1.3.14; Node 24.13.0 |
| TypeScript | `node node_modules/typescript/bin/tsc --noEmit` passed; `bun run typecheck` exited 66 without diagnostics |
| Test baseline | `bun run test`: 185 files passed, one file failed, 1,877 passed tests, 4 skipped; the sole failure was Windows `shell-write-project` (`Access is denied`). |
| Security probes | `bun run verify:sandbox` could not start: Node `os.userInfo()` failed with `uv_os_get_passwd returned ENOMEM`; no probe result was produced. |
| Live model / cost baseline | Not run; no live-model authorization or budget was supplied. |

`bun test` was also tried, but it invokes Bun's test runner rather than the
repository's Vitest script and is not used as the project baseline.

## Requirement inventory

| ID | Initial status | Existing owners / evidence | Remaining acceptance work |
|---|---|---|---|
| ENG-01 | partial | `ARCHITECTURE.md`, workspace packages, shared `AgentEvent` core | Reconcile target architecture with shipped boundaries and supported runtimes; document actual flows and budgets. |
| ENG-02 | partial | `packages/agent-core`, `packages/daemon`, `packages/context`, `packages/security`; package manifests | Verify one construction path and enforce dependency boundaries in CI. |
| SEC-01 | missing | `docs/security/`, `packages/security/` | Add threat model, trust boundaries, assumptions, residual risks and reporting guidance. |
| SEC-02 | partial | `packages/shell/src/sandbox.ts`, `packages/sandbox-helper/`, `scripts/verify-sandbox.mjs`; `getSandboxCapabilityReport()` now reports per-capability status | Windows shell is disabled by default; the operator-only process mode remains unisolated for filesystem/network. macOS/Linux still expose outside reads; other safe-mode restrictions and platform capability probes remain. |
| SEC-03 | partial | `packages/agent-core/src/authorization.ts`, `agent.ts`, `permissions.ts`; `packages/permissions/src/{static,interactive}.ts`; `packages/tools/src/builtin/{read,write,edit,bash,verify,rules}.ts`; `packages/mcp/src/adapter.ts` | Added 30s single-use grants bound to normalized effect, stable SHA-256 argument digest, workspace, run, policy revision and recorded consent scope; revoke on completion, timeout and abort. Built-in file and shell effects, planned verification subprocesses and MCP calls consume at their effect boundary. Windows local verification: 9 authorization tests, agent permission (23), agent (18), built-in (29), grounded tool (10), rules (7), verify (18), and MCP adapter (14) passed; TypeScript and Biome passed. Still required: broker all extension/delegation paths and fault-test revocation at each nested boundary. |
| SEC-04 | partial | `packages/cli/src/lib/project-rules.ts`, `packages/agent-core/src/{agent,types}.ts`, `packages/context/src/`, `packages/security/src/sensitive.ts`; `packages/cli/test/project-rules.test.ts` | Project rule sources are treated as untrusted (including ignored `.helion/rules.md`), exact-byte SHA-256 provenance is attached to agent context, and read errors other than ENOENT fail closed. Windows local verification: 9 project-rules tests passed; TypeScript and Biome passed. Still required: digest-keyed workspace/config approval and revocation, preserve user constraints through compaction, enforce exclusions across all context sources.|
| SEC-05 | partial | `packages/fs/src/path-jail.ts`, `store.ts`, `grounding.ts`, `journal.ts` | FileStore.create canonicalizes the root; mutations are serialized by normalized target across store instances in one process. Existing content digests and file identity are checked before journaling, after journal latency, and immediately before rename. Windows local verification: `store.test.ts` (25) passed, including competing expected-version writes and external modification during journal latency. Remaining: handle-relative traversal/commit to close path-component TOCTOU, hard-link/reparse/alias adversarial coverage, cross-process filesystem writers, and atomic external-editor compare-and-swap (not provided by Node rename). |
| SEC-06 | partial | `packages/mcp/src/{client,adapter,registry}.ts`, `packages/security/src/{ssrf,pinned-fetch}.ts` | MCP HTTP now resolves and rejects blocked DNS answers, pins the checked IP at dial time, manually validates redirects, strips credentials on cross-origin redirects, rejects HTTPS downgrade, and caps request/response bodies. Tool grants bind server namespace and argument digest. Windows local verification: SSRF (15), pinned fetch (4), MCP adapter (14), targeted `mcp-tool-call-roundtrip` eval (1), TypeScript and Biome passed. Remaining: stdio process isolation, reviewed server/config fingerprints and change reapproval, scoped credentials/keyring support, uncertain-mutation recovery and full transport adversarial tests. |
| SEC-07 | partial | `packages/daemon/src/ipc/{frame,server,client}.ts`, `apps/desktop/src-tauri/src/ipc.rs`; `packages/daemon/test/ipc.test.ts` | IPC authentication handshake now requires exact protocol version 1 and an exact auth-field set. Invalid MessagePack, oversized and truncated frames fail closed and close the peer instead of silently resynchronizing. Windows local verification: 22 IPC tests passed; Rust/Tauri suite and platform CI still pending for these changes. Still required: explicit Windows named-pipe ACLs, per-message native authorization/schema validation, connection quotas/timeouts and full Tauri origin/content/command audit.|
| RUN-01 | partial | `packages/agent-core/src/loop.ts`, `verification.ts`, sessions | Persist explicit task/run states and distinguish partial, unknown and verified completion. |
| RUN-02 | partial | `packages/agent-core/src/events.ts`, daemon IPC, session audit | Version event envelopes, durable sequence/replay, bounded queues and reconnect resync. |
| RUN-03 | partial | `packages/sessions/src/`, `packages/fs/src/journal.ts` | Durable action intent/result records, lease/reconciliation and tested crash boundaries. |
| RUN-04 | partial | `packages/agent-core/src/scheduler.ts`, `packages/cli/src/lib/git.ts`, `packages/fs/src/workspace-lease.ts`, CLI chat/run/headless and daemon run entry points; `packages/cli/test/chat-runtime.test.ts` | Shell remains sequential and untrusted tools are not parallelized. Added a process-owned lease keyed by canonical workspace, exclusive creation, token-checked release, dead-PID recovery, malformed-metadata fail-closed handling, and integration in interactive and one-shot CLI, headless and daemon runs. Windows Vitest: `workspace-lease.test.ts` (6), `chat-runtime.test.ts` (1), `daemon.test.ts` (11), `run-persist.test.ts` (5), `headless.test.ts` (16) passed. Still required: lease process identity robust to PID reuse, cross-process stress/fault injection, verified shared data-dir parity for packaged surfaces, effect-based scheduler conflicts and isolated task worktrees.
| RUN-05 | partial | `packages/agent-core/src/loop.ts`, `usage.ts` | Bound all attempts, retries, cancellation and tool lifecycles; test no false terminal success. |
| MOD-01 | partial | `packages/provider-*`, `packages/agent-core/src/provider.ts` | Capability negotiation and contract coverage across provider stream/error behavior. |
| MOD-02 | missing | `packages/cli/src/lib/models-config.ts` | Versioned, measured adaptive profiles and profile inspection/parity. |
| MOD-03 | partial | `packages/agent-core/src/usage.ts` | Preflight reservation across compaction/delegation; disclose unknown prices and prevent avoidable overrun. |
| CTX-01 | partial | `packages/context/src/manager.ts`, `agent-builder.ts` | Persist source manifests/provenance and distinguish estimates from provider-reported context. |
| CTX-02 | partial | `packages/rag/`, `packages/repo-map/`, `packages/lsp/` | Incremental correctness, stale-source detection, quality metrics and bounded UI explainability. |
| CTX-03 | partial | `packages/context/src/manager.ts`, `packages/sessions/src/` | Structured lower-authority memory, lineage, user-constraint retention and accounted compaction. |
| PERF-01 | partial | `scripts/bench-cold-start.mjs`, native repo-map benchmark, README measurements | Reproduce on this revision; optimize measured bottlenecks and retain artifacts. |
| PERF-02 | missing | Existing benchmark scripts only | Establish reproducible budgets and regression gates for startup, indexing, context, rendering and state. |
| OBS-01 | partial | `packages/telemetry/`, `packages/agent-core/src/observability.ts` | Complete local trace coverage, redaction/retention controls and cross-surface diagnostics. |
| INF-01 | partial | `.github/workflows/ci.yml`, build scripts | PR security/dependency/architecture gates, trusted release jobs, SBOM/provenance and clean-install validation. |
| PROD-01 | partial | CLI and desktop runtime, permissions, sessions | Integrate trust → context/plan → scoped action → verification → apply/recovery on packaged CLI and Desktop. |
| PROOF-01 | partial | `packages/agent-core/src/verification.ts`, `packages/tools/src/verify.ts`, eval verifiers | Persist criterion-mapped evidence tied to exact workspace version and expose truthful outcomes on all surfaces. |
| LENS-01 | missing | Context manager and retrieval exist; no context manifest inspector found | Persist actual request manifests and add working CLI/Desktop inspection, pin/exclusion and stale-source behavior. |
| CHRON-01 | partial | `packages/sessions/`, CLI replay/undo, daemon | Durable timeline/checkpoints/reconciliation and safe restore/branch semantics on CLI/Desktop. |
| GUARD-01 | partial | Permission engine, policy, sandbox status and security docs | Truthful capability API and UI; Windows remains process-only; unify policy-source and revocation visibility. |
| FORGE-01 | missing | Git helpers and session branches are not isolated task workspaces | Managed worktrees/copies with dirty-tree safety, patch capture, verification and explicit apply/discard. |
| ADAPT-01 | missing | Provider capability metadata and model config exist | Measured profiles, bounded routing/retries and CLI/Desktop profile inspection without weakening security. |
| LAB-01 | partial | `evals/` has deterministic, real-model and benchmark runners | Reproducible versioned artifact comparison and a real surfaced Lab workflow; live claims remain gated on authorization. |
| UI-01 | partial | `apps/desktop/` Tauri + React application | Implement the cohesive task flow, truthful capability/Proof/Lens/Chronicle/Forge views and parity acceptance. |
| UI-02 | partial | Ink CLI, direct stream, headless commands and shared rendering | Add documented result states, versioned JSON/JSONL and feature commands without unattended approval deadlocks. |
| SCOPE-01 | partial | `packages/plugins/`, `reach/`, `mcp/`, telemetry and docs | Gate unsupported gateway/network claims, enforce trust, remove misleading controls and document exceptions. |
| EVAL-01 | partial | Vitest, security probes, eval v1-v4 and model suite | Add required fault-injection, cross-surface and capability evidence without weakening existing gates. |
| EVAL-02 | partial | `evals/framework/`, independent verifier implementations | Keep hidden oracle/runtime separate from agent workspace and validate final state after agent shutdown. |
| EVAL-03 | partial | `evals/real/`, `evals/benchmarks/`, reliability cases | Expand only with pinned tasks, independent oracles, controlled environment and available budget. |
| EVAL-04 | partial | `evals/framework/metrics.ts`, baseline artifacts | Store comparable environment/model/profile/task/policy details and confidence/variability; no unsupported comparisons. |
| REL-01 | partial | The two supplied update specs define four dependency-ordered phases | Implement and gate each retained phase branch; track exact evidence here. |
| REL-02 | missing | Existing README measurements are preliminary; no release gate report | Demonstrate every security, reliability, performance, parity and distribution gate or explicitly restrict scope. |
| REL-03 | partial | Existing README, architecture, docs and CI | Add security/release docs and accurate installation/eval evidence; reconcile architecture per phase. |
| DEMO-01 | missing | No reproducible integrated Proof/Guard/Forge/Chronicle demo found | Build deterministic sample workflow with real runtime evidence and clearly labeled live/scripted mode. |

## Phase evidence

| Phase branch | Status | Commits / evidence |
|---|---|---|
| `update/security-boundaries` | in progress — Phase 1 gate not met | Native CI passed on `eefa7c8` ([run](https://github.com/mahirmlk/helion/actions/runs/46616098933)): Ubuntu sandbox/evals/smokes, Windows supported Job Object probes, macOS Seatbelt probes, Rust and desktop checks. Windows safe-mode shell remains disabled; filesystem/network isolation are unverified. After `8787721`, Windows checks: full Vitest 188 files passed, 1 skipped; 1,920 passed and 14 skipped with `HELION_DATA_DIR` set to a fresh temp directory; `tsc --noEmit` passed; Biome passed on all 770 files; package boundaries passed for 28 packages; sandbox-helper Cargo tests 8/8; Tauri Cargo tests 31/31. Sandbox verification reported 0 verified, 11 unverified because Windows filesystem/network isolation is absent. WSL invocation returned `Wsl/E_ACCESSDENIED`; no local Linux result is claimed. Dial-time MCP pinning was pushed in `1cb858d`; its targeted eval passed locally. Current uncommitted work has local IPC/project-rules tests and desktop frontend build evidence recorded on SEC-04/SEC-07. Remaining: SEC-03 extension/delegation brokering and nested-boundary fault tests; SEC-04 digest-keyed approval/revocation and full context exclusions; SEC-05 handle-relative traversal and alias/reparse/cross-process writer coverage; SEC-06 isolated stdio, server/config fingerprint approval, scoped credential handles and uncertain-mutation recovery; SEC-07 Windows pipe ACL, native message authorization/schema and Tauri audit; RUN-04 PID-reuse-safe identity, stress/fault injection, packaged data-dir parity, effect-based scheduling and isolated worktrees; Linux resource limits and verified Windows AppContainer filesystem/network isolation. No native CI result is available for commits after `1cb858d` because GitHub API access is unavailable in this environment.
| `update/durable-runtime` | not started | Depends on Phase 1 branch. |
| `update/context-performance` | not started | Depends on Phase 2 branch. |
| `update/product-surfaces` | not started | Depends on Phase 3 implementation. |
| `update/evals-release` | not started | Depends on prior gates and available CI/release credentials. |

