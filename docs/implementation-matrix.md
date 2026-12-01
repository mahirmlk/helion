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
| SEC-03 | partial | `packages/permissions/`, `packages/tools/`, `packages/agent-core/src/` | Bind authorization to normalized effects and policy version; audit actual effects and test stale/tampered/concurrent grants. |
| SEC-04 | partial | `packages/cli/src/lib/project-rules.ts`, `packages/context/src/`, `packages/security/src/sensitive.ts` | Explicit workspace/config trust and provenance; preserve user constraints through compaction; enforce exclusions across all context sources. |
| SEC-05 | partial | `packages/fs/src/path-jail.ts`, `store.ts`, `grounding.ts`, `journal.ts` | Strengthen identity/digest commit preconditions, alias/race handling and crash reconciliation. |
| SEC-06 | partial | `packages/mcp/src/client.ts`, `supervisor.ts`, `packages/security/src/ssrf.ts` | Per-server approval/fingerprints, worker isolation, credentials, bounded output and uncertain-mutation recovery. |
| SEC-07 | partial | `packages/daemon/src/ipc/`, `apps/desktop/src-tauri/` | Verify schema/frame/queue/auth limits and audit Tauri capabilities, origins and rendered content. |
| RUN-01 | partial | `packages/agent-core/src/loop.ts`, `verification.ts`, sessions | Persist explicit task/run states and distinguish partial, unknown and verified completion. |
| RUN-02 | partial | `packages/agent-core/src/events.ts`, daemon IPC, session audit | Version event envelopes, durable sequence/replay, bounded queues and reconnect resync. |
| RUN-03 | partial | `packages/sessions/src/`, `packages/fs/src/journal.ts` | Durable action intent/result records, lease/reconciliation and tested crash boundaries. |
| RUN-04 | partial | `packages/agent-core/src/scheduler.ts`, `packages/cli/src/lib/git.ts` | Replace command-name parallel classification; add safe workspace lease and isolated worktree flow. |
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
| `update/security-boundaries` | in progress — Phase 1 gate not met | Windows Job Object capability reporting is truthful and shell is refused by default; helper lookup is package-anchored and child shell env strips credential-shaped and Helion override variables. Linux now uses explicit Bubblewrap mounts, masks unrelated top-level host paths, has isolated `/proc`, `/dev`, `/tmp`, namespaces, network policy, and temporary HOME; macOS now uses a deny-default Seatbelt read allowlist and temporary HOME. Windows, macOS and Linux capability reports distinguish unsupported limits. IPC caps frame bytes, MessagePack nesting/collection sizes, stream/backlog buffers, daemon line sizes, client counts and outbound buffers; daemon requests use fixed method schemas. Grounded writes carry `dev`/`ino` identity and revalidate before journal/rename; POSIX final-component reads use `O_NOFOLLOW`. Shell text no longer enables scheduler parallelism. Package-boundary checks reject forbidden source imports and cycles. Native Tauri binds commands to a canonical selected workspace and generated session ID, rejects unknown start fields, removes arbitrary environment overrides and broad filesystem plugin permissions, scopes filesystem/session commands, caps and privatizes atomic file writes, and blocks remote image origins by CSP. Windows sandbox probe is intentionally 0 verified / 11 unverified because safe-mode shell is refused. WSL2 native Node 24.15.0, Bun 1.4.5 and Bubblewrap 0.9.0 verified: targeted shell/security tests 28/28; `verify:sandbox`: 10 verified, 1 platform-specific skip, 0 failed (outside read/write, home secret, denied network, namespace and allowed-operation probes). Linux preliminary WSL2 evidence: `verify:sandbox` 10 verified / 1 platform skip / 0 failed; full security evaluation 11/11 passed after building CLI and sidecar; CLI and sidecar smoke tests passed. This is not native Ubuntu evidence. Windows: Rust 31/31; TypeScript typecheck passed; targeted sandbox/security 26 passed, 2 platform skips; full Vitest 187 files passed, 1 skipped, 1,913 tests passed, 14 skipped. Desktop suite: 61 files, 465 tests passed. Native macOS and native Ubuntu CI are pending. Windows security eval without explicit unsafe operator opt-in reports expected shell-denied cases and an unusable default AppData path; WSL2 security eval passes all 11 cases. Current blockers: effect-bound single-use authorization/revocation; canonical workspace/config trust digest; universal handle-relative/CAS mutation boundary; MCP worker isolation, dial-time DNS/IP pinning, per-server fingerprint and credential approval; native command/run authorization schema; cross-process workspace lease; native platform probe evidence; Linux resource limits.
| `update/durable-runtime` | not started | Depends on Phase 1 branch. |
| `update/context-performance` | not started | Depends on Phase 2 branch. |
| `update/product-surfaces` | not started | Depends on Phase 3 implementation. |
| `update/evals-release` | not started | Depends on prior gates and available CI/release credentials. |

