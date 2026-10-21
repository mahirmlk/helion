# Helion — Branch, PR, and Implementation Rules

> **Purpose:** Working rules for implementing the verified changes in `UPDATE.md` using focused feature branches and reviewable pull requests.
>
> **Supporting documents:** `REPORT.md` is the verification-first audit; `UPDATE.md` is the detailed change register, phased roadmap, acceptance criteria, and unresolved product decisions; `ARCHITECTURE.md` is the architecture reference whose claims must match the actual implementation.
>
> **Audit snapshot:** `REPORT.md` examined branch `feat/tui-backend` at `fdd6aeb` on 2026-10-19. This is historical evidence, not proof of the repository's current state. Re-check the current branch, HEAD, working tree, tests, and source before starting work.
>
> **Status:** Process rules and proposed branch plan only. No item in this file should be understood as implemented merely because it is listed here.

---

## 1. Core working principles

1. **Verify before implementing.** At the start of each task, confirm that the finding from `REPORT.md` still exists at the current HEAD. Record the current code path, relevant tests, and reproduction before changing anything.
2. **Restore a green baseline first.** Do not start broad feature or refactoring work while the repository's test/build baseline is known to be broken. If the baseline cannot be made green, isolate and document the blocker.
3. **Use small, focused PRs.** The branch groups below are workstreams, not permission to put every related change into one enormous PR. Split a workstream further when it touches many unrelated contracts or cannot be reviewed and verified as one coherent change.
4. **Merge incrementally into `main`.** `main` is the intended integration target unless the repository's current contribution policy says otherwise. Merge foundational work first. Start the next dependent branch from the latest `main` after its prerequisites have landed.
5. **Never delete a branch after it is merged.** Merged feature branches are retained as a permanent record of how a change was built, so a reviewer can diff the branch against `main`, re-read its commits, or rebase work onto it. Do not run `git branch -d` / `git push --delete` on a branch that has been merged, and do not prune it during cleanup. Only remove a branch when it was never merged and is explicitly abandoned — and say so in the PR.
6. **Avoid conflicting parallel edits.** The security, provider, agent-loop, persistence, and surface-parity work may touch the same core files. Do not run competing branches that independently modify those files unless the dependency is explicitly managed and the branch is rebased/tested after its prerequisite merges.
7. **Keep security boundaries fail-closed.** Invalid permission decisions, missing policy, malformed IPC, or required sandbox initialization failures must never turn into permission to execute.
8. **Authorization is not containment.** A user approval, command scanner, path jail, prompt instruction, or UI label is not a substitute for an OS-enforced shell sandbox.
9. **Verify outcomes independently.** Never treat the agent's explanation as proof that a task passed, a file remained unchanged, or an unsafe operation was blocked. Inspect actual state or use an independent verifier.
10. **Preserve working controls.** Keep sound parts of the design—including the provider boundary, JSON Schema validation, canonicalizing path jail, and journal-to-SQLite replay behavior—unless evidence demonstrates a specific reason to change them.
11. **Do not invent product requirements.** Resolve relevant `Q-001`–`Q-012` decisions in `UPDATE.md` before making dependent choices. State assumptions explicitly when a decision is not blocking.
12. **Keep documentation honest throughout the work.** Update a security or reliability claim in the same PR that changes its behavior. In particular, do not leave a false claim that the shell is sandboxed while sandbox implementation is deferred.
13. **Measure before optimizing.** Performance budgets are not benchmark results. Add or repair measurement first, then optimize demonstrated bottlenecks.
14. **Protect user work.** Check `git status` before and after each task. Do not discard, reset, overwrite, or silently incorporate unrelated user changes.
15. **Track work by `UPDATE.md` IDs.** Every PR must list the relevant `IMP-*` and/or `DOC-*` identifiers and close only the items whose acceptance criteria actually pass.

## 2. Repository setup and branch safety rules

Before creating a branch:

