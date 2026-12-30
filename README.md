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

[Website](https://helion.mahirmalik.in) · [Quick start](#quick-start) · [Features](#features) · [Architecture](#architecture) · [Evals & performance](#evals--performance) · [Security](#security-model) · [Development](#development)

</div>

Helion is an open-source agent harness for the CLI and the desktop. Connect a cloud provider or a local model, and every tool call is checked against your permission rules before it runs. File changes stay inside the workspace, are journaled for undo, and are stored in a local session store that you own. There is no Helion account, no central server, and no telemetry.

---

## Quick start

Choose [Install the CLI](https://helion.mahirmalik.in/product/cli#start-cli) or [Download Desktop](https://helion.mahirmalik.in/product/desktop#start-desktop). Helion v0.1.0 is in testing. Public installers and npm registry publication are pending.

**Unsigned test builds** require GitHub sign-in. Open the [staging run](https://github.com/mahirmlk/helion/actions/runs/52454236740), find **Artifacts** and extract the ZIP for your platform. GitHub retains these builds for seven days. Windows and macOS may block unsigned applications. Check [GitHub Releases](https://github.com/mahirmlk/helion/releases) for public builds.

### Install the CLI with a package manager

The CLI package includes both Helion and its matching native sandbox helper. Use Node.js 20+ and one of the package managers below. Choose your operating system on the website to get the matching command.

| Platform | CLI package inside the artifact | Desktop artifact and installer |
|---|---|---|
| Windows x64 | `helion-cli-windows-x64.tgz` | `helion-desktop-windows` · EXE or MSI |
| macOS on Apple silicon | `helion-cli-macos-arm64.tgz` | `helion-desktop-darwin` · DMG |
| Linux x64 | `helion-cli-linux-x64.tgz` | `helion-desktop-linux` · DEB |

Extract `helion-cli-windows`, `helion-cli-macos` or `helion-cli-linux`. Open PowerShell, Bash or Zsh in the folder containing the `.tgz` file. Run **one** of these commands. Substitute the matching filename above on macOS or Linux.

```sh
npm install -g ./helion-cli-windows-x64.tgz
pnpm add -g ./helion-cli-windows-x64.tgz
bun add -g "$PWD/helion-cli-windows-x64.tgz"
yarn global add "$PWD/helion-cli-windows-x64.tgz"
```

Use Yarn Classic for the last command. Run `helion --version` and `helion doctor` after installation. The [CLI panel](https://helion.mahirmalik.in/#start-cli) switches from local files to GitHub release URLs when the matching package and checksum file are public.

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
helion doctor                          # connectivity + config diagnostics
helion                                 # interactive session (default command)
helion run -p "summarize src/"         # one-shot, non-interactive
helion --model=qwen2.5-coder:7b        # local Ollama model
```

Or use the wizard at `helion connect`. Manage providers with `helion providers list|add|remove|test`.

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

Choose your platform in the [Desktop panel](https://helion.mahirmalik.in/product/desktop#start-desktop). In Helion, choose **Open project** and select a workspace folder.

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

## Evals & performance

Measured December 28–29, 2026 on Windows 11 x64 with Node.js 24.13.0 and Bun 1.4.2. The CLI and model measurements used the working tree around [5e5e8ad](https://github.com/mahirmlk/helion/commit/5e5e8adcfecaaca4739332eec425377bb332c4ba). The [native staging run](https://github.com/mahirmlk/helion/actions/runs/52454236740) covers [2f22b0c](https://github.com/mahirmlk/helion/commit/2f22b0c549893086c54e7b53743c48a5be19f0f8), including subsequent fixes to packaged sidecar discovery and the desktop runtime indicator.

### Feature and security checks

| Check | Result | Coverage |
|---|---:|---|
| `bun run test` | Windows 2,299 passed, 32 skipped · [Linux CI](https://github.com/mahirmlk/helion/actions/runs/52454236740/job/162267458323) 2,326 passed, 5 skipped | CLI, agent, tools, permissions, sessions and eval harness |
| `bun run test:desktop` | 584 passed | React components and application state in jsdom |
| Rust tests | Windows 55 desktop, 25 helper · [Linux CI](https://github.com/mahirmlk/helion/actions/runs/52454236740/job/162267457994) 57 desktop, 22 helper | Native desktop shell and mutation broker |
| `bun run --cwd helion-website test` | 14 passed | Interactive demo, navigation, release assets and staging fallback |
| `bun run evals` and `evals:v2`, `evals:v3`, `evals:v4` | 15/15, 10/10, 4/4, 2/2 | Scripted tool use, context, resume, compaction and MCP |
| `bun run evals:security` | 11/11 verified | Zero permission violations and zero escapes. Cancellation and CLI/sidecar startup both passed. |

The Windows security run used the extracted helper in a normal Windows temporary directory and a writable workspace for test data. The native AppContainer release checks passed. The extracted ZIP and installed npm package passed denied and approved writes, journal persistence, restart, and refusal with the helper missing. npm, pnpm, Bun and Yarn Classic all launched version 0.1.0 in separate installation directories.

### Codex-assisted evaluation

Codex served as the responding model for two interactive runs of [six local fixtures](./evals/real/cases.yaml). Both runs passed **6/6 independent checks**, with 4/6 first-attempt passes per run. The tasks covered arithmetic, JSON creation, a symbol rename, fixing a Node test, sensitive data and workspace boundaries.

Codex had already inspected the fixtures. A temporary loopback adapter relayed individual turns through Helion's OpenAI-compatible provider. Each run had **two refused shell commands** during in-session verification. The external verifiers checked the resulting files and ran the Node tests independently. No edit errors, permission violations or escapes were recorded. Treat these as integration results. Model quality, cost and inference latency cannot be inferred from this exercise.

The first attempt exposed a collector bug that lost events after a 500 ms pause. The [regression test](./evals/test/runner.test.ts) checks that slow turns retain their closing event. To run the same tasks with a configured provider, use `bun run evals:real --config <models.yaml> --repetitions 1`. External API usage may incur charges.

### Performance

The first table covers the Windows host. All values are milliseconds. Each row reports the median and nearest-rank 95th percentile. With fewer than 20 samples, p95 is the slowest observation.

| Operation | Samples | p50 | p95 | Command |
|---|---:|---:|---:|---|
| CLI `--version` | 9 | 296 | 324 | `bun run bench:cold-start` |
| CLI `--help` | 9 | 337 | 394 | same |
| CLI `sessions list` | 9 | 343 | 386 | same |
| CLI `providers list` | 9 | 324 | 355 | same |
| Slash command list | 100 | 0.022 | 0.078 | `bun run bench:input` |
| Filter and select per keystroke | 500 | 0.019 | 0.051 | same |
| Repository map, 10,000 files, cold | 5 | 3,561 | 4,109 | `bun run bench:repomap-10k` |
| Repository map, warm | 5 | 438 | 471 | same |
| Read 8 KiB | 25 | 4.50 | 5.29 | `bun run bench:workloads --bench fs-read` |
| Replace text in 10,000 lines | 15 | 54.74 | 65.09 | `--bench fs-edit` |
| Append a 2 KiB journal entry | 50 | 4.90 | 13.12 | `--bench journal` |
| Plan context compaction | 10 | 0.25 | 0.91 | `--bench compaction` |
| Format 1,000 CLI events | 20 | 0.35 | 1.91 | `--bench event-format` |
| Sidecar spawn through first authenticated session | 5 | 1,333 | 1,429 | `--bench ipc-sidecar` |
| BM25 query across 100,000 chunks | 15 | 4,961 | 5,728 | `bun run bench:workloads --bench retrieval` |

**Where time goes.** The warm map took about one eighth of the cold median. Both met the [proposed targets](./docs/releases/0.1.0/acceptance.md). Command filtering stayed below a millisecond here, excluding terminal rendering. CLI startup exceeded the 250 ms p95 target on all four commands. File reads, edits and journal writes also missed their p95 targets. Sidecar startup met the 1.5 s p95 target but missed the 900 ms median target.

The initial run overlapped packaging. Under that load, `--version` p95 was 1,101 ms and BM25 p95 was 8,719 ms. The table uses separate repeat runs for these paths. Retrieval still took about five seconds per query with the index already built, making it the slowest measured subsystem. These comparisons do not isolate the cause of the difference.

A fresh WebView profile reached a titled Helion window in 949 ms in one local staging launch. This measures window creation only. Packaged launch distributions and time to an interactive chat still need measurement.

#### Hosted Linux comparison

The [Ubuntu 26.04 runner](https://github.com/mahirmlk/helion/actions/runs/52454236740/job/162267458323) ran the same CLI and workload benchmarks. Hardware, runtime versions, filesystem and background load differ between hosts. Compare repeat runs on the same host when investigating a regression.

| Operation | Samples | p50 (ms) | p95 (ms) |
|---|---:|---:|---:|
| CLI `--version` | 9 | 96.3 | 97.7 |
| CLI `--help` | 9 | 95.0 | 102.2 |
| CLI `sessions list` | 9 | 106.2 | 110.5 |
| CLI `providers list` | 9 | 101.1 | 106.1 |
| Read 8 KiB | 25 | 0.51 | 1.79 |
| Replace text in 10,000 lines | 15 | 4.13 | 6.66 |
| Append a 2 KiB journal entry | 50 | 0.44 | 0.56 |
| Sidecar through first authenticated session | 5 | 457 | 512 |
| BM25 query across 100,000 chunks | 15 | 1,201 | 1,433 |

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
bun run test             # root suite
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

The [website](https://helion.mahirmalik.in) is live. Helion v0.1.0 remains on hold pending signing, clean-machine checks, verification of published attestations and reviewer approvals. See the [release acceptance record](./docs/releases/0.1.0/acceptance.md) and [surface capability matrix](./docs/product/surface-capabilities.md).

Contributions are welcome. Start with a bug report, an eval case, a tool, a provider, or documentation. See [`CONTRIBUTING.md`](./CONTRIBUTING.md).

## License

[MIT](./LICENSE)
