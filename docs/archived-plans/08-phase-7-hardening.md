> **ARCHIVED** — This document is a historical plan from the Helion project. It is retained for reference only and may contain outdated information.

---

> **DELIVERY STATUS: partially delivered.** The checklist below is the source of truth; against it, the phase was **not** completed as written. What actually shipped, and when: the security policy and a real OS sandbox landed with the verification program (`UPDATE.md` Phase 1, `IMP-007`–`IMP-020`) — the 50+-command escape suite exists as canary-based probes run by `bun run verify:sandbox`; cost tracking (`UsageTracker`) and the eval suites shipped (see `UPDATE.md` Phase 4 for the real counts — the "30 cases" figure in this plan was wrong); distribution builds and CI exist. **Telemetry did not ship**: `@helion/telemetry` is an unwired library — no surface constructs a client, and no endpoint or build flag exists (see `TELEMETRY.md`). The unchecked boxes below remain an accurate record of what this phase did not deliver on its own.
>
> The 7.4 target below for a 30-case suite split into 10 trivial, 10 medium, and 10 hard tasks was never delivered and is not the current evaluation inventory. Current deterministic, security, and real-model case counts are recorded in `CHANGELOG.md` and `UPDATE.md`; no difficulty distribution is claimed.

---

# Phase 7 — Hardening

**Goal:** Take Helion from "works for me" to "production-ready for external users." Sandboxing, cost controls, telemetry, a published eval suite, and polished distribution. This phase is ongoing — it doesn't have a hard end, but it has a "V1 release" milestone.

**Duration:** ongoing; V1 milestone ~4–6 weeks after Phase 6 completes

**Exit criteria:** A public v1.0.0 release that passes security review, has a stable API, and ships with comprehensive docs and an eval suite that can be re-run by anyone.

---

## Tasks

### 7.1 — Comprehensive sandboxing (Weeks 1–2)

Building on Phase 6's Rust sandbox, expand coverage and add tests.

**`packages/security/src/`:**

```rust
pub trait Sandbox {
    fn run(&self, cmd: &str, opts: &RunOptions) -> Result<CommandHandle, Error>;
    fn policy(&self) -> &Policy;
}

pub struct Policy {
    pub allow_network: Vec<HostPattern>,
    pub deny_network: Vec<HostPattern>,
    pub allow_paths: Vec<PathPattern>,    // read+write
    pub read_only_paths: Vec<PathPattern>,
    pub allow_binaries: Vec<String>,
    pub env_passthrough: Vec<String>,
    pub max_memory_mb: u32,
    pub max_cpu_seconds: u32,
}
```

- [ ] Per-OS implementations:
  - **macOS**: `sandbox-exec` with a generated Scheme profile
  - **Linux**: `bwrap` (bubblewrap) with `--bind`, `--ro-bind`, `--unshare-net`
  - **Windows**: AppContainer + Job Objects
- [ ] Default policy (in `policy/default.toml`):
  ```toml
  [network]
  allow = ["api.anthropic.com", "api.openai.com", "api.groq.com"]
  deny = ["*"]

  [filesystem]
  read_only = ["/usr", "/lib", "/etc/resolv.conf"]
  read_write = ["${PROJECT_ROOT}", "${HOME}/.cache/helion"]
  deny = ["/", "${HOME}/.ssh", "${HOME}/.aws", "${HOME}/.config/gh"]

  [process]
  allow = ["node", "python3", "git", "npm", "cargo", "go", "rustc", "make", "bash"]
  deny = ["sudo", "su", "ssh", "scp", "rsync", "curl", "wget"]
  max_memory_mb = 4096
  max_cpu_seconds = 300
  ```
- [ ] Project-level override: `helion.policy.toml` in project root
- [ ] **Escape test suite**: 50+ adversarial commands known to bypass naive sandboxes. Must all be blocked.
- [ ] Telemetry on sandbox blocks: emit `policy_violation` events so the UI can warn the user

**Acceptance:** The escape test suite passes (every command blocked). Performance overhead ≤50ms per command.

### 7.2 — Cost tracking & budgets (Weeks 1–2)

**`packages/agent-core/src/usage.ts`:**

```ts
export type Usage = {
  inputTokens: number;
  outputTokens: number;
  cost: number;                  // USD
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  model: string;
  providerId: string;
  timestamp: number;
};

export class UsageTracker {
  record(usage: Usage): void;
  total(): Usage;
  byModel(): Map<string, Usage>;
  byDay(): Map<string, Usage>;
}
```