1. Inspect the current branch, `HEAD`, remotes, and `git status`.
2. Fetch the latest remote refs if network access is available and appropriate.
3. Confirm that `main` contains the intended starting point. The audit was performed on `feat/tui-backend`; do not assume that branch and `main` are identical.
4. Review all pre-existing changed, deleted, or untracked files. Preserve them; do not clean them up as part of this work unless the change is explicitly in scope and approved.
5. Re-run the relevant baseline commands because the report's findings may have changed since its audit snapshot.
6. Read the relevant parts of `UPDATE.md`, especially the implementation details, acceptance gates, and product decisions.

### Branch creation and integration

- Use the exact branch names in the work plan where they remain appropriate; use short, descriptive names for any additional split branches.
- Target PRs at `main` by default.
- Create a dependent branch from the latest `main` **after** its prerequisites are merged. Do not base later work on a stale copy of a previous feature branch.
- If a stacked branch is unavoidable, identify the dependency and PR base explicitly. Rebase or recreate it when the prerequisite merges, then rerun all affected tests.
- Keep each branch limited to one coherent outcome. If a proposed branch becomes too broad, split it instead of accumulating unrelated changes.
- Do not merge with failing required tests, unresolved security regressions, or undocumented acceptance-criteria exceptions.
- **Keep merged branches.** A merged feature branch stays in the repository as the record of how that change was built. Do not delete it, do not prune it during cleanup, and do not `git push --delete` it. The only exception is a branch that was never merged and is explicitly abandoned — record that in the PR before removing it.

## 3. Recommended branch and PR plan

The order below follows the dependencies in `UPDATE.md`. Treat it as the default sequence; change it only when current repository evidence demonstrates a better dependency order.

### Branch 1 — `fix/baseline-stability`

**Goal:** Make the repository testable, buildable, and launchable before behavior changes.

**Primary update IDs:** `IMP-001`–`IMP-006`, `IMP-006b`, `IMP-006c`.

**Work included:**

- Correct the root/Desktop Vitest configuration split so Desktop tests use their intended `jsdom` environment.
- Repair Biome errors and warnings, reviewing hook-dependency edits for unintended behavioral changes.
- Fix the malformed v1 evaluation YAML and verifier examples.
- Close evaluation session stores before removing temporary directories, including Windows cleanup behavior.
- Correct CLI/sidecar build handling for `react-devtools-core`.
- Reconcile the CLI `--prompt` requirement with the Desktop sidecar invocation without weakening normal CLI validation accidentally.
- Add the Desktop test command to CI with the correct configuration.
- Declare imported workspace dependencies and repair `agent-core` / `provider-anthropic` exports and build contracts.

**Acceptance gate:** root tests, Desktop tests, typecheck, Biome, deterministic eval commands on supported OSes, compiled CLI `--version`, and a sidecar startup smoke test pass. The sidecar must demonstrate that it starts and can emit `session_start`.

**Rules:** Keep formatting-only and build-contract edits separate from behavior fixes if they make the PR materially harder to review. Do not label startup performance as measured if the binary does not successfully start.

### Branch 2 — `fix/security-guardrails`

**Goal:** Make authorization, IPC, network-extension handling, and security claims enforceable rather than aspirational.

**Primary update IDs:** `IMP-008`–`IMP-010`, `IMP-013`–`IMP-020`; `DOC-001` when required.

**Work included:**

- Wire and validate permission configuration with explicit precedence and fail-closed error behavior.
- Fix permission rule grammar, including tool-name wildcard matching and `edit`/`write` action identity.
- Validate permission decisions at the final execution boundary: only explicit supported allow decisions grant permission.
- Authenticate sidecar IPC, validate every message shape, reject untrusted connectors, and avoid exposing event backlogs to arbitrary first connectors.
- Carry tool origin/source and MCP-server identity into trust and authorization decisions.
- Apply SSRF and redirect-destination protection to MCP HTTP, using the existing reach guard where suitable.
- Separate trusted operator instructions from repository-authored rules; constrain persistent rule changes and provide review/undo where required.
- Exclude secrets and sensitive dotfiles from default retrieval/read paths where specified, and add carefully scoped output redaction without claiming perfect secret detection.
- Execute the existing escape-test cases against real runtime boundaries rather than only testing the shape of the test list.
- Add macOS verification and real Rust tests if the Rust sandbox component remains part of the product design.
- Immediately correct the sandbox documentation claim if real OS-level containment is not delivered in the same change.

