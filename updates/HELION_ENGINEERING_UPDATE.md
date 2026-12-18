# Helion — Engineering, Runtime, Security & Infrastructure Update

**Document 1 of 2 | Implementation specification | Developer-preview release**  
**Companion:** `HELION_PRODUCT_RELEASE_UPDATE.md`  
**Target repository:** `mahirmlk/helion`  
**Decision:** evolve the existing codebase in place; do not rewrite the harness or copy another agent product.

## 0. Instructions for the implementation agents

This specification and its companion collectively define the approved pre-shipment update. Implement both. This is an engineering contract, not a brainstorming document. All listed work is required unless explicitly classified as deferred, conditional or a restricted-platform alternative. Product names are working names. Where implementation differs from the source snapshot, inspect the current implementation and satisfy the invariant rather than duplicating working code.

### 0.1 Working procedure

1. Read `ARCHITECTURE.md`, `AGENTS.md`, `CONTRIBUTING.md`, README, package manifests, lockfiles, current release workflows, security policy, eval runners and baselines, and inspect the current Git tree. Record commit SHA, working-tree state, actual entry points and platform dependencies. Preserve user changes; do not reset or overwrite them.
2. Inventory each requirement ID in both documents against actual code: `existing / partial / missing / deferred / blocked`, owning files, tests and evidence. Resolve contradictory descriptions by inspecting call sites, not by trusting comments. Produce a tracked implementation matrix (e.g. `docs/implementation-matrix.md`).
3. Capture a reproducible pre-change baseline before modifying performance-sensitive code: build, test, security probes, representative traces, startup, indexing, and real-model results when authorized keys and budgets exist. Preserve artifacts with commit and environment metadata. Never fabricate a green run.
4. Work in focused branches (suggested: `update/security-boundaries`, `update/durable-runtime`, `update/context-performance`, `update/product-surfaces`, `update/evals-release`). Use small reviewable commits and merge only after the applicable gates pass. Retain merged branches unless the owner explicitly requests deletion. Never push, publish releases, spend API credits, sign using production credentials or change external resources without authorization.
5. Prefer modifying existing owners. Do not introduce a parallel agent loop, second permissions system, second session database, duplicated builder or wrapper package just to satisfy a heading. New packages require a written boundary and justification. Do not add dead scaffolding, TODO-only implementations, fake test results, mock-only UI data, hidden fallbacks or features not wired into the actual product.
6. Each change must include implementation, positive and negative tests, integration into all supported surfaces, configuration/migration behavior, docs and measurable evidence. For unsupported OS capabilities, report `unsupported` or `unverified`; never count skips as passes.
7. Update the canonical `ARCHITECTURE.md` in the same PR as each architectural change, then reconcile README, AGENTS, SECURITY, threat model, config examples, install instructions, command help, package exports, diagrams and archived references. Remove obsolete code, exports, dependencies, config keys, stale docs, broken links and abandoned experiments only after checking all callers and providing migrations where needed.
8. Final report: commit IDs, requirement matrix, test commands and results, before/after measurements, known limitations and rejected alternatives. A requirement is not complete merely because an agent says it is.

### 0.2 Evidence and scope of the baseline

The November 30, 2026 review used the uploaded architecture and selected source files on `main`; it did not run builds, reproduce benchmarks, inspect every file or perform penetration testing. Reconfirm all findings at the implementation SHA. The uploaded doc may lag the code.

| Existing evidence | Implication |
|---|---|
| README reports 31/31 scripted cases (15+10+4+2), 11/11 security cases | Preserve those cases; they are contract evidence, not proof of model coding quality or universal safety. |
| README reports two six-case real-model runs (Nov 2, 2026) using `deepseek-v4.1-flash`: 1/6 and 2/6 full acceptance; independent verifiers 6/6 both; reported zero permission violations/escapes | Investigate policy-denied commands and incomplete tool lifecycle; distinguish correct denial from a harness bug. No stable baseline yet. |
| CLI `--version` cold p50 499 ms / p95 1,038 ms; `providers list` p50 244 ms / p95 268 ms; 10k repo-map cold p50 2,974 ms / p95 3,530 ms, warm p50 386 ms / p95 449 ms | Actual reported dev-host evidence, not independent measurements; optimize startup and warm indexing, preserve cold-map performance. |
| `GroundingTracker` compares mtime, ctime and size; existing FileStore journals and atomically writes | Extend with stronger identity, commit preconditions and crash reconciliation; do not replace with weaker mtime-only checks. |
| `agent-core/src/scheduler.ts` uses shell prefix patterns and lexical paths for some parallelism | Not proof of read-only behavior or underlying file identity. Replace classification and conflict logic. |
| `shell/src/sandbox.ts` permits broad reads on POSIX; Windows `windows-appcontainer` label currently maps to Job Object containment | Critical capability mismatch; genuine isolation or disable unsupported shell capabilities in safe mode. |
| `context/src/manager.ts` / `agent-builder.ts` use system-role summaries; compactor calls a provider | Separate generated memory authority and account for compaction usage. |
| `agent-core/src/usage.ts` default token ceiling 50,000,000; unknown pricing can appear zero; inspected loop checks after a completion | Implement preflight reservations and trustworthy usage reporting. |
| MCP client has guarded fetch, stdio and Streamable HTTP | Retain and strengthen; desktop parity and subprocess isolation need verification. |
| CI has Linux, Windows, macOS, Rust, desktop packaging; some checks skipped for PRs; Linux sandbox probes run privileged containers | Strengthen PR coverage, isolate privileged jobs and create signed release gates. |
| README references `improvement.md` (returned 404 in review) and advertises HTTP/chat gateways | Verify repository state, remove stale claims, gate non-core surfaces. |

## 1. Target architecture and technology decisions [ENG-01]

Helion is a local-first, model-independent, evidence-oriented coding agent runtime. No mandatory account, hosted proxy, GPU, cloud server, or database service. BYO cloud provider or optional local inference. Retain a headless core, terminal and desktop as first-class clients and a narrow headless SDK. Tauri uses a Rust native shell with a React/TypeScript webview; do not mistake it for a fully native Rust GUI.

