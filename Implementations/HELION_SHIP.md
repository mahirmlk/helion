# Helion 0.1.0 | Release plan and desktop design

**Decision on 14 December 2026 · Hold public release.** Fix the first-message path and distribution before adding features. A clean installation must let a developer open a repository, understand the scope of the agent, approve one exact operation, inspect a real change and see which checks actually ran. A stopped run must stay stopped.

**Reading order** · [Release evidence](#1-release-evidence) · [Fixes](#2-release-blockers) · [Security](#3-security-and-data-integrity) · [Claims](#4-feature-and-claims-register) · [Speed](#5-speed-and-responsiveness) · [Interaction design](#6-desktop-interaction-design) · [Pages](#7-every-desktop-page) · [Settings](#8-all-14-settings-sections) · [Execution](#9-implementation-order) · [Acceptance](#10-release-rehearsal) · [Sign-off](#11-release-decision-record)

**Desktop revision 2 · ChatGPT + Warp** · [Jump to the implementation map](#implementation-map-for-the-existing-tauri-application)  
Open **Helion_Desktop.html** to inspect a completed example. Select **Preview guide → Review an edit** to approve, deny or stop it. Select **New session** for the empty workspace. Try the session filter, output tray, file comparisons and 14 settings sections. This offline prototype uses fictional data. It does not connect to a model, read a repository or execute commands.

The release analysis remains pinned to the commit and CI results below. This revision changes the desktop design and its acceptance criteria. It does not claim a new release assessment or a TUI redesign.

## 1. Release evidence

| Source | What it establishes | Consequence |
|---|---|---|
| [Default branch](https://github.com/mahirmlk/helion/commit/ef4f2bf638be36bf52d5096a3f6631a170760ebd) | `main` was `ef4f2bf`. [Comparison](https://github.com/mahirmlk/helion/compare/ef4f2bf638be36bf52d5096a3f6631a170760ebd...bc103dcd007a2002608296aa2f03f47c0d0795ec) shows 42 commits ahead and zero behind on the integration branch. | The default README, badge and release branch describe different software. Do not package from main today. |
| [Integration snapshot](https://github.com/mahirmlk/helion/tree/bc103dcd007a2002608296aa2f03f47c0d0795ec) | `update/security-boundaries` at `bc103dcd007a2002608296aa2f03f47c0d0795ec` merges Q-009 from `de1a74b`. It matches the branch and closeout shown in the screenshot. | Use as the review base. Pin a new candidate after fixes. Recheck both refs before merging. |
| Screenshot and [UPDATE.md](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/UPDATE.md) | Local report gives 2,166 root and 491 Desktop tests passed, 25 helper tests, scripted suites 15/10/4/2, CLI and sidecar smokes, and Windows standard-integrity probes. Security coverage was 10/11 with cancellation unverified. | Record as local history. The image contains no immutable SHA. Its speed, token count, MCP sidebar and dollar figure describe the other coding tool running the update. They cannot substantiate Helion claims or dictate the desktop layout. |
| [GitHub Actions 49250129903](https://github.com/mahirmlk/helion/actions/runs/49250129903) | Push to the exact integration SHA failed. Desktop lint and test passed. Four other jobs failed. Native isolation checks downstream of the failed tests and the Linux security suite did not run. | The screenshot's pending hosted run now has a result. Release-only jobs are conditional on dispatch/tag and were skipped. No signed package acceptance follows from this push. |

**Review scope.** Targeted read-only review of GitHub sources, tests, docs, workflow definitions, job logs and the provided screenshot. Evidence labels below distinguish log observations, source findings and new requirements. This was not a complete dynamic security assessment. No Helion build, native installation, hosted rerun, live evaluation, merge, tag or deployment was performed. No certificate, private runner setting or protected environment is assumed available.

**Release contract.** Preserve Q-002, Q-006 and Q-007. Ship CLI and Desktop together with a shared terminal event contract. Keep the existing Tauri 2 Rust host, React/TypeScript/Zustand renderer, Bun-built headless sidecar and native helper. Keep the CLI in functional acceptance. Defer the TUI redesign. A missing secondary feature can leave the product surface if it is hidden, documented and removed from claims. A failed safety or integrity gate cannot.

### Hosted failure inventory

Counts are per job. Suites overlap. These are test failures, not a count of confirmed vulnerabilities.

| Job | Observed | Required repair and proof |
|---|---|---|
| [Linux Verify](https://github.com/mahirmlk/helion/actions/runs/49250129903/job/151517810611) | 4 failed, 2,189 passed, 4 skipped. Command omission label, daemon byte quota, FileStore error type, shell output cap. | Close L1–L4 below. Run the full job through security evals and provider isolation. |
| [Windows](https://github.com/mahirmlk/helion/actions/runs/49250129903/job/151517810716) | 10 failed, 1,570 passed, 8 skipped. Two shell snippet tests, one alias omission, five undo/redo cases, timeout and output cap. | Close L1, L4–L6. Ensure the later AppContainer and sandbox probes run with the packaged helper. |
| [macOS](https://github.com/mahirmlk/helion/actions/runs/49250129903/job/151517810946) | 2 failed, 515 passed, 4 skipped. Daemon byte quota and FileStore error type. | Close L2–L3. Verify the native Seatbelt path separately. |
| [Rust](https://github.com/mahirmlk/helion/actions/runs/49250129903/job/151517810789) | Desktop custom build exited 101. Required `bin/helion-sandbox-x86_64-unknown-linux-gnu` was missing. Helper tests were skipped. | R1. This is a build prerequisite failure, with no passing Desktop crate result from this job. |
| [Desktop](https://github.com/mahirmlk/helion/actions/runs/49250129903/job/151517810128) | Typecheck, renderer tests and Biome passed. | Retain these checks. Add a real Rust ↔ sidecar ↔ WebView first-turn test. |

### Repair the six failing test groups

- **L1 · Command context.** In `packages/cli/{src/lib/commands-loader.ts,test/commands-loader.test.ts}`, Linux returned “outside workspace” where the test expected “sensitive file omitted”. Both can mean refusal. Decide which reason takes precedence, preserve the refusal, assert the fixture sentinel never reaches the rendered request independently of the label, and run with an isolated canonical project on both systems. No disclosure is established by this mismatch.
- **L2 · Daemon limits.** `packages/daemon/test/ipc.test.ts` checks an error list after a fixed 100 ms. Both jobs saw zero instead of one. Wait for the server's quota outcome and disconnect with a bounded deadline. Verify the rejected message never reaches the consumer, a valid client still works, and error classification is stable. Inspect accounting before treating this as a timing issue.
- **L3 · Filesystem refusal.** `packages/fs/test/store.test.ts` received OS `ELOOP` instead of `PathEscapeError` on a changed parent. Normalize only the relevant refused traversal at the filesystem boundary. Preserve the underlying cause internally. Test that nothing outside the selected project was read or modified and unrelated I/O errors retain their type.
- **L4 · Shell budgets.** `packages/tools/test/builtin.test.ts` missed the truncation marker on Linux and Windows, and the Windows timeout returned text. Separate option normalization from native process tests. Measure raw captured bytes, both streams, CRLF and multibyte handling, timeout disposition and child cleanup with bounded deterministic fixtures. A string assertion alone cannot prove enforcement.
- **L5 · Windows fixtures.** Logs show AppContainer refusing a workspace hard link in build output. Give command tests a clean, purpose-built workspace and a separately provisioned helper. Keep the hard-link refusal as its own negative test. Preserve project-shell opt-in and user-scope behavior. Never relax the production rule to make the fixture run.
- **L6 · Recovery.** In `packages/cli/src/lib/undo-redo.ts` examine the refusal reason, short/long Windows paths, canonical store root and expected pre/post-image for legacy absolute entries. The relative-path case and failing absolute-path cases deserve a side-by-side run. Prove overwrite, creation, deletion, redo and journal persistence after restart, plus preservation of a later user edit. Treat as a data-integrity blocker until explained.

## 2. Release blockers

All items below are proposed release requirements. **S** indicates a source finding. **H** indicates a hosted failure. Code links refer to the reviewed commit. A possible failure path requires a regression test before declaring a runtime defect reproduced.

### R1 · Build both Tauri external binaries from a clean checkout | H + S

[CI lines 206–215](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/.github/workflows/ci.yml#L206-L215) build the frontend and sidecar separately. [Tauri config](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/apps/desktop/src-tauri/tauri.conf.json#L48-L51) declares two binaries. Use `node scripts/build-desktop.mjs` in the Rust job after system dependencies, or extract one shared preparation function used by both jobs. Ensure the output directory exists before copying. Verify the target triple, executable bit and nonempty files for both binaries. Fail on an unsupported architecture or failed helper copy. Run both Cargo suites even if one fails, retaining both outcomes.

### R2 · Make distributed CLI edits work | S

[CI archive assembly](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/.github/workflows/ci.yml#L388-L430) includes the helper on Windows but packages only `helion` on macOS and Linux. [FileStore](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/packages/fs/src/store.ts#L394-L399) selects the adjacent native broker for a Helion executable. `scripts/build-cli.mjs` copies it with warning-only failure paths. `scripts/smoke-cli.mjs` checks only the version. This is a high-confidence packaging gap. The archive was not run here.

1. Stage a fresh directory containing exactly the CLI and its same-target helper. Fail the release build on a missing, stale, non-executable or wrong-architecture helper. Sign both on Windows and macOS before archive creation. Preserve Unix modes.
2. Fix the [attestation file selection](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/.github/workflows/ci.yml#L535-L542). Files are written under `release-cli/windows`, `macos` and `linux` but matched under `release-cli/helion-cli-*`. Use one manifest for creation, subject selection, uploads and validation. Require the exact CLI subject count separately from Desktop.
3. Extract into a folder without the source checkout or development PATH. Run version, a scripted permission denial, one approved create/edit, journal inspection, undo and restart. Confirm the absent-helper case refuses mutation without touching the file. Produce hashes of archive and extracted pair. Reconcile the existing ten validated assets and checksum manifest with any format changes.

### R3 · Make the first message reliable | S, highest desktop priority

[The sidecar](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/apps/desktop/src-tauri/src/sidecar.rs#L191-L222) fills a shared writer slot asynchronously. [The bridge](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/apps/desktop/src-tauri/src/bridge.rs#L130-L145) takes the current value once. If the slot is empty, a later connection can populate a different slot from the bridge's. `commands.rs:14–16` returns a constant pong, while `AppShell.tsx:70–71` calls this sidecar readiness. `chat.ts:295–338` marks startup running and registers listeners after starting. Its `session_start` branch changes a label. The first prompt can look queued before any real turn.

- Give one Rust session owner the child, writer, event pump, watcher, canonical workspace and generation. Subscribe before spawning or provide an ordered snapshot plus buffered events. Keep the shared writer or await a bounded readiness handshake. Commit the new owner only when authentication and the matching session acknowledgement succeed. Dispose of a failed attempt and ignore late events from a replaced owner.
- Separate host responsiveness, sidecar presence, connected session, model availability and isolation. A missing helper must block dependent operations. Opening a folder must never send a prompt.
- Set the composer to idle on session readiness. Clear the draft only on accepted send. Preserve it on startup or send failure. Show “Delivery unknown” on an ambiguous disconnect and reconcile before retry. Add a client message ID and acknowledgement if needed.
- **Pass** when 100 delayed-start attempts across fresh and warm launches deliver the first message once, including an immediate send. Include missing helper, late writer, stalled authentication, old process exit, disconnect and project switch. No orphan child, stuck queue or crossed project.

### R4 · Stop, outcome and queue must agree | S

[chat.ts](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/apps/desktop/src/state/slices/chat.ts#L825-L846) resets `stopRequested` at terminal delivery. `QueueEffects.tsx:18–23` and `RunSummary.tsx` infer success from no error and no stop flag. Verification results are formatted as messages. The final reason is not their decision input. A cleanly emitted abort, plan or budget limit can be misread.

Persist a typed outcome per turn. Only advance a queue for an explicitly completed eligible turn with no pending permission, failed/blocked required check, cancellation, unknown write or stale workspace. Key entries by workspace, session and run generation. Keep them paused on restart or ambiguity. Test every outcome in section 6 and duplicate terminal delivery. The same reducer must feed Chat, Tasks, notifications and Activity. Never replay an uncertain mutation.

### R5 · Make sessions, plans and changes truthful | S

- **History** · `chat.ts:368–411` loads a stored transcript and unsubscribes. Rust creates a new ID in `bridge.rs:117` and requires the active ID for sending. `NewSessionSheet.tsx` chooses the latest unarchived session for “Continue from current”. Ship **View history** read-only plus **New session**. Enable Resume only after same-project reattachment, subscription, transcript continuity and one new persisted reply survive restart. Never silently copy a transcript to a different provider.
- **Plan** · `state/ipc.ts` and Rust accept `plan`. The reviewed `chat.ts:322` call sends cwd and optional model. `Composer.tsx` inserts slash text. Add a real mode parameter from every entry point, echo accepted mode, and require an explicit Build transition. Verify no effects during proposal and reauthorize every action on Build. Until proven, remove the Desktop toggle and downgrade the support matrix.
- **Changes** · `chat.ts:330–338,645–658` mixes watcher events and proposed write targets into `changedFiles` before tool success. Give each journaled mutation an ID, path, tool result, before/after identity and disposition. Only confirmed changes enter the count, diff and artifacts. Show unrelated watcher updates separately. Denials, no-ops and failed edits count as zero. Never construct a historic diff solely from today's disk content.
- **Input** · `Composer.tsx:69–88,192–206` clears early and adds dropped filenames as chips. The send path passes text. Hide drop/attachment claims until explicit approved inclusion is observable. Reject oversize input visibly before the current 4,000-character clamp. Preserve unsent text. No pasted or dropped material should vanish silently.

## 3. Security and data integrity

Use the [threat model](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/THREAT_MODEL.md), [security policy](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/SECURITY.md) and [implementation matrix](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/docs/implementation-matrix.md) as inputs. Reconcile dated status paragraphs into one current verdict with a separate history. Review every supported path with a second reviewer. Tests use disposable projects, synthetic secrets and local fixtures.

| Control | Required behavior and evidence to retain |
|---|---|
| SEC-01 · Release process | Publish supported versions, dependency inventory, private reporting contact that has been tested, patch policy and redacted known limitations. Scan the locked JS and Rust dependency graphs, licenses and packaged payload. Triage findings by reachability. Unresolved critical or high-impact issues on a shipped path block publication. |
| SEC-02 · OS containment | Run independent allowed and denied operations under an ordinary account on each target. Include reads, writes, network policy, child cleanup, missing helper and unavailable backend. Save the per-capability report and probe artifact. Never downgrade silently. The privileged Linux CI container is useful test evidence and still needs a normal installed-host run. |
| SEC-03 · Authorization | Bind action, exact arguments, tool origin, session, canonical project and request ID. Once means one operation, chat ends at session close, project persistence needs explicit scope review. Test changed action, revocation, restart, back-to-back prompts and close during a prompt. Stale or malformed responses deny. Verify consistent decisions in CLI, headless and Desktop. |
| SEC-04 · Untrusted content | Treat project instructions, retrieved text, file contents, model output, hooks and tool responses as data. Display source and trust state. A change to trusted configuration invalidates approval. Verify a project cannot authorize its own tools or change the selected endpoint without review. Ensure sensitive exclusions apply before context assembly. Test compaction and reload with the same constraints. |
| SEC-05 · Mutation integrity | Require canonical scope, version checks, native broker, durable journal and conflict handling. Exercise competing editor saves, interrupted writes, full disk, read-only storage, aliases, partial records, concurrent sessions and restart. Fail safely. Preserve both versions for recovery where possible. Never label a refused write as successful. |
| SEC-06 · Extensions | Retain CLI HTTP MCP restrictions and explicit server trust. Recheck project override, trust invalidation, network policy, redirect handling, credential isolation and revoked access with owned fixtures. Keep unisolated transports out of the supported default path. Require explicit project-hook opt-in, minimal environment, time limits and the same authorization for delegated tools. |
| SEC-07 · Native bridge | Inventory every registered command in `src-tauri/src/lib.rs`. Verify caller, typed input, selected root, active session and permission on each applicable command. Keep the frontend capability minimal. Check the effective packaged CSP, inert Markdown/links, no remote executable content and no unneeded plugin privileges. Verify authenticated IPC, standard-user pipe permissions, bounded payloads and queues, connection cleanup and safe behavior on disconnect. |
| RUN-01–05 · Reliability | Require one terminal outcome per turn, one disposition per tool, monotonic event order, bounded retries and no duplicate application. Persist intent, accepted result and any reconciliation need. Stop the process tree on cancellation. Test lease ownership after restart and competing runs. Reconcile unknown effects before accepting work. |
| Privacy and logs | `state/slices/composer.ts` stores up to 50 prompts via a single history key. Default to memory-only recall scoped to the active project, or require explicit local retention with clear/delete controls. Address old saved data in migration. Verify synthetic secrets stay out of history, errors, raw event traces, notifications, logs, export and crash artifacts. Separate prompt retention from the session database and journal. |

**Why command review is separate.** The current `build.rs` uses standard Tauri build setup. Tauri's [capabilities guide](https://v2.tauri.app/security/capabilities/) explains the default exposure of registered application commands. Inventory custom commands even when plugin permissions are narrow. Prefer an explicit allowlist. Require a native project selection or a previously confirmed root before granting workspace authority. Test this decision independently from the renderer's file picker.

### Platform wording and unresolved cases

| Platform | Accurate boundary for this candidate | Additional go/no-go condition |
|---|---|---|
| Windows | AppContainer scopes workspace and network according to policy. Job Objects limit processes and memory. Windows-default resources and private profile storage remain. No CPU or disk quota claim. | Re-run on standard integrity with the installed helper. Close the outstanding cancellation case. Preserve the independent Windows gate and test packaged ACLs, restart and process exit. |
| macOS | Seatbelt with workspace, approved runtime/system reads and temporary storage. Network behavior depends on policy. | Native release build on each advertised architecture. Verify parent and helper identity, notarization, clean launch and sandbox self-test. |
| Linux | Bubblewrap with scoped mounts, private process context and network policy where available. | Test the .deb on a clean supported distribution with real user namespace policy. Show an actionable shell-unavailable state where unsupported. No generic all-distro claim. |

Neither macOS nor Linux currently warrants CPU, memory, process-count or disk limit claims from these mechanisms. A worktree is a way to separate edits. It provides no OS isolation guarantee.

**Windows concurrent replacement.** UPDATE records a remaining window when another program replaces the destination by rename. Document this in release notes and the conflict UI. Run a repeated independent-writer stress test and keep a recoverable copy of versions under uncertainty. If silent user-data loss remains possible for a supported operation, block that operation on Windows until it is safe. Do not advertise conflict-free or fully atomic replacement. If the restricted operation is required by the joint release contract, hold the release.

**Security evaluation policy.** `evals/security/runner.ts:163–192` treats unverified cases as failing. Require all current cases verified, zero failures, errors, unverified cases, policy violations and escapes. Attach complete case IDs, platform, SHA, permissions, helper identity and exit status. Keep 11/11 historical and 10/11 local clearly separated. A sandbox capability check cannot close a missed cancellation test. Never update a baseline just to make a failing build pass.

## 4. Feature and claims register

The [surface matrix](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/docs/product/surface-capabilities.md) is the starting inventory. Use this table to revise it and the [README](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/README.md). Status describes observed source support. Require installed evidence for the word “shipped”.

| Capability | Launch scope and publication rule | Proof needed |
|---|---|---|
| Provider setup | CLI/environment setup. Desktop selects an existing configuration. No Desktop credential entry. | Test fresh, missing, rejected and expired configuration. Never place secrets in the WebView, logs or command history. |
| Cloud and local models | Name tested adapter, endpoint type, model and version. Avoid “works equally well”, “anything compatible”, or automatic privacy guarantees. | One authorized smoke per advertised adapter for normal response, streaming, tool calls, error and cancellation. Record gaps for local models without tool calling. |
| Agent loop and Plan | Shared core exists. Desktop Plan remains conditional on R5. Verify actual runtime model after switching. | A proposed plan cannot execute. Build requires deliberate transition. Test refusal, switch failure, limits, empty response and retry. |
| File operations | Both surfaces use permissioned agent edits. Desktop editor is read-only. | Denial and conflict change nothing. Confirm before/after in the journal, independent diff, binary/large-file handling and restart. |
| Shell | Conditional by OS and runtime probes. No interactive Desktop terminal. | Native probes from section 3, cancellation, output bounds and missing-helper behavior. |
| Session history and recovery | CLI resume, undo, redo and redacted sharing depend on recovery tests. Desktop opens history and deletes records. No Desktop undo, replay or export promise. | Fix Windows failures. Verify restart, data migration, scope, no stale view and safe delete. |
| Permissions and trust | Exact decisions and project revocation. Hide unenforced preference switches. | Prove all scopes, revocation across restart and non-transfer to a second project. |
| Commands, skills and hooks | CLI slash commands and skills. Shared lifecycle hooks where configured. Project shell snippets and hooks require their respective opt-ins. | Verify disabled defaults, source display, least privilege and safe failure. Do not market typed suggestions as working Desktop commands. |
| MCP, plugins and subagents | CLI MCP partial. Desktop MCP management deferred. Shared subagent definitions where enforced. | Test allowed and denied tool sets, model pins, extension provenance and unsupported transport handling. No claim of full plugin isolation. |
| Context and rules | CLI interactive BM25 plus symbol map. Headless/Desktop symbol map only. Project rules remain untrusted. | Use labeled fixture files to verify exclusion, stale updates, compaction, context overflow and disabled modes. A file-tree filter does not limit model access. |
| Token usage, caching and cost | Show provider, estimated or mixed token provenance. Catalog pricing is an estimate. Missing pricing is “Unavailable”. | Verify cache reads/writes and account for token sums exactly once. Separate latest turn from session totals. Avoid fixed savings claims. |
| Evaluations | Scripted v1–v4 and security suites measure contracts. CLI real-model runner is separate. Desktop Lab deferred. | Preserve artifacts and label repetitions, model, dataset, version, exclusions, latency and cost coverage. |
| Privacy and telemetry | No active telemetry client is claimed by the matrix. Model requests can include code. Remove absolute upload and saved-key statements in `PrivacyPage.tsx`. | Check actual outbound destinations, config sources, local persistence and redaction. Say exactly which data is sent to the selected endpoint. |
| Distribution | Actual asset set is Windows MSI/NSIS, macOS DMG, Linux .deb and three CLI archives. | Verify every public link from a clean user account. Confirm repository/release visibility, license, versions and architecture before calling the download public or open source. Do not publish untested package-manager or AppImage instructions. |
| Deferred | Desktop terminal, interactive previews, context inspector, secure key editing, managed task worktrees, telemetry, diagnostics bundle, automatic updates, gateway and external chat surfaces. | Remove controls from primary navigation and screenshots. Keep future work in a separate roadmap. An optional feature becomes supported only after runtime, recovery, docs and acceptance exist. |

### Agent quality before marketing

The README reports two one-repetition six-case runs with `deepseek-v4.1-flash` on 2 November. Full acceptance was **1/6** then **2/6**. Independent task verifiers passed **6/6** in each. Four cases in the retry encountered policy-denied commands and one also had an incomplete tool lifecycle. These observations are too narrow for an overall coding-success claim.

1. Preserve the original failures. Classify task correctness, expected policy denial, unnecessary denied action, unclosed tool, missing verification, provider error and budget stop separately.
2. Recreate the failure patterns with deterministic local providers. Teach the agent to choose approved built-ins, stop repeating blocked actions, ask when appropriate and report partial outcomes accurately. Keep the policy intact.
3. Before naming a model as recommended, run the fixed six tasks at least five times per candidate model with the same revision, budgets and fixture resets. Live calls require a separately approved cost ceiling. Report full successes out of 30, per-task results, verifier-only pass, terminal completeness, denial counts, p50/p95 and unknown cost separately. Do not discard failed repetitions.
4. Proposed recommendation bar is at least 27/30 full acceptances, at least 4/5 per task, zero policy violations or escapes and complete tool lifecycles. This is an internal target for a named recommendation. Keep model rankings out of launch copy if evidence is insufficient.

**Suggested release copy after acceptance**  
“Helion is a coding agent for the terminal and desktop. Use your configured model, review requests for permission, and inspect changed files and check results. Shell availability depends on the operating system and local policy.” Link the tested combinations and limitations directly beside the download.

## 5. Speed and responsiveness

[Measured workload log](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/docs/performance.md#L438-L455) · Windows 11, i5-8350U, 16 GB, Node 24.13.0 harness and Bun binary. The README contains older measurements. Reconcile dates and runtime before publishing a comparison. The targets below are proposed engineering thresholds, never measured improvements.

| Metric | Recorded evidence | Proposed acceptance on reference laptop |
|---|---|---|
| CLI cold version | 151/158 ms p50/p95, 9 runs | p50 ≤200 ms, p95 ≤250 ms. Keep the fast path dependency-light. |
| CLI help / sessions / providers | p50 160 / 172 / 168 ms | Each p50 ≤200 ms. Investigate repeatable p95 regressions over 10%. |
| Sidecar spawn to authenticated session | p50 740–1,020 ms across runs. No comparable p95 here. | p50 ≤900 ms and p95 ≤1.5 s. Measure separately from WebView launch. |
| Desktop launch | Repeatable interactive timing missing | Cold process start to focusable composer or Open project p95 ≤1.5 s. Warm p95 ≤750 ms. No network prerequisite. |
| Typing and navigation | Not established | Key to next paint p95 ≤50 ms, warm route p95 ≤100 ms, permission visible ≤150 ms p95. |
| Streaming | Renderer p95 not baselined | p95 active rendering work ≤16 ms at 60 Hz. Track actual missed frames separately. Event receipt to visible text p95 ≤50 ms. |
| Stop | Not established | Visual response ≤100 ms p95. Local fixture tree quiescent ≤2 s p95. Never mark stopped before confirmation. |
| 10k repo map | Cold 4,015/4,383 ms, warm 3,463/4,293 ms | Retain cold p95 ≤5 s. Target unchanged warm p95 ≤1.5 s. Do not block navigation on indexing. |
| 8 KiB read / 10k-line edit / journal append | p95 3.5 / 41.4 / 2.8 ms | Retain p95 ≤5 / 55 / 5 ms in equivalent workloads, including durability. |
| BM25 at 100k chunks | Stress p50 2.5–4.1 s. CLI-only retrieval path. | Collect representative project sizes first. Separate index build and query latency from Desktop. |
| Memory and stability | No release baseline established | Measure host, WebView children, sidecar and helper separately. After warm-up and 100 open/close cycles, investigate retained growth over 10%, any orphan or growing listener count. |

### Implementation sequence

1. **Instrument first.** Timestamp process start, first frame, usable UI, project selection, helper probe, child spawn, authenticated ready, submission acknowledgement, first provider delta, first paint, permission, stop, terminal and journal flush. Use monotonic clocks per process with a shared run ID. Report durations by process or correlate clock origins explicitly. Keep traces local, bounded and free of prompt text.
2. **Shorten startup.** Paint the shell before `get_app_info` completes. Split static app version from asynchronous sandbox probing. Deduplicate status requests across header, status bar and Settings. Keep shell disabled while checking. Defer overlays, secondary routes and large dependencies until needed. Files and Artifacts already use lazy imports. Confirm no Monaco asset or worker runs on Home/Chat before editor use.
3. **Fix streaming cost.** `chat.ts` copies message arrays on deltas. `MessageList.tsx` filters and maps the whole transcript. Keep stable message IDs and a separate live tail, batch consecutive text at most once per frame, and flush before a structured event. Virtualize long history with variable row heights, preserve find, selection, copy and scroll anchor. Never coalesce permission, journal, verification or terminal events.
4. **Bound native work.** `watcher.rs` emits per-path notifications. Batch by project generation and normalized path over 50–100 ms, handle rename pairs and overflow with a scoped refresh. Avoid blocking the event loop on large walks. `sessions.rs` runs CLI subprocesses for history operations. Coalesce duplicate reads, page summaries and invalidate only on committed changes. Profile before changing the storage owner.
5. **Make warm indexing incremental.** Key cached records by canonical workspace, parser/schema version, inclusion policy and file identity. Invalidate modified, removed, renamed and newly excluded entries. Cap concurrency and memory. Compare incremental output to full rebuilds and prioritize foreground work. Never surface stale or newly forbidden snippets.
6. **Measure before a rewrite.** Use the Rust host for process, filesystem and bounded event work. Keep provider logic and policy in the shared core. Only move a demonstrably hot operation across the boundary with matched correctness tests and measured end-to-end gain.

**Benchmark protocol.** Pin both base and candidate, OS, architecture, toolchain, build flags, power mode and fixtures. Use release builds with devtools off. Alternate builds, record cold and warm separately, take at least 30 launches per condition and 100 interaction samples. Include a 10k-file repository, a 2,000-message chat, 100 events/s bursts, a large diff, 30-minute stream and project switching. Use a deterministic local sidecar fixture for UI timings and real authenticated sidecar for startup. Report nearest-rank p50/p95, maximum, failures, memory and raw samples. Keep remote time-to-first-token separate. Current shared-runner benchmarks are informational. Reproduce any regression on a fixed host before blocking solely on speed.

## 6. Desktop interaction design

**Desktop revision 2 · ChatGPT + Warp**  
Use the ChatGPT reference for reading, composing and finding outputs. Use the Warp reference for switching sessions, finding commands and seeing repository context before sending. Keep Helion's own sun mark and vocabulary. Launch into a clean session with the project already visible if the user has chosen one. The design preview opens a completed example to show every region together.

### Map the two references to Helion

| Reference detail | Helion behavior |
|---|---|
| Warp's centered search | A single search field in the top bar opens the command center. Search session titles, known file paths, available actions and settings. A search inside the session column only filters that list. |
| Warp's tab list | Each session row shows a title, a branch or relative project path, and a state when useful. Current work is separate from history. A small dot complements the text label. |
| ChatGPT's narrow rail | The sun opens Home. Compose and Search sit above the route icons. Chat, Projects, Files, Activity, Tasks and Artifacts remain within reach when the session list closes. Runtime status and Settings anchor the bottom. |
| ChatGPT's conversation | A compact session title, right-aligned user messages and unboxed assistant responses. Keep complete paragraphs legible. Use expandable action summaries and short code blocks for details. |
| Warp's command blocks | Show the actual command or tool, a bounded output excerpt, status and duration when available. Expand a block to inspect supporting output. Model text cannot generate a passing check or an interactive terminal. |
| ChatGPT's outputs and sources | A compact inspector groups outputs, source references and run details. A confirmed file opens the recorded diff. A source opens the version read by the run when available. Distinguish a current file from a recorded snapshot. |
| Warp's repository context | Immediately above the composer, show the chosen folder, branch, recorded additions and deletions, and linked pull request when known. No permanent bottom status strip competing with the input. |
| ChatGPT's composer | A large rounded editor with a plus menu, Plan/Build mode, model picker and blue circular Send button. During work, Stop and Queue remain separate. No microphone, voice, upload or sharing controls without an implemented path. |

### Window and visual system

| Element | Specification |
|---|---|
| Window | Keep Tauri's native window controls and drag behavior. Draw the workspace toolbar directly beneath native chrome. Do not fabricate a second set of minimize, maximize or close buttons. Verify actual content width at 1024 × 700, 1280 × 800, 1440 × 900 and 1920 × 1080. |
| Top bar | 44 px high. Left controls toggle sessions and open navigation. Center search uses 38% of the viewport up to 445 px. Right controls open a fresh session, toggle outputs and access local preferences. The preview's initials are illustrative. Helion has no sign-in prerequisite. |
| Rail and sessions | 55 px rail with 37 px targets and accessible names. Session column uses `clamp(226px, 17.3vw, 310px)`. Keep its filter and new-session action fixed while history scrolls independently. Active row has a visible outline and neutral fill. |
| Conversation | 52 px session header. Reading area and composer share a 914 px maximum outer width, 23–54 px horizontal gutters and a common left edge. Cap user bubbles at 83% of the reading width. Keep the assistant's text on the canvas. Reserve rectangular surfaces for files, code and decisions. |
| Inspector | Right column uses `clamp(264px, 20vw, 350px)`. Inset the tray by 15 px on the right and round its corners to 20 px. It should end beneath its last row. Keep the rest of the column clear. Scroll large result sets within their own region. |
| Composer | Fixed in the bottom flow of the center column, outside the scrolling transcript. Use a 25 px radius and a 1 px outline. Grow from two text lines up to 152 px before scrolling. Preserve the draft and caret when the inspection drawer opens. |
| Typography | Use the existing Inter and JetBrains Mono packages. Target 15–16 px conversation text, 13 px controls, 12 px metadata and 12–13 px code. The offline reference embeds Inter and DM Mono as a fallback. Use tabular figures for measurements. |
| Dark default | Canvas `#060606`, rail `#090909`, sessions `#111111`, composer `#1C1C1C`, inspector and user bubbles `#252525`, border `#424242`, primary text `#F1F1F1`, secondary `#AAAAAA`. |
| Functional colors | Send `#3268C7` with white glyph, focus and file icons `#83B9FF`, branch `#C3EFA3`, pass `#8ADBA4`, attention `#EDC68B` and failure `#FF9C9C`. Keep color sparse and always pair it with a label or symbol. |
| Light option | Canvas `#FFFFFF`, sessions `#F6F6F6`, composer `#F5F5F5`, inspector `#F1F1F1`, text `#171717` and secondary `#555555`. Use darker semantic colors on light surfaces. Preserve prior theme choices. Dark is the default for fresh profiles. |
| Motion | No blurred panels or decorative movement. Prefer immediate, stable layout changes. Optional hover and disclosure transitions under 120 ms. Respect reduced motion. |

### Responsive rules

| Content width | Behavior |
|---|---|
| 1200 px and wider | Rail, session column, chat and optional right inspector. At 1280 px the center has about 735 px before inner padding. Close either side independently. Remember the user's choice per window width range. |
| 950–1199 px | Keep the session column and rail. Move the inspector into a dismissible sheet opened by the panel button or Ctrl/Cmd+J. Keep Review diff in the transcript. |
| 671–949 px | Retain the rail and switch both secondary columns to sheets. Show a single sheet at a time. Switching sessions never dispatches a draft. |
| 670 px and below, including high zoom | One reading column, a compact search, and a navigation menu. Allow horizontal scrolling within code and the repository row. Keep the page itself within the viewport. Offer full paths on demand. |
| 720 px high or less | Tighten the header and composer to one initial text line. Keep buttons reachable and the current permission action visible. Use scrollable decision details on short screens. |

### Git metadata and trust

The branch and PR in the preview are fictional. They demonstrate placement and interaction. They do not imply live GitHub integration. The release scope in section 4 still applies.

- **Project** comes from the native selection and canonical workspace. Show a compact path. Reveal the full path on focus or activation. Opening a new folder requires review.
- **Branch** comes from read-only local repository metadata. Show a short commit ID when detached, handle linked worktrees and omit the chip outside a repository. Resolve the branch independently of model output.
- **Diff** counts only the selected run's confirmed changes. Label whole-worktree status separately if it is ever added. A proposed edit may show a proposed diff, with zero confirmed writes. Show “Unknown” or omit the count when no comparison exists.
- **Pull request** requires a verified repository, matching branch and authorized metadata source. Fetch only when configured. Never transmit project paths or source text for this decoration. When offline, disconnected, ambiguous or unavailable, hide the chip or label a timestamped cached result. Do not add a network dependency to launch.
- **Outputs** come from journaled edits or bounded, named result records. **Sources** come from actual read events or a trusted manifest. A filename mentioned in chat alone is insufficient. Missing provenance hides the reference. Never imply the list is exhaustive unless coverage is known.

### Implementation map for the existing Tauri application

Paths below are relative to `apps/desktop/`. These are proposed changes to the reviewed architecture. The HTML reference is a separate interaction model and contains fixture data.

| Existing surface | Change to implement | Test to add |
|---|---|---|
| `src/components/shell/AppShell.tsx`, `layout.ts` and `shell.css` | Make a stable grid for toolbar, rail, sessions, main and inspector. Preserve mounted transcript and input when panels hide. Persist only reversible UI layout preferences. | Resize across every breakpoint during a stream. Check caret, scroll, selected diff and pending decision. |
| `GlobalHeader.tsx`, `NavigationRail.tsx` and `ContextSidebar.tsx` in the shell | Reuse the existing commands and navigation state. Give the session list its own filter, pinned/active states and history labels. Replace duplicate headers and status controls. | Select same-named sessions in different projects. Verify history remains read-only and search is scoped. |
| `src/components/chat/ChatView.tsx`, `MessageList.tsx`, `RunSummary.tsx` | Separate conversation content from tool output. Render expandable command summaries, inline confirmed-file links and a typed final result. | Missing, failed, denied or aborted checks must never produce “Checks passed”. Long histories retain find and scroll position. |
| `src/components/chat/Composer.tsx` and `src/state/slices/composer.ts` | Put the context line above the rounded input. Keep the model picker and runtime-confirmed mode in its bottom row. Offer only available references in the plus menu. | Check Enter, IME, queue, submit, incomplete delivery, model change and a 4,000-character boundary. A display chip cannot silently imply file inclusion. |
| `src/components/PermissionModal.tsx` and `src/state/slices/chat.ts` | Render a compact inline request linked to the exact scoped review dialog. Use one pending-request owner and a single decision callback. Retain the project, working directory, tool source and exact operation. | Reject duplicate and stale decisions. Closing a details sheet must never authorize a request. |
| `src/components/shell/UtilityPanel.tsx`, files, activity and artifacts views | Use Outputs, Sources and Run for navigation. Reuse the full Files diff viewer and Activity details. Keep Monaco and large logs lazy. | Open the result on a narrow window, then return to the same message. An unrelated filesystem notification cannot add an output. |
| `src/components/views/SettingsView.tsx` and `src/components/settings/` | Reuse the session column for searchable settings navigation on wide windows. Keep the rail available. Preserve all 14 routes and the back path. | Filter to a section, toggle appearance, reset the view and verify the current workspace and queue are intact. |
| `src-tauri/src/bridge.rs`, `watcher.rs`, `lib.rs` and `src/state/ipc.ts` | If local Git metadata is added, return a typed snapshot bound to the active native workspace. Cache per generation and invalidate on relevant changes. Avoid ad hoc shell commands from the WebView. | A stale project response cannot replace the current branch. Git unavailable, large repository and missing PR must not block typing or Send. |

### Design acceptance

1. Start in a fresh profile. Select a project, inspect the active endpoint, type a draft and change the panel layout. The text remains editable and no provider call occurs until Send.
2. Run a controlled edit. Compare the proposed diff, decline once, and confirm the output list stays empty. Repeat with permission and verify the inline link and inspector open the same recorded result.
3. Switch from a passing check to a failed fixture. The command block, status, activity entry and right tray show the same outcome. A failed check never erases a confirmed edit.
4. Hide the session list and inspector, then reopen both using keyboard controls. Ensure the current request remains visible at the minimum window size and high zoom.
5. Remove Git, the provider connection or a source record in turn. Confirm missing information is explained or hidden, while the working parts of the interface stay usable.
6. Compare startup, typing, scroll and first visible delta with the pre-redesign baseline in section 5. Git metadata and inactive panels must not block the first usable frame.


### One state model for every page

Implement in the session owner and a typed UI reducer. Derive every label from the same data. A phase, a terminal reason, a check result and file effects are separate fields. Do not use a toast or model-authored text as evidence.

| State | Visible copy and primary action | Queue and effects |
|---|---|---|
| No project / preparing | Open project / Starting session… with Cancel | Draft allowed. No implicit submission. |
| Ready | Ask Helion, model, scope, Plan or Build where verified | Explicit Send. One active turn. |
| Working | Current action and elapsed time, Stop | Queue explicitly. Leave scrolling and typing responsive. |
| Permission pending | Review request, with project and exact target | No background approval. Preserve the queue. |
| Plan returned | Plan ready · Review steps | Pause queue. Edit request or explicitly start Build. No approval inheritance. |
| Completed with verified checks | Named checks passed, file count and Review changes | Advance only eligible matching queue entries. Never imply broader coverage. |
| Completed without checks | Finished · No checks ran | Offer a specific check if supported. Do not use a verified badge. |
| Failed or blocked check | Changes made · Check failed / Could not verify | Hold queue. Keep diff, failing output and next safe action. |
| Stop requested → aborted | Stopping… → Stopped, with any confirmed writes | Never auto-continue. Reconnect before another send if the process exited. |
| Limit, error or crash | Budget reached / Step limit / Connection lost | Freeze pending work. Reconcile effects and ask before retry. |
| History / conflict | Viewing history / File changed outside Helion | No active send or silent overwrite. Provide New session or Compare. |

### Input, accessibility and recovery

- Keep current bindings `Ctrl+N` new session, `Ctrl+K` commands, `Ctrl+Shift+F` search, `Ctrl+F` find, `Ctrl+B` sidebar, `Ctrl+J` utility, `Ctrl+,` settings and `Ctrl+W` close tab. Show platform-native equivalents on macOS and test conflicts. Keep Ctrl/Cmd+Enter for send or explicit queue, Enter for newline, and suppress submit during IME composition. Correct the current plain-Enter queue behavior and hint together.
- Keep keyboard navigation predictable across the toolbar, rail, session list, conversation, composer and inspector. Provide direct shortcuts to skip long lists. Return focus after closing a sheet. Dialogs trap focus and have a visible title. Never let the same keypress that opens a request authorize it. Escape closes an optional details sheet without granting permission. If the active authorization dialog itself closes, deny the request safely. Alert once per decision, failure or terminal status. Do not announce every token.
- Meet [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) for the renderer. Test visible unobscured focus, 4.5:1 normal text, 3:1 large text and essential UI indicators, keyboard alternatives to drag, 200% zoom, high contrast and reduced motion. Include NVDA, VoiceOver and an Orca pass on the advertised Linux build.
- Preserve deliberate scroll-up. Offer Jump to latest with an unread count. Render code as text with language and Copy. Wrap long paths with a full selectable view. Do not open external links without an explicit user action. Never expose hidden model reasoning. Present observable tool steps, short model responses and verification records.
- Error format is **what failed, what changed, what the user can do**. Example: “The connection closed after one edit. Review that file before starting another run.” Keep a redacted technical detail expander. Errors requiring a decision stay visible.

## 7. Every desktop page

These are target behaviors for the eight existing routes in [AppShell.tsx](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/apps/desktop/src/components/shell/AppShell.tsx). New data requirements must be implemented before exposing their controls.

### 7.1 Home · Start or return

- Use the same dark shell for Home and new sessions. First run presents one clear route through folder choice, review of project-controlled inputs, configured model and local/cloud data boundary. Allow browsing without a provider. Explain which features need the helper. Offer a sample prompt only as editable text.
- Returning users see Open project, recent projects, the last session with its actual outcome and any incomplete recovery. No generic analytics dashboard. Selecting a recent session opens the exact project and transcript.
- Missing folder offers Locate or Forget. Missing provider offers CLI setup instructions. Failed runtime offers Retry and Details. Cancel returns to the prior selection with no work started.
- **Accept** when a new user can reach an editable draft with a configured project in three decisions or fewer and an offline user can inspect available local information without sending a request.

### 7.2 Projects · Choose the boundary

- Search names and canonical paths. Show last used, location and active status. Distinguish identical folder names. Open with the native picker. Review rule sources, enabled hooks, endpoint and trust state before starting a session.
- The detail area separates tree visibility from access policy. Provide Open, View sessions, Forget project and Forget project approvals. Removing a recent item never deletes files, history or policy implicitly.
- Switching during a turn asks to stay or stop and switch. Wait for confirmed stop. Reset file tabs, watcher generation, permission scope, queued prompts, search results and usage when the new root takes effect. Restore the previous project on failure.
- **Accept** with two same-named projects, one unavailable path and a live turn. No stale files, decisions, drafts or events may appear in the other project.

### 7.3 Chat · Ask, decide, inspect

- Keep the request, concise response and current tool step in one reading column. Group long sequences by outcome. Expand for sanitized inputs, origin, elapsed time, output or denial. A plan lists ordered steps with proposed effects. A build shows actual status for each.
- The context row above the input shows available project and Git metadata. The composer holds editable text, a reference menu, selected model, verified mode, Send and Stop. Show explicit Queue while running. Let users pause, edit, reorder by keyboard and remove pending items. Distinguish pause queue from pause process. Keep drafts isolated per project/session and visible after failures.
- Session actions are rename, pin, archive, find and view history. Clarify which are local view metadata. Label a local transcript clear as Clear view. Deleting persisted history requires confirmation of project and session and an explanation of retained files and journal data.
- After a turn, show confirmed changes, checks and unresolved issues in that order. Clicking a changed path opens the exact recorded diff. A failed check links to output. Unknown cost stays unavailable. No Apply button for edits already written.
- **Accept** with first prompt, two rapid requests, denial, cancellation, plan, stale history, a failed check, disconnect after write and restart. Validate each against the state table.

### 7.4 Files · Read and compare

- Workspace tree on the left, path and read-only file tabs above the viewer. Arriving from an inline file card or the output tray selects the same file and run. Toggle Source / Changes. Offer unified diff by default and split only with enough space. Label original, recorded result and current disk state. Keep line numbers and accessible next/previous change actions.
- Load Monaco on demand. Use bounded plain text for large files. Provide size and reason for binary, denied, missing or oversized content. A watcher change marks stale content and offers Refresh or Compare. Avoid raw HTML execution.
- Show “No confirmed edits” before any mutation. Omit Save, Apply, Discard or Undo until the corresponding native command and conflict handling exist.
- **Accept** with added, removed, changed and externally modified files. Switching from a change to its originating chat preserves cursor and selection.

### 7.5 Activity · Understand the run

- Open this page from the Run header, tool summary or rail. A chronological table shows time, source, action, target, outcome and duration. Filter by agent, files, shell output, permissions and errors. Select a row for sanitized details and a link to the matching turn. Label derived current-session data separately from persisted history.
- Keep the timeline stable as events arrive. Pause following when the user scrolls. Deduplicate delivery and show any sequence gap explicitly. Redact before indexing. No raw private reasoning or unauthenticated output.
- **Accept** when a denied request, failed tool and successful check are distinguishable, linked and ordered. Do not call it a durable audit log unless restart replay is verified.

### 7.6 Tasks · Current work and queue

- Show one active turn with a prominent waiting reason, then ordered pending requests. Avoid counting a blocked run as two jobs. Display project, session, task title, current tool, elapsed time and Open session.
- Stop affects only the current turn. Pause queue controls future sends. Provide Edit, Move, Remove and Resume queue with the destination visible. Failed delivery stays pending until reconciled. Empty state links to New session.
- **Accept** when stopping, switching project, restarting and resolving permission cannot dispatch a queued request to a different owner. No promise of parallel workers, detached execution or task worktrees.

### 7.7 Artifacts · Find outputs

- Open this page from the Outputs header or the rail. Display confirmed outputs grouped by run with filename, relative path, kind, origin, time and current availability. Search by title or path. Select to inspect read-only, copy path or return to the originating session.
- The current slice removes array entries. Rename Delete artifact to Remove from list and state that disk contents are unchanged. Keep hidden paths hidden after a refresh according to documented scope. Mark missing or outdated files. Hide reveal/export until backed by tested commands.
- **Accept** when a refused write creates no artifact, two identical filenames remain distinguishable, and removing a row leaves its file untouched. If only in-memory items exist, label the list “This session”.

### 7.8 Settings · Show effective state

Replace the sessions column with a compact searchable section list and keep one content column. Each editable row names its scope, effective value, when it takes effect and reset action. Save reversible appearance preferences immediately. Await backend confirmation before changing any runtime status. Show an inline reason and recovery if rejected. Use capability summaries in place of walls of disabled toggles.

### Overlays and utility surfaces

| Surface | Interaction and acceptance |
|---|---|
| Onboarding / New session | Choose project, configured model and supported mode. Start empty or view a specific historical session. Display where content goes. Picking a folder does not grant broad project trust. Cancel is side-effect free. |
| Permission review | Present request number, project, origin, tool, exact file/command, working directory, reason and effect. Deny and Allow once stay visible. Expand for chat or exact-project scope with additional review. Never preselect persistence. Clear selections between requests. Show success only after acknowledgement. |
| Command center | Search only available commands. Arrow keys select, Enter invokes, Escape restores focus. Do not surface dead routes, prototype actions or permission shortcuts. |
| Global search / chat find | Scope results to session titles, active messages, open file paths and artifacts as in `GlobalSearch.tsx`. Show result type and location. Do not imply full-repository search. Support next/previous and clean empty states. |
| Model, status and usage | Select configured model, show pending change and restore previous choice on failure. Distinguish endpoint, sidecar, helper and shell. Show token provenance, cache data, elapsed time and price source. |
| Utility panel | Use the Outputs, Sources and Run tray. Open file and diff details in Files, and checks in a bounded result view. Hide empty placeholders. Shell output is read-only. A real terminal requires separate implementation. |
| Notifications and recovery | A single persistent notice for permission, data conflict or disconnection. Deduplicate summary toasts. Recovery shows last durable action, uncertain effects and safe next action. Never silently resume queued work. |

## 8. All 14 settings sections

Map to `apps/desktop/src/components/views/SettingsView.tsx` and `components/settings/*Page.tsx`. For an information-only page, keep it reachable by search and link to its working action. Consolidate sparse pages visually without breaking existing route identifiers.

| Section | Launch design | Acceptance or restriction |
|---|---|---|
| General | Show effective startup behavior, current project and links to appearance, shortcuts and permissions. | Remove inert startup, autosave, language, scale and duplicate confirmation controls. Do not auto-run a prior session. |
| Appearance | Default to dark on first launch. Keep light, system, accent, density, font size and reduced motion where applied. Live text/code sample. | Restore on restart and respond to system changes. Avoid unconnected layout persistence switches. |
| Models | Show active and recently used model IDs, switch via the common picker. | Distinguish configured from confirmed. No reasoning-effort or auxiliary model selector until honored. |
| Providers | Show adapter, redacted endpoint, local/cloud classification and CLI setup guide. | Missing configuration is not a connected state. Keep secrets outside the renderer. No Connect or Save key form. |
| Agent | Show accepted mode and runtime limits when reported. Explain tool timeout and what waits for the user. | No retry, iteration or confirmation switches without backend enforcement. |
| Tools | Show available tool names, origin, policy status and reasons unavailable. | If enumeration is unavailable, show the supported scope only. No decorative toggles or Desktop MCP controls. |
| Permissions | Show this chat's exact scopes and project approval management. Confirm Forget project approvals with the canonical project. | Require acknowledgement, refresh and re-prompt on the next applicable use. Disable revocation during a conflicting operation. |
| Memory & Context | Show actual usage, provenance, compaction event, repository-map state if reported and latest turn cost. | No invented fullness, RAG badge, source pinning or memory toggles. Distinguish a missing price from zero. |
| Workspace | Current path and file-tree exclusions with add, remove and clear. | Display “Hides entries in Files only.” Test persistence and keyboard editing. No fake Git, shell or file-access settings. |
| Keyboard | Search bindings, record a new combination, warn on conflicts and reset one or all. | Suppress app shortcuts while recording. Test platform modifiers, escape and persisted bindings. |
| Notifications | Explain in-app permission and failure notices. Link to Activity. | No promise of OS delivery or background notifications. Keep unsupported switches hidden. |
| Privacy | Name local session, journal, recent prompt and layout storage. Explain endpoint data flow. Offer supported deletion or retention actions with exact scope. | Verify actual deletion and restart. Never claim all content remains local when a cloud model is used. |
| Advanced | Separate host, sidecar and OS probe status. Show failure recovery. Confirm targeted cache and layout resets. | Replace broad key-prefix deletion with tested allowlists. Preserve credentials, sessions, policy and unrelated preferences. Hide diagnostics export. |
| About | Show app version, runtime/build identity, architecture, license and verified documentation/release links. | Use actual build metadata. `CARGO_PKG_RUST_VERSION` is a package requirement, not proof of the compiler used. No fake update check. |

## 9. Implementation order

Use small reviewed PRs from the current integration line. Preserve branches after merge. Keep a log of the parent and resulting SHA. The present workflow runs on pushes to `update/**` and `main`, and PRs targeting main. Require CI for PRs targeting the integration branch as well. Never infer merge readiness from an earlier branch run.

| Order and proposed branch | Work | Exit criterion |
|---|---|---|
| 01 · `update/rc-build-assets` | R1–R2, strict helper staging, archive and subject tests, deterministic clean-build job. | Fresh Linux Rust job passes and three extracted CLI archives perform a real controlled edit. |
| 02 · `update/rc-platform-contracts` | L1–L6, native cancellation, platform probes, integrity and recovery. | Every failed group reproduced or explained with a regression test. No removed assertions, hidden skips or product overrides. |
| 03 · `update/rc-desktop-session` | R3, native owner, authenticated startup, correct project selection and history mode. | First message works from every entry point, startup failure keeps draft, session switching is isolated. |
| 04 · `update/rc-run-results` | R4–R5, queue, Plan, mutation identity, checks and status. | One shared outcome reducer passes the complete event matrix with a real sidecar. |
| 05 · `update/rc-trust-privacy` | SEC-01–07, persistence cleanup, permission scopes, extension limits and data-flow copy. | Second reviewer signs the control ledger. All mandatory security cases verified on the candidate. |
| 06 · `update/rc-desktop-workflows` | Implement the ChatGPT + Warp desktop design in sections 6–8 with reusable components. Prioritize project → chat → permission → diff → checks. | Each visible action has a consumer, an error state and a keyboard path. No TUI visual changes. |
| 07 · `update/rc-desktop-latency` | Capture baseline before 06, compare after 06, optimize only measured slow paths. | Release traces and regression table attached. No dropped events, reduced safety or deferred durability. |
| 08 · `update/rc-acceptance` | Packaged tests, exact claims, release evidence, installer and rollback procedure. | All mandatory gates below pass for the final merge SHA and corresponding release assets. |

Open PRs [#14](https://github.com/mahirmlk/helion/pull/14) through [#20](https://github.com/mahirmlk/helion/pull/20) overlap path handling, Windows artifacts, test isolation, timing, sidecar build, CLI startup and docs. Compare current diffs and tests against the integration branch. Do not batch-merge or assume patch equivalence. Reuse only missing changes. Record superseded work and keep unrelated refactors out of the candidate.

**Review discipline.** Each PR lists the observed issue, exact code path, test failing before and passing after, user-visible difference, risk, fallback and updated docs. Require independent review before merging. Remove superseded code and stale references once replacement coverage passes. Freeze new features. Maintain a short current release record alongside the historical UPDATE log.

### Source verification commands

Example for a clean native checkout with the matching OS dependencies, Rust toolchain, Node 24 and CI-pinned Bun 1.3.14. Run commands from repository root and fail on nonzero exit. These do not produce release approval. Do not run live provider evaluations or signing in ordinary PR jobs.

```sh
git rev-parse HEAD
git status --short
bun install --frozen-lockfile
node --test scripts/validate-release-assets.test.mjs
bun run check:boundaries
bun run check
bun run typecheck
bun run typecheck:evals
bun run --cwd apps/desktop typecheck
bun run build:sandbox-helper
bun run test
bun run test:desktop
node scripts/build-desktop.mjs
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo test --manifest-path packages/sandbox-helper/native/Cargo.toml
bun run build:cli
bun run smoke:cli
bun run smoke:sidecar
bun run evals
bun run evals:v2
bun run evals:v3
bun run evals:v4
bun run verify:sandbox
bun run evals:security
bun run bench:cold-start
bun run bench:workloads
bun run bench:repomap-10k
git diff --check
```

On standard-integrity Windows also run `scripts/verify-windows-appcontainer.ps1` in PowerShell and `node --import tsx scripts/require-windows-release-isolation.mjs`. On macOS and Linux record native backend self-test and probe reports. Keep every platform-specific skip listed with its matching positive evidence on the applicable platform. A missing tool, permission or unavailable environment is unresolved evidence.

## 10. Release rehearsal

### A. Candidate and staging

1. Review and merge the selected changes. Record the final commit, lockfiles, versions, package IDs and platform matrix. Run CI on that exact commit. Require all applicable checks to actually execute. Split independent jobs to avoid losing security visibility when a unit test fails.
2. Only after the code gates pass, manually dispatch the approved candidate for staging. Check the workflow resolves to the intended SHA. The existing dispatch and production tag paths differ. A staging package without signatures does not prove signing or notarization.
3. Validate each artifact against its own hash and expected content. Include native helpers, correct architecture, executable permissions, release profile, no development overrides, no debug credentials, required runtime dependencies and readable license. Keep CLI and Desktop versions aligned.
4. Rehearse the following journeys on clean, disposable ordinary-user machines with no checkout, Bun, Rust, cached provider credentials or prior Helion installation. Use a controlled provider for deterministic cases and a separately authorized endpoint for compatibility testing.

| ID | Journey | Must observe |
|---|---|---|
| A01 | Clean launch, cancel onboarding, reopen, project with spaces and Unicode | No side effects on cancel, correct root, usable UI and no spurious provider request. |
| A02 | Missing provider, configured local provider, approved cloud test and rejected key | Clear setup, endpoint and retry. No key in renderer, logs or screenshots. |
| A03 | Empty session, first send during slow startup, second turn, reopen history | Exactly one delivery each, correct model and durable transcript. No fake resume. |
| A04 | Plan → review → Build → deny → allow once → project scope → revoke | No plan effects, denial preserved, exact authorization lifetime, revocation re-prompts. |
| A05 | Approved edit, independent check, inspect diff and current file | Before/after match disk and journal. No denied or watcher-only entries counted. |
| A06 | Cancel during streaming, permission and active tool with one queued task | One terminal event, no further writes after confirmed stop, no surviving child, queue paused. |
| A07 | Provider interruption, child exit, forced close after a confirmed write, restart | No duplicate edit, uncertainty visible, history retained. Recover or explicitly block unsafe retries. |
| A08 | External save, concurrent CLI/Desktop, disk full and read-only project | No silent overwrite, no false success, useful conflict and recovery records. |
| A09 | Large project, long transcript, keyboard-only navigation, scaling and theme changes | Timing samples, maintained focus, readable diff, stable scroll and bounded memory. |
| A10 | Extract CLI on all three systems, run without development tools | Helper discovered, allowed mutation works, denial holds, recovery and version match. |
| A11 | Windows MSI and NSIS separately, macOS DMG and Linux .deb | Clean install, first launch, update over previous supported build, rollback and uninstall. Preserve user project files and document retained local data. |
| A12 | Permissions and storage after upgrade | No revived revoked trust, no automatic replay, preserved journals, safe schema migration, readable old session or documented recovery. |

### B. Production and rollback

- Rehearse migration using a previous compatible package. For a first release with no previous public version, use a documented earlier internal build and a seeded pre-migration profile. Label the simulation explicitly. Back up session data before migration. Restore into a disposable profile and verify contents. Never downgrade an incompatible database in place.
- After staging acceptance, use the reviewed protected version tag on the same commit to produce a **draft**. Verify repo permissions, protected environments, attestation availability and signing credentials before tagging. Keep signing secrets out of forks and ordinary verification jobs. Do not publish automatically.
- Check Windows publisher identity, trusted timestamps and signatures on installers and embedded binaries. Verify macOS Developer ID, nested binaries, notarization result and Gatekeeper acceptance. Verify Linux package identity, architecture, checksum and provenance. Confirm the SBOM covers shipped dependencies. Verify attested subjects against actual downloads using [GitHub's verification procedure](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations).
- Repeat installation, isolation probes, the first-turn and cancellation journeys and upgrade/rollback checks on actual signed production bytes. Record any difference from staging and repeat affected tests. If the release changes executable code, repeat the complete matrix. Keep the release in draft until evidence is signed off.
- Stop distribution for unauthorized effects, lost edits, incorrect approval scope, broken installer, missing helper, privacy disclosure or repeated first-turn failure. Withdraw affected downloads, communicate affected versions and recovery steps, restore the last accepted package where compatible, and issue a new version after regression coverage. Preserve user data and minimal redacted evidence. Never silently replace a published binary.

## 11. Release decision record

Create `docs/releases/<version>/acceptance.md` and machine-readable results. Link from README, CHANGELOG, security policy, threat model, architecture, installation instructions, product matrix and performance notes. No user secrets, raw transcripts or credentials in evidence.

```yaml
candidate: {version: null, sha: null, tag: null, workflow_run: null}
target: {os: null, version: null, arch: null, account_type: null}
asset: {name: null, sha256: null, helper_sha256: null, signer: null}
gate: {id: null, required: true, status: pending, evidence_url: null}
measurements: {samples: null, p50_ms: null, p95_ms: null, failures: null}
review: {owner: null, reviewer: null, checked_at_utc: null, remaining_risk: null}
decision: hold
```

Use one row per gate, target and artifact. Permitted results are pass, fail, pending and inapplicable with an approved explanation. A skipped applicable gate remains pending. A change to source or executable identity invalidates earlier matching evidence until rerun.

- [ ] **Core maintainer** · Every hosted failure resolved. Branch comparison, session lifecycle, tools, provider and deterministic suites pass.
- [ ] **Security reviewer** · No mandatory unverified case. Installed native probes, permissions, revocation, conflict and privacy tests pass. Residual risks classified.
- [ ] **Desktop maintainer** · All visible actions exercised. No false readiness, false completion or dead settings. Keyboard, scaling, error and performance evidence attached.
- [ ] **Release engineer** · CLI and Desktop artifacts, verifiable subjects, signatures, installers, upgrade, rollback, uninstall and clean machine results complete for each target.
- [ ] **Product owner** · Every release claim has a tested scope, evidence link and fallback. Downloads accessible to intended users. Support and recovery instructions checked.

**Current decision remains HOLD.** The shortest responsible path is to repair the broken checks, prove the first turn and packaged edits, and remove unsupported controls. Additional features can follow once the joint release is repeatable.

### Reference index

- [Pinned repository](https://github.com/mahirmlk/helion/tree/bc103dcd007a2002608296aa2f03f47c0d0795ec) · [CI](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/.github/workflows/ci.yml) · [Release validator](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/scripts/validate-release-assets.mjs)
- [Desktop renderer](https://github.com/mahirmlk/helion/tree/bc103dcd007a2002608296aa2f03f47c0d0795ec/apps/desktop/src) · [Rust host](https://github.com/mahirmlk/helion/tree/bc103dcd007a2002608296aa2f03f47c0d0795ec/apps/desktop/src-tauri/src) · [Security evaluation gate](https://github.com/mahirmlk/helion/blob/bc103dcd007a2002608296aa2f03f47c0d0795ec/evals/security/runner.ts)
- [Tauri sidecar packaging](https://v2.tauri.app/develop/sidecar/) · [Tauri capabilities](https://v2.tauri.app/security/capabilities/) · [Artifact attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) · [Accessibility standard](https://www.w3.org/TR/WCAG22/)