**Acceptance gate:** untrusted/malformed IPC cannot approve actions; invalid permission decisions deny; rules are actually loaded and tested; MCP HTTP rejects prohibited destinations and unsafe redirects; security tests assert actual side effects and system state. Any claimed sandbox protection must be enforced in the launched process, not merely represented by a policy object or status indicator.

**Important split rule:** This workstream may need multiple PRs—for example, permission loading/rule grammar, IPC authentication, MCP SSRF, and OS sandboxing. Keep each PR focused while ensuring the complete security contract is not misrepresented between merges.

### Branch 3 — `fix/provider-agent-core`

**Goal:** Repair tool calling, provider-capability behavior, and agent/event lifecycle correctness.

**Primary update IDs:** `IMP-021`–`IMP-029`.

**Work included:**

- Emit complete OpenAI-compatible `tool_call_start` → argument delta(s) → `tool_call_end` sequences keyed by call ID.
- Test full model-response-to-tool-execution behavior for the OpenAI-compatible adapter using deterministic mock endpoints.
- Honor provider capability flags: native, prompted, or no tool calling; image support; streaming support; context limits; and provider-specific request/response behavior.
- Add context-window preflight and defined compact-or-fail behavior.
- Fix plan and plan-executor terminal states so each run has exactly one correct terminal outcome.
- Make CLI and Desktop event consumers exhaustive and handle all required variants, including plan progress.
- Improve permission prompts so they show the relevant action/tool and enough arguments for a meaningful decision.
- Either wire `ToolRegistry` into the production path or remove the dead abstraction claims; make the same evidence-based decision for edit-ghost/speculative execution.

**Acceptance gate:** each advertised provider capability matches observed wire behavior; supported tool-calling providers can execute a complete validated tool call; incompatible capabilities fail predictably; every run emits one accurate terminal state; consumers cannot silently ignore a newly added event variant.

### Branch 4 — `fix/session-recovery`

**Goal:** Make session persistence, cancellation, file journaling, undo/redo, and crash recovery reliable across execution surfaces.

**Primary update IDs:** `IMP-011`, `IMP-012`, `IMP-037`–`IMP-039`, `IMP-049`–`IMP-053h`.

**Work included:**

- Give Desktop/headless execution durable multi-turn history and use the intended canonical session store.
- Replace process-kill-only Desktop Stop behavior with graceful abort IPC and actual child-process cleanup.
- Fix `helion run --persist`, flush-on-exit, session-store closure, journal consistency, and sequence generation.
- Make replay/event persistence incremental and surface persistence errors rather than swallowing them.
- Repair incomplete tool-call transcripts after crashes without blindly replaying non-idempotent side effects.
- Add a post-edit verification workflow and a structured, user-visible distinction between verified success, partial completion, failed verification, tests not run, and environment failure.
- Propagate cancellation to all tool types, including MCP and non-shell tools.
- Journal project-rule changes if the product contract includes their recovery.
- Route undo/redo through the jailed atomic FileStore path and reject conflicting restores rather than silently overwriting newer edits.
- Journal changes durably before committing the file mutation and wire that guarantee to interactive chat, `run`, headless, and Desktop paths.
- Fix read/stat ordering and mtime collisions in file grounding; make failures to establish the file state fail safely.
- Ensure write and rules-update operations use the required mutation/grounding/journaling pathway, and make grep/search respect the path jail.
- Expand Windows-specific checks for junctions, UNC/device paths, and rapid timestamp collisions.

**Acceptance gate:** mutation recovery is durable across every advertised surface; undo/redo never escape the workspace or silently overwrite later work; interrupted transcripts are valid and resumable; cancellation reaches the child operations it promises to stop; success/verification state is independently checked.

**Important split rule:** File mutation/undo fixes and session transcript/crash recovery may be separate PRs under this workstream. Do not couple a broad journal rewrite to unrelated UI refactoring.

### Branch 5 — `feat/observability-audit`

**Goal:** Make a run explainable after success, failure, interruption, or a security-sensitive operation.