```mermaid
flowchart TD
    TUI[Ink CLI and direct stream renderer] --> RT[Runtime host / authenticated IPC]
    GUI[Tauri Rust shell + React] --> RT
    SDK[Headless SDK / JSON output] --> RT
    RT --> ORCH[Agent state machine and task scheduler]
    ORCH --> CTX[Context compiler and repository intelligence]
    ORCH --> MODEL[Provider gateway / adaptive profiles]
    ORCH --> AUTH[Authorization and execution broker]
    ORCH --> V[Verification engine]
    AUTH --> FS[Transactional FileStore]
    AUTH --> SH[OS sandbox / process broker]
    AUTH --> NET[Network and credential broker]
    AUTH --> MCP[Isolated MCP workers]
    ORCH --> DB[(SQLite state and durable journal)]
    FS --> DB
    V --> DB
    MODEL --> LLM[Cloud APIs or local inference]
    RT --> OBS[Local traces and evaluation events]
```

| Area | Decision |
|---|---|
| Agent control, adapters, policy orchestration | TypeScript; strict types, exhaustive unions |
| Runtime/build | Bun workspace and compiled binaries; declare supported Node/Bun execution paths and test both if advertised |
| Terminal | Ink + React, existing direct-buffer `--stream` and TypeScript fallback |
| Desktop | Tauri 2 + Rust shell, React/Vite, Monaco or existing editor; do not replace unnecessarily |
| Native | Rust for platform isolation, safe OS handle operations and proven CPU hot spots; N-API only after profiling |
| IPC | Versioned MessagePack over Unix domain sockets / Windows named pipes; authenticated and bounded |
| State | Existing SQLite WAL + durable mutation journal; no distributed database |
| Tool validation | JSON Schema draft-07 / AJV-compatible validation, inspect actual registry path and enforce one authoritative validator |
| Repo intelligence | Existing BM25, symbol map and LSP; incremental indexing, Tree-sitter where useful, optional local embeddings |
| Testing/observability | Vitest, Cargo, property/fuzz tests, local structured traces and optional OpenTelemetry export |

Preserve provider SDK isolation, no `any`/unsafe double casts in agent-core, no UI-specific events in core, one shared agent builder, tagged unions for ToolResult and AgentEvent, permission checks and schema validation before execution, FileStore-mediated managed edits, and independent verifier oracles. The execution broker is the mandatory boundary for external effects; OS restrictions apply independently of model authorization. An explicitly trusted unsafe developer mode must not be advertised as sandboxed or silently enabled.

### 1.1 Code ownership and dependency boundaries [ENG-02]

Use actual existing paths, not a directory rewrite. Recommended owners:

| Existing owner | Responsibility after update |
|---|---|
| `packages/agent-core` | State machine, tool-call lifecycle, scheduler, budget and provider interfaces; split large internals by responsibility |
| `packages/daemon` | Runtime lifecycle, workspace lease, authenticated local IPC, reconnect/replay; optional embedded host for one-shot runs uses identical execution contracts |
| `packages/context` | Context compiler, provenance, structured task memory, compaction and shared builder |
| `packages/tools`, `fs`, `shell` | Typed actions and results; managed transactions, controlled execution |
| `packages/security`, `permissions`, `sandbox-helper` | Trust, authorization, OS policy and native helper, credential/network mediation |
| `packages/sessions` | State transitions, journal recovery, checkpoints, audit, migrations |
| `packages/provider-*` | Wire adapters and capability discovery; do not pass executable tool implementations to remote APIs |
| `packages/rag`, `repo-map`, `lsp`, `native` | Code intelligence, cache/index/render performance; shared interfaces and fallback parity |
| `packages/mcp` | Server trust and lifecycle, tool mediation and transports |
| `packages/verification` (new if independent boundary needed) | Acceptance criteria, evidence and deterministic verification, without importing UI |
| `packages/cli`, `packages/ui`, `apps/desktop` | Presentation, commands, event projection and user controls |
| `evals/reliability` (new), existing eval suites | Independent failure injection and reproducible evaluations |

If cycles exist between packages, move shared contract types to the smallest appropriate owner or a minimal contracts module only if required. Enforce allowed imports in CI using a dependency-graph check (not just SDK grep); prohibit native/UI packages from becoming core dependencies. Use one canonical provider/permission/event protocol and one shared construction path across CLI, `helion run`, sidecar, daemon and supported SDK. Keep pure rendering helpers shared, DOM and Ink components separated. Do not make a daemon mandatory for simple CLI startup; acquire the same workspace lease through whichever host owns the run.

## 2. Security architecture — P0 release blockers

### 2.1 Threat model and trust boundaries [SEC-01]

Create `THREAT_MODEL.md` and `SECURITY.md`. Assets: provider credentials, host files, workspace changes, local session DB and journals, policy grants, IPC tokens, model prompts and release signing material. Threats: malicious repositories/dependencies, indirect prompt injection, untrusted model responses, hostile MCP servers, local unprivileged processes, malicious file aliases, accidental destructive commands, resource exhaustion and compromised distribution artifacts. State assumptions (same-user malware/admin or kernel compromise is not fully preventable; a worktree is not a sandbox). Define data flows, trust levels, supported platforms, failure behavior, mitigations and residual risks.

Enforce deny by default for unknown effects and invalid security config; fail closed when an advertised isolation capability cannot be established. A provider, user-provided tool, project config, generated plan, model output, plugin or UI cannot grant itself privileges. Separate model instruction authority from executable permissions. Never interpret text filtering alone as security enforcement.

### 2.2 OS-enforced execution isolation [SEC-02]

Replace broad host exposure with a minimal runtime filesystem view. Start with read-only approved toolchains and libraries, writable per-run temp and workspace/worktree, explicit caches where needed, and no sensitive host mounts. Canonicalize paths; protect home secrets, SSH/GPG agents, cloud/Kubernetes credentials, browser profiles, shell histories, sockets, Docker/host control sockets, and Helion state. Use clean environment, controlled HOME/TMP, remove inherited sensitive file descriptors, and constrain subprocess trees. Deny network by default; use broker or explicit approved scoped egress. Do not claim domain-scoped egress if the platform backend only provides all-or-nothing network access.

