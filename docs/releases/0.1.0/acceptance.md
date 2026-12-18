# Helion 0.1.0 — Release acceptance record

Decision record per `HELION_SHIP.md` §11. Machine-readable twin:
[`acceptance.yaml`](./acceptance.yaml). No secrets, transcripts, or
credentials appear in this evidence.

## Candidate

| Field | Value |
|---|---|
| Version | 0.1.0 (developer preview) |
| Tested code SHA | `968913640fff9d94d99d13829e75ceb2c83ca70b` (`main` after fast-forwarding `update/rc-integration` and merging PRs #14–#19; hosted CI run `50299033568` green). Earlier: `d1f4c88…` (rc-integration merge, tree-identical to gated `c5519b6`), `81b3774…` hosted-green (TUI merge tip), `0dbce33…` locally verified (desktop residuals), `5eb1bb6…` pre-TUI evidence base. |
| Integration line | `update/rc-integration`; rc-01…rc-08 + rc-ci-fixes + rc-desktop-prototype-finish + TUI branches preserved |
| Tag | none (no release tag cut) |
| Workflow run | [`50299033568`](https://github.com/mahirmlk/helion/actions/runs/50299033568) — **success** on `9689136` (main after PR merges); staging dispatch [`50292956137`](https://github.com/mahirmlk/helion/actions/runs/50292956137) — **success** all platforms incl. MSI/NSIS smokes, artifacts uploaded; [`50276656448`](https://github.com/mahirmlk/helion/actions/runs/50276656448) success on `7d5a29e`; [`50260019115`](https://github.com/mahirmlk/helion/actions/runs/50260019115) green on `81b3774`. This record's follow-up edits are doc-only on top. |
| Test host | Windows 11, managed agent shell (see environment notes) |
| Target of local gates | Windows x64 (native); macOS/Linux evidence pending hosted runs |

## Decision

**HOLD.** All local gates pass on the candidate lineage through
`9689136`, and the full hosted CI battery passes there (run
`50299033568`, success), as it did on the earlier candidate SHAs. The decision stays HOLD until the
remaining release gates pass: signed installers, clean-machine
install/upgrade/rollback/uninstall journeys (SHIP §10 A01–A12),
extracted-CLI archives on macOS/Linux from the release workflow,
attestation verification against actual downloads, and packaged-app
timings. No downloadable build is approved by this record.

## Local gate evidence (this host, final SHA)

| Gate | Result | Evidence |
|---|---|---|
| Release-asset validator (`node --test scripts/validate-release-assets.test.mjs`) | pass (2/2) | §9 verification list |
| Package boundaries (`bun run check:boundaries`) | pass (31 packages, acyclic) | |
| Biome (`bun run check`) | pass (816 files at `5eb1bb6`); scoped re-check pass at `c5519b6` (41 files changed by the A–D stack) | |
| TypeScript: root, evals, desktop (`tsc --noEmit` ×3) | pass | |
| Sandbox helper build (`bun run build:sandbox-helper`) | pass | |
| Root test suite (`bun run test`) | pass — 2270 passed, 32 skipped (platform-gated), 212 files at `c5519b6` (2243 at `0dbce33`, 2175 at `5eb1bb6`) | Skips are platform-gated cases; each needs its matching positive evidence on the applicable platform (§9) |
| Desktop suite (`bun run test:desktop`) | pass — 557 passed, 69 files at `c5519b6` (554 at `0dbce33`, 547 at `5eb1bb6`); frontend build (`bun run build`) pass | |
| Rust desktop crate (`cargo test src-tauri`) | pass — 52 passed | incl. session-owner, SEC-07 scope guard, watcher coalescing |
| Rust sandbox helper (`cargo test native`) | pass — 25 passed | |
| CLI build (`bun run build:cli`) | pass | |
| CLI smoke (`bun run smoke:cli`) | pass — version 0.1.0 | |
| Sidecar smoke (`bun run smoke:sidecar`) | pass — first frame `session_start` | |
| Extracted-CLI edit journey (`node scripts/smoke-cli-edit.mjs`) | pass — deny → approved broker write → journal → restart read → helper-absent refusal | R2 evidence on Windows |
| Evals v1 | pass — 15/15 | deterministic fixtures |
| Evals v2 | pass — 10/10 | |
| Evals v3 | pass — 4/4 | |
| Evals v4 | pass — 2/2 | |
| Windows release isolation gate (`verify-windows-appcontainer.ps1` + `require-windows-release-isolation.mjs`, default TEMP) | pass — profile create/remove, workspace write allowed, sibling read/write denied, hard-link escape refused, loopback denied without network capability | |
| `bun run verify:sandbox` | pass on CI (Linux + Windows jobs, run `50242167155`). Locally under the managed shell the AppContainer probe is denied (0x80070005) when spawned through bun/node — 0 verified / 18 unverified / 0 failed here — while the dedicated isolation gate above passes; superseded by CI evidence on the candidate | |
| Security eval (`bun run evals:security`) | pass on CI (Linux docker suite in run `50242167155`, all 11 cases verified incl. cancellation). Locally 10/10 verified + 1 unverified (same probe-spawn limitation), 0 violations, 0 escapes | |
| Desktop build prep (`node scripts/build-desktop.mjs`) | pass — frontend build + both Tauri external binaries staged and verified (triple, executable, size) | R1 (Windows leg) |
| `git diff --check` | pass | |

### Benchmarks (informational, this host)

| Benchmark | Result | §5 proposed threshold |
|---|---|---|
| CLI cold start (`bench:cold-start`) | p50 164–172 ms, p95 182–191 ms | p50 ≤200 ms, p95 ≤250 ms — within |
| fs-read 8 KiB (`bench:workloads`) | p95 3.6 ms | retain ≤5 ms — within |
| fs-edit 10k-line replace | p95 26.5 ms | retain ≤55 ms — within |
| Journal append 2 KiB | p95 4.4 ms | retain ≤5 ms — within |
| Sidecar spawn→session (`ipc-sidecar-startup`) | p50 813 ms, p95 1024 ms (n=5) | p50 ≤900 ms, p95 ≤1.5 s — within |
| Repo map 10k files (`bench:repomap-10k`) | cold p50 3.99 s / p95 4.07 s, warm p50 1.07 s / p95 1.26 s (n=5 each, at `c5519b6`; output unchanged: 800 symbols, 21050 bytes) | cold ≤5 s — within; warm ≤1.5 s target — **met** (settled files now trust metadata instead of read+hash; full cache rewrite skipped when unchanged) |
| TUI slash input path (`bench:input`) | first list p95 0.12 ms (n=100), per-keystroke filter+select p95 0.08 ms (n=500), 49 built-in commands | HELION_TUI §332: first list ≤75 ms, selection ≤33 ms — within (filtering only; key-to-paint needs a real terminal) |
| Streaming deltas (rc-07 harness, deleted after measurement) | 1000 deltas: 1000 store updates → 1 per frame | event-receipt→visible-text p95 ≤50 ms — packaged measurement pending |

Benchmarks are informational CI steps; packaged-app launch and
frame-time measurements (§5 table) require release builds on clean
machines and are pending below.

## Hosted CI evidence

Run [`50299033568`](https://github.com/mahirmlk/helion/actions/runs/50299033568)
on `9689136` (main after PR merges #14–#19) — conclusion **success**:
Rust tests, Verify (Linux/Windows/macOS), Desktop lint & test green.
Staging dispatch [`50292956137`](https://github.com/mahirmlk/helion/actions/runs/50292956137)
on `98a4cac` — conclusion **success**: unsigned packaging + NSIS/MSI
install/uninstall smokes green on Windows, DMG (staging) on macOS,
deb on Linux; 8 artifacts uploaded (desktop ×3, CLI ×3, bench, security).
Run [`50276656448`](https://github.com/mahirmlk/helion/actions/runs/50276656448)
on `7d5a29e` — conclusion **success**: Rust tests, Verify (Linux),
Verify (Windows), Verify (macOS), and Desktop lint & test all green;
the three release-packaging jobs skipped as tag-gated. Run
[`50260019115`](https://github.com/mahirmlk/helion/actions/runs/50260019115)
on `81b3774` (TUI redesign merged) — all jobs green. Run
[`50242167155`](https://github.com/mahirmlk/helion/actions/runs/50242167155)
on `5eb1bb6` — all jobs green:

- **Verify (Linux)**: release-asset validation, boundaries, bubblewrap
  mechanism check, root + desktop tests, lint/typecheck, `verify:sandbox`,
  deterministic evals, CLI build + smokes, sidecar build + smoke,
  benchmarks (informational), security eval suite (docker, privileged),
  provider-isolation guard. Artifact-retention steps are
  continue-on-error (informational); quota annotations may appear while
  account storage recalculates after the 2026-12-16 prune of ~3.6GB of
  superseded installer artifacts.
- **Verify (Windows)**: platform-sensitive tests, typecheck, AppContainer
  boundary gate (`verify-windows-appcontainer.ps1`), `verify:sandbox`.
- **Verify (macOS)**: green.
- **Rust tests**: desktop crate + sandbox helper on Linux — the clean
  Linux Rust build leg of R1 (local WSL cannot install GTK/WebKit).
- **Desktop lint & test**: green.

Fixes landed for the failures this battery exposed (rc-ci-fixes):
Windows timeout-clamp test uses a cmd builtin (external interpreters do
not launch reliably in the CI AppContainer); sessions journal-flush test
pins the proactive interval off (100ms timer raced the assertion);
AppContainer verifier gained an explicit `exit 0` (pwsh 7 propagated the
isolated curl's exit code after all PASS lines). A real race found by the
battery — the journal flush could erase a concurrent cross-process append
between COMMIT and truncate (15/16 entries) — is fixed with a two-phase
flush that rewrites only entries past the flushed max sequence.

## Pending hosted gates (decision blockers)

| Gate | State | How it clears |
| Signed Windows MSI/NSIS, macOS DMG (notarized), Linux .deb | pending | Pipeline complete; staging dispatch `50292956137` proves packaging + installer smokes on all platforms with artifacts uploaded. **Blocker: 8 signing secrets unconfigured** (`WINDOWS_CERTIFICATE[_PASSWORD]`, `APPLE_CERTIFICATE[_PASSWORD]`, `APPLE_TEAM_ID`, `APPLE_ID`, `APPLE_PASSWORD`, `KEYCHAIN_PASSWORD`). Add secrets (production environment), then tag `v0.1.0` |
| Clean-machine journeys A01–A12 (install, first launch, upgrade, rollback, uninstall; §10) | pending | Disposable ordinary-user machines, no checkout/toolchain. Local clean-profile CLI simulation passed (extracted zip in fresh HOME/config, minimal PATH: version + edit journey) — GUI journeys still pending |
| Attestation verification against downloaded assets | pending | GitHub verification procedure per §10 B (awaits tag-run artifacts) |
| Packaged Desktop timings vs §5 thresholds | pending | Release builds, ≥30 launches/condition per §5 protocol. Staging indication: launch-to-window cold 1260 ms (n=1, fresh profile), warm 109–120 ms (n=3) |

## Reviewer sign-off (all pending — decision HOLD)

- [ ] **Core maintainer** — every hosted failure resolved; branch comparison, session lifecycle, tools, provider and deterministic suites pass on the candidate.
- [ ] **Security reviewer** — no mandatory unverified case; native probes, permissions, revocation, conflict and privacy tests pass on the candidate.
- [ ] **Desktop maintainer** — all visible actions exercised; no false readiness/completion or dead settings; keyboard, scaling, error and performance evidence attached.
- [ ] **Release engineer** — artifacts, verifiable subjects, signatures, installers, upgrade/rollback/uninstall and clean-machine results complete per target.
- [ ] **Product owner** — every release claim has tested scope, evidence link and fallback; downloads accessible; support/recovery instructions checked.

## Known residuals (accepted, documented)

- Windows has no rename-exchange primitive: a rename-placing external
  writer inside the final conditional-mutation window can still be
  lost (in-place writers are detected and restored). See UPDATE.md
  closeout and `docs/security/`.
- Composer branch chip is implemented via the workspace-bound typed
  `get_git_branch` snapshot (local `.git` parsing, no shell-out);
  the linked-PR chip stays omitted until an authorized metadata
  source exists (hide-when-unavailable per SHIP §6).
- Closed on the A–D stack: Home rows show the persisted last-turn
  outcome label (S1 — outcome recorded to session metadata at every
  `session_end`, surfaced through the typed store→desktop chain), and
  Projects has the §7.2 review pane fed by the redacted typed snapshot
  (S2 — rule presence, hook events, endpoint host, trust fingerprint;
  credentials and file contents never cross the bridge).
- Command blocks show tool + status + bounded output excerpt +
  duration from `tool_result` (600-char ANSI-stripped cap). Closed at
  `0dbce33`: sidebar collapse persists per width range (legacy single
  preference migrates), and the context row shows ± line totals when
  every confirmed change record carries recorded edit stats (whole-file
  writes without prior content stay count-only).
- Repo-map warm target met at `c5519b6` (warm p95 1.26s ≤1.5s on the
  10k bench; settled files trust metadata, unchanged cache not
  rewritten; output byte-identical).
- Protected release tags: the repo went public on 2026-12-18 and the
  "Protected release tags" ruleset (id 29899329, `refs/tags/v*`:
  no deletion/update/non-fast-forward) is now active, restoring the
  workflow's `ref_protected` gate. The earlier environment-gate
  substitution (`5812996`, warning path) remains dormant. Environment
  required-reviewer protection could not be set via API (422) — tag
  ruleset is the operative control.
- Public-repo hardening (2026-12-18): vulnerability alerts and
  automated security fixes enabled; `.envrc`, `.mcp.json`, `.claude`,
  `.gemini` gitignored (local agent config must never be committed);
  tracked-tree secret scan found only synthetic test fixtures.

## Environment notes

- Gates ran in a managed Windows shell. `TEMP`/`TMP` were redirected
  to the repo-local `.build-tmp` for test suites (the managed shell
  denies `%TEMP%` mkdir); the Windows isolation gate ran with the
  default TEMP as required.
- WSL Ubuntu exists for Linux tests (Bun + Cargo installed) but
  `sudo` needs a password there, so GTK/WebKit libraries for the
  Linux desktop compile could not be installed locally.