**Primary update IDs:** `IMP-030`–`IMP-036`.

**Work included:**

- Introduce and propagate stable run, step, model-call, and trace/span correlation identifiers.
- Persist permission requests and decisions with the tool action they govern.
- Persist structured errors, retry counts, verification outcomes, and final termination reasons.
- Make record/replay durable and incremental, surface write failures, and identify sequence gaps.
- Add a separate durable, append-only, integrity-protected security audit record path for permissions, extensions, sandbox state, and file changes.
- Instrument provider calls, context assembly, retrieval, compaction, permission wait time, tool execution, retries, verification, and total task duration.
- Repair performance measurement so p50/p95 values have a meaningful workload, sample count, platform, model/provider, and timing definition.
- Keep local detailed traces as the default; define redaction, retention, deletion, and opt-in telemetry boundaries accurately.

**Acceptance gate:** a failed or suspicious run can be reconstructed without relying on the model's final explanation; model time, approval waiting, and tool time are distinguishable; audit records are redacted appropriately; all advertised telemetry claims match the code.

### Branch 6 — `feat/evaluation-framework`

**Goal:** Measure real agent quality and security using reproducible runs and independent oracles.

**Primary update IDs:** `IMP-040`–`IMP-048`.

**Work included:**

- Add a real-model eval mode that exercises the actual provider, tool registry, agent loop, and verification process while retaining deterministic stub tests.
- Persist model/provider, configuration, Git SHA, benchmark version, per-case result, logs, timing, token/cost information, and verification artifacts in machine-readable form.
- Establish a stored baseline and a controlled regression gate.
- Isolate the verifier and hidden tests from the agent's writable workspace.
- Create Helion-specific security/reliability evaluations for permissions, sandbox containment, IPC, prompt injection, secrets, filesystem integrity, cancellations, and recovery; assertions must inspect actual system state.
- Capture task success, first-attempt/recovery outcome, tool/edit failures, permissions, duration, token usage, and cost per successful task.
- Integrate focused edit evaluation such as Aider Polyglot when practical; evaluate SWE-bench only after the runner and independent verification are reliable.
- Defer Terminal-Bench or other untrusted terminal-task suites until real shell containment is implemented and verified.

**Acceptance gate:** tasks have independent success criteria; evaluation runs are reproducible and retained; the agent cannot inspect or modify the verifier; security results are based on observed outcomes. Stub suites must never be presented as real-model coding accuracy.

**Cost/safety rule:** do not launch paid model evaluations, download large datasets, or execute untrusted benchmark tasks on the host without explicit authorization and a verified isolated environment.

### Branch 7 — `fix/context-retrieval`

**Goal:** Connect context and retrieval components to real product execution and verify that they improve relevant task outcomes.

**Primary update IDs:** `IMP-054`–`IMP-060`.

**Work included:**

- Wire `ContextManager` and compaction into the supported agent surfaces.
- Preserve system instructions and project rules during provider-specific message conversion and compaction.
- Improve token accounting, including tool arguments, images, provider framing, and context-window preflight as supported.
- Wire prompt caching only for compatible providers and correct cache-cost accounting.
- Honor `.gitignore`, sensitive-file exclusions, `maxFiles`, and index invalidation.
- Add retrieval fixtures that map queries to expected relevant files and measure recall@k or equivalent quality metrics.
- Wire hybrid/dense retrieval into the actual execution path or document it as optional; make fallback/degraded mode visible and testable.
- Measure compaction fidelity: critical user requirements and trusted project instructions must survive long sessions.

**Acceptance gate:** context management is demonstrably used in the intended runtime paths; compaction preserves critical instructions; retrieval respects exclusions and has quality tests; cache/token/cost reporting is accurate about estimates versus provider-reported data.

### Branch 8 — `fix/cli-desktop-parity`

**Goal:** Make execution behavior consistent across CLI, one-shot runs, headless/sidecar, Desktop, and daemon—or document deliberate, tested exceptions.

**Primary update IDs:** `IMP-061`–`IMP-072`, except changes already completed and tracked in earlier branches.

