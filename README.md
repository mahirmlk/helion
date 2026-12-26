<div align="center">

# Helion

**A local-first coding agent for the terminal and the desktop.**

<a href="./docs/assets/helion-launch.mp4">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="./docs/assets/helion-launch-poster.webp">
    <img src="./docs/assets/helion-launch.webp" width="960" alt="Helion launch film. Review changes in Desktop, inspect a Git diff in the terminal, and choose tool permissions and model providers.">
  </picture>
</a>

[Watch with sound](./docs/assets/helion-launch.mp4) · [Download MP4](./docs/assets/helion-launch.mp4?raw=true)

[![CI](https://github.com/mahirmlk/helion/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mahirmlk/helion/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
![Version](https://img.shields.io/badge/status-v0.1.0%20pre--release-orange)

[Quick start](#quick-start) · [Features](#features) · [Architecture](#architecture) · [Evals & performance](#evals--performance-measured-2026-12-18) · [Security](#security-model) · [Development](#development)

</div>

Helion is an open-source agent harness for the CLI and the desktop. Connect a cloud provider or a local model, and every tool call is checked against your permission rules before it runs. File changes stay inside the workspace, are journaled for undo, and are stored in a local session store that you own. There is no Helion account, no central server, and no telemetry.

---

## Quick start

> **Release status:** Helion `v0.1.0` is a pre-release. Signed installers ship with the `v0.1.0` tag. Until then, build from source. Everything in this README describes the current `main` tree.

```bash
git clone https://github.com/mahirmlk/helion.git
cd helion
bun install
bun run build:cli          # compiles dist/helion.exe (+ helion-sandbox.exe on Windows)
```

<details>
<summary><b>Windows binary layout</b></summary>

<br>

The Windows archive is a pair. `helion.exe` and its native sandbox helper `helion-sandbox.exe` must stay in the same directory. The helper is the mutation broker and AppContainer launcher. Without it, shell tools fail closed by design. They are never run silently uncontained.

</details>

<details>
<summary><b>Connect a model</b></summary>

<br>

Helion detects `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, or a local Ollama server automatically — no config file required for a first run.

```bash
export ANTHROPIC_API_KEY=sk-...        # or OPENAI_API_KEY / GROQ_API_KEY
./dist/helion doctor                   # connectivity + config diagnostics
./dist/helion                          # interactive session (default command)
./dist/helion run -p "summarize src/"  # one-shot, non-interactive
./dist/helion --model=qwen2.5-coder:7b # local Ollama model
```

Or use the wizard at `./dist/helion connect`. Manage providers anytime with `./dist/helion providers list|add|remove|test`.

</details>

<details>
<summary><b>Example <code>models.yaml</code></b></summary>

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

Point `baseURL` at OpenAI, Groq, vLLM, LM Studio, a gateway, or any other OpenAI-compatible endpoint. A new wire protocol is one `ModelProvider` implementation. The agent core never imports a provider SDK.

</details>

<details>
<summary><b>Desktop app</b></summary>

<br>

```bash
bun run --cwd apps/desktop tauri:dev     # development shell
bun run --cwd apps/desktop tauri:build   # installers (MSI/NSIS, DMG, deb)
```

The desktop shares the same session store as the CLI. Home shows your projects and the persisted last-turn outcome for each session. The Projects pane includes a redacted review with rule files, hook events, endpoint host, and trust state. It never shows credentials or file contents.

</details>

---

## Features

One headless agent core powers the CLI, the desktop app, and background runs. Every surface consumes the same typed event stream, so behavior stays consistent wherever you work.

| Capability | What it does |
|---|---|
| Bring your own model | Anthropic, any OpenAI-compatible endpoint (OpenAI, Groq, Ollama, vLLM, LM Studio), and a prompted fallback for models without native tool calling. Anthropic prompt caching is supported. |
| Auditable permissions | Every tool call is schema-validated and checked against your rules before execution. Project trust is fingerprint-based, so changed configuration is asked about again rather than silently re-trusted. |
| Fail-closed sandbox | Shell commands run under macOS Seatbelt, Linux bubblewrap, or Windows AppContainer. A command that cannot be contained is refused, never run uncontained. |
| Jailed files, journaled sessions | Mutations pass through `FileStore` with a path jail and atomic writes. Sessions are journaled in a local SQLite store for undo, redo, resume, replay, and share. |
| Local code context | A symbol repo-map and offline BM25 retrieval run on your machine. Set `HELION_REPO_MAP=0` or `HELION_RAG=0` to disable either one. |
| Plan mode | The agent proposes a plan that you can approve, edit, or deny before execution. One keystroke toggles between plan and build. |
| Custom commands and subagents | Add Markdown commands in `.helion/commands/` with `$ARGUMENTS`, shell and file inlining, and per-command agent or model selection. Define your own `@name` subagents. |
| Background work | `helion daemon` and `helion bg` run detached tasks you can monitor. `helion replay` replays a recorded session with zero API calls. |
| MCP tools | External tool servers load from config in the CLI, with SSRF protections on HTTP transports. Desktop MCP lifecycle is still maturing. |

<details>
<summary><b>CLI commands</b></summary>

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

Current limits: the skills, hooks, and plugins libraries are not yet wired into a surface. The desktop credential editor is disabled until a secure credential flow lands, and desktop session-journal controls trail the CLI. The [capability matrix](./docs/product/surface-capabilities.md) is the source of truth for each surface.

---

## Architecture

Helion is a headless agent core with two user interfaces and a background daemon. The core does not know which surface is connected, and it never imports a provider SDK. Providers sit behind one interface at the boundary, and every surface renders the same event stream from the core.

```mermaid
flowchart TB
    subgraph Surfaces["Surfaces"]
        CLI["CLI · Ink TUI"]
        DESKTOP["Desktop · Tauri + React"]
        DAEMON["Daemon · background runs"]
    end

    subgraph Core["Agent core · packages/agent-core"]
        AGENT["Agent loop<br/>ReAct with plan checkpoints<br/>streams AgentEvent"]
    end

    subgraph Subsystems["Core subsystems"]
        PERM["Permissions engine<br/>schema checks · trust fingerprints"]
        CONTEXT["Context<br/>repo-map · BM25 · compaction"]
        TOOLS["Tools<br/>files · shell · search · MCP"]
        SESSIONS["Sessions<br/>SQLite + journal"]
    end

    subgraph Infra["Shared infrastructure"]
        FS["FileStore<br/>path jail · atomic writes"]
        SHELL["Shell executor<br/>OS sandbox · fail-closed"]
    end

    subgraph Providers["Providers · packages/provider-*"]
        ANTH["Anthropic"]
        OAI["OpenAI-compatible<br/>OpenAI · Groq · Ollama · vLLM"]
        FALLBACK["Prompted fallback"]
    end

    EXTERNAL["Cloud APIs · local model servers"]

    CLI --> AGENT
    DESKTOP --> AGENT
    DAEMON --> AGENT
    AGENT --> PERM
    AGENT --> CONTEXT
    PERM --> TOOLS
    TOOLS --> FS
    TOOLS --> SHELL
    AGENT --> SESSIONS
    FS --> SESSIONS
    AGENT --> ANTH
    AGENT --> OAI
    AGENT --> FALLBACK
    ANTH --> EXTERNAL
    OAI --> EXTERNAL
    FALLBACK --> EXTERNAL
```

Three rules keep the system consistent:

- **One event stream.** The CLI, the desktop app, and the daemon all consume the same typed `AgentEvent` stream. User interface code never leaks into the core.
- **Permissions before execution.** Tool arguments are validated and checked against your rules before anything runs. The agent core does not change its behavior based on which provider is connected.
- **Boundaries enforced in CI.** Package dependencies stay acyclic, and `agent-core` never imports a provider SDK. Run `bun run check:boundaries` to verify.

Full design: [`ARCHITECTURE.md`](./ARCHITECTURE.md).

---

## Evals & performance (measured 2026-12-18)

Measured on this Windows development host on 2026-12-18. Rerun the commands shown to reproduce the figures on your machine.

### Deterministic eval suites

These suites drive the real agent loop with a scripted stub provider. They verify **contracts** (tool use, permissions, journaling, MCP blocking) — not model coding quality.

| Suite | Result | Checks |
|---|---:|---|
| `bun run evals` (v1) | **15/15** | read/edit/write/grep/glob chains |
| `bun run evals:v2` | **10/10** | edit-with-context, prose handling |
| `bun run evals:v3` | **4/4** | resume, compaction survival |
| `bun run evals:v4` | **2/2** | MCP roundtrip, MCP permission block |
| `bun run evals:security` | **11/11 in CI** (10/10 locally here) | filesystem boundaries, denied side effects, cancellation, secret redaction, audit replay — 0 permission violations, 0 security escapes |

The local security run verified 10 cases. It left `cancellation-stops-bash` unverified because this shell cannot create the OS sandbox. CI runs the same suite in a privileged container where all 11 cases verify. Baseline gate: **passed**.

<details>
<summary><b>Real-model runs (preliminary — not a quality baseline)</b></summary>

<br>

Two single-repetition runs on **2026-11-02** used OpenCode `deepseek-v4.1-flash` on the six-case `evals:real` suite. The first run passed **1/6 full gates (16.7%)**. A retry against the documented inference endpoint passed **2/6 (33.3%)**. All six independent task verifiers passed in both runs, with **0 permission violations and 0 security escapes**. Failures were at acceptance level because the agent used policy-denied commands during tasks. Two observations are not a stable baseline. Reproduce them with `OPENCODE_API_KEY` set and `bun run evals:real --config <tmp-models.yaml> --repetitions 1`.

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

Subsystem workloads on the same host, reproduced with `bun run bench:workloads`:

| Workload | p50 | p95 |
|---|---:|---:|
| 8 KiB file read | 2.6 ms | — |
| 10,000-line edit | 17.1 ms | — |
| Journal append | — | 4.8 ms |
| Compaction plan | — | 0.25 ms |
| BM25 query over 100k chunks | 2.49 s | — |
| Format 1,000 events | — | 0.49 ms |
| Sidecar spawn, auth, and session start | 746 ms | — |

The BM25 figure covers the CLI-only retrieval path.

---

## Security model

Helion treats the model as **untrusted input** and the workspace as the boundary:

- **Permissions first.** Every tool call is validated against its JSON Schema and checked against your permission rules. `ask` means ask — headless runs deny instead of guessing.
- **Sandboxed execution.** Shell commands run under Seatbelt (macOS), bubblewrap (Linux), or AppContainer + Job Object (Windows). Containment is verified at startup; when it cannot be created, execution is **refused**, never downgraded silently.
- **Jailed filesystem.** Reads/writes resolve through a path jail (symlink/junction escapes rejected, including files that do not exist yet — the jail walks to the nearest existing ancestor). Mutations are journaled for undo/redo and audit replay.
- **Project trust.** Project-local config (rules, hooks, permissions) is fingerprint-trusted: `.helion/rules.md`, `.helion/hooks.json` (opt-in via `HELION_ALLOW_PROJECT_HOOKS=1`), and permission files take effect only when trusted — and re-ask when they change.
- **Redaction by default.** The desktop review pane and `helion project-review` expose presence, hostnames, event names, and short fingerprint prefixes — never file contents, hook commands, or credentials. Secrets are redacted from transcripts, logs, and shared sessions.
- **No telemetry, no account.** There is no Helion server. Your prompts go only to the provider endpoint you configured.

---

## Programmatic use

Embed the same core that powers the CLI and the desktop:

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

| Path | Contents |
|---|---|
| `packages/` | Agent loop, providers, tools, filesystem, shell, permissions, context, sessions, MCP, and shared UI components. |
| `apps/desktop/` | Tauri desktop app with a React frontend and a Rust shell. |
| `evals/` | Deterministic suites, security cases, real-model runner, and benchmarks. |
| `docs/` | Guides, the capability matrix, and release acceptance records. |
| `scripts/` | Release and CI helpers. |

</details>

## Status

Helion `v0.1.0` is **pre-release**. The full local and CI battery passes on `main`, and staging packaging is proven on all platforms. The release decision remains **HOLD** until the signing secrets for the tag run are configured, clean-machine checks are complete, and human sign-offs are recorded. Evidence and current gates: [`docs/releases/0.1.0/acceptance.md`](./docs/releases/0.1.0/acceptance.md). Capability truth per surface: [`docs/product/surface-capabilities.md`](./docs/product/surface-capabilities.md).

Contributions are welcome. Start with a bug report, an eval case, a tool, a provider, or documentation. See [`CONTRIBUTING.md`](./CONTRIBUTING.md).

## License

[MIT](./LICENSE)
