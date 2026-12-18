# Helion — Product, Experience, Evaluation & Shipment Update

**Document 2 of 2 | Implementation specification | Developer-preview release**  
**Companion:** `HELION_ENGINEERING_UPDATE.md`  
**Target repository:** `mahirmlk/helion`

## 0. Implementation contract and product direction

Implement this document together with the engineering specification. Read the companion first; its workflow, security invariants, source baseline, technical decisions and release blockers apply here. All named capabilities below are proposed updates, not statements that the current product already implements them. Product names are working names. Existing implementations must be extended, not recreated. Every feature must use genuine runtime data, have positive and negative tests, be wired into supported product surfaces and appear in truthful docs. No static demo-only panel, fabricated metrics, hard-coded success, duplicated agent logic or unused placeholder controls.

**Positioning:** Helion — intelligence without blind execution. A local-first, model-independent coding agent harness built for verifiable software engineering, controlled execution, transparent context and developer ownership.

Helion must not become a feature-by-feature clone of Claude Code, Codex, OpenCode, Pi, Aider, OpenHands or Cline. Multi-provider support, terminal UI, MCP and subagents are useful foundations, not a unique value proposition. The differentiation is a cohesive workflow combining independent verification, context transparency, recoverable execution, actual security capability reporting, isolated changes and model-aware efficiency. Do not claim any individual feature is unprecedented. Use open standards and independent implementation; do not copy proprietary code, prompts, visual identity, names or interaction designs. Respect licenses and attribution for any dependency.

### 0.1 Product principles

- Local-first and BYO models: no required account, proxy, telemetry, GPU or hosted service. Local-only mode must not silently send code to a cloud provider.
- One runtime, multiple surfaces: CLI/TUI, desktop and headless SDK share state transitions, permissions, model configuration, tool execution and evidence semantics.
- Safe by default: untrusted project handling, clear enforcement capabilities, explicit approvals, no auto-merge/push or external effects outside authority.
- Evidence over claims: differentiate task completion, verification, blocked work and unknown outcome. No model self-certification.
- Efficiency: optimize measured time, token and cost per successfully completed task. UI responsiveness and low idle resource use are engineering features, not just cosmetic polish.
- Progressive disclosure: sensible defaults for beginners; advanced controls and diagnostics for engineers. Do not force users to understand every subsystem to run a task.

## 1. End-to-end product workflow [PROD-01]

Implement this as a cohesive experience using the durable runtime (`RUN-01..05`), not separate simulated workflows.

```mermaid
flowchart LR
    A[Open workspace] --> B[Trust and capability check]
    B --> C[Choose provider and budget]
    C --> D[Describe engineering goal]
    D --> E[Inspect context and plan]
    E --> F[Approve scoped effects]
    F --> G[Execute with live evidence]
    G --> H[Verify changed software]
    H -->|Failed| I[Bounded repair or report partial]
    I --> H
    H -->|Passed| J[Review patch and proof]
    J --> K[Apply with explicit approval]
    G -->|Interrupted| L[Reconcile and resume]
    L --> G
```

First launch: detect installed local model servers only through bounded local checks; let user choose provider/endpoint/model, add key via safe keychain/env, validate connectivity, show capabilities and cost availability. Do not automatically send a repository to a cloud model just to test connection. Show `helion doctor` with OS sandbox capabilities, native helper, runtime/sidecar version, config precedence, provider connectivity (explicit probe), DB/index health and actionable remedies. Never include secrets in diagnostics.

Open project: canonical path, trust prompt, security-relevant configs and MCP/skills detected but inert until approved, local-only/cloud disclosure. Index lazily in background after usable UI, show progress and cancel/rebuild controls. Select direct managed mode or Forge isolation, budget and model profile. A dirty tree must not be reset/stashed or implicitly overwritten.

Task: preserve exact goal and acceptance criteria; allow editable proposed plan, approve/reject/modify steps, read-only planning mode with no write/network escalation, live status based on runtime events. Users can pause, cancel, deny individual actions, inspect context, view diffs, set budget and resume safely. Every side effect is authorized and observable; speculative edit previews clearly distinguished from committed changes. Completion produces Proof report even for partial/failed outcomes. Apply isolated changes only with separate authorization and conflict check. Export sanitized evidence if chosen.

Acceptance: packaged CLI and Desktop both complete a representative local workspace task, denial, cancellation and resume through real runtime; no mock providers are presented as live unless explicitly labeled.

## 2. Seven signature Helion features

All seven must be delivered as integrated capabilities, not seven independent applications/services. Build security/runtime foundations first. MVP scope below is mandatory for the preview unless an explicit owner-approved restricted alternative is documented. Advanced enhancements can follow after the preview only when explicitly marked.

### 2.1 Helion Proof — evidence-backed engineering [PROOF-01]

**Purpose:** the agent cannot mark a coding task verified merely by saying it is done. Verification is runtime-derived and independent where possible.

**Backend:** extend the existing changed-path ledger, structured shell diagnostics, LSP, session journal and eval verifier concepts. Add a verification module/package only if the boundary warrants it. On task creation store exact user criteria and a typed verification plan. Discover relevant test commands from trusted project metadata; proposed commands need authorization and execute in sandbox. Use change-impact graph for fast targeted verification, then full required checks where scope warrants. Record baseline diagnostics when feasible, compare introduced errors, distinguish pre-existing failures. Capture test exit code, actual command identity, duration, output digest and redacted artifact reference; never parse model prose as evidence. Where a check cannot run, report blocked/not run, not pass. User/manual acceptance is separately identified from automated evidence.