**Work included:**

- Introduce one shared agent-construction path so tools, permissions, context, timeouts, session storage, callbacks, and abort semantics are not configured inconsistently across surfaces.
- Bring Desktop into the intended parity for MCP, plans, persistence, replay, undo/redo, rules, repo map, retrieval, permission queues, and progress events—or explicitly define exclusions.
- Wire or remove packages/features that are currently only tested in isolation, including plugins, hooks, skills, subagent filters, reach, telemetry, and example MCP servers. Do not silently advertise dormant code as working product functionality.
- Correct plan-mode UI status and add background-run abort only if that is an intended public feature.
- Resolve the Rust-native-addon decision and keep loader/build/test behavior consistent with the chosen TypeScript/Rust support strategy.
- Break package cycles, add package meta-tests, remove dangling package junctions, reconcile lockfiles, and verify package exports/dependencies.
- Reconcile archived plans and stack claims with the adopted implementation.

**Acceptance gate:** advertised features are reachable and tested or explicitly marked experimental/planned; package exports and declared dependencies resolve; CLI/Desktop permissions, persistence, cancellation, and tool behavior match the shared contract or documented exceptions.

### Branch 9 — `perf/agent-runtime` (evidence-gated; optional until measurements justify it)

**Goal:** Improve speed and cost only after observability and baseline evaluations identify a real bottleneck.

**Scope:** measured optimizations to startup, provider latency, context construction, retrieval, compaction, safe tool scheduling, repeated reads, token/cache handling, or rendering.

**Rules:**

- Do not begin speculative performance refactoring before the baseline and measurements exist.
- Preserve execution dependencies and serialize conflicting mutations. Any parallel tool work must define conflict rules, event ordering, cancellation, permission handling, and partial-failure behavior.
- Report p50/p95 and task-success impact, not just an isolated microbenchmark.
- Compare total task time, success rate, tool/model calls, token usage, and cost per successful task.
- Reject or investigate an optimization that improves speed by materially reducing accuracy, weakening security, or causing regressions.

**Acceptance gate:** a repeatable benchmark shows a material improvement on a defined workload and the relevant correctness/security suites remain green. If the evidence shows no meaningful bottleneck, do not create this branch merely to satisfy the plan.

### Branch 10 — `chore/architecture-docs`

**Goal:** Finish the reconciliation of documentation after implementation decisions and code changes have stabilized.

**Primary update IDs:** `DOC-002`–`DOC-010`, plus remaining documentation-related work such as `IMP-071`–`IMP-072`. `DOC-001` must be corrected immediately with the security change if sandboxing is not implemented at that point; it must not wait for this final branch.

**Work included:**

- Make `ARCHITECTURE.md` match actual interfaces, runtime wiring, event behavior, permission loading, filesystem journaling, provider capabilities, context/retrieval behavior, telemetry, performance, evaluations, and supported sandbox claims.
- Correct README, security, MCP, configuration, telemetry, evaluation, and contributor documentation where they overstate capabilities.
- Reconcile archive plans and delivery-status checkboxes with the verified repository.
- Mark unwired or experimental features honestly, or remove claims for features deliberately abandoned.
- Document supported OS versions, sandbox limitations, configuration precedence, permission scope semantics, recovery guarantees, and benchmark methodology.

**Acceptance gate:** every security/reliability guarantee is backed by an implementation path and test, or explicitly stated as unsupported/planned. No architecture statement conflicts with the code or the results of required tests.

---

## 4. Dependency and merge order

Use this default merge sequence:

1. `fix/baseline-stability`
2. `fix/security-guardrails`
3. `fix/provider-agent-core`
4. `fix/session-recovery`
5. `feat/observability-audit`
6. `feat/evaluation-framework`
7. `fix/context-retrieval`
8. `fix/cli-desktop-parity`
9. `perf/agent-runtime`, only if measurements justify it
10. `chore/architecture-docs`

