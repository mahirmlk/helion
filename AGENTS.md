# Helion — Agents

> **Purpose:** This file is the operating manual for AI agents (and humans) contributing to the Helion codebase. It defines who does what, with which tools, and under which guardrails.
>
> For *what Helion is and how it's built*, see [`README.md`](./README.md) and [`ARCHITECTURE.md`](./ARCHITECTURE.md).
> For *which features shipped in which order*, see [`docs/archived-plans/`](./docs/archived-plans/) (historical reference).

---

## Why these names

The agent roster is themed to the **Helion** brand — Greek myth and literary archetypes — and to make each role self-documenting.

- **Primary agents** are the modes you (or a caller) invoke directly.
- **Subagents** are the specialized workers the primary agents delegate to.

Each name is short, distinctive, hints at its function, and has no overlap with well-known software (database products, package names, etc.) or with adjacent open-source projects we cite in [`ARCHITECTURE.md`](./ARCHITECTURE.md).

The roster is the **source of truth** for which AI roles exist in Helion development. Don't add new agents without updating the CHANGELOG and this file.

---

## Operating Principles

1. **The agent loop is sacred.** Never import a provider SDK into `packages/agent-core/`. This is enforced by CI.
2. **Read before you write.** Always read the file you're about to edit and the file that imports it. Use `Read` + `Grep` aggressively.
3. **Tests are part of "done."** A feature without a test is not complete.
4. **Type-safety is a feature.** Strict TypeScript. No `any`. No `as unknown as X`. Narrow at the boundary, not in the core.
5. **Stay in scope.** Each task has a phase and a plan doc. Don't refactor Phase 3 code while working on Phase 1.
6. **When in doubt, ask.** The user is the source of truth. Spawn a subagent for research; ask the user for product decisions.

---

## Agent Roster

Helion development uses a small set of **primary agents** (high-level roles) and **specialized subagents** (focused tasks). Each has a defined scope, a default model, and a permission tier.

### Primary Agents

| Agent | Role | When to use | Default Model | Subagents? |
|---|---|---|---|---|
| **`oracle`** | Read-only analysis and planning | User asks "how should we...", "what's the best way to...", or wants a design review | `claude-sonnet-4-5` | ❌ Denied — no subagent spawning |
| **`forge`** | Direct editing, routine work, small changes | User says "implement X", "fix this bug", "add a test" | `claude-sonnet-4-5` | ✅ Asks permission before spawning |
| **`weaver`** | Multi-step workflows, complex automation, orchestration | User says "do all of Phase 4", "migrate us from X to Y", "set up CI" | `claude-sonnet-4-5` | ✅ Full auto-delegate |

**Why these three cover everything:**

- **`oracle`** never writes. It looks at the system as it is and tells you what should change. Use it before committing to a plan.
- **`forge`** is your default for any concrete task: one bug, one feature, one test, one refactor. It knows when to ask before delegating.
- **`weaver`** is for "do this whole phase" or "set up the whole pipeline" — multi-step work with validation gates. It freely delegates.

### Subagents

Each subagent has a **step limit** (to prevent runaway token usage) and a **permission tier** (read-only or full access). Models listed are illustrative defaults; override per project in `models.yaml`.

#### Read-only subagents (never edit code)

| Agent | Default Model | Steps | Purpose | When to invoke |
|---|---|---|---|---|
| **`augur`** | `claude-sonnet-4-5` | 20 | Root-cause analysis of bugs. Reads code, traces execution, forms hypotheses, reports findings with `file:line` refs. | "Why is this failing?", "Investigate the X bug", "What changed in the last 24h that broke Y?" |
| **`critic`** | `claude-sonnet-4-5` | — | PR reviewer. Categorizes findings as Issues / Suggestions / Notes. Loads `pattern-enforcer` skill to check architectural consistency. | "Review this PR", "Check my changes before I commit" |
| **`aegis`** | `claude-sonnet-4-5` | 25 | Security auditor. OWASP Top 10, dependency CVEs, secret scanning, sandbox escape detection. | "Audit the sandbox for escapes", "Scan for hardcoded secrets", "Is this safe to ship?" |
| **`scout`** | `claude-haiku-4-5` | 25 | Researcher + dependency analyst. Web research, library comparisons, CVE checks, license compliance. Cheaper model OK; breadth matters more than depth. | "What's the best library for X?", "Check our deps for CVEs" |