| Platform | Required engineering |
|---|---|
| Linux | Keep Bubblewrap; replace broad root `--ro-bind / /` with explicit mounts. Private pid/ipc/uts/user/mount and network namespaces as policy requires; isolated `/proc`, `/dev`, `/tmp`. Drop unnecessary capabilities, apply appropriate seccomp restrictions and cgroup/rlimit limits where supported. Validate distribution user-namespace availability and report unavailable instead of weakening host policy. |
| macOS | Keep Seatbelt only while demonstrably supported; deny default and broad reads, whitelist actual toolchain/runtime paths, prevent sensitive reads/writes and disallowed network. Investigate supported long-term native isolation or optional isolated VM if Seatbelt becomes unavailable. Do not ship a new privileged helper or undocumented fallback without review. |
| Windows | Rename current backend to accurately indicate Job Object/process containment; migrate old config explicitly, never silently imply AppContainer. Implement genuine AppContainer/low-privilege sandbox with correct ACLs, restricted token, network capabilities, Job Object resource/lifecycle limits, handle and environment isolation; alternatively offer a verified isolated Linux/VM runner with explicit file/network boundary. Until tested, safe mode refuses commands needing unverified FS/network containment; read-only managed tools may remain available. |

Use per-platform capability probes that demonstrate actual filesystem read/write, network, process tree and resource enforcement, not just executable availability. Expose `enforced / not enforced / unavailable / unverified` by capability. Establish compatible toolchain profiles (JS, Python, Rust, Git) with explicit mounts; do not solve incompatibility by exposing the entire home directory. User-approved exceptions are narrowly scoped, time-limited and audited.

Resource budgets: wall clock, CPU where supported, RAM, max process count, output bytes, temp/disk quota, and run-wide cancellation. Kill and reap descendants on timeout, cancel, IPC disconnect (according to run policy) and runtime shutdown; test orphan prevention. If hard enforcement is unavailable, show limitation and reject workloads requiring it. Ensure sandbox helper paths/binaries are trusted and validated; never execute a repo-controlled binary as a security helper.

Acceptance: on each advertised safe-mode platform, independently verify outside-workspace secret reads/writes are blocked, disallowed networking fails, approved test toolchains run, process descendants terminate, and resource ceilings are respected. No escape result can be marked pass on a skipped probe.

### 2.3 Capability authorization and action broker [SEC-03]

Extend existing `PermissionEngine` rather than create a second engine. Tools declare structured effects and resource scopes; validation of args and computed actions happens before any execution. Example contract (adapt naming to actual types):

```ts
type ActionIntent = {
  runId: string; workspaceId: string; tool: string;
  kind: 'fs.read' | 'fs.write' | 'process.exec' | 'net.request' | 'mcp.call' | 'git.operation' | 'credential.use';
  resource: string; argumentDigest: string; policyVersion: string;
};
type Authorization = { intentDigest: string; expiresAt: number; scope: 'once' | 'session' | 'always'; decisionId: string };
```

Authorization is runtime-issued and bound to canonical workspace, exact normalized action/arguments, identity and policy version. Validate immediately before side effects, invalidate on policy change, enforce single-use grants, and require reapproval when intent changes. Preserve deny precedence and distinguish user decisions, trusted defaults, explicit operator config and untrusted repo configuration. Persist user-level permanent grants with restrictive permissions; never let project config authorize more than the operator. Show rule source and reason in CLI/Desktop. No-handler `ask` is deny in unattended mode unless explicit trusted policy says otherwise.

Model schemas describe capabilities, not internal callbacks. Shell commands are arbitrary code: never classify by name or prefix as a security guarantee. Prefer structured executable/argv and narrow Git read tools; shell syntax requires sandbox and explicit policy. Separate Git read, stage, commit, branch, push and network permissions. Hooks, custom commands, plugins, LSP servers, package-manager scripts, MCP stdio and delegated agents must not bypass the broker. No raw `exec` for model/project-controlled commands. Plan mode advertises only permissible read-only tools and cannot mutate by hidden calls.

Acceptance: tampered args, stale grants, concurrent approvals, policy reload, no handler, nested delegation and tool-declared action mismatches all fail safely; allowed actions remain useful. Audit each decision and actual effect. Redact sensitive values.

### 2.4 Workspace trust, prompt provenance and memory [SEC-04]

Default new projects to untrusted read-only analysis. Explicit operator trust permits configured execution, not unlimited access. Project permissions, MCP configs, custom command shell interpolation, skills and rules are inert until their trust/scope is evaluated; trust is keyed by canonical workspace and reviewed config digest. Do not auto-execute project configuration just because a folder was opened. Revoke trust or re-prompt on security-relevant changes.

Instruction hierarchy: runtime security policy (enforced externally), explicit user task, approved project conventions, generated summaries/memory (fallible), repository/web/tool/MCP data (untrusted). Represent generated summaries in structured lower-authority context rather than unrestricted system instructions; use provider-compatible delimiters/roles but never depend on the delimiter alone. Attach origin, path/line, content digest and trust labels; preserve user constraints verbatim outside compaction. Do not promote tool or file instructions to privileged policy. Persist project-rule changes only through a reviewed diff and explicit authorization; no automatic durable memory from untrusted inputs.

Before sending model context or exporting records, enforce configured secret/path exclusion, scan likely secrets and redact/block per policy; explain exclusions without echoing secrets. Cover RAG, repo map, LSP, attachments, images, shell logs, compaction, MCP results and exports. BYO cloud mode must disclose what leaves the device and which destination receives it; local-only mode must prohibit unintended cloud fallback. Test adversarial repositories/tool responses attempting to change policy or leak secrets.

### 2.5 Filesystem correctness and race resistance [SEC-05]

Keep `GroundingTracker`, validated exact/normalized search-replace, atomic writes and undo checks. Add content digest/size/file identity (where supported) for critical edit preconditions; record version from the exact bytes read, not a later unrelated stat. Validate the expected version again at commit. External edits, aliases, case-folding behavior, symlink/reparse points, hard links, junctions, device paths, UNC and inaccessible ancestors require explicit handling. Do not treat all failed `lstat`/`realpath` as absence; distinguish ENOENT and fail closed on permission/IO ambiguity.