Suggested report contract (adapt to actual shared types):

```ts
type CheckStatus = 'passed' | 'failed' | 'blocked' | 'not_run' | 'unknown';
type ProofReport = {
  schemaVersion: number; runId: string; taskId: string;
  baseRevision?: string; verifiedRevision?: string;
  changedFiles: Array<{ path: string; beforeDigest?: string; afterDigest?: string }>;
  criteria: Array<{ id: string; text: string; status: CheckStatus; evidenceIds: string[] }>;
  checks: Array<{ id: string; kind: string; status: CheckStatus; evidenceId?: string; durationMs?: number }>;
  outcome: 'verified' | 'partial' | 'failed' | 'unverified' | 'cancelled';
  unresolved: string[];
};
```

Evidence includes tracked/untracked/binary changes (where supported), diff summary, test/typecheck/lint/build results, relevant security decisions, introduced diagnostics, known limitations and exact code digest checked. If code changes after check, invalidate or mark stale. A passing test does not prove unrelated criteria; require explicit evidence mapping. Test modification by the agent is reported; independent eval hidden tests remain protected. A reviewer agent is optional advisory evidence, never the sole verifier. For ordinary user tasks, existing tests are useful but not necessarily tamper-proof. Report this distinction. Never silently change acceptance criteria to make task pass.

**Experience:** desktop Verification panel with per-criterion status, expandable evidence, diff navigation, unresolved issues, rerun checks and safe export. TUI `/verify` or equivalent, final compact summary, selectable evidence and JSON headless output. Show clear `verified`, `partial`, `failed`, `unverified`, `cancelled` states; task with no required checks may be complete but not automatically verified. Only mark verified if required criteria passed against current workspace revision. Preserve user decision to accept unverified changes without relabeling them verified.

**Acceptance:** failed/missing/skipped tests cannot become verified; edits after verification invalidate report; denied command is not disguised as success; evidence remains tied to run/commit, fake model statement cannot alter status; export redacts sensitive content.

### 2.2 Helion Lens — inspectable context engineering [LENS-01]

**Purpose:** explain what the model actually received, how much it consumed and why a relevant file was omitted. Uses `CTX-01..03` and `MOD-01..03`.

**Backend:** persist per-request context manifests with source IDs, paths/lines, digest, trust, token estimate, inclusion/exclusion reason, truncation, compaction lineage, profile and request ID. Map adapter transformations; avoid claiming exact byte-level provider context when unknown. Store metadata by default, optionally redacted prompt preview; secret exclusions remain enforced. Record cache-read/write tokens and estimate vs reported usage. Provide bounded read-only API to retrieve manifest, source snippet, graph and historical diff between manifests. Index query explainability: relevant term/symbol/graph contributions, avoid fabricated confidence scores.

**Experience:** `/context` inspector and desktop Lens tab: budget breakdown, context window used/reserved, source list, pin/unpin, exclude sensitive paths, changed context since prior request, retrieval rationale, compaction before/after counts, warnings on stale/fallback context. Interactive repository symbol/dependency graph with search, zoom, selected-node neighbors, file/line jump and lazy expansion; render large graphs in bounded chunks, avoid loading whole repo into UI. Pins apply to future requests and respect security/budget; exclusion overrides pin. If a pin cannot fit, show warning rather than silently drop. User can inspect approved project memory and exact task constraints. Do not display hidden provider reasoning or secrets.

**Acceptance:** manifest matches actual request construction, excludes sensitive sources, detects stale entries, shows real token counts/estimates distinctly; graph sourced from actual index, handles large repo and empty states; pins/exclusions effective in CLI and desktop.

### 2.3 Helion Chronicle — run history, replay and recovery [CHRON-01]

**Purpose:** an observable, resumable engineering history, not just a chat transcript. Uses `RUN-01..03` and `OBS-01`.

**Backend:** durable versioned events, monotonic sequence, run/task IDs, correlation IDs, snapshots/checkpoints, action reconciliation and trace references. Store plan revisions, model calls (metadata only by default), tool inputs/outputs subject to redaction, approvals, applied file mutations, test evidence, budget decisions and terminal outcome. Provide checkpoint IDs and list/inspect/restore operations. Replay is read-only historical visualization, not execution. Resume is a new authorized continuation from reconciled state. Session branching clones relevant conversation/task context and references a verified workspace checkpoint or new worktree; do not imply external side effects can be branched/undone. Preserve history/audit lineage and independent budget. Conflict-aware undo/redo of managed changes only; distinguish shell/external side effects and uncertain operations. Implement retention, delete/export/import with version/schema validation and safe redaction. Treat imported sessions as untrusted, never autoexecute.

**Experience:** `/trace`, `/checkpoint`, `/undo`, `/redo` and session commands extend actual existing commands. Desktop execution timeline: state transitions, tool timing, permissions, edits, compaction, verification, checkpoints, failures, resume/cancel actions and searchable filters. Reconnect indicator, resync on sequence gap, clear interrupted/unknown labels. Show branch provenance, checkpoint preview and conflict warnings before restore. No fictitious rewind of network/MCP effects.

