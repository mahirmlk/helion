# Helion 0.1.0 — Release acceptance record

Decision record per `HELION_SHIP.md` §11. Machine-readable twin:
[`acceptance.yaml`](./acceptance.yaml). No secrets, transcripts, or
credentials appear in this evidence.

## Candidate

| Field | Value |
|---|---|
| Version | 0.1.0 (developer preview) |
| Tested code SHA | `794706c1e8cef450536b90f3f45f7dec61b371fa` (`update/rc-integration` before this record was added; the record merges doc-only on top) |
| Integration line | `update/rc-integration`; rc-01…rc-08 branches preserved |
| Tag | none (no release tag cut) |
| Workflow run | none yet — hosted CI on the final SHA is itself a pending gate |
| Test host | Windows 11, managed agent shell (see environment notes) |
| Target of local gates | Windows x64 (native); macOS/Linux evidence pending hosted runs |

## Decision

**HOLD.** Every gate that can execute on this host passes (one
environment-blocked probe and one unverified security case are
recorded as pending, not failures). The release decision stays HOLD
until the hosted gates below pass on the final SHA: CI rerun,
native macOS/Linux sandbox probes, signed installers, clean-machine
install/upgrade/rollback/uninstall journeys (SHIP §10 A01–A12), and
attestation verification against actual downloads. No downloadable
build is approved by this record.

## Local gate evidence (this host, final SHA)

| Gate | Result | Evidence |
|---|---|---|
| Release-asset validator (`node --test scripts/validate-release-assets.test.mjs`) | pass (2/2) | §9 verification list |
| Package boundaries (`bun run check:boundaries`) | pass (31 packages, acyclic) | |
| Biome (`bun run check`) | pass (816 files) | |
| TypeScript: root, evals, desktop (`tsc --noEmit` ×3) | pass | |
| Sandbox helper build (`bun run build:sandbox-helper`) | pass | |
| Root test suite (`bun run test`) | pass — 2175 passed, 32 skipped (platform-gated), 203 files | Skips are platform-gated cases; each needs its matching positive evidence on the applicable platform (§9) |
| Desktop suite (`bun run test:desktop`) | pass — 536 passed, 69 files | |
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
| `bun run verify:sandbox` | **pending** — 0 verified / 18 unverified / 0 failed on this host: the AppContainer profile probe is denied (0x80070005) when the helper is spawned through bun under the managed shell, while the dedicated isolation gate above passes via PowerShell. Environment limitation, not a product failure; rerun on a standard-integrity host | |
| Security eval (`bun run evals:security`) | **pending** — 10/10 verified cases pass, 0 permission violations, 0 security escapes; 1 case unverified (timing/cancellation case cannot complete under this shell). The gate requires every case verified | |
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
| Repo map 10k files (`bench:repomap-10k`) | cold p95 3.73 s, warm p95 2.84 s | cold ≤5 s — within; warm ≤1.5 s target — **not yet met** (incremental warm indexing is §5 step 5, future work) |
| Streaming deltas (rc-07 harness, deleted after measurement) | 1000 deltas: 1000 store updates → 1 per frame | event-receipt→visible-text p95 ≤50 ms — packaged measurement pending |

Benchmarks are informational CI steps; packaged-app launch and
frame-time measurements (§5 table) require release builds on clean
machines and are pending below.

## Pending hosted gates (decision blockers)

| Gate | State | How it clears |
|---|---|---|
| CI on final SHA (all jobs actually execute) | pending | Push + Actions run on the merge SHA; confirm Rust job runs the clean-checkout desktop build (R1) |
| Fresh Linux Rust desktop build | pending | CI rust job on Linux (local WSL cannot install GTK/WebKit without sudo) |
| Extracted CLI archives on macOS/Linux perform a controlled edit (R1/R2 exit) | pending | Three extracted archives from the candidate workflows |
| Native macOS Seatbelt + Linux Bubblewrap probes on candidate | pending | CI run on candidate SHA (last recorded pass: `eefa7c8`) |
| `verify:sandbox` full pass on a standard-integrity host | pending | Rerun outside the managed shell spawn context |
| Security eval 11/11 verified | pending | Cancellation case verified on a suitable host |
| Signed Windows MSI/NSIS, macOS DMG (notarized), Linux .deb | pending | Release workflow with signing credentials; verify publisher/timestamps/notarization/Gatekeeper |
| Clean-machine journeys A01–A12 (install, first launch, upgrade, rollback, uninstall; §10) | pending | Disposable ordinary-user machines, no checkout/toolchain |
| Attestation verification against downloaded assets | pending | GitHub verification procedure per §10 B |
| Packaged Desktop timings vs §5 thresholds | pending | Release builds, ≥30 launches/condition per §5 protocol |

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
- Composer branch/PR chips are omitted until a typed, workspace-bound
  Git metadata source exists (SHIP §6 makes this conditional);
  folder + confirmed-change count are shown instead.
- Command blocks show tool + status; per-command output excerpts and
  durations are not recorded by the runtime, so they are not
  fabricated in the UI.
- Repo-map warm rebuild remains above the §5 ≤1.5s target; cold
  budget holds and navigation never blocks on indexing.

## Environment notes

- Gates ran in a managed Windows shell. `TEMP`/`TMP` were redirected
  to the repo-local `.build-tmp` for test suites (the managed shell
  denies `%TEMP%` mkdir); the Windows isolation gate ran with the
  default TEMP as required.
- WSL Ubuntu exists for Linux tests (Bun + Cargo installed) but
  `sudo` needs a password there, so GTK/WebKit libraries for the
  Linux desktop compile could not be installed locally.