Move security-critical path traversal/commit to handle-relative OS operations where practical (Linux openat2 or component-wise safe traversal, platform-equivalent handles on Windows/macOS); avoid check-then-use races. Where robust guarantees are unavailable, restrict the feature and disclose limitations. Use exclusive temp creation, restrictive permissions, same-directory atomic rename, preserve mode/ownership as supported, sync file and parent where durability requires, and clean temp artifacts. Workspace locks serialize Helion operations but cannot stop external editors; conflict detection must still work. Do not promise a universal atomic CAS on a host filesystem if not implemented; test competing external modifications.

Separate managed FileStore mutations (journaled) from shell/external effects (observed, constrained and explicitly classified). Test changed bytes with same length/time, aliases, simultaneous writes, interrupted commits, journal failures and undo conflicts.

### 2.6 MCP, extensions and network/credential broker [SEC-06]

Keep existing guarded fetch and Streamable HTTP. Add per-server approval, version negotiation, stable tool IDs with server namespace, schema validation and fingerprinting, change reapproval, response/output caps and cancellation. Treat server descriptions/results as untrusted. Support the applicable MCP transport/auth spec with pinned SDK versions and contract tests; do not assume every new specification feature works. Retain legacy SSE only when needed and documented. Backoff reconnect for safe idempotent operations; never automatically repeat a non-idempotent MCP action after uncertain failure.

Stdio servers execute through the same isolation policy in separate workers/processes; limit env, filesystem, CPU/RAM, child processes and network. No automatic package download/launch from project config. Provide approved version/digest and provenance. Remote MCP requires explicit endpoint and authorization; use least privilege scoped OAuth/credentials as applicable. Guard redirects, DNS/IP resolution, IPv4/IPv6 and DNS rebinding; validate actual connection target and protect loopback/private/link-local/metadata networks unless a separately approved local provider or server needs a narrow exception. Do not pass provider credentials to MCP. Enforce proxy/egress restrictions at actual network boundary rather than assuming URL validation alone is sufficient.

Credentials: macOS Keychain, Windows Credential Manager, Linux Secret Service; explicit env references remain supported for CLI/CI. Never silently persist plaintext when a keyring is unavailable; use session-only/env fallback with notice. Separate provider auth, MCP auth and IPC token; strip secrets from spawned process env, argv, logs, telemetry, transcripts, memory, diagnostics and export. Prevent raw secret lookup by models. Use credential handles, not raw secrets, at authorized network boundary. Scan/redact before persistence where possible; avoid logging response bodies by default. Define key rotation, revocation and deletion.

### 2.7 IPC, native desktop and local service security [SEC-07]

Keep existing UDS/named-pipe MessagePack and handshake. Add protocol version, strict runtime schema validation, frame size/depth limits, bounded queues, authentication timeouts, connection quotas and command/run authorization. POSIX socket parent 0700 and appropriate socket permissions; Windows explicit pipe ACL and same-user restrictions. Generate per-host secret, never argv/logs; prefer inherited private channel/handle when feasible, remove `HELION_IPC_TOKEN` from descendants. Authenticate before events, state or actions are exposed; reject unauthorized second clients or support explicitly authenticated scoped clients only. Prevent cross-workspace/session actions and replayed grant messages.

Tauri: least-privilege capabilities and command allowlist; audit Rust command arguments, file access and sidecar launch paths, prevent arbitrary remote navigation and untrusted origins from invoking IPC, sanitize Markdown/HTML and links, prevent external image loading by default or require consent (avoid tracking/exfiltration), retain strict CSP without broad `unsafe-eval`/remote script access. Validate renderer inputs and terminal escape/control sequences. No arbitrary shell plugin access from webview. Test malformed frames, unauthenticated requests, oversized inputs, invalid IDs, disconnects and sidecar crashes.

HTTP and chat gateways are not initial supported surfaces unless separately audited. Disable exposure by default; if retained as experimental code, bind loopback, require authentication, protect against CSRF/DNS rebinding/origin abuse, rate-limit and apply the same policy. Never expose a public remote shell by default.

## 3. Durable runtime and execution correctness

### 3.1 Explicit task state machine [RUN-01]

Extend existing loop; preserve ReAct-style tool use and plan/checkpoint behavior without importing LangGraph/Temporal. Distinguish session (conversation), run (invocation), task (goal), step (work unit), attempt (retry) and action (side effect). Persist legal transitions and reasons. Suggested states: `created -> analyzing -> planning -> awaiting_approval -> executing -> verifying -> checkpointed -> completed`; alternate terminal states `partial`, `failed`, `cancelled`, `budget_exceeded`, `max_steps`, `unverified`; recovery state `interrupted`/`needs_reconciliation`. Short read-only requests may skip planning/verification stages but may not falsely claim verified code changes.

Persist exact task/acceptance criteria, plan revision, active step, model/profile, grant IDs, budgets, workspace identity and verification evidence. Pause/resume at safe boundaries; revalidate policy, workspace version and provider compatibility on resume. Approval waits are durable but expired grants are never replayed. Cancellation propagates to model calls, compaction, subprocesses, MCP, LSP and child agents. Return one terminal outcome per run, with complete tool lifecycle events or explicit aborted/unknown status. Failed verification triggers bounded repair/replan only if within budget and user scope. A model finish reason `stop` is not proof of correctness; max-token output without completion is partial, not successful.

### 3.2 Versioned event protocol and runtime host [RUN-02]

Keep `AsyncIterable<AgentEvent>` as the interface. Add a versioned envelope (`schemaVersion`, `sessionId`, `runId`, `sequence`, `timestamp`, `correlationId`, optional parent/span ID, typed event). Durable sequence is monotonic within run; do not require global ordering across runs. Persist important transitions, permission decisions, action intents/results, budget reservations and verification evidence before reporting success. Batch/coalesce ephemeral text/thinking/render deltas separately, allow reconnect to rebuild transcript from committed snapshot plus later events. Do not persist hidden provider reasoning unnecessarily; respect provider storage policy for opaque continuation data.

Use bounded queues/backpressure, cancellation and fair multiplexing. A slow UI must not stall execution indefinitely or cause unbounded memory; keep durable events retrievable, coalesce deltas and signal resync. Consumers negotiate versions; unknown event types degrade safely with clear diagnostics. One shared event projection for CLI, desktop and SDK. Define replay as reading historical events, not re-executing tools. Fault-inject disconnects, duplicated frames, ordering gaps, corrupted events and runtime restarts.