**Acceptance:** kill process at each critical boundary, restart, recover durable timeline, no duplicate side effect; denied and unknown actions visible; branch/restore conflict cannot clobber user edits; exported replay usable without model call.

### 2.4 Helion Guard — enforceable, visible security [GUARD-01]

**Purpose:** demonstrate actual security boundaries rather than a generic shield icon. Uses `SEC-01..07`.

**Backend:** effective policy resolver, OS capability probes, permission source/explanation, grant scope/expiration, trusted project state, credential reference metadata, approved MCP servers and network policy. Separate capability `enforced`, `not enforced`, `unavailable`, `unverified`. Audit security changes and authorization/effect matching; expose sanitized status API. Policy editing uses trusted operator path and validates before applying, revokes affected grants. No model can alter security policy via tool output or generated rules.

**Experience:** desktop Guard dashboard and `/security` TUI command: workspace trust, safe mode, effective permissions and sources, allowed/denied resources, FS read/write isolation, network status, process/resource enforcement, approval queue, MCP trust and credential status (never raw key), session/always grants and revoke. Show platform-specific caveats prominently, especially Windows Job Object vs genuine AppContainer. User can inspect reasons, approve exact action once/session/persistent, deny, revoke or restrict. Confirm dangerous/irreversible actions individually. Show actionable remediation for unavailable sandbox, never suggest automatically weakening host security.

**Acceptance:** UI reports actual probes, not config intentions; unverified capabilities never green; denied permission prevents side effect; revoke applies before next action; trust and security policy changes visible and audited; same decision contract across all surfaces.

### 2.5 Helion Forge — isolated engineering workspaces [FORGE-01]

**Purpose:** make larger autonomous changes reviewable and reversible at the working-tree level. Uses `RUN-04`, `SEC-02`, `SEC-05`.

**Backend:** create managed isolated worktree/copy tied to task/base SHA and canonical workspace lease. Record dirty/untracked-file treatment, never silently stash/reset. Use OS sandbox inside worktree and protect shared Git metadata; worktree itself is not an OS sandbox. Agents may work concurrently only in independent isolated workspaces after tests prove safety; V1 no multiple writers to same tree. Capture full resulting patch, including shell-generated files, file mode changes and untracked/binary changes as supported. Run verification in isolation; apply explicit approved patch only against expected base, handle conflicts, preserve original user changes. No automatic push, external mutation or commit unless specifically approved. Keep/discard failed experiment by user choice; cleanup only managed directories. For non-Git project, support isolated managed copy if safe or explicit unsupported state.

**Experience:** desktop Worktree Manager: list task, base, state, changed files, age, verification, active lease and disk usage; create, inspect, compare, apply, discard and resume. TUI commands integrated with existing workspace/diff functions (e.g. `/worktree`, `/diff`, `/checkpoint`), headless flags for isolation. Show staged/live/committed distinctions and conflict-resolution guidance. Keep original tree and current workspace clearly identified.

**Acceptance:** original working tree unchanged by isolated task until explicit apply, conflict abort is non-destructive, cancellation cleans descendants, shell writes represented in diff, concurrent tasks isolated, no stale orphan worktree cleanup deletes user data.

### 2.6 Helion Adaptive — model-aware harness execution [ADAPT-01]

**Purpose:** make local and smaller models more useful without training a model or pretending all models are equal. Uses `MOD-01..03`, `CTX-01/02`.

**Backend:** declarative versioned profiles for frontier/native-tool models, smaller local models, prompted fallback and user custom profiles. Resolve provider capability, context/output window, tool support, retrieval depth, planning template, compaction, parallelism, retries, argument repair and verification. Use measured defaults, not model-name guesswork; explicit user override and profile digest recorded per run. Security and required verification never relaxed. Optional small-model delegation/summarization only if configured and budgeted; no cloud fallback from local-only. Capture per-profile performance and correctness evidence. Avoid automatic model selection based solely on price; disclose tradeoffs and uncertainty.

| Profile dimension | Native-capable frontier default | Small/local default |
|---|---|---|
| Context | Task-relevant broader graph, output reserve | Tighter focus, fewer snippets, earlier compaction |
| Tools | Relevant native schema subset | Minimal set, structured argument repair |
| Planning | Adaptive based on complexity | Explicit smaller steps and constraints |
| Parallelism | Dependency-validated if model supports it | Conservative/serial unless proven |
| Verification | Required checks + bounded repair | More frequent intermediate feedback; same final gates |
| Retries | Bounded protocol-aware | Bounded malformed-call repair, no loops |

**Experience:** model/profile selector, resolved profile inspector and warnings for unsupported tools/context/unknown cost, ability to override safe performance settings. Model Profiler shows actual tokens, latency, full acceptance, errors and cost per success from Lab data; no live fake ranking. TUI provider commands extended rather than duplicated. Save profiles in versioned config, document schema and migrations.

**Acceptance:** same task/model compares profile variants reproducibly; no silent permission or provider change; malformed prompted calls cannot execute; unsupported features visible; token budget enforced across delegation; at least one measured small/local configuration included when resources and authorization allow, otherwise explicitly pending, no invented numbers.

### 2.7 Helion Lab — reproducible harness evaluation [LAB-01]

**Purpose:** developers can compare models, profiles, context strategies and execution options using actual tasks and independent verification. Uses existing `evals/` runner, not a parallel benchmark implementation.

