# Helion

> A dual-interface (CLI + Desktop) AI agent harness for cloud and local models.

Helion is an open-source coding agent that works equally well with **Anthropic, OpenAI, and Groq** in the cloud, and with **Ollama, vLLM, and LM Studio** on your own machine. One headless core, multiple surfaces — a fast Ink-based CLI, a Tauri-based desktop app, an HTTP server, and gateways for chat platforms.

The name *Helion* reflects what the agent does: it co-authors the story of a codebase. It reads, writes, refactors, tests, and reasons — turn after turn, across long sessions, on real work.

---

## Features

- **No login, BYO providers.** Bring your own API key. Anthropic, OpenAI, Groq, OpenRouter, LiteLLM, self-hosted vLLM — Helion talks to anything with a chat-completions endpoint, or to a custom protocol you describe.
- **Direct provider addition.** Add a provider from the CLI (`helion connect` or `helion providers add <id>`) or the Desktop app. No account, no central proxy, no telemetry by default.
- **Custom providers.** Point Helion at any OpenAI-compatible endpoint via `baseURL` in `models.yaml`. Add a new protocol by writing a `ModelProvider` and registering it.
- **Multi-surface.** The same headless `Agent` core powers the CLI, a future Desktop, an HTTP server, and gateways like Telegram. One `AsyncIterable<AgentEvent>` for every UI.
- **Custom commands.** Drop Markdown files into `.helion/commands/` to add slash commands. Frontmatter controls the agent, model, and template; the body supports `$ARGUMENTS`, positional args, `` !`shell` `` injection, and `@file` inlining.
- **Plan mode.** The agent proposes a plan; you approve before any tool runs. Toggle between plan and build with a single keystroke.
- **Tool-server protocol.** External tools (GitHub, Postgres, Playwright, Figma, your own server) plug in via the standard Model Context Protocol.
- **Session journal.** Every file mutation is journaled. Undo, redo, resume, and share sessions as portable files.
- **Prompt caching.** Stable prefixes (system prompt, tools, conversation) are auto-marked for Anthropic prompt caching — up to 90% cheaper on repeated turns, with cache hit/cost surfaced in the usage meter.
- **Code retrieval (RAG).** A local, offline retrieval layer chunks the repo and BM25-ranks the most relevant snippets for the current query — no embedding server required.
- **Hermes kanban (coming).** Per-session task board, driven by both the user and the agent. The agent can break a request into tasks, work them in order, and mark them done.
- **Telegram gateway (coming).** Run Helion as a Telegram bot. Chat with the agent from your phone; let the agent push messages to you.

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
import { createReadTool, createBashTool, ToolRegistry } from '@helion/tools';
import { FileStore } from '@helion/fs';

const fs = new FileStore(process.cwd());
const tools = new ToolRegistry().registerAll([
  createReadTool(fs),
  createBashTool(),
]);

const agent = new Agent({
  provider: new AnthropicProvider({ apiKey: process.env.ANTHROPIC_API_KEY! }),
  tools: tools.list(),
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
UIs (CLI, Desktop, Server, Gateways)
    │ consumes AgentEvent
    ▼
Headless agent-core (ReAct loop, types, event stream)
    │ depends on
    ▼
Subsystems: context, tools, permissions, sessions, repo-map, rag, hermes, subagents, skills, hooks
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
│   ├── tools/              # tool registry + built-ins
│   ├── fs/                 # FileStore, edit engine
│   ├── shell/              # sandboxed shell
│   ├── permissions/        # static + interactive
│   ├── context/            # context manager, compaction
│   ├── repo-map/           # codebase index
│   ├── rag/                # retrieval layer (chunking + BM25)
│   ├── native/             # tokenizer (Unicode + BPE), tool-call parser, repo map core
│   ├── sessions/           # SQLite + journal session store
│   ├── mcp/                # tool-server client + adapter
│   ├── hermes/             # per-session kanban board
│   ├── gateway-telegram/   # Telegram bot gateway
│   ├── subagents/          # user-defined @-invoked subagents
│   ├── skills/             # reusable procedures (markdown)
│   ├── hooks/              # pre/post shell hooks
│   ├── plugins/            # installable bundles
│   ├── telemetry/          # opt-in only, allowlisted fields
│   ├── server/             # HTTP + SSE (planned)
│   ├── security/           # cross-platform sandbox (planned)
│   └── ui/                 # shared React components (planned)
├── apps/
│   └── desktop/            # Tauri app (planned)
├── evals/                  # test cases + runner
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