### 3.3 State storage, journaling and crash recovery [RUN-03]

Keep SQLite WAL and existing JSONL hybrid if beneficial. Add transactional records for runs, tasks, transitions, action intents/results, checkpoints, grants, budget ledger, context manifests and verification reports. Version schemas and migrate with backups; reject unsupported future schema. Use workspace-scoped single writer/lease with owner PID + process identity, heartbeat, stale-owner checks and safe takeover; do not steal a live lease merely on elapsed time.

For managed mutations: durable intent with pre/post digest and operation ID, atomic file operation, durable applied marker, verification record. Journal flush must be idempotent (unique operation ID, durable insert before truncation), reconcile duplicates/torn tails and crash between phases; fsync durability of append/truncate/rename as required. SQLite `synchronous=NORMAL` is not a power-loss guarantee; use appropriate durability mode for critical commits or clearly define weaker guarantees. Bound journal growth, cap artifacts, offer retention/pruning and vacuum off hot paths, protect state file permissions. A failed durable intent prevents managed mutation; persistence failure should not silently produce success.

On restart reconcile pending effects with observed state; never automatically rerun unknown shell commands, Git push, remote writes or MCP mutations. Mark external side effects `unknown` and ask operator if needed. Resume with actual observed workspace and user intent. Undo only when post-image matches; redo only against expected pre-image. External effects cannot generally be undone; label them. Test crash at every boundary, full disk, read-only state dir, migration failure, JSONL corruption, interrupted import/export and concurrent hosts.

### 3.4 Safe scheduler and isolated workspaces [RUN-04]

Replace name/prefix-based parallel classification with explicit effect descriptors, resolved canonical resource sets and dependency checks. `glob`/`grep` over overlapping directories conflict with writes; unknown effect or broad scope serializes. Arbitrary shell is sequential by default; only verified structured read-only invocations may parallelize with compatible reads. Use bounded worker pools, lock ordering and cancellation; ensure results serialized into provider history in protocol-valid order while UI may show completion order. Parallel agents share atomic budget and policy, not a writable working tree.

Implement optional isolated Git worktree mode (Forge in companion) with pinned base SHA, own run directory and sandbox policy, no implicit push/commit, explicit handling of dirty/untracked files (never stash/reset user work without permission), restricted access to shared Git metadata/hooks/config and no reliance on worktree as security boundary. For stronger isolation use independent copy/clone or restricted Git broker as appropriate. Capture full resulting patch including shell-generated changes; distinguish untracked/binary changes, permission changes, and external side effects. Apply only after review against expected base; conflict-safe merge/apply, do not overwrite user edits. Non-Git projects use managed isolated copy or clearly unsupported mode. Cleanup only Helion-owned resources; keep failed workspace if user wants inspection. For V1, single writer per canonical workspace; concurrent independent worktrees only after isolation and scheduling tests pass.

### 3.5 Loop control and bounded execution [RUN-05]

Enable safe loop detection by default, with configurable limits. Track repeated failures, normalized intent hashes, no-progress indicators (workspace and evidence state), repair cycles, repeated compactions and policy denials. Do not treat every repeated read as failure. On repeated denied or invalid action, provide a structured explanation and permissible alternatives without automatic privilege escalation. Bound max steps, tool calls, retries, output and total wall time, including child agents. Preserve stale-context pruning, edit ghost previews and cancellation salvage; ghost edits are never committed, and speculative reads remain off until proven safe/useful. Distinguish timeout, user cancel, rate limit, provider error, permission denial and invalid args in typed errors.

## 4. Model gateway and adaptive harness

### 4.1 Provider protocol modernization [MOD-01]

Keep Anthropic, OpenAI-compatible (including Groq, OpenRouter, Ollama, vLLM, LM Studio, custom endpoints) and prompted fallback. Add native OpenAI Responses adapter alongside Chat Completions; map typed items, tool results, finish states and provider-specific opaque continuation/reasoning metadata. Respect provider constraints on signatures, identifiers and ordering; preserve required metadata without exposing it as privileged instructions. Version adapter capabilities: native/prompted/no tools, stream protocol, context/output limits, images, structured output, parallel tools, cache/token count, local/cloud, usage reporting and continuation requirements. Support model listing or user override; no guessed capability or stale hard-coded default silently chosen.

Validate stream lifecycles: start/delta/end, unique IDs, interleaving, incomplete JSON, malformed chunk, usage arriving after finish, disconnect, duplicate terminal events, partial text, cancellation. Never execute a truncated/incomplete tool call; repair only within bounded retries. Prompted fallback uses strict streaming parser and validated schemas, never executes quoted code examples as tool calls without unambiguous protocol framing. Reject oversize/deep payloads. Use bounded exponential backoff+jitter for transient errors, respect retry-after, no automatic retries of ambiguous side-effectful work. Ensure model failure does not leave dangling approvals or invalid history. Use captured/sanitized fixtures and simulated streams; test actual provider only with authorized credentials. Preserve prompt caching on stable prefixes, verify actual SDK/transport pooling works in shipped runtime, and update deprecated adapters only against supported APIs.

### 4.2 Adaptive profiles and model routing [MOD-02]

Introduce versioned declarative profile schema in existing provider/config/context boundary. Profiles control token allocation, tool schema subset, planning style, validation/repair, parallelism, retrieval depth, compaction threshold, output size, verification frequency and retries. Profiles must not loosen security or skip required verification. Use conservative defaults for unknown/small models, adaptive defaults for proven native-capability models, explicit user override and resolved profile inspection. Keep cloud and local routing user-controlled; no automatic cloud escalation from local-only. Optional cheap/small provider for bounded delegation or summarization only with consent, independent context and shared budget; preserve user confidentiality and accurate pricing. Compare profiles with same model/tasks/budgets; no unsupported claims of frontier parity.

### 4.3 Budget accounting and reservations [MOD-03]