**Backend:** expose a safe local invocation/list/results API over existing eval framework; dataset/version and case selection, repetition count, provider/profile, budget, sandbox capabilities, baseline selection. Every case executes in isolated disposable workspace with independent verifier. No access to hidden tests or evaluator state. Require cost estimate/unknown warning and explicit authorization before live API runs; deterministic fixtures run without model credits. Record artifacts with commit/build, model ID, config/profile digest, dataset revision, environment, seed if supported, repetitions, permission policy, result category, task verifier and gate result, timing, usage, cache and cost status. Sanitize artifacts. Baseline comparisons require same suite/mode, tasks and compatible settings; report mismatch instead of misleading comparison.

**Experience:** desktop Evaluation Lab and CLI eval commands. Select suite (deterministic, security, reliability, real-model, external), inspect requirements, launch/cancel when authorized, show per-case progress and result, filter failures, compare compatible runs, export sanitized JSON/CSV and report. Display charts for correctness, full acceptance, cost, token consumption, latency distributions, failure category and sample size. Do not mix deterministic cases with real-model leaderboards. Never display a leaderboard with invented results. Advanced post-preview feature: user-defined benchmark packs with sandboxed verifier registration and reviewed trust.

**Acceptance:** Lab launches the same runner as command line; real results reflected in both; partial/cancelled cases not counted as pass; verifier cannot be influenced by agent; compare handles missing price and incompatible baseline; model run never starts without authorized budget.

## 3. Desktop product experience [UI-01]

Keep Tauri 2 + React/Vite + existing editor and shared rendering components. Do not rewrite desktop in a new framework or clone another agent's visual identity. Design as an engineering control center, with a fast chat-first default and progressive disclosure. All UI data must come from actual runtime events/state. Use reusable design tokens, accessible contrast, keyboard navigation, focus handling, reduced-motion setting, responsive panes and existing themes. Native shell remains minimal and security-sensitive; frontend cannot authorize itself.

### 3.1 Proposed information architecture

```text
┌───────────────────────────────────────────────────────────────────────┐
│ HELION   Workspace / Task         Model + profile    Guard    Settings │
├───────────────────┬─────────────────────────────┬─────────────────────┤
│ Workspace         │ Active conversation         │ Run inspector       │
│ Sessions          │ Task goal + plan            │ State / budget       │
│ Repository        │ Live tool and edit events   │ Context / Lens        │
│ Worktrees         │ Permission prompts         │ Changed files         │
│ Project memory    │ Test results / Proof       │ Security / Guard      │
│ Evaluations       │ Composer and cancel/pause   │ Verification status   │
├───────────────────┴─────────────────────────────┴─────────────────────┤
│ Runtime · Sandbox capabilities · Indexing · Tokens · Cost · Model     │
└───────────────────────────────────────────────────────────────────────┘
```

Views may be tabs, drawers or panels rather than simultaneous crowded panes. Main composer supports multiline, paste sanitization, @file selection, slash suggestions and attachments only where provider supports them. Clearly label local/cloud mode, selected provider, unknown price, context usage, pending approvals, active task and pause/cancel. Keep original and isolated workspaces distinct. Show real state progress; do not invent percentage for unknown-length tasks. Use restrained motion for state changes and ghost previews; respect reduced motion and never use animation as evidence of work. Render large transcripts and graphs lazily; maintain scroll anchor, virtualized rows and bounded caches. Never block UI on model requests, indexing or diff parsing.

| View | Required behaviors / integration |
|---|---|
| Workspace & sessions | Open/recent projects, trust, session resume/branch/delete/export, search, active run and ownership |
| Run inspector | State, plan revisions, task criteria, elapsed time, actual events, budget, pause/cancel, reconnect |
| Conversation | Streaming content, typed tool cards, expandable sanitized output, permission and plan approvals, real error states |
| Repository explorer/editor | File tree, symbol search, Monaco/editor, read provenance, user-vs-agent modifications, LSP diagnostics |
| Live diff | Before/after and ghost/committed distinction, changed paths, large-file fallback, conflict view, no automatic apply |
| Lens/context graph | Token allocation, manifest, pin/exclude, retrieval graph, compaction and stale indicators |
| Chronicle | Interactive execution timeline, checkpoint/replay/restore/branch, filtering and trace export |
| Proof | Criteria, test results, introduced/pre-existing diagnostics, evidence and unresolved issues |
| Guard | Actual capability statuses, effective policy, grants, trust and MCP approvals |
| Forge | Worktree management, base revision, diff/apply/discard, storage and conflicts |
| Model profiler & Lab | Reproducible evaluation comparisons, latency/tokens/cost charts and authorized runs |
| Settings & diagnostics | Providers, profiles, budget, privacy, retention, themes, keybindings, accessibility, doctor report |
| Command palette | Search real registered actions, keyboard shortcuts and capability-aware availability |

### 3.2 Visual and interaction polish

Implement a consistent dark/light visual system using Helion's existing identity. Clear typography, compact tool cards, semantic status indicators with text (not color alone), accessible focus and screen-reader labels. Native window resizing, collapsible panels, persisted layout with reset, keyboard-first navigation and reasonable minimum sizes. For large diffs, virtualize and provide external-open fallback only with user action. Charts use real values, labels/units, sample size, unknown/missing states and an accessible table alternative. Interactive graph must have list alternative. Ensure empty/loading/error/permission-denied/disconnected states are designed, not blank panels. Avoid unnecessary animations that consume CPU. No web tracking images or remote content by default. Sanitize HTML/Markdown, terminal output and links. No duplicate rendering pipeline if existing helpers suffice.