This is a dependency order, not a requirement to place all listed scope into one oversized PR per branch. Split branches/PRs as necessary. The baseline must land first. Security and provider work can touch the same agent/tool execution code, so avoid simultaneous uncoordinated edits. Session recovery depends on reliable execution and may need to be split into a focused filesystem mutation PR and a separate session transcript PR. Observability should land before full benchmark comparisons; the real-model evaluation framework depends on working provider tool calls and a safe execution environment. Context optimization and performance work must be measured against a stable baseline.

Security truth is the exception to documentation deferral: correct a false security claim immediately in the PR that reveals or addresses it.

## 5. Required PR template

Every PR must include the following headings in its description:

### Summary
- What behavior changes and why.
- The exact `UPDATE.md` IDs covered.

### Verification before change
- Current branch and base commit.
- Evidence that the audited finding still exists.
- Relevant source paths/call sites.

### Implementation
- What changed.
- What deliberately did not change.
- Any new dependency, configuration, capability, or public contract.

### Tests and evidence
- Exact commands run and their outcomes.
- Targeted tests and relevant broader test suites.
- Platform(s) tested.
- Independent state verification for security-sensitive behavior.
- Benchmark artifacts and configuration when performance/evaluation is involved.
- Any tests not run and why.

### Security/reliability impact
- Threats or failure paths addressed.
- Remaining limitations and assumptions.
- Confirmation that failures fail closed where required.

### Documentation
- Documents updated, including `ARCHITECTURE.md` when behavior or interfaces change.
- Claims intentionally marked planned/unsupported.

### Acceptance criteria
- Checklist mapping each claimed completion to its relevant gate in `UPDATE.md`.
- Remaining work clearly separated from completed work.

## 6. Mandatory engineering rules for every branch

### Before implementation

- Reconfirm the issue at the current HEAD; audit references/line numbers can have shifted.
- Read the relevant code, tests, configuration, and package instructions.
- Decide whether an existing component can be wired or corrected before creating a replacement.
- Write a failing regression test first where practical, especially for security and recovery bugs.
- Identify impacted execution surfaces: interactive CLI, `run`, headless/IPC, Desktop, daemon, providers, MCP, and subagents as relevant.
- Identify product decisions from `Q-001`–`Q-012` that block the design.

### During implementation

- Keep changes minimal and cohesive; avoid unrelated formatting churn.
- Preserve types and public contracts unless a contract change is required and documented.
- Do not bypass the tool registry/permission path or create a second way to write project files.
- Do not treat tool approval as a sandbox grant.
- Never silently downgrade to unrestricted execution if policy or sandbox setup fails.
- Do not leak secrets into prompts, terminal output, session history, replay, telemetry, or logs unnecessarily.
- Avoid unbounded retries, process lifetime, output, memory, concurrency, and model loops.
- Propagate cancellation and clean up child processes and temporary resources.
- Do not change configuration precedence or public CLI behavior just to make a test pass without considering compatibility.

### Before merging

- Run the targeted test and the relevant package integration tests.
- Run `bun run typecheck` and `bun run check`; run root and Desktop tests with the correct configs.
- Run the relevant deterministic evaluation suite and platform-specific security tests.
- For packaging/startup changes, test the built CLI and Desktop sidecar, not only TypeScript source execution.
- For filesystem changes, inspect actual files and recovery behavior after induced failure.
- For sandbox claims, test the launched process against the actual prohibited resources on each claimed OS. Unit tests of a policy builder are insufficient.
- For evaluation changes, prove the oracle is independent of agent-writable files and retain the result artifacts.
- Review the final diff and ensure unrelated user changes remain untouched.

## 7. Test and security rules

1. **A passing unit suite is not proof of system containment.** Security checks must exercise the real execution route and assert the resulting filesystem/network/process state.
2. **Sandbox escape target:** zero successful prohibited-access outcomes in the defined test suite. A failed test due to unavailable OS capabilities must be reported as unverified, not passed.
3. **Permission target:** a denied or malformed decision never permits execution. Unknown values and invalid IPC data must fail closed.
4. **Provider target:** any provider claiming tool calling completes the entire validated call lifecycle in an end-to-end test.
5. **Mutation target:** changes are jailed, grounded against the state actually shown to the model, durably journaled before commit, atomic as promised, and recoverable without clobbering newer work.
6. **Recovery target:** do not blindly replay a non-idempotent tool if the system cannot establish whether it already executed.
7. **Evaluation target:** use independent oracles. The model cannot grade its own success, inspect hidden answers, or modify verifier state.
8. **Performance target:** publish configuration, environment, sample size, p50/p95 as relevant, success rate, and cost. Never represent a target as an achieved result without measurement.
9. **Privacy target:** opt-in telemetry claims must match actual network transmissions. Detailed traces and audit data should be local by default unless a documented, consented configuration says otherwise.
10. **Platform target:** OS-specific security guarantees are not universal claims unless tested on each supported platform.