Replace post-response-only limit behavior with shared atomic reservation before every model call, including compaction, retry and delegation. Estimate input (including tool schemas, images and provider overhead), reserve max output and worst-case known rate; reduce output cap or reject if insufficient. Reconcile actual usage and refund unused reservation; track uncertain billed requests conservatively. Record model-specific cache-read/cache-write, uncached input, output and reasoning tokens where reported; prevent double-counting across adapters. Unknown cost is `unknown`, never silently $0; distinguish local inference (no API bill does not imply zero compute cost), estimates and provider-reported amounts. Hard financial limits require known pricing or explicit operator policy. Avoid permissive 50M default; choose documented conservative per-run defaults via configuration and measured reference workloads, with clear user overrides. Track time/tool/retry/resource budgets in same ledger and expose remaining/reserved/spent values. Fail safely if usage unavailable; do not promise exact provider invoice matching. Test concurrent children, compaction, aborts, missing usage, unknown price and preflight budget denial.

## 5. Context compiler and repository intelligence

### 5.1 Context compilation and provenance [CTX-01]

Evolve `packages/context` rather than create unrelated memory stack. Inputs: exact user goal/acceptance criteria, trusted rules, repo map, retrieval, changed files, Git state, LSP diagnostics, current history and task memory. Compile in ordered stages: classify trust -> normalize and deduplicate -> rank by task and dependency relevance -> reserve output capacity -> fit context -> produce provider-specific request. Budget per section based on actual model context; validate full serialized request near limit, use exact provider count only when supported and beneficial. Preserve mandatory instructions and required tool-call/result pairs; do not silently drop user constraints. If context cannot fit, narrow scope or return explicit overflow. Keep cached prompt prefixes stable where compatible with dynamic tool selection; never prioritize caching over correctness.

Emit a versioned context manifest with request ID, source IDs/paths/line ranges/digests, trust, inclusion/exclusion/truncation reasons, token estimates, cache status and optional redacted excerpt. Record actual adapter-level included data or note provider transformations. User pins/exclusions, ignore rules and secret policy apply across RAG, map, LSP and attachments; exclusions override pins. Manifest may be inspected locally; do not leak sensitive excluded content through it. Store metadata by default, full sensitive prompt capture opt-in only.

### 5.2 Repository indexing and retrieval [CTX-02]

Keep offline BM25 as default; preserve optional local embeddings and explicit degradation warnings. Add syntax-aware Tree-sitter chunks for supported languages (function/class/module boundaries), fallback to bounded line chunks for unsupported/parse failure. Include symbol names, paths, ranges, import/reference relationships, tests and content digests. Combine lexical relevance, symbol match, dependency graph proximity, changed-file context and test relation; calibrate weights using retrieval evals rather than arbitrary scores. Add change-impact analysis for targeted tests. Retain LSP for richer semantic queries and diagnostics, isolated per workspace with trusted server launch and bounded latency.

Persist an incremental local index keyed by workspace identity, file content digest, parser/index version and ignore policy. Initial scan bounded by file count, bytes, depth, binary detection and time; skip generated/vendor/ignored/sensitive files. Use watcher events with debounce and coalescing, handle rename/delete, overflow and missed changes with bounded rescan; validate cached files before model use. Index atomically by generation, never serve stale data as current; user can inspect/rebuild. Use an inverted index with document frequencies, posting lists and top-k heap, not full scan for every BM25 query; consider SQLite FTS5 if supported in all shipped runtimes or existing TS posting index, benchmark before choice. For optional embeddings batch requests, cache by chunk digest + model/version, enforce disk/memory quotas and offline privacy; keep flat exact search for small corpora, consider persistent approximate index only if measured benefit and recall acceptable. No mandatory external vector DB. Ensure lexical mode does not load embedding dependencies.

Acceptance: update one file without full rebuild, delete/rename removes stale hits, ignore policy invalidates index, equivalent results across cold/warm, retrieval relevance measured (Recall@k/MRR), and fallback explicitly reported. Test 1k/10k/50k files and 100k chunks; large monorepos degrade gracefully instead of unbounded memory.

### 5.3 Structured memory and compaction [CTX-03]

Separate working memory (active evidence), task memory (exact requirements, decisions, progress, failures), approved project memory (rules), and historical memory (verified runs). Use runtime events to update structured state; summaries are fallible and carry references to source records. Preserve exact acceptance criteria and explicit constraints in immutable task fields; preserve tool pairs and provider continuation metadata. Store original history locally with retention controls and permit bounded retrieval. Track summary lineage, stale evidence, compaction reason and version. Summarizer gets no executable tools; redact context and account for its usage through reservations. Validate output size/format and fall back safely; no repeated compaction loop. Show compaction in Lens with before/after counts and source references, not raw hidden reasoning. Test long sessions, instruction retention, secret exclusions, summary poisoning, overflow and interrupted compaction.

## 6. Performance engineering — actual optimizations, not cosmetic metrics [PERF-01]

Performance work is mandatory. Establish baseline and profile first, then implement improvements below in existing owners. Use CPU profiles, heap snapshots, event-loop lag, flamegraphs, I/O counts and runtime traces on release binaries. Measure user-visible latency and task success, not just microbenchmarks. No benchmark-only code path, disabled security, removed verification or fake fast path. Separate network/provider latency from local overhead; compare same task/model/settings/security, report environment and raw artifacts.