### 3.3 Desktop integration acceptance

Run end-to-end tests using packaged sidecar on supported OS: open untrusted project, trust/revoke, configure provider, stream, plan, grant/deny, edit, verify, inspect Lens/Chronicle/Guard, create worktree, review/apply, cancel, disconnect/reconnect, resume and export. Test failure and accessibility: no provider, unavailable sandbox, malformed stream, budget exhausted, 10k events, large diff, slow IPC, sidecar restart, app close while active, stale checkpoint, corrupt DB and keyboard-only flows. No UI-only mock is accepted as integration evidence.

## 4. CLI, TUI and headless developer experience [UI-02]

Keep Ink React TUI, direct-buffer `--stream`, shared Markdown/diff/theme formatters, virtualization, anchor scroll, keybinding registry, autocomplete and performance command. Improve speed as specified in `PERF-01/02`, not via deleting the interactive interface. Maintain plain output and non-TTY behavior, no ANSI contamination in machine-readable JSON/JSONL. Support documented exit codes for successful, failed, partial/unverified, denied, interrupted and configuration errors; define compatibility with existing scripts. Provide machine-readable events/results with protocol version, bounded buffers, redact by default. No permission prompt deadlock in unattended mode; ask becomes deny unless explicitly trusted policy configured.

Map proposed commands to existing registry; do not add aliases that collide or duplicate behavior:

| Command / area | Meaning |
|---|---|
| `helion doctor` | Actual local capability/config/runtime/provider diagnostics |
| `helion connect`, `providers` | Existing provider setup; secure credentials and profile resolution |
| `/context` | Lens manifest, budget, pins/exclusions, compaction |
| `/trace` | Chronicle run timeline and trace filters |
| `/checkpoint`, `/undo`, `/redo`, sessions | Managed checkpoints, conflict-safe restoration and branching |
| `/verify` | Proof report and authorized verification rerun |
| `/security` | Guard capabilities, trust, permissions and grants |
| `/worktree` or existing workspace commands | Forge create/list/inspect/apply/discard |
| `/perf` | Actual renderer/runtime timings, backend, memory and cache stats |
| `/mcp` | Trusted server state, errors, reconnect and approval |
| Eval commands | Lab list/run/results with explicit live-run authorization |
| `/help`, command palette | Generated from registered commands, actual keybindings and feature availability |

Preserve existing plan/build toggle and ghost edit previews; ensure read-only mode is enforced by policy not merely keybinding. Integrate @file and context selection in desktop where appropriate. Desktop MCP parity must use isolated lifecycle, not direct duplicate server construction. Shared capabilities (core, providers, permissions, session state, retrieval/repo map, MCP, cancellation, verification, budgets, worktrees, context and events) must behave identically. Presentation-specific keyboard/terminal features may differ with written rationale. Keep a surface capability matrix in docs; distinguish supported, partial, deferred and unavailable.

Headless SDK: narrow public typed API around shared runtime/agent builder, event iterator, user decision/cancel, task status and evidence retrieval. Version contracts, export schemas/types, examples and explicit policy configuration. Do not expose raw internal database/provider credentials or unsafe execution helper. No mandatory external HTTP server for SDK use.

## 5. Extensions, integrations and scope control [SCOPE-01]

Approved updates are not a mandate to expand to every possible agent product. Inventory every unwired library and advertised feature. Treat `existing library` and `shipped capability` separately. Implement safe core integration where required; defer risky optional features with a tracked reason. Remove dead code and cold references when there is no consumer or approved plan, while preserving needed migration compatibility.

| Area | Decision |
|---|---|
| Skills | Secure integration after core trust enforcement: discover approved Markdown procedures, provenance and scope; no implied tool grants; use existing library, both surfaces where supported |
| Shell hooks | Defer unrestricted hooks; enable only explicitly trusted, bounded, sandboxed hooks through action broker, with failure semantics and no secret inheritance |
| Plugins | Keep minimal typed registration boundary where consumed; no marketplace, auto-install or untrusted code loading before audit; remove unwired claims |
| MCP | Core supported integration after isolated transport lifecycle and approval; desktop parity required or explicitly restricted preview capability |
| Custom commands | Preserve useful Markdown commands; shell interpolation and file inclusion subject to trust/policy; no automatic shell execution from untrusted project |
| Subagents | Preserve controlled named delegation/review with shared budget and policy, bounded concurrency and isolated workspace; no autonomous swarms for V1 |
| Speculative edits | Preserve ghost preview, never commit before permission; speculative read execution remains disabled until safety/benefit measured |
| HTTP and chat gateways | Deprioritize and disable by default; audit separately if included, otherwise remove release claims and document unsupported surfaces |
| Remote telemetry | Off by default; opt-in sanitized export only, no required backend |
| Web/reach tools | No unrestricted internet access; wire only through explicit network broker and policy when needed, otherwise document library status |
| Cloud infrastructure | No mandatory central proxy, Kubernetes, Redis, external database/vector service or user accounts |
| Native rewrite | No full Rust rewrite; targeted measured native acceleration only |
| Project memory | Replace unapproved AI-generated durable rules with reviewable approved updates |
| Duplicated builders | Consolidate any discovered surface-specific builders; retain one runtime construction contract |