#### Full-access subagents (can edit code)

| Agent | Default Model | Steps | Purpose | When to invoke |
|---|---|---|---|---|
| **`artisan`** | `claude-sonnet-4-5` | 30 | Builder. Implements plans. Migration-safe (asks before non-trivial changes). | "Implement Phase X plan", "Build the feature described in this design doc" |
| **`adversary`** | `claude-sonnet-4-5` | 25 | Test writer. Generates tests matching existing conventions; hunts for edge cases that break the code. | "Add tests for this module", "What's the coverage gap on Y?" |
| **`scribe`** | `claude-sonnet-4-5` | 25 | Documentation writer. Validates every claim against code. | "Write API docs for X", "Update the README", "Document this architecture" |
| **`cartographer`** | `claude-sonnet-4-5` | 30 | Architect / planner. Outputs plans and design docs, not code. | "Plan a new feature", "Design the data model for X", "How should we structure Y?" |
| **`herald`** | `claude-haiku-4-5` | 25 | DevOps. CI, releases, deployment. | "Set up the release pipeline", "Wire GitHub Actions", "Configure auto-update" |

#### Reserved (not yet defined)

These names are reserved for future roles. Don't reuse them for ad-hoc purposes.

| Agent | Reserved for |
|---|---|
| `lattice` | Performance profiling and benchmark analysis |
| `muse` | UX/UI design review (visual polish, accessibility) |

---

## How to Invoke

```
@<agent-name>  —  request delegated to that subagent
```

Examples:

```
@augur  Investigate why the eval suite regressed on qwen2.5-coder:7b
@critic Review the diff in PR #142
@aegis   Run a full security audit before we tag v1.0.0
@scout   Compare Bun vs Node 22 for our use case
@artisan Implement Phase 1 of the search/replace edit engine
@adversary Add tests for the path-jail module
@scribe  Document the new MCP adapter
@cartographer Plan the schema for the public eval suite
@herald  Wire up the release pipeline for tagged builds
```

The primary agent currently active is shown in the status line: `[oracle]`, `[forge]`, or `[weaver]`. Use `Ctrl+Shift+P` (Desktop) or `/mode` (CLI) to switch.

---

## Workflows

Common patterns for how agents collaborate.

### Bug Fix Pipeline

```
1. User: "X is broken"
2. primary (`forge`) → @augur — "Investigate X. Grep for the error, check recent diffs, trace the path."
3. primary reads augur's report
4. [simple fix] → primary edits directly
   [complex fix] → primary → @artisan — "Fix the bug per augur's report"
5. primary → @adversary — "Add regression tests"
6. primary → @critic — "Review the fix"
7. commit
```

### Feature Pipeline

```
1. User: "Build X"
2. primary (`forge`) → @cartographer — "Plan X"
3. user reviews plan
4. primary → @artisan — "Implement Phase 1 of the plan"
5. primary → @adversary — "Test it"
6. primary → @critic — "Review it"
7. primary → @aegis — "Security audit"
8. primary → @scribe — "Document it"
9. primary → @herald — "Ship it (if appropriate)"
```

### Pre-release Audit

```
1. primary → @critic — "Review the full diff against main"
2. primary → @aegis — "Security audit"
3. primary → @scout — "Check dependencies for CVEs and outdated packages"
4. primary → @adversary — "Coverage gap analysis on critical paths"
5. primary → @herald — "Tag the release and build installers"
```

### Codebase Health Check

```
1. primary → @aegis — "Full security audit"
2. primary → @scout — "Dependency health"
3. primary → @critic — "Architecture consistency" (loads pattern-enforcer)
4. primary → @scribe — "Update docs that have drifted"
```

---

## Permission Model

When `forge` (the primary) spawns a subagent, it must declare the subagent's permission tier. The subagent cannot exceed its tier.

| Tier | Read files | Edit files | Run shell | Network |
|---|---|---|---|---|
| **read-only** (augur, critic, aegis, scout) | ✅ | ❌ | ✅ limited to `git log`, `git diff`, `grep`, `cat` | ❌ |
| **full-access** (artisan, adversary, scribe, cartographer, herald) | ✅ | ✅ | ✅ | ❌ (sandboxed) |