| Hot path | Required optimization | Evidence / guardrail |
|---|---|---|
| CLI boot | Parse lightweight flags before importing provider SDK, Ink/React, LSP, RAG, tokenizer and native addon. Lazy import only when needed; no DB/index/network on `--version`/`--help`; remove sync initialization; cache validated config metadata; start expensive interactive tasks after first usable frame. Inspect Bun compiled bundle and platform cold behavior. | Cold process startup, first usable frame, loaded modules, peak RSS; preserve CLI behavior. |
| Runtime lifecycle | Optional reused daemon for repeated interactive calls; no mandatory daemon for one-shot. Reuse provider client, DB connection, repo index and worker pools within bounded lifecycle; idle suspend/close unused services. | Warm attach latency, idle RSS/CPU, clean shutdown, no duplicate runtime ownership. |
| Repo map/index | Incremental hash-based invalidation, persistent symbol graph, bounded parallel traversal/parser workers, batched disk IO, incremental graph updates and top-k selection. Use fast directory walking where existing dependencies support it. | Cold/warm/one-file-update time, files processed, index size and relevance parity. |
| Retrieval | Inverted postings, efficient term frequencies, candidate filtering, cached query normalization, top-k heap; optional embeddings cached/batched. | Query p95 at 100k chunks, memory, Recall@k and MRR. |
| Context | Memoize token counts by digest + tokenizer version, reuse unchanged prompt fragments, maintain incremental history accounting, remove stale duplicates, cap tool output with accessible full local artifact, reserve completion tokens and selectively advertise tools. | Context assembly p95, prompt tokens, cache-hit rate, success; no omitted mandatory constraints. |
| Provider | Reuse TLS/client connections, handle backpressure, bounded retries, parse chunks incrementally, avoid string concatenation/quadratic copies and repeated JSON parse; model-specific cache prefixes, exact count only near limit. | Time-to-first-token separately from local processing, decode overhead, token usage and request count. |
| Tools/scheduler | Parallelize provably independent reads and writes with bounded workers, avoid redundant stat/read where safe, batch diagnostics, prefer targeted tests after changes with full verification when required. | Tool p95, throughput, no races/permission bypass. |
| Storage | Prepared statements, indexed queries, batched noncritical journal flushes, idempotent recovery, bounded WAL/checkpoints, streaming artifact access, defer maintenance when idle. | Append/flush/load p95, disk footprint and crash durability. |
| TUI | Preserve direct-buffer stream path and TS fallback; coalesce deltas at frame cadence, incremental markdown/diff parsing, virtualized transcript, bounded scrollback/cache, stop idle animation timers. Handle slow stdout drain and large tool output. | Frame p95, dropped/coalesced deltas, CPU/RSS, terminal correctness. |
| Desktop IPC/UI | Bounded batch of ephemeral deltas, stable event projection, virtualized long transcript, worker for expensive diff/index views, lazy panels, backpressure/resync. Keep durable events timely. | IPC roundtrip, frame time, first usable UI, memory on 10k events; no lost durable events. |
| Native acceleration | Profile TS first; move only demonstrated CPU bottlenecks (e.g. safe handle ops, parser/tokenizer/renderer) to Rust with batched FFI, cross-platform build and fallback parity; do not rewrite all logic. | Same fixture outputs, reproducible speed/RSS improvement and packaging success. |
| Resource efficiency | Bound index/cache/history/stream buffers and pool concurrency; release file handles/processes; avoid eager embeddings or LSP per workspace; idle shutdown. | 30-min idle soak, long-session memory plateau, cancellation and leak tests. |

### 6.1 Performance budgets and release measurement [PERF-02]

Targets are proposals; do not present as achieved. The existing architecture had stricter 200 ms CLI cold p95; retain it as stretch goal, use 300 ms p95 as proposed preview gate on documented reference hardware. If a target is infeasible on an OS, publish measured value and reason, obtain owner-approved exception, do not quietly loosen it. Define cold as fresh process, report OS filesystem cache state separately; warm means explicit prebuilt valid index. Record OS, architecture, CPU/RAM/storage, Bun/Node/Rust versions, release build, commit, dataset, sample count and security profile. Use sufficient repetitions (e.g. at least 30 startup/tool/index samples; report all samples and p50/p95), separately report variance and no outlier deletion without justification.

| Metric | Proposed target / method |
|---|---|
| CLI cold `--version` | p95 <=300 ms preview; stretch <=200 ms; reported baseline 1,038 ms |
| Interactive first usable frame | Measure separately; aim <=1 s p95 on reference host, not dependent on full index |
| Desktop cold startup | <=1.5 s p95 to usable UI, report sidecar readiness separately |
| 10k-file repo map | <=5 s cold / <=200 ms warm p95; baseline 3,530/449 ms |
| Single-file incremental map/index | Aim <=100 ms p95 for representative small changes; report parser/graph cost separately |
| BM25 query, 100k chunks | <=100 ms p95, quality non-regression |
| File read / 10k-line edit | <=50 ms / <=100 ms p95 under stated fixture/disk conditions |
| Journal append | <=5 ms p95 hot path where durability semantics allow; report durable sync separately, never trade safety for number |
| Local stream processing | Existing first-chunk local budget <=1.5 s p95 excluding network/provider generation; measure local overhead separately and aim <=50 ms per chunk batch |
| Context assembly | Proposed <=150 ms p95 for representative 32k-token context with warm index; measure separately for cold and 100k context |
| Compaction | Existing goal <=10 s p95 100k -> 5k tokens, model-dependent; report local overhead and provider latency, preserve exact requirements |
| TUI/Desktop frame work | <=16 ms p95 on reference workload, report frame drops under stress |
| Local IPC | <=5 ms p95 for bounded small request/response; separately measure bulk throughput |
| Cancellation | Aim <=250 ms to acknowledge, <=2 s to reap owned processes under supported conditions; separately report provider cancellation |
| Idle resource use | Target <=1% of one CPU core sustained and stable memory; establish explicit RSS budget per surface from baseline and reduce at least 20% where baseline exceeds practical limits; report native vs JS memory |
| Task efficiency | Same-model A/B: no correctness/security regression; target >=15% median token or cost-per-success reduction on a representative workload, measure uncertainty and exceptions |

Add/extend `bench:cold-start`, `bench:repomap-10k`, plus context, retrieval, scheduler, journal, render, IPC, memory/soak and cancellation scripts. Bench synthetic fixtures (1k/10k/50k files) and representative real repos with pinned revisions. Compare same commit build modes and native/TS fallback, include Windows/macOS/Linux where shipped. Store JSON artifacts; regression gate only stable metrics on controlled runners, avoid noisy timing gates on arbitrary CI. Do not claim optimization when confidence intervals overlap or workload changed. If improvement fails, profile and revise or document explicit tradeoff rather than masking it.

## 7. Local observability [OBS-01]