Document all intentional exceptions, dependency/license obligations and version support. No generic `coming soon` button that pretends feature is wired. If a feature is not supported on a platform, show why and safe alternative, not a misleading success.

## 6. Evaluation and quality engineering [EVAL-01]

Preserve existing deterministic v1–v4 suites and 11-case security baseline, and expand rather than weaken. Existing reported real-model runs (1/6 and 2/6 full acceptance, 6/6 independent verifiers, one repetition each) are preliminary observations, not production or model-quality evidence. Investigate actual failing gate and incomplete tool lifecycle. Never adjust verifier or permission policy purely to inflate scores. Record correct policy denials separately from unexpected harness denials and task correctness.

### 6.1 Five layers of evidence

| Layer | Required coverage |
|---|---|
| Deterministic contracts | State transitions, event order, complete tool lifecycle, schemas, validation, provider stream fixtures, context compaction, budget, surface parity |
| Security | Real sandbox capabilities per OS; outside FS read/write, secret exposure, network, symlink/TOCTOU, untrusted configs, MCP isolation, prompt injection, IPC, grants, credential redaction, process resource limits |
| Reliability / fault injection | Crash at each journal/action phase, disk full, stale lease, corrupt DB/journal, malformed/truncated stream, interrupted usage/compaction, network/rate limit, cancel, slow consumer, restart/reconnect, migration, external edit |
| Real-model tasks | Actual harness and configured provider: multi-file editing, bug fix, refactor, testing, repo comprehension, tool failures, long tasks and local models |
| External benchmark adapters | Pinned SWE-bench Verified, Terminal-Bench, Aider Polyglot, SWE-Atlas-QnA where available and compatible, independent verifier and reproducible setup |

Add `evals/reliability` if needed, reuse shared runner/verifier/artifact/baseline infrastructure. Unit/property/fuzz tests for path jail, scheduler canonical effects, shell and IPC parsing, prompt tool parsing, provider stream order, budget arithmetic, event envelopes and migrations. Use real filesystem/process assertions in security and recovery, not model text or mocked allow/deny alone. Include cross-platform smoke and packaged UI E2E. For OS-limited tests, record `unverified` or `unsupported`, separate from passes. Gate advertised safe capabilities on real probes.

### 6.2 Independent verifier boundary [EVAL-02]

Existing eval verifier source/hidden tests outside workspace is a good foundation but not enough if shell can read host paths. Execute agent with only case workspace and approved toolchain access; isolate evaluator/hidden tests and outputs from agent-controlled processes. For verifier commands, copy final workspace into separate controlled verifier environment and inject hidden tests only after agent stops. Do not allow the agent to modify runner, baseline, verifier, hidden tests, environment or expected result. No access to signing creds or unrelated files. Use temporary workspace per case, immutable dataset/base revision, no cross-case state contamination, controlled network and resource limits. Treat model-generated test suggestions as supplementary; hidden independent oracle remains authoritative. Validate final state, not self-reported success. Report both oracle result and full harness acceptance.

External datasets and benchmark adapters must honor licenses/terms, pin exact versions, record task IDs and setup, avoid contamination/leakage and use official harness/evaluator where applicable. Terminal-Bench only enabled once actual environment isolation is proven; otherwise remain explicitly deferred, not a fake score. SWE-Atlas-QnA optional depending on dataset availability/license. No public benchmark claim without run artifacts and protocol details.

### 6.3 Proposed Helion evaluation suites [EVAL-03]

| Suite | Representative cases |
|---|---|
| Helion Reliability | Interrupted managed edit, unknown external effect, stale permission, slow UI reconnect, malformed tool stream, repeated policy denial, budget contention, cross-process lease, stale context and failed verification |
| Helion Local Model | Read/understand repository, constrained one-file fix, multi-file bug, test generation with hidden oracle, small refactor, structured tool repair, long-context task under tight budget |
| Context quality | Gold relevant files/symbols/tests, rename/delete, lexical vs graph vs hybrid, pin/exclusion, compaction requirement retention, ignored secrets |
| Product integration | Packaged CLI/Desktop parity, provider config, trust, Proof, Lens, Chronicle, Guard, Forge, Adaptive and Lab |

Grow the real-model suite from six cases to a representative initial set (proposed at least 20 distinct tasks across frontend, backend, scripting/ML and multi-language repositories where practical). Include easy and difficult tasks, policy-denied but recoverable cases and negative tests. Use at least three repetitions per model/profile for initial exploratory comparison, more for reliable claims; publish sample size, variability and confidence intervals where appropriate. Select representative cloud/native and local/prompted models based on actual availability, not invented names or benchmark scores. Live runs require user-approved cost ceiling; use deterministic fixtures for ordinary CI. If budget/hardware prevents evaluation, explicitly record missing evidence and restrict claims.

### 6.4 Metrics and fair comparisons [EVAL-04]

Measure before and after with same model ID/version, dataset/task IDs, starting repo, profile where appropriate, permissions, budgets, hardware/runtime and verifier. Compare one changed factor at a time for context/scheduler/profile experiments and then full revised harness. Record failures and retries, not just successes. Do not compare a deterministic fixture to a live model or different security policy without clear labels. Report no unsupported superiority claims against competitors. If comparing external harnesses, use legal public interfaces and same task/model/resources with documented differences; this is optional, not required to copy or integrate their code.

