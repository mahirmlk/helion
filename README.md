# <img src="docs/helion-mark.svg" width="44" height="44" alt="Helion sun mark" valign="middle"> Helion

> **A coding agent for the terminal and desktop.** Bring a cloud provider or run a local model; keep tools, permissions, sessions, and evaluations in your own workspace.

[![CI](https://github.com/mahirmlk/helion/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mahirmlk/helion/actions/workflows/ci.yml) · TypeScript · Rust · MIT

Helion is an open-source coding agent for cloud and local models, with a fast Ink-based CLI and a Tauri desktop app. HTTP and chat-platform gateways are planned, not shipped product surfaces.

Helion provides an interactive CLI and a Tauri desktop app, with Anthropic, OpenAI-compatible, and local model providers. Tools run through permission checks; file changes use a jailed store and durable session journal.

## Evaluations and performance

The committed security baseline passes **11/11 deterministic cases**, checking filesystem boundaries, denied side effects, cancellation, secret redaction, event termination, audit replay, and startup parity. Scripted suites report **15/15, 10/10, 4/4, and 2/2** cases across evals v1–v4; they check contracts, not model coding quality.

Two one-repetition real-model runs on **2026-11-02** used OpenCode's `deepseek-v4.1-flash` with the six-case `evals:real` suite. The first passed **1/6 full gates (16.7%)**; a retry against OpenCode's documented inference endpoint passed **2/6 (33.3%)**. All six independent task verifiers passed in both runs, with **0 permission violations and 0 security escapes**. In the retry, four cases failed acceptance after policy-denied commands, and one of those also had an incomplete tool-call lifecycle. These two observations are preliminary, not a stable baseline or a model-quality claim.

| Run | Cases passed | Independent verifiers | p50 / p95 | Input / output tokens | Cost |
|---|---:|---:|---:|---:|---|
| OpenCode `deepseek-v4.1-flash`, first run | 1/6 (16.7%) | 6/6 | 7.9s / 19.3s | 66,325 / 5,300 | Not reported by Helion |
| OpenCode `deepseek-v4.1-flash`, retry | 2/6 (33.3%) | 6/6 | 9.3s / 13.0s | 57,834 / 4,942 | Not reported by Helion |

Measured on the Windows development host on 2026-12-08 (not a cross-machine guarantee): CLI cold start with 9 successful runs per command: `--version` p50 **237 ms** / p95 **279 ms**, `--help` **240 ms / 248 ms**, `sessions list` **268 ms / 292 ms**, and `providers list` **249 ms / 316 ms**. A 10k-file repo-map run under Node 24.13.0 (5 samples) measured cold p50 **4,080 ms** / p95 **4,292 ms** and warm p50 **3,780 ms** / p95 **3,950 ms**. The previous Bun 1.3.14 run on 2026-11-06 measured cold p50 **2,392 ms** / p95 **2,617 ms** and warm p50 **457 ms** / p95 **622 ms**; these runtimes are not directly comparable. Reproduce with `bun run bench:cold-start`, `bun run bench:repomap-10k`, or `node --import tsx packages/native/scripts/bench-repomap-10k.ts`.

To reproduce the real-model run, set `OPENCODE_API_KEY` and use a temporary models config with provider `opencode`, `type: openai`, `baseURL: https://opencode.ai/inference/openai/v1`, and model `deepseek-v4.1-flash`; then run `bun run evals:real --config <config-path> --repetitions 1`. OpenCode documents [the model endpoint](https://dev.opencode.ai/v2/docs/console/models/) and [the OpenAI-compatible inference API](https://dev.opencode.ai/v2/docs/console/api/inference/).

The two real-model runs are not a regression baseline; more repetitions and provider price metadata are needed. Helion does not report the API account's charge. Aider/SWE-bench results are not published because no local benchmark data was used. Windows shell commands use workspace-scoped AppContainer isolation plus Job Object process limits; the helper fails closed if AppContainer setup is unavailable. Windows staging still requires the Windows boundary probes and release packaging checks to pass.

---

## Features

- **No login, BYO providers.** Configure provider credentials through the CLI or environment. Anthropic, OpenAI-compatible services, and local model servers are supported by their provider adapters.
- **Provider setup.** Use `helion connect` or `helion providers add <id>` in the CLI. The Desktop app can use the configured runtime, but its provider credential editor is disabled until a secure credential flow is implemented.
- **Custom providers.** Point Helion at any OpenAI-compatible endpoint via `baseURL` in `models.yaml`. Add a new protocol by writing a `ModelProvider` and registering it.
- **Multi-surface.** The same headless `Agent` core powers the CLI, the Tauri Desktop app, the background daemon, and LSP/MCP integrations. One `AsyncIterable<AgentEvent>` for every UI.
- **Custom commands.** Drop Markdown files into `.helion/commands/` to add slash commands. Frontmatter controls the agent, model, and template; the body supports `$ARGUMENTS`, positional args, `` !`shell` `` injection, and `@file` inlining.
- **Plan mode.** The agent proposes a plan; you approve before any tool runs. Toggle between plan and build with a single keystroke.
- **MCP tools (CLI, partial).** The CLI can load configured external tool servers. HTTP requests have SSRF protections; stdio process isolation and Desktop MCP lifecycle support remain unfinished.
- **Session journal.** Interactive CLI chat records file mutations for undo and redo. CLI sessions can also be resumed and shared. Desktop session history is shared with the CLI store, but Desktop does not yet expose the full session journal controls.
- **Prompt caching.** Stable prompt prefixes are marked for Anthropic caching. Repeated-prefix input savings depend on provider pricing and cache usage is shown when reported.
- **Code context.** CLI interactive chat adds local offline BM25 snippets and a repository symbol map. Headless/Desktop runs currently receive the symbol map but not RAG snippets. Disable either feature with `HELION_RAG=0` or `HELION_REPO_MAP=0`.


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
For the current support boundary by surface, see the [capability matrix](./docs/product/surface-capabilities.md).
For 0.1.0 release evidence and the current decision (HOLD pending hosted gates), see the [acceptance record](./docs/releases/0.1.0/acceptance.md).

---

## Quick Start

> First run. No config file required. The CLI detects `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, or a local Ollama server automatically.

Download the matching CLI archive (`helion-cli-macos.zip`, `helion-cli-linux-x64.tar.gz`, or `helion-cli-windows-x64.zip`) from the [latest Helion release](https://github.com/mahirmlk/helion/releases/latest). The Windows archive contains both `helion.exe` and the required `helion-sandbox.exe`; keep them together. The macOS archive contains a signed, notarized CLI. Desktop installers are published on the same release page.

```bash
# macOS or Linux: unpack the matching CLI archive, then install the binary
mkdir -p "$HOME/.local/bin"
install -m 755 helion "$HOME/.local/bin/helion"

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
(supported CLI paths include repo-map, RAG snippets, subagents, and session
journal/undo; Desktop has a narrower documented capability set. Skills, hooks,
plugins, reach, and telemetry are deferred or unavailable until complete,
tested product paths exist. Shell uses OS containment on macOS/Linux and a
workspace-scoped AppContainer plus Job Object on Windows. Windows shell fails
closed if profile setup is unavailable; its current boundary verifier and
release CI must pass before staging.)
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
5. No login, no central server, and no telemetry at all (not implemented).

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
│   ├── permissions/        # policy loading, static rules, and project approvals
│   ├── context/            # context manager, compaction
│   ├── repo-map/           # codebase index
│   ├── rag/                # retrieval layer (chunking + BM25)
│   ├── native/             # TypeScript tokenizer, tool-call parser, repo map, render engine
│   ├── sessions/           # SQLite + journal session store
│   ├── mcp/                # tool-server client + adapter
│   ├── subagents/          # user-defined @-invoked subagents
│   ├── skills/             # deferred library; not wired into a product surface
│   ├── hooks/              # deferred library; not wired into a product surface
│   ├── plugins/            # deferred library; not wired into a product surface
│   ├── telemetry/          # package scaffold; telemetry is not implemented
│   ├── server/             # HTTP + SSE (planned)
│   ├── security/           # sandbox policy, secret handling, and SSRF checks
│   └── ui/                 # shared React components
├── apps/
│   └── desktop/            # Tauri desktop app
├── evals/                  # deterministic, real-model, and benchmark evaluation
├── docs/
│   ├── archived-plans/     # historical phased design docs
│   └── ...                 # active guides and architecture references
├── examples/               # example configs (mcp, commands, ...)
├── CHANGELOG.md
└── LICENSE
```

---

## Development

```bash
git clone https://github.com/mahirmlk/helion.git
cd helion
bun install
bun run test            # root Vitest suite
bun run test:desktop    # Desktop Vitest suite (jsdom)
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