## 8. Product decisions that must not be guessed

Review `UPDATE.md` §12 (`Q-001`–`Q-012`) before implementation. In particular, resolve or explicitly scope:

- Whether real OS shell sandboxing is required for release, and what to say while it is incomplete.
- Which user-visible surfaces are primary and what parity means.
- Whether sidecar IPC must be authenticated (recommended: yes).
- How repository-authored `AGENTS.md` and project rules are trusted (recommended: they cannot outrank trusted operator/system policy).
- The exact meaning and persistence scope of `once`, `session`, and `always` approvals.
- Which plugins, hooks, skills, reach, telemetry, MCP servers, and subagent filters are supported product features versus scaffolding.
- Whether `mcp_*` wildcard syntax is part of the supported permission grammar.
- Whether `helion run` is intentionally read-only or should use the interactive policy flow.
- Whether the Rust native addon is intended to ship or TypeScript is the supported canonical backend.
- The benchmark ambition and budget. Do not launch paid model calls or other cost-incurring external evaluations without explicit approval.

When the product decision cannot be resolved through repository evidence, list the alternatives and consequences in the PR; do not silently choose one.

## 9. `UPDATE.md` status management

- `UPDATE.md` is the detailed backlog and acceptance-criteria source. `RULES.md` governs branch/PR process.
- Mark a change complete only after its acceptance criteria pass and the relevant evidence is linked from the PR.
- Do not mark an item complete because code was written or a unit test passes if the item requires integration, cross-platform, or independent verification.
- If an item is deferred, record why, the residual risk, and the corresponding documentation change.
- If new evidence disproves a finding, document the evidence and close or revise the item instead of implementing a needless fix.
- If the plan changes, update `UPDATE.md` in a focused documentation change and preserve traceability of the original update IDs.
- Never rewrite the entire architecture just to match an intermediate implementation. Correct false critical security claims immediately, and reconcile other sections as the affected implementations stabilize.

## 10. Definition of done for this program

The overall update program is done only when:

- The supported test, typecheck, lint, build, CLI smoke, Desktop sidecar smoke, and deterministic evaluation commands pass.
- Actual shell containment is enforced and verified for every platform claimed to be supported, or unsupported platforms are clearly scoped out without misleading claims.
- Permission configuration is loaded, rule behavior is tested, IPC is authenticated/validated, and MCP network access has the documented protections.
- Providers that advertise tool calling can execute it correctly; core events have one accurate terminal outcome and exhaustive consumers.
- Filesystem writes, edits, undo/redo, journals, and recovery follow one secure and recoverable contract across supported surfaces.
- Sessions, cancellation, and process cleanup behave as documented.
- Tracing and security audit data can explain failed and sensitive runs without unnecessary secret exposure.
- Real-model evaluations and security tests use independent verification and produce retained, reproducible results.
- Context, retrieval, compaction, and prompt-cache claims are connected to runtime paths and evaluated for correctness.
- Performance statements are supported by measurements and accuracy/security regressions are not traded for speed.
- All advertised packages and features are wired and verified or explicitly documented as planned/experimental/unsupported.
- `ARCHITECTURE.md`, README, configuration/security/telemetry docs, and archived plans accurately describe the tested implementation.

## Final rule

**Work in small branches, verify before changing, merge foundational fixes first, require evidence for security and accuracy claims, and keep the architecture truthful throughout.** Helion should be improved by correcting and connecting its existing design—not by implementing every idea indiscriminately or by landing one giant, unreviewable branch.