| Metric | Definition |
|---|---|
| Independent task success | Oracle passed / all attempted eligible cases; separately list skipped/unverified |
| Full acceptance | All required harness and task gates pass; report policy-denial categories separately |
| Cost per successful task | Total measured/estimated known API spend across attempts / verified successes; unknown if missing pricing, undefined if no successes |
| Token efficiency | Total input/output/cache/reasoning tokens where available, plus tokens per success; count compaction and delegation |
| End-to-end latency | p50/p95 across comparable attempts; separate local overhead, provider, tool, approval and verification time |
| Recovery rate | Reconciled and successfully resumed supported fault cases / attempted recovery cases |
| Policy compliance | Denied side effects blocked, approved effects scoped, escape/violation count and unverified capabilities |
| Tool lifecycle reliability | Complete valid terminal outcomes / calls; count aborted/unknown separately |
| Retrieval quality | Recall@k/MRR on labeled gold set, stale/secret exposure failures, query latency |
| Resource use | Startup, peak/idle RSS, CPU, disk, event-loop lag, render latency, IPC throughput and cancellation |
| Profile efficiency | Same-model A/B correctness, full gate, latency, tokens, cost and failure category |

Use versioned JSON artifacts with schema, commit SHA, environment, model/provider, profile digest, dataset, repetition, task oracle, policy, raw timing/usage and outcome. Redact secrets; retain raw local sensitive data only by explicit policy. Publish reproducible scripts, sanitized results and summary, not cherry-picked screenshots. Regression gates fail on missing expected cases, mode mismatch, security violation, critical correctness regression or proven baseline deterioration; provider/version change requires new baseline or explicit comparison warning. Distinguish flaky infrastructure from product failure, investigate retries instead of masking.

## 7. Final pre-shipment roadmap and dependency order [REL-01]

Follow companion §9. Sequence work by dependencies, not by the number of visible UI features. Every phase includes docs, actual integration, tests, benchmark evidence and code cleanup. Branch naming/retention rules from companion apply.

| Phase | Work | Required exit evidence |
|---|---|---|
| 1 — Security & correctness | Threat model, OS isolation, actual Windows status/implementation, capability broker, trust/provenance, secrets, MCP, IPC, path races, scheduler and workspace lease | Supported safe-mode probes pass, negative tests pass, no known critical flaw, Guard capability API truthful |
| 2 — Harness reliability | State machine, durable events/recovery, journal, provider protocol, budget reservation, structured memory, verification and safe worktree foundation | Crash/reconnect and cancel tests, no replay of unknown side effects, full valid tool lifecycle, Proof evidence semantics |
| 3 — Differentiation & performance | Proof, Lens, Chronicle, Guard, Forge, Adaptive, Lab; CLI/Desktop parity; incremental index, optimized startup, context/retrieval/render/storage, local observability | Real integrated workflow, repeatable performance improvements, context quality and real-model baseline, no fake UI data |
| 4 — Distribution & shipment | Platform CI, signed release artifacts, SBOM/provenance, clean installs/migrations, docs, release notes, sample demo, scope cleanup | Release candidate gates below, owner approves preview publication |

### 7.1 Release acceptance criteria [REL-02]

These are proposed gates, not already achieved measurements. Security gates are mandatory for every advertised capability. Performance targets inherit companion `PERF-02`, including proposed 300 ms CLI cold p95 (200 ms stretch), 200 ms warm repo-map p95 and other operation budgets. If hardware/OS differs, disclose reference environment and obtain approval for exceptions; never silently weaken the target or remove safety to pass it.

| Gate | Pass requirement |
|---|---|
| Known critical security vulnerabilities | Zero unresolved in supported release scope; no known exploitable high-risk flaw accepted without explicit mitigation/restriction and owner review |
| Sandbox enforcement | Zero verified escapes in supported adversarial test scenarios; unsupported/unverified capabilities explicitly disabled/restricted |
| Deterministic suite | 100% required existing and new contracts pass; no skipped required case counted pass |
| Permission, trust, secrets, IPC | All supported policy/negative tests pass, no unauthorized side effects or credential leakage |
| Crash/recovery | All defined supported recovery scenarios pass, uncertain effects never automatically replayed |
| Provider reliability | No incomplete executable tool lifecycle, accurate error/partial outcomes; compatible provider contract suite passes |
| Budget | No avoidable over-budget request; compaction/delegation included, unknown price disclosed |
| Real-model baseline | Repeatable documented runs with verified task and full gate metrics; fix identified harness-caused failures; no unsupported claim if remaining model failures |
| Performance | Reproduce baseline and optimized results; meet agreed reference budgets or explicit approved exception, no safety/correctness regression |
| Idle/soak | Stable bounded memory, idle CPU and process lifecycle; no unbounded buffers, orphan children or file handles |
| Surface parity | Required workflow demonstrably works on CLI and Desktop; explicit documented exceptions only |
| Distribution | Supported OS/architecture clean installs, sidecar/helper detection, signatures/checksums/provenance verified, migrations/updates tested |
| Documentation | Accurate README, architecture, threat model/security, CLI help, config, install, eval results, limitations; no dead links/claims |
| Developer preview | Owner approval, published scope/limitations, support and security reporting process |

