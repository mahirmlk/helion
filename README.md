<div align="center">

<img src="docs/helion-mark.svg" width="132" height="132" alt="Helion sun mark">

# Helion

**The coding agent that runs in your terminal — and on your desktop.**

_Bring any model. Keep your tools, permissions, sessions, and evaluations in your own workspace._

[![CI](https://github.com/mahirmlk/helion/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mahirmlk/helion/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
![Version](https://img.shields.io/badge/status-v0.1.0%20pre--release-orange)

[Quick start](#quick-start) · [Features](#features) · [Evals & performance](#evals--performance-measured-2026-12-18) · [Security](#security-model) · [Develop](#development)

</div>

> **No login. No central server. No telemetry.** Helion is an open-source agent harness for the CLI and the desktop: connect a cloud provider or a local model, and every tool call passes your permission rules, every file change is jailed and journaled, and every session is yours to resume, replay, or share.

```text
$ helion
  ╭─ Helion ───────────────────────────────────────────────╮
  │  human:  Add rate limiting to the login endpoint and   │
  │          cover it with tests.                          │
  │  agent:  Plan ready — 3 files to touch, 1 test to add. │
  │          [approve] [edit plan] [deny]                  │
  │  human:  approve                                        │
  │  agent:  ✓ edited src/auth/login.ts (journaled)        │
  │          ✓ added tests (4 cases pass)                  │
  │  session: s_01J… · undo with /undo · resume anytime    │
  ╰────────────────────────────────────────────────────────╯
```

<sub>Illustrative session. The real thing is faster to try than to read about — [`helion doctor`](#quick-start) takes two seconds.</sub>

---

## Quick start

> **Release status:** Helion `v0.1.0` is a pre-release. Signed installers ship with the `v0.1.0` tag; until then, build from source (two minutes, below). Everything in this README describes the current `main` tree.

```bash
git clone https://github.com/mahirmlk/helion.git
cd helion
bun install
bun run build:cli          # compiles dist/helion.exe (+ helion-sandbox.exe on Windows)
```

<details>
<summary><b>Windows binary layout — read this first</b></summary>

<br>

The Windows archive is a **pair**: `helion.exe` and its native sandbox helper `helion-sandbox.exe` must stay in the same directory. The helper is the mutation broker and AppContainer launcher; without it, shell tools fail closed (by design — never silently uncontained).

</details>

<details>
<summary><b>Connect a model (30 seconds)</b></summary>

<br>

Helion detects `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, or a local Ollama server automatically — no config file required for a first run.

```bash
export ANTHROPIC_API_KEY=sk-...        # or OPENAI_API_KEY / GROQ_API_KEY
./dist/helion doctor                   # connectivity + config diagnostics
./dist/helion                          # interactive session (default command)
./dist/helion run -p "summarize src/"  # one-shot, non-interactive
./dist/helion --model=qwen2.5-coder:7b # local Ollama model
```

Or use the wizard: `./dist/helion connect`, and manage providers any time with `./dist/helion providers list|add|remove|test`.

</details>

<details>
<summary><b>Example <code>models.yaml</code> — every provider is one block</b></summary>

<br>

```yaml
models:
  default:
    providerId: anthropic
    model: claude-sonnet-4-5
providers:
  anthropic:
    type: anthropic
    apiKey: ${ANTHROPIC_API_KEY}      # env interpolation supported
  local:
    type: openai                      # any OpenAI-compatible endpoint
    baseURL: http://localhost:11434/v1
    apiKey: ollama                    # placeholder for local servers
```

Point `baseURL` at OpenAI, Groq, vLLM, LM Studio, a gateway — anything OpenAI-compatible. A new wire protocol is one `ModelProvider` implementation; the agent core never imports a provider SDK.

</details>

<details>
<summary><b>Desktop app</b></summary>

<br>

```bash
bun run --cwd apps/desktop tauri:dev     # development shell
bun run --cwd apps/desktop tauri:build   # installers (MSI/NSIS, DMG, deb)
```

The desktop shares the same session store as the CLI: Home shows your projects and the persisted last-turn outcome per session; the Projects pane includes a redacted review (rule files, hook events, endpoint host, trust state — never credentials or file contents).

</details>

---

## Features

<table>
<tr><td>

**One agent, every surface** — The same headless `Agent` core streams one `AsyncIterable<AgentEvent>` to the Ink CLI, the Tauri desktop, and the background daemon. Learn once, use everywhere.

**Bring your own model** — Anthropic, OpenAI-compatible (OpenAI, Groq, Ollama, vLLM, LM Studio…), plus a prompted fallback for weak models. Stable prompt prefixes are marked for Anthropic prompt caching.

**Permissions you can audit** — Every tool call is schema-validated and checked against your rules before it runs. Project trust is fingerprint-based: a changed config is re-asked, never silently re-trusted. `helion permissions` manages remembered decisions; the desktop Projects pane shows the redacted snapshot.

**Sandboxed shell, fail-closed** — macOS Seatbelt, Linux bubblewrap, Windows AppContainer + Job Object via the native helper. If containment cannot be created, the command is refused — never run uncontained by accident.

**Jailed files, journaled sessions** — All mutations go through `FileStore` (path jail, atomic writes) and are journaled: `/undo` and `/redo` in the CLI, resume/share/replay anywhere. Sessions live in a local SQLite store you own.

**Code context that stays local** — A symbol repo-map and offline BM25 retrieval run on your machine (`HELION_REPO_MAP=0` / `HELION_RAG=0` to disable). Nothing leaves the workspace except the prompts you approve sending.

**Plan mode** — The agent proposes; you approve, edit, or deny before anything executes. One keystroke toggles plan/build.

**Custom slash commands & subagents** — Drop Markdown into `.helion/commands/` (`$ARGUMENTS`, `` !`shell` ``, `@file` inlining, frontmatter agent/model). Invoke specialized subagents with `@name` patterns you define.

**Background work** — `helion daemon` + `helion bg` run detached tasks you can monitor; `helion replay` replays any recorded session step-by-step with zero API calls.

**MCP tools (CLI)** — Load external tool servers from config; HTTP transports carry SSRF protections. (Stdio isolation and desktop MCP lifecycle are still maturing — see the [capability matrix](./docs/product/surface-capabilities.md).)

</td></tr>
</table>

<details>
<summary><b>Command explorer — click to browse the CLI surface</b></summary>

<br>

| Command | What it does |
|---|---|
| `helion` / `helion chat` | Interactive session (default) |
| `helion run -p "…"` | One-shot headless run; `ask`-gated actions are denied |
| `helion resume <id>` | Resume a session — with a previewed git-branch switch when needed |
| `helion replay <id>` | Replay a recorded session, no API calls |
| `helion sessions list\|show\|pin\|delete\|prune\|branches` | Manage the local session store |
| `helion providers list\|add\|remove\|test` | Manage model providers |
| `helion connect` | First-run provider wizard |
| `helion permissions` | Inspect remembered project permissions |
| `helion project-review` | Redacted JSON review snapshot (powers the desktop pane) |
| `helion daemon` / `helion bg` | Background agent tasks |
| `helion doctor` | Diagnostics: connectivity, model probes, config |
| `helion completion <shell>` | bash / zsh / fish / PowerShell completions |

Inside the TUI: **49 built-in slash commands** with fuzzy palette, argument tab-completion, paged help, transcript jump (`/jump`), theme preview with rollback, and guarded exit/overwrite confirmations. Your own `.helion/commands/*.md` join the same registry.

</details>

<details>
<summary><b>Keyboard shortcuts (TUI essentials)</b></summary>

<br>

| Keys | Action |
|---|---|
| `Ctrl+P` / `/` | Command palette |
| `Tab` | Complete command or argument |
| `↑` `↓` + `Enter` | Pick from palette |
| `Esc` | Close palette / overlay (never discards your draft silently) |
| `Ctrl+C` twice | Exit — with a guard when work is unsaved |
| `Ctrl+O` | Toggle plan/build mode |
| `/jump` | Jump to a message in the transcript |

Full list: [`docs/cli/tui.md`](./docs/cli/tui.md).

</details>

<sub>Honest edges:</sub> skills/hooks/plugins libraries are deferred until complete tested product paths exist; the desktop credential editor is disabled until a secure credential flow lands; desktop session-journal controls trail the CLI. The [capability matrix](./docs/product/surface-capabilities.md) is the source of truth per surface.

---

## Evals & performance (measured 2026-12-18)

Every number below was produced on the Windows development host today by the commands shown — rerun them yourself; treat single-host figures as indicative, not guarantees.

### Deterministic eval suites

These suites drive the real agent loop with a scripted stub provider. They verify **contracts** (tool use, permissions, journaling, MCP blocking) — not model coding quality.

| Suite | Result | Checks |
|---|---:|---|
| `bun run evals` (v1) | **15/15** | read/edit/write/grep/glob chains |
| `bun run evals:v2` | **10/10** | edit-with-context, prose handling |
| `bun run evals:v3` | **4/4** | resume, compaction survival |
| `bun run evals:v4` | **2/2** | MCP roundtrip, MCP permission block |
| `bun run evals:security` | **11/11 in CI** (10/10 locally here) | filesystem boundaries, denied side effects, cancellation, secret redaction, audit replay — 0 permission violations, 0 security escapes |

The local security run verified 10 cases and left `cancellation-stops-bash` unverified because this shell cannot create the OS sandbox; CI runs the same suite in a privileged container where all 11 verify. Baseline gate: **passed**.

<details>
<summary><b>Real-model runs (preliminary — not a quality baseline)</b></summary>

<br>

Two one-repetition runs on **2026-11-02** with OpenCode `deepseek-v4.1-flash` on the six-case `evals:real` suite: first run **1/6 full gates (16.7%)**, retry against the documented inference endpoint **2/6 (33.3%)**. All six independent task verifiers passed in both runs, with **0 permission violations and 0 security escapes**; failures were acceptance-level (policy-denied commands used mid-task). Two observations are not a stable baseline — reproduce with `OPENCODE_API_KEY` set and `bun run evals:real --config <tmp-models.yaml> --repetitions 1`.

</details>

### Performance budgets, measured

| Path | p50 | p95 | Budget | Reproduce |
|---|---:|---:|---|---|
| CLI `--version` (n=9) | 157 ms | 163 ms | — | `bun run bench:cold-start` |
| CLI `--help` (n=9) | 157 ms | 166 ms | — | `bun run bench:cold-start` |
| CLI `sessions list` (n=5) | 173 ms | — | — | `dist/helion.exe sessions list` |
| CLI `providers list` (n=5) | 172 ms | — | — | `dist/helion.exe providers list` |
| CLI `doctor` (n=3) | 230 ms | — | — | `dist/helion.exe doctor` |
| TUI slash first list (n=100) | 0.01 ms | 0.03 ms | ≤75 ms | `bun run bench:input` |
| TUI per-keystroke filter+select (n=500) | 0.01 ms | 0.02 ms | ≤33 ms | `bun run bench:input` |
| Repo-map 10k files, cold (n=5) | 3,991 ms | 4,066 ms | ≤5 s | `bun run bench:repomap-10k` |
| Repo-map 10k files, warm (n=5) | 1,071 ms | 1,261 ms | ≤1.5 s | `bun run bench:repomap-10k` |
| Desktop launch→window, warm staging (n=3) | ~118 ms | ~120 ms | ≤750 ms | local staging build |
| Desktop launch→window, cold staging (n=1, fresh profile) | 1,260 ms | — | ≤1.5 s | local staging build |

Subsystem workloads (`bun run bench:workloads`, same host): 8 KiB read p50 2.6 ms · 10k-line edit p50 17.1 ms · journal append p95 4.8 ms · compaction plan p95 0.25 ms · BM25 query over 100k chunks p50 2.49 s (CLI-only retrieval path) · 1,000-event formatting p95 0.49 ms · sidecar spawn+auth+session_start p50 746 ms.

---

## Security model

Helion treats the model as **untrusted input** and the workspace as the boundary:

- **Permissions first.** Every tool call is validated against its JSON Schema and checked against your permission rules. `ask` means ask — headless runs deny instead of guessing.
- **Sandboxed execution.** Shell commands run under Seatbelt (macOS), bubblewrap (Linux), or AppContainer + Job Object (Windows). Containment is verified at startup; when it cannot be created, execution is **refused**, never downgraded silently.
- **Jailed filesystem.** Reads/writes resolve through a path jail (symlink/junction escapes rejected, including files that do not exist yet — the jail walks to the nearest existing ancestor). Mutations are journaled for undo/redo and audit replay.
- **Project trust.** Project-local config (rules, hooks, permissions) is fingerprint-trusted: `.helion/rules.md`, `.helion/hooks.json` (opt-in via `HELION_ALLOW_PROJECT_HOOKS=1`), and permission files take effect only when trusted — and re-ask when they change.
- **Redaction by default.** The desktop review pane and `helion project-review` expose presence, hostnames, event names, and short fingerprint prefixes — never file contents, hook commands, or credentials. Secrets are redacted from transcripts, logs, and shared sessions.
- **No telemetry, no account.** There is no Helion server and no phone-home. Your prompts go only to the provider endpoint you configured.

<details>
<summary><b>Architecture at a glance</b></summary>

<br>

```mermaid
flowchart TB
    CLI["CLI · Ink TUI"] --> CORE
    DESK["Desktop · Tauri"] --> CORE
    BG["Daemon / background"] --> CORE
    CORE["agent-core<br/>ReAct loop · AgentEvent stream"] --> PERM["Permissions engine<br/>trust fingerprints"]
    CORE --> TOOLS["Tools · schema-validated"]
    TOOLS --> FS["FileStore · path jail · journal"]
    TOOLS --> SHELL["Shell · OS sandbox (fail-closed)"]
    CORE --> CTX["Context · repo-map · BM25 RAG"]
    FS --> STORE["Sessions · SQLite + journal"]
    CORE --> PROV["Providers<br/>Anthropic · OpenAI-compatible · local"]
    PROV --> MODELS["Cloud APIs / local servers"]
```

Non-negotiables (enforced in CI): `agent-core` never imports a provider SDK · every mutation is journaled · every UI consumes the same event stream · package boundaries are acyclic. Full design: [`ARCHITECTURE.md`](./ARCHITECTURE.md).

</details>

<div align="center">
<img src="docs/assets/helion-lion.png" width="150" alt="Helion lion brand artwork">
<br>
<sub><i>Helion — from ἥλιος, the sun. The lion also renders in your terminal:</i></sub>

```text
         ▄████▄▄
        █▀  ▄▄█████▄▄
    ▄▄███▄████████  ▀██▄▄
  ▄██████████▀█████████▀
 ██████████▀ ▄███████████
█████████▀ ▄█████████████
███████▀ ▄███████▀▀▀▀▀▀▀
██████▀ ▄██████▀
```

</div>

---

## Programmatic use

The same core the CLIs run on — embed it anywhere:

```ts
import { Agent } from '@helion/agent-core';
import { AnthropicProvider } from '@helion/provider-anthropic';
import { createReadTool, createBashTool } from '@helion/tools';
import { FileStore } from '@helion/fs';

const agent = new Agent({
  provider: new AnthropicProvider({ apiKey: process.env.ANTHROPIC_API_KEY! }),
  tools: [createReadTool(new FileStore(process.cwd())), createBashTool()],
  systemPrompt: 'You are a careful coding assistant.',
  cwd: process.cwd(),
});

for await (const event of agent.run([{ role: 'user', content: 'Refactor src/foo.ts' }])) {
  console.log(event); // one typed event stream for every UI
}
```

## Development

```bash
bun install
bun run test             # root suite (~2,270 tests)
bun run test:desktop     # desktop suite (jsdom)
bun run typecheck        # strict TypeScript, root + desktop + evals
bun run check            # Biome lint + format
bun run check:boundaries # package acyclicity + agent-core/provider isolation
bun run evals            # deterministic eval suites (fast, no API key)
bun run bench:workloads  # subsystem timings
```

CI runs the full battery on Linux, Windows, and macOS — tests, typechecks, boundaries, sandbox probes, Rust tests, and (on dispatch) unsigned staging packaging for all three platforms. See [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`AGENTS.md`](./AGENTS.md).

<details>
<summary><b>Repository layout</b></summary>

<br>

```text
packages/
  agent-core·provider-*·tools·fs·shell·permissions·context   the harness
  repo-map·rag·native·sessions·mcp·subagents·security·ui    subsystems
  cli·server                                                  surfaces (server planned)
apps/desktop/          Tauri desktop (React + Rust shell)
evals/                 deterministic · security · real-model · benchmarks
docs/                  guides, capability matrix, release acceptance
```

</details>

## Status

Helion `v0.1.0` is **pre-release**: the full local + CI battery passes on `main`, staging packaging is proven on all platforms, and the release decision stays **HOLD** on the remaining external gates — signing secrets for the tag run, clean-machine journeys, and human sign-offs. Evidence and current gates: [`docs/releases/0.1.0/acceptance.md`](./docs/releases/0.1.0/acceptance.md). Capability truth per surface: [`docs/product/surface-capabilities.md`](./docs/product/surface-capabilities.md).

Contributions welcome — bug reports, eval cases, tools, providers, docs. Start with [`CONTRIBUTING.md`](./CONTRIBUTING.md).

## License

[MIT](./LICENSE)




