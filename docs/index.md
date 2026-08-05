---
layout: home

hero:
  name: Helion
  text: A dual-interface AI agent harness
  tagline: One headless core. CLI, Desktop, HTTP server, and gateways — all byo-provider, all no-login.
  actions:
    - theme: brand
      text: Quick Start
      link: /guide/quick-start
    - theme: alt
      text: Architecture
      link: https://github.com/helion-ai/helion/blob/main/ARCHITECTURE.md

features:
  - title: No login, BYO providers
    details: Bring your own API key. Anthropic, OpenAI, Groq, OpenRouter, LiteLLM, self-hosted vLLM.
  - title: Multi-surface
    details: One headless core powers the CLI, the Tauri desktop app, an HTTP server, and gateways like Telegram.
  - title: Custom commands
    details: Drop Markdown files into .helion/commands/ to add slash commands with frontmatter, $ARGUMENTS, and shell/file inlining.
  - title: MCP
    details: External tools (GitHub, Postgres, Playwright, your own server) plug in via the Model Context Protocol.
  - title: Session journal
    details: Every file mutation is journaled. Undo, redo, resume, and share sessions as portable files.
  - title: Hermes kanban
    details: Per-session task board, driven by both the user and the agent.
---