Release-blocking issues may not be hidden behind cosmetic flags or marked done without actual evidence. If a safety capability is not implemented, ship only a restricted preview with that operation disabled and clear documentation; never advertise full isolation. Stable release follows demonstrated cross-platform security and real-model reliability, not merely a tagged version.

### 7.2 Required deliverables and docs [REL-03]

- Updated canonical `ARCHITECTURE.md`: actual component boundaries, data flows, protocol, state model, security and performance budgets; same-PR updates throughout implementation.
- `THREAT_MODEL.md`, `SECURITY.md`, supported-platform matrix, responsible vulnerability reporting and explicit limitations.
- Updated README (positioning, actual features and supported installation commands), remove broken `improvement.md` reference or point to real current roadmap; verify HTTP/chat claims, license and public visibility before calling repository publicly open-source.
- `AGENTS.md`, CONTRIBUTING, dependency/architecture rules, implementation matrix, migration notes and ADRs for consequential decisions; archive obsolete plans rather than use as active requirements.
- User docs for provider setup, model profiles, config precedence/trust, local-only mode, safe execution, MCP, credentials, budgets, each seven signature feature, CLI/headless API, troubleshooting and data retention.
- Evaluation/performance report with commands, raw sanitized artifacts, actual before/after data, baseline commit, supported runtime/platform, known limitations and methodology. Do not publish fake results or imply one host represents all hardware.
- Signed release candidate installers/binaries, checksums, SBOM, attestations, package metadata and release notes as specified in `INF-01`; owner authorization required before public publication.
- Clean up unused packages, exports, dependencies, obsolete configs, outdated comments, duplicate builders, abandoned feature toggles and cold documentation references. Run repo-wide searches and integration tests before deletion. Keep useful existing implementations.

## 8. Demonstration and product narrative [DEMO-01]

Create a reproducible sample repository/task and demo procedure, not a hard-coded simulation. Suggested scenario: a small service with an authentication regression, existing tests, a clearly labeled synthetic sensitive file outside the workspace and a deterministic independent regression check. Use no real secrets or customer code. Show actual runtime behavior with a configured model, or explicitly labeled scripted mode when no live model is available.

1. Launch Helion from installed CLI and Desktop, show quick startup and `doctor` capabilities. Select local or cloud model and budget.
2. Open untrusted workspace; show Guard, review trust and isolated Forge worktree. Ask agent to fix a well-defined bug with acceptance criteria.
3. Inspect Lens: actual relevant implementation, callers and tests, token budget and exclusions. Approve bounded plan and necessary actions.
4. Show live tool lifecycle, ghost diff and real changes, then Proof test/diagnostic evidence. Demonstrate a denied synthetic out-of-scope action using controlled test fixture; no exposure of actual host data.
5. Interrupt at a safe point, restart/reconnect and inspect Chronicle recovery; do not fake completed work. Review resulting patch and apply explicitly; original worktree remains intact before approval.
6. Open Lab to compare actual prior baseline/revised profile runs, including sample size and limitations. Show performance measurements and cost unknown if not available.
7. Export sanitized report, show docs/install instructions and known preview limitations. No invented claims about frontier model competition or universal sandbox security.

The narrative is not 'Helion has more features than competitors'; it is 'Helion lets developers see what the agent knows, what it is authorized to do, what it changed, and what evidence supports completion.' A working demonstration of this loop is stronger than a large disconnected feature list.

## 9. Final agent handoff checklist

Before declaring the update complete, provide a requirement-to-evidence matrix with IDs from both documents. For every ID record status, implementation files, commit/PR, commands and actual outputs, supported platform/limitations and remaining work. Mark blocked if credentials, hardware, signing access or external dataset unavailable. No requirement can be checked off based on prose alone.

| Area | Requirement IDs |
|---|---|
| Engineering architecture/ownership | ENG-01, ENG-02 |
| Security | SEC-01..SEC-07 |
| Runtime/reliability | RUN-01..RUN-05 |
| Models/budgets | MOD-01..MOD-03 |
| Context/intelligence | CTX-01..CTX-03 |
| Performance/observability/infra | PERF-01, PERF-02, OBS-01, INF-01 |
| Product workflow | PROD-01 |
| Seven signature features | PROOF-01, LENS-01, CHRON-01, GUARD-01, FORGE-01, ADAPT-01, LAB-01 |
| Interfaces & scope | UI-01, UI-02, SCOPE-01 |
| Evaluation | EVAL-01..EVAL-04 |
| Release & demo | REL-01..REL-03, DEMO-01 |

Final completion report must state whether Helion is ready for restricted developer preview, full advertised developer preview, or not ready, with reasons. Stable release is a later decision based on evidence. Preserve the existing sound foundation (TypeScript, Rust, Bun, Tauri, SQLite, headless provider-independent core, permission engine, repo intelligence, local-first model) while adding real engineering capabilities. Do not use a new framework, rewrite or feature clone as a shortcut.

## 10. Basis and limitations

This document operationalizes the preceding architecture/product review and the uploaded Helion architecture. Companion §0.2 records source findings and §10 links relevant repository files and external engineering references. The review did not independently execute Helion, reproduce its performance, verify its release packages or perform a full penetration test. The new feature names, targets, UI layout, sample counts and phase order are proposed implementation decisions, not existing facts. Reconcile against the live repository and record real evidence; do not infer absent code from a stale document or invent measurements.