- [ ] Cost table per model (USD per 1M tokens, in+out):
  ```ts
  const COSTS: Record<string, { in: number; out: number; cacheIn?: number; cacheOut?: number }> = {
    'claude-3-5-sonnet-20241022': { in: 3, out: 15, cacheIn: 0.30, cacheOut: 3.75 },
    'claude-3-5-haiku-20241022': { in: 0.80, out: 4, cacheIn: 0.08, cacheOut: 1 },
    'gpt-4o': { in: 2.50, out: 10 },
    'gpt-4o-mini': { in: 0.15, out: 0.60 },
    // ...
  };
  ```
- [ ] Persist to SQLite in the session store
- [ ] `UsageTracker.checkBudget()` — returns whether the next call would exceed a user-set daily/monthly budget
- [ ] `--max-cost <usd>` CLI flag: stop the session when cost exceeds this
- [ ] `/cost` and `/usage` commands in CLI/Desktop show breakdowns
- [ ] **Local models cost $0** — reflected in tracker

**Acceptance:** Running an eval set, `/cost` shows the expected cost within ±5%. `--max-cost 0.50` halts the session at the right time.

### 7.3 — Opt-in telemetry (Weeks 2–3)

**Default: OFF. Opt-in via `helion telemetry enable`.**

- [ ] Collect: session duration, number of tool calls, model used, success/failure on eval cases, error types (sanitized — no user code or prompts)
- [ ] **Do not** collect: file contents, prompts, model responses, API keys, environment variables
- [ ] Send to a configurable endpoint (default: `https://telemetry.helion.ai/v1/events`); allow self-hosting
- [ ] Show a "what we collect" page on first run
- [ ] `helion telemetry status` shows current state
- [ ] `helion telemetry purge` removes all locally-stored events

**Acceptance:** Privacy review by an external auditor. Telemetry can be enabled/disabled without restarting.

### 7.4 — Public eval suite (Weeks 2–3)

Expand the internal eval set to a public one:

- [ ] **30 cases**, mixed difficulty:
  - 10 trivial (read a file, quote it)
  - 10 medium (add a function, fix a test)
  - 10 hard (multi-file refactor, implement a feature with specs)
- [ ] **5 languages** in the case mix: TypeScript, Python, Go, Rust, Swift
- [ ] **Live leaderboard**: a `helion eval submit` command uploads results to a public dashboard
- [ ] **Frozen test set**: a hash of `evals/v1/cases.yaml` is signed; results are valid only against the matching version
- [ ] **Regression gates in CI**: every PR must maintain or improve the score on the small eval set (10 cases)

**Acceptance:** External users can run `helion eval` and get a JSON result that matches the leaderboard schema.

### 7.5 — Stable API & versioning (Weeks 3–4)