Subagents may **not**:
- Modify `ARCHITECTURE.md` without user approval
- Bump the major version of any package
- Push to remote or create releases (that's `herald`'s job)
- Disable or skip CI checks
- Edit `AGENTS.md` (this file) — only the user can change it

---

## Skills

Skills are reusable instruction packs loaded on-demand. Each skill has a `SKILL.md` describing when to use it and what it does.

| Skill | Paired Agent | When to load |
|---|---|---|
| `pattern-enforcer` | `critic` | Auto-loaded by `critic` during reviews. Checks error handling, API response format, naming conventions, structure against the dominant patterns in the codebase. |
| `git-workflow` | Any | "Generate a commit message", "Make a changelog", "Suggest a version bump". |
| `dead-code-hunter` | Any | "Find unused code", "Find unused dependencies", "Is this export used anywhere?" |
| `code-inspection` | Any | "Audit this codebase", "What's broken?", "Pre-deployment review" |
| `notes-maker` | `scribe` | "Create study notes", "Write a guide on X" |
| `excalidraw-diagrams` | `notes-maker`, `scribe` | "Add a diagram to the docs", "Visualize the architecture" |
| `improve` | Any | "Find improvement opportunities", "Generate a roadmap", "Prioritized plan for another agent" |
| `ponytail` | Any | "Be lazy", "Simplest solution", "YAGNI", "Do less". Lazy senior dev mode — YAGNI ladder: stdlib/native before deps, one line before fifty. Levels: lite/full/ultra. |
| `ponytail-review` | Any | "Review for over-engineering", "What can we delete". One-line findings: `L<line>: <tag> <what>. <replacement>.` |
| `ponytail-audit` | Any | "Audit for over-engineering", "Find bloat". Whole-repo scan, ranked biggest cut first. |
| `ponytail-debt` | Any | "Track deferred work", "ponytail debt". Harvests `ponytail:` comments into a debt ledger. |
| `ponytail-gain` | Any | "Show savings", "ponytail impact". Benchmark scoreboard: ~80-94% less code, ~47-77% less cost, 3-6x faster. |
| `ponytail-help` | Any | "ponytail help". Quick reference card for ponytail commands. |
| `caveman` | Any | "Talk like caveman", "Less tokens", "Be brief". Ultra-compressed communication, ~75% fewer tokens. Levels: lite/full/ultra/wenyan. |
| `caveman-commit` | Any | "Write a commit", "commit message". Terse Conventional Commits, ≤50 char subject. |
| `caveman-review` | Any | "Review this PR", "code review". One-line PR comments with severity emoji. |
| `caveman-compress` | Any | "Compress memory file", "shrink docs". Compresses .md files to caveman prose, saves ~46% input tokens. |
| `caveman-help` | Any | "caveman help". Quick reference card for caveman commands. |
| `customize-opencode` | Self | ONLY when editing this repository's agent config, agent definitions, or this file. Never use for the application's own code. |

**Loading a skill** injects its instructions into the current context. Use sparingly — only when the task matches the skill's trigger conditions.

---

## Conventions for AI Agents

These rules apply whenever an agent (human or AI) writes code in this repo.

### Code style

- **TypeScript strict mode.** `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` are all on. See `tsconfig.base.json`.
- **No `any`.** Use `unknown` and narrow. If you must, add a comment explaining why.
- **No `as unknown as X` casts** in `agent-core`. Provider adapters may use them at the boundary only.
- **Biome** for lint + format. Don't fight the formatter; run `bun run check` before committing.
- **File naming:** kebab-case for files (`file-store.ts`), PascalCase for types/classes (`FileStore`), camelCase for functions/variables.
- **No comments unless asked.** Self-documenting code first; JSDoc only for public APIs.

### Imports

- **Workspace packages** import each other via `@helion/<name>` (configured in `package.json` `exports`).
- **External deps** are added to the specific package's `package.json`, not the root.
- **No default exports** for library code. Named exports only.

### Testing

