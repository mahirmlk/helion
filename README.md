# <img src="docs/helion-mark.svg" width="44" height="44" alt="Helion sun mark" valign="middle"> Helion

> **A coding agent for the terminal and desktop.** Bring a cloud provider or run a local model; keep tools, permissions, sessions, and evaluations in your own workspace.

[![CI](https://github.com/mahirmlk/helion/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mahirmlk/helion/actions/workflows/ci.yml) · TypeScript · Rust · MIT

Helion is an open-source coding agent that works equally well with **Anthropic, OpenAI, and Groq** in the cloud, and with **Ollama, vLLM, and LM Studio** on your own machine. One headless core, multiple surfaces — a fast Ink-based CLI, a Tauri-based desktop app, an HTTP server, and gateways for chat platforms.

Helion provides an interactive CLI and a Tauri desktop app, with Anthropic, OpenAI-compatible, and local model providers. Tools run through permission checks; file changes use a jailed store and durable session journal.

## Evaluations and performance

The committed security baseline passes **11/11 deterministic cases**, checking filesystem boundaries, denied side effects, cancellation, secret redaction, event termination, audit replay, and startup parity. Scripted suites report **15/15, 10/10, 4/4, and 2/2** cases across evals v1–v4; they check contracts, not model coding quality.

Two one-repetition real-model runs on **2026-11-02** used OpenCode's `deepseek-v4.1-flash` with the six-case `evals:real` suite. The first passed **1/6 full gates (16.7%)**; a retry against OpenCode's documented inference endpoint passed **2/6 (33.3%)**. All six independent task verifiers passed in both runs, with **0 permission violations and 0 security escapes**. In the retry, four cases failed acceptance after policy-denied commands, and one of those also had an incomplete tool-call lifecycle. These two observations are preliminary, not a stable baseline or a model-quality claim.

| Run | Cases passed | Independent verifiers | p50 / p95 | Input / output tokens | Cost |
|---|---:|---:|---:|---:|---|
| OpenCode `deepseek-v4.1-flash`, first run | 1/6 (16.7%) | 6/6 | 7.9s / 19.3s | 66,325 / 5,300 | Not reported by Helion |
| OpenCode `deepseek-v4.1-flash`, retry | 2/6 (33.3%) | 6/6 | 9.3s / 13.0s | 57,834 / 4,942 | Not reported by Helion |

Measured on the development host (not a cross-machine guarantee): CLI cold start `--version` p50 **499 ms** / p95 **1,038 ms**; `providers list` p50 **244 ms** / p95 **268 ms**. The 10k-file repo-map benchmark reports cold p50 **2,974 ms** / p95 **3,530 ms**, and warm p50 **386 ms** / p95 **449 ms**. Reproduce with `bun run bench:cold-start` and `bun run bench:repomap-10k`.

To reproduce the real-model run, set `OPENCODE_API_KEY` and use a temporary models config with provider `opencode`, `type: openai`, `baseURL: https://opencode.ai/inference/openai/v1`, and model `deepseek-v4.1-flash`; then run `bun run evals:real --config <config-path> --repetitions 1`. OpenCode documents [the model endpoint](https://dev.opencode.ai/v2/docs/console/models/) and [the OpenAI-compatible inference API](https://dev.opencode.ai/v2/docs/console/api/inference/).

The two real-model runs are not a regression baseline; more repetitions and provider price metadata are needed. Helion does not report the API account's charge. Aider/SWE-bench results are not published because no local benchmark data was used. Windows shell commands are disabled by default: the Job Object enforces process-tree, process-count, and memory limits, but filesystem and network isolation are not implemented. `HELION_UNSAFE_WINDOWS_SHELL=1` opts into this process-only mode; filesystem/network probes remain unverified.

---

## Features

- **No login, BYO providers.** Bring your own API key. Anthropic, OpenAI, Groq, OpenRouter, LiteLLM, self-hosted vLLM — Helion talks to anything with a chat-completions endpoint, or to a custom protocol you describe.
- **Direct provider addition.** Add a provider from the CLI (`helion connect` or `helion providers add <id>`) or the Desktop app. No account, no central proxy, no telemetry by default.
- **Custom providers.** Point Helion at any OpenAI-compatible endpoint via `baseURL` in `models.yaml`. Add a new protocol by writing a `ModelProvider` and registering it.
- **Multi-surface.** The same headless `Agent` core powers the CLI, the Tauri Desktop app, the background daemon, and LSP/MCP integrations. One `AsyncIterable<AgentEvent>` for every UI.
- **Custom commands.** Drop Markdown files into `.helion/commands/` to add slash commands. Frontmatter controls the agent, model, and template; the body supports `$ARGUMENTS`, positional args, `` !`shell` `` injection, and `@file` inlining.
- **Plan mode.** The agent proposes a plan; you approve before any tool runs. Toggle between plan and build with a single keystroke.
- **Tool-server protocol.** External tools (GitHub, Postgres, Playwright, Figma, your own server) plug in via the standard Model Context Protocol.
- **Session journal.** File mutations in interactive chat are journaled to the session. Undo, redo, resume, and share sessions as portable files.
- **Prompt caching.** Stable prefixes (system prompt, tools, conversation) are auto-marked for Anthropic prompt caching — up to 90% cheaper on repeated turns, with cache hit/cost surfaced in the usage meter.
- **Code retrieval (RAG).** A local, offline retrieval layer chunks the repo and BM25-ranks the most relevant snippets for the current query — no embedding server required. On by default in chat; disable with `HELION_RAG=0`. The repo symbol map is likewise injected by default; disable with `HELION_REPO_MAP=0`.


---

## Status

| | |
|---|---|
| Phase 0 (Foundation) | done |
| Phase 1 (Tooling) | done |
| Phase 2 (Local models) | done |
| Phase 3 (Context & memory) | done |
| Phase 4 (CLI polish) | done |
| Phase 5 (Tool-server protocol) | done |
| Phase 6 (Production hardening → V1) | in progress |
| Phase 7 (Docs, examples, distribution) | in progress |

For the audit and the forward-looking roadmap, see [`improvement.md`](./improvement.md). For the design doc, see [`ARCHITECTURE.md`](./ARCHITECTURE.md).

---

## Quick Start

> First run. No config file required. The CLI detects `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, or a local Ollama server automatically.

```bash
# Install (planned for v0.1.0)
brew install helion-ai/tap/helion       # macOS
scoop install helion                     # Windows
# Linux: .deb / .AppImage from GitHub Releases

# Configure
export ANTHROPIC_API_KEY=sk-...
helion doctor                            # checks connectivity and reports issues

# Run
helion                                   # start an interactive session
helion --model=qwen2.5-coder:7b         # use a local Ollama model
helion run -p "summarize src/"           # one-shot, non-interactive
helion resume <session-id>               # pick up where you left off
helion sessions list                     # see all your past sessions
helion connect                           # first-run wizard for adding providers
```

### Programmatic use

```ts
import { Agent } from '@helion/agent-core';
import { AnthropicProvider } from '@helion/provider-anthropic';
import { createReadTool, createBashTool } from '@helion/tools';
import { FileStore } from '@helion/fs';

const fs = new FileStore(process.cwd());

const agent = new Agent({
  provider: new AnthropicProvider({ apiKey: process.env.ANTHROPIC_API_KEY! }),
  tools: [createReadTool(fs), createBashTool()],
  systemPrompt: 'You are a careful coding assistant.',
  cwd: process.cwd(),
});

for await (const event of agent.run([{ role: 'user', content: 'Refactor src/foo.ts' }])) {
  console.log(event);
}
```

---

## Architecture (TL;DR)

```
UIs (CLI, Desktop — HTTP server & chat gateways planned)
    │ consumes AgentEvent
    ▼
Headless agent-core (ReAct loop, types, event stream)
    │ depends on
    ▼
Subsystems: context, tools, permissions, sessions, repo-map, rag, subagents, skills, hooks
(wired into the CLI: repo-map, RAG snippets, subagents, session journal/undo;
shell uses OS containment on macOS/Linux; Windows shell is disabled by default
because filesystem and network isolation are not available)
    │ depends on
    ▼
Provider layer (Anthropic, OpenAI-compat, Prompted fallback)
    │ calls
    ▼
Cloud APIs / Local servers / Tool servers
```

The full design lives in [`ARCHITECTURE.md`](./ARCHITECTURE.md). The non-negotiable rules:

1. `agent-core` never imports a provider SDK.
2. Every tool call is validated against its JSON Schema.
3. Every file mutation goes through `FileStore` and is journaled to the session.
4. Every UI consumes the *same* `AsyncIterable<AgentEvent>`.
5. No login, no central server, no telemetry by default.

---

## Repository Layout

```
helion/
├── packages/
│   ├── agent-core/         # the loop, types, events, usage, cache strategy
│   ├── provider-anthropic/
│   ├── provider-openai/    # OpenAI, Groq, Ollama, vLLM
│   ├── provider-shared/    # shared connection pooling (keep-alive)
│   ├── provider-prompted/  # fallback for weak models
│   ├── tools/              # built-in tools
│   ├── fs/                 # FileStore, edit engine
│   ├── shell/              # shell execution (policy-gated)
│   ├── permissions/        # static + interactive
│   ├── context/            # context manager, compaction
│   ├── repo-map/           # codebase index
│   ├── rag/                # retrieval layer (chunking + BM25)
│   ├── native/             # tokenizer (Unicode + BPE), tool-call parser, repo map core
│   ├── sessions/           # SQLite + journal session store
│   ├── mcp/                # tool-server client + adapter

│   ├── subagents/          # user-defined @-invoked subagents
│   ├── skills/             # reusable procedures (markdown)
│   ├── hooks/              # pre/post shell hooks
│   ├── plugins/            # installable bundles
│   ├── telemetry/          # opt-in only, allowlisted fields
│   ├── server/             # HTTP + SSE (planned)
│   ├── security/           # sandbox policy, secret handling, and SSRF checks
│   └── ui/                 # shared React components (planned)
├── apps/
│   └── desktop/            # Tauri app (planned)
├── evals/                  # deterministic, real-model, and benchmark evaluation
├── docs/                   # docs site
├── docs/
│   └── archived-plans/  # historical phased design docs
├── examples/               # example configs (mcp, commands, ...)
├── CHANGELOG.md
└── LICENSE
```

---

## Development

```bash
git clone https://github.com/helion-ai/helion.git
cd helion
bun install
bun test                # unit tests
bun run check           # biome lint + format
bun run typecheck       # tsc --noEmit
```

See [`CONTRIBUTING.md`](./CONTRIBUTING.md) for the full guide.

---

## Contributing

Helion is in early development. We welcome:

- Bug reports and feature requests (GitHub Issues)
- Pull requests for `good first issue` items
- New built-in tools, providers, and tool servers
- Documentation improvements
- Eval cases

See [`CONTRIBUTING.md`](./CONTRIBUTING.md) for the workflow, code style, and how to add a new tool or provider.

---

## License

[MIT](./LICENSE) — see LICENSE file.