- [ ] **`@helion/agent-core` is now v1.0.0**: any breaking change requires a major version bump
- [ ] Public API surface: clearly documented in `docs/api/`
- [ ] Deprecation policy: features are marked `@deprecated` for one minor version before removal
- [ ] `CHANGELOG.md` follows [Keep a Changelog](https://keepachangelog.com/)
- [ ] Semantic versioning enforced via `changesets` (or similar)

**Acceptance:** An external user can build a tool on `@helion/agent-core` and the next minor release doesn't break them.

### 7.6 — Documentation site (Weeks 3–4)

**`docs.helion.ai`** (built with VitePress or Astro):

| Section | Content |
|---|---|
| Getting Started | Install, first session, basic commands |
| Concepts | Agent, session, tool, permission, context |
| Guides | Common workflows (debug a failing test, write a feature, refactor) |
| Configuration | `models.yaml`, `mcp.json`, `permissions.json` |
| Tools | Built-in tool reference |
| MCP | Overview, writing a server, security |
| Extending Helion | Custom tools, custom providers, custom UIs |
| API | `@helion/agent-core` reference |
| Eval | Running, submitting, leaderboard |
| Security | Threat model, sandbox details, telemetry |
| Contributing | Dev setup, code style, PR process |

- [ ] Searchable (Algolia DocSearch or Pagefind)
- [ ] Versioned (one site per major version)
- [ ] Auto-deploy on merge to main

**Acceptance:** A new user can install Helion and complete their first session using only the docs.

### 7.7 — V1 release checklist

**Pre-release:**
- [ ] All Phase 0–6 exit criteria met
- [ ] All Phase 7 tasks above complete
- [ ] Security review (external) signed off
- [ ] Privacy review (external) signed off
- [ ] Eval suite at ≥80% on Sonnet, ≥60% on Qwen 7B
- [ ] Documentation site live
- [ ] Homebrew/scoop/winget taps ready
- [ ] GitHub Actions: build, test, lint, sign, release all green

**Release day:**
- [ ] `git tag v1.0.0`; push
- [ ] GitHub Actions builds + signs + uploads installers
- [ ] Homebrew PR auto-generated; merged
- [ ] Blog post published
- [ ] Hacker News post
- [ ] Twitter/X thread
- [ ] Email to early-access list

**Post-release:**
- [ ] Monitor GitHub issues; triage daily for the first week
- [ ] Hotfix releases as `v1.0.1`, `v1.0.2` for critical bugs
- [ ] Plan V1.1 scope (community-requested features)

---

## Files Created

```
packages/
├── security/
│   ├── src/
│   │   ├── lib.rs
│   │   ├── sandbox/
│   │   │   ├── mod.rs
│   │   │   ├── macos.rs
│   │   │   ├── linux.rs
│   │   │   └── windows.rs
│   │   ├── policy.rs
│   │   └── escape-tests.rs
│   ├── policy/default.toml
│   └── tests/
│       ├── escape_suite.rs
│       └── policy.rs
├── telemetry/
│   ├── src/
│   │   ├── client.ts
│   │   ├── events.ts
│   │   └── consent.ts
│   └── test/
└── eval-public/
    ├── cases/
    │   ├── trivial/
    │   ├── medium/
    │   └── hard/
    ├── runner.ts
    ├── leaderboard-schema.json
    └── README.md
docs/
├── .vitepress/
├── getting-started/
├── concepts/
├── guides/
├── configuration/
├── tools/
├── mcp/
├── extending/
├── api/
├── eval/
├── security/
└── contributing/
```

---

## SCALING.md delivery tracker

Perf/scalability items from [`SCALING.md`](../SCALING.md) tracked against the V1 milestone.

| Item | Status | Where delivered |
|---|---|---|
| 1 — TS core perf ceiling / Rust core | **cancelled** | MSVC `link.exe` missing in dev env; TS fast-path shipped instead in `@helion/native` |
| 2 — Bun distribution & startup | ✅ done | `scripts/build-cli.mjs` → `dist/helion.exe`; `build:cli` / `bench:cold-start` |
| 3 — Persistent server architecture | ✅ done | `packages/daemon/` |
| 5 — Parallel/streaming repo map | ✅ done | `@helion/native` parallel, mtime-cached repo map |
| 6 — Tokenizer accuracy | ✅ done | Unicode-aware tokenizer in `@helion/native` |
| 7 — Streaming tool output | ✅ done | streamed tool results, no buffering |
| 8 — Streaming tool-call parse | ✅ done | `ToolCallStreamParser` in `@helion/native`; used by `provider-prompted` |
| 9 — Prompt caching | ✅ done | `CacheStrategy` in `agent-core`; beta prompt-caching client in `provider-anthropic`; cache-aware cost |
| 10 — File journal write batching | ✅ done | JSONL append-only journal + proactive flush (50 ops / 100ms) + deferred touch in `packages/sessions` |
| 11 — Headless / CI mode | ✅ done | `--headless` JSON-lines protocol |
| 12 — RAG / vector search | ✅ done | `packages/rag`: chunking + BM25; `ContextManager` retrieved snippets |
| 14 — Agent modes (plan vs build) | ✅ done | `PlanAgent` + `--plan` flag |
| 13 — Connection pooling | ✅ done | `@helion/provider-shared` shared keep-alive agent (`createPooledAgent` / `DEFAULT_AGENT`); wired into both providers |
| 15 — Token counting accuracy | ✅ done | `gpt-tokenizer` cl100k/o200k BPE (`BpeTokenizer`) in `@helion/native`; Anthropic `countTokens` exact API (`countRequestTokens`/`useExactCounting`); 5% safety-margin budgets (`budgetForMaxContext`, `countWithMargin`, `wouldExceedMaxTokens`); exact-count compaction confirmation in the agent |

---

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Sandbox escape on a new OS version | Run a CI matrix on all 3 OSes with each release; subscribe to OS security advisories |
| Cost-tracking drift (provider changes prices) | Versioned cost table; auto-update via a JSON file fetched on startup (signed) |
| Telemetry privacy concerns | Default off; transparency report; allow self-hosting; external audit |
| Eval set overfitting | Don't tune the agent on the eval set; keep it private until release; use a separate "dev" set for tuning |
| Breaking API changes hurt early adopters | Deprecation warnings; migration guides; major version bump policy |
| Supply chain attack on dependencies | `bun install --frozen-lockfile` in CI; `npm audit` in CI; renovate bot for updates |

---

## Definition of Done (V1)

- [ ] Public v1.0.0 release tagged and announced
- [ ] Sandboxing active and tested on all 3 OSes
- [ ] Cost tracking accurate to within 5%
- [ ] Telemetry opt-in only; privacy review passed
- [ ] 30-case public eval suite live with leaderboard
- [ ] Stable API, semantic versioning, deprecation policy
- [ ] Full documentation site
- [ ] At least 100 GitHub stars within 30 days
- [ ] At least 10 external contributors
- [ ] No critical security issues open
- [ ] At least 3 community MCP servers published