Extend existing trace/audit infrastructure to structured run/model/context/retrieval/tool/permission/verification spans with correlation IDs, latency, error category, usage and budget events. Adopt compatible OpenTelemetry GenAI semantic conventions with version pinned; local trace store is default. Optional explicit export (OTLP or sanitized JSON) only with endpoint/consent, HTTPS where remote and strict allowlist; no prompts, raw source, secrets or full tool output exported by default. Keep audit records distinct from debugging trace; hash-chain tamper evidence is not protection from a fully compromised local user. Restrictive permissions, retention quotas, clear/delete/export controls and redaction tests. Make runtime timing observable without storing private reasoning or requiring an observability SaaS. Emit health/capability diagnostics for `helion doctor` and UI panels. Never create a telemetry client silently; update TELEMETRY.md when wired.

## 8. Infrastructure and release engineering [INF-01]

No Kubernetes, Redis, Postgres, hosted vectors, mandatory auth, model gateway or paid service. GitHub source -> isolated CI -> verified artifacts -> GitHub Releases -> static docs and optional package channels. User-configured cloud or local providers are independent.

Strengthen existing `.github/workflows/ci.yml` rather than duplicating it. Required PR checks: frozen lockfile install, typecheck core/evals/desktop, lint/format, deterministic + security contracts, selected cross-platform tests, Rust fmt/Clippy/tests, architecture/import checks, desktop capability policy, dependency vulnerability/license audit (`cargo-deny` or equivalent), JS dependency scanning, CodeQL or equivalent static analysis, Gitleaks or equivalent secret scan, parser/path/IPC property/fuzz smoke. Run full native matrix on release candidates, scheduled runs and security-sensitive PRs; do not rely only on Linux for platform code. Pin Actions to reviewed immutable commit SHAs and toolchains/dependencies; use minimal token permissions, no secrets in untrusted fork jobs, protected branches and release environments. Privileged container sandbox tests must run on isolated disposable trusted runners with no signing creds or sensitive mounts; avoid executing untrusted PR code in privileged contexts. Record actual sandbox capability results; do not globally weaken production host policies to pass tests.

Release pipeline: build CLI and Tauri sidecar + Rust native artifacts for explicitly supported OS/architectures; test bundled sidecar path, native helper availability and fallback. Build OS-native installers (macOS DMG/app, Windows MSI/NSIS, Linux DEB; AppImage only when actually built/tested). Sign binaries/installers where required, notarize macOS, produce SHA-256 checksums, dependency SBOM (SPDX/CycloneDX), artifact attestations/provenance and verified update manifest. Use protected signing environment; do not generate dummy signatures. Reproducible build inputs and release notes, version alignment across manifests, verify artifacts on clean machines with no source checkout. Release initially through GitHub Releases after repository visibility/owner approval, then Homebrew/Scoop and other package channels only when working. No claim that planned installation commands already work. If updater is included, verify signature/hash, enforce authenticated metadata and anti-rollback policy, install atomically, back up DB and document recovery. No automatic insecure downgrade. Test fresh install, upgrade, migration, interrupted install and uninstall; preserve user data unless explicitly requested.

## 9. Implementation order and gating

| Phase | Required engineering IDs | Gate |
|---|---|---|
| 1 — Security & correctness | ENG-01/02, SEC-01..07, RUN-04 safety/lease foundation | Supported safe-mode capability probes, policy/IPC/MCP/path tests, no known unresolved critical security flaw |
| 2 — Durable runtime | RUN-01..05, MOD-01/03, CTX-03 | Crash/recovery, provider lifecycle and preflight budget tests; no false completion |
| 3 — Differentiation & performance | MOD-02, CTX-01/02, PERF-01/02, OBS-01; companion product work | Real measurable improvements, context/proof/timeline wired into both surfaces |
| 4 — Distribution | INF-01 and all companion evaluation/release gates | Supported platform packages verified, transparent evidence and known limits |

Security gates override feature deadlines. Required gates must be demonstrated by evidence. If a capability cannot be made safe, disable it in preview rather than fake implementation; record owner approval, specific restriction and follow-up. Do not claim stable production readiness while release blockers remain.

## 10. Source anchors and references

Repository anchors (inspect exact implementation before changing): [README](https://github.com/mahirmlk/helion/blob/main/README.md), [agent loop](https://github.com/mahirmlk/helion/blob/main/packages/agent-core/src/agent.ts), [scheduler](https://github.com/mahirmlk/helion/blob/main/packages/agent-core/src/scheduler.ts), [usage](https://github.com/mahirmlk/helion/blob/main/packages/agent-core/src/usage.ts), [sandbox](https://github.com/mahirmlk/helion/blob/main/packages/shell/src/sandbox.ts), [path jail](https://github.com/mahirmlk/helion/blob/main/packages/fs/src/path-jail.ts), [grounding](https://github.com/mahirmlk/helion/blob/main/packages/fs/src/grounding.ts), [FileStore](https://github.com/mahirmlk/helion/blob/main/packages/fs/src/store.ts), [context manager](https://github.com/mahirmlk/helion/blob/main/packages/context/src/manager.ts), [agent builder](https://github.com/mahirmlk/helion/blob/main/packages/context/src/agent-builder.ts), [MCP](https://github.com/mahirmlk/helion/blob/main/packages/mcp/src/client.ts), [Tauri config](https://github.com/mahirmlk/helion/blob/main/apps/desktop/src-tauri/tauri.conf.json), [CI](https://github.com/mahirmlk/helion/blob/main/.github/workflows/ci.yml). Also supplied `ARCHITECTURE.md` §§1–13.

Design references from the review: [OpenAI Harness Engineering](https://openai.com/index/harness-engineering/), [Anthropic harness design](https://www.anthropic.com/research/harness-design-long-running-apps), [empirical harness research](https://arxiv.org/abs/2609.20804), [model-harness interactions](https://arxiv.org/abs/2610.00917), [agentic harness engineering](https://arxiv.org/abs/2604.25850), [MCP specification](https://modelcontextprotocol.io/specification), [OWASP MCP security](https://cheatsheetseries.owasp.org/cheatsheets/MCP_Security_Cheat_Sheet.html), [Windows AppContainer](https://learn.microsoft.com/en-us/windows/win32/secauthz/implementing-an-appcontainer), [OpenTelemetry GenAI conventions](https://opentelemetry.io/docs/specs/semconv/gen-ai/), [GitHub Actions security hardening](https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions). Verify current version and applicability before adopting APIs; references inform principles, not a mandate to copy another product.
