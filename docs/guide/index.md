# Getting Started

Helion is a dual-interface (CLI + Desktop) AI agent harness for cloud and local models. It runs
the same headless agent core from an Ink-based terminal UI and from a Tauri 2 desktop app, with
no login, no telemetry by default, and a BYO-provider model.

## What you get

- **No login, BYO providers.** Bring your own API key. Anthropic, OpenAI, Groq, OpenRouter,
  LiteLLM, self-hosted vLLM — Helion talks to anything with a chat-completions endpoint.
- **Multi-surface.** One headless `Agent` core, two UIs (CLI, Desktop), one HTTP server, and
  gateways like Telegram. Every UI consumes the same `AsyncIterable<AgentEvent>`.
- **Custom commands.** Drop Markdown files into `.helion/commands/` to add slash commands.
  Frontmatter controls the agent, model, and template; the body supports `$ARGUMENTS`,
  positional args, `!\`shell\`` injection, and `@file` inlining.
- **Plan mode.** The agent proposes a plan; you approve before any tool runs. Toggle with
  `Tab` in the TUI.
- **MCP.** External tools (GitHub, Postgres, Playwright, Figma, your own server) plug in via
  the standard Model Context Protocol.
- **Session journal.** Every file mutation is journaled. Undo, redo, resume, and share
  sessions as portable files.
- **Hermes kanban.** Per-session task board, driven by both the user and the agent.

## Install

```bash
# macOS (planned for v0.1.0)
brew install helion-ai/tap/helion

# Windows (planned for v0.1.0)
scoop install helion

# Or run from source
git clone https://github.com/helion-ai/helion
cd helion
bun install
bun run dev:cli
```

## Next steps

- [Quick Start](./quick-start) — get a session running in two minutes.
- [First Run](./first-run) — what happens when you start Helion for the first time.