- **Vitest** for unit tests. Co-locate as `*.test.ts` next to the source.
- **E2E** with Playwright lives in `apps/desktop/test/e2e/`.
- **Live tests** (calling real APIs) are marked `@live` and skipped by default. Run with `bun test --live`.
- **Eval cases** live in `evals/` and are run with `bun run evals`.

### Commits

- **Conventional commits.** `feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`, `perf:`.
- **One logical change per commit.** Don't mix refactor + feature.
- **Reference the plan.** If implementing a phase, mention it: `feat(agent-core): add CompletionChunk type (Phase 0)`.

### Boundaries

- **Don't refactor across phases.** If you're working on Phase 2, don't rewrite Phase 1 code. File a follow-up issue.
- **Don't bypass the permission engine.** Every tool call goes through it, even in tests.
- **Don't hardcode model names in code.** Use `models.yaml` config.

### Documentation

- **Update the relevant plan** if your work changes a phase's scope. Don't just edit code.
- **Update `ARCHITECTURE.md`** if you add a new package, change a core interface, or alter the data flow. The user reviews and merges.
- **JSDoc on public APIs.** Internal helpers can be undocumented.

---

## Quick Reference: Common Tasks

| Task | What to do |
|---|---|
| Add a new built-in tool | Implement `Tool` in `packages/tools/src/builtin/`, register in `registerBuiltinTools()`, add JSON Schema, add tests. See `docs/archived-plans/02-phase-1-tooling.md` for the pattern. |
| Add a new provider | Create `packages/provider-<name>/`, implement `ModelProvider`, add to `ProviderRegistry`, add to `models.yaml` schema. See `docs/archived-plans/03-phase-2-local-models.md`. |
| Add a new slash command | Add to `packages/cli/src/commands/`, register in `commands/index.ts`, add help text. See `docs/archived-plans/05-phase-4-cli-polish.md`. |
| Add a new MCP server (for testing) | Add config to `examples/mcp/`, document in `docs/mcp/`. See `docs/archived-plans/06-phase-5-mcp.md`. |
| Run the eval suite | `bun run evals` (uses default model from `models.yaml`); `--model=<name>` to override; `--all-models` for comparison. |
| Check the codebase health | `@aegis` for security, `@critic` for consistency, `@scout` for deps, `dead-code-hunter` skill for cleanup. |
| Investigate a test failure | `@augur` — "Why is test X failing? Grep the test, check recent changes, trace the code path." |
| Update docs that have drifted | `@scribe` — "Find docs that no longer match the code and update them." |
| Add a new subagent | Don't. First read "Adding a new subagent" below. |

### Adding a new subagent

Adding a subagent is a **structural change** to the development system. It requires:

1. Open an Issue with the rationale, scope, and a one-paragraph spec.
2. Get user approval before writing code.
3. Add a row to the "Subagents" table above (name, model, steps, purpose, "when to invoke").
4. Update the permission tier list if applicable.
5. Update the Quick Reference table if it has a common invocation.
6. Add a `CHANGELOG.md` entry under "Internal" with the new name and rationale.

Names should be:
- **Thematic** (helion = Greek myth / literary archetypes — see top of file).
- **Role-hinting** (the name should suggest what the agent does).
- **Distinct** (no overlap with existing names in the roster or with major software).
- **Short** (one word, 5–9 letters).

The user is the final arbiter. Don't sneak names in via drive-by PRs.

---

## Escalation

If a task:
- Requires a **breaking change** to a public API → stop and ask the user
- Touches the **provider boundary** in `agent-core` → stop and ask the user
- Requires **disabling a security control** → stop and ask the user
- Has **no plan doc** covering it → spawn `@cartographer` to write one first
- Involves **monetary decisions** (e.g., adding a paid dependency) → stop and ask the user

When stopping, surface:
1. What you were trying to do
2. Why you're blocked
3. What you recommend as the path forward
4. What specific question you need answered

---

## Versioning

This file (`AGENTS.md`) is versioned with the repo. Changes to it require:
1. A PR with rationale in the description
2. Review by at least one human (the user)
3. A `CHANGELOG.md` entry under "Internal"

The agent roster (primary agents and subagents) is the source of truth for which AI roles exist in Helion development. Don't add new agents without updating the CHANGELOG.
