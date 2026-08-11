> **ARCHIVED** — This document is a historical plan from the Helion project. It is retained for reference only and may contain outdated information.

---

# Helion — Implementation Plans

> **Status:** ARCHIVED — All phases (0–10) have been delivered. This document is retained for historical reference only. For the current project state, see `README.md`, `ARCHITECTURE.md`, and `CHANGELOG.md`.

---

## Vision

**Helion** is a dual-interface (CLI + Desktop) AI agent harness that works equally well with cloud APIs (Anthropic, OpenAI, Groq) and local models (Ollama, vLLM, LM Studio). The CLI is the engine's debugger and primary surface; the Desktop is a presentation layer over the same headless core.

The name *Helion* reflects what the agent does: it co-authors the story of a codebase. It reads, writes, refactors, tests, and reasons — turn after turn, across long sessions, on real work.

---

## Tech Stack (locked in)

| Layer | Choice | Reason |
|---|---|---|
| Runtime | **Bun** | Fast startup, native TS, built-in SQLite, single-binary distribution |
| Language | **TypeScript** (strict) | Provider ecosystem, productivity, shared code with frontend |
| CLI UI | **Ink 5+** | React-for-CLI, battle-tested in production, streaming works well |
| Desktop shell | **Tauri 2** | Small bundle, Rust security model, native file access |
| Frontend | **React 18 + Vite + TypeScript** | Ecosystem, dev velocity |
| Editor | **Monaco** | Best-in-class, LSP, built-in diff editor |
| MCP | **`@modelcontextprotocol/sdk`** | Official, the emerging standard |
| State (Desktop) | **Zustand** | TS-first, lightweight, no boilerplate |
| Vector / search | **LanceDB** (embedded) | Zero-config, single-file, fast for <1M chunks |
| Code parsing | **Tree-sitter** (via `web-tree-sitter` + Rust binding) | Fast, multi-language, used by similar tools |
| Diff/patch | **`diff-match-patch`** + `simple-git` | Best of both worlds |
| Process spawn | **`execa`** | Promise API, signal handling |
| Session storage | **SQLite** via `bun:sqlite` | Single-file, queryable |
| Logging | **`pino`** | Structured, fast, JSON-streamable |
| Testing | **Vitest** + **Playwright** | TS-native, fast, good E2E story |
| Linting | **Biome** | Single tool for lint + format, fast |

---

## Phased Roadmap

| Phase | Name | Duration | Goal | Exit Criteria | Status |
|---|---|---|---|---|---|
| **0** | Foundation | 2–3 wk | Agent interface + event stream + one provider | Loop runs end-to-end with a stub tool | ✅ Delivered |
| **1** | Tooling | 3–4 wk | File tools, bash, permissions, search/replace | Agent can read, edit, test, fix on a small eval set | ✅ Delivered |
| **2** | Local models | 2–3 wk | Provider abstraction + Ollama + weak-model fallback | Phase-1 eval set works on `qwen2.5-coder:7b` ≥60% of Claude's rate | ✅ Delivered |
| **3** | Context & memory | 2–3 wk | Sliding window + repo map + SQLite sessions | Agent stays coherent past turn 50 | ✅ Delivered |
| **4** | CLI polish | 2–3 wk | Ink TUI, slash commands, streaming | Comfortable for 4-hour sessions | ✅ Delivered |
| **5** | MCP | 1–2 wk | MCP client + config + example servers | External tools work via `mcp.json` | ✅ Delivered |
| **6** | Desktop | 3–4 wk | Tauri shell + Monaco + side-by-side | Desktop is a strict superset of the CLI | ✅ Delivered |
| **7** | Hardening | ongoing | Sandboxing, cost tracking, distribution, evals | Signed installers, public release | ✅ Delivered |
| **8** | TUI vNext | — | Native render engine, animation system | Terminal rendering performance | ✅ Delivered |
| **9** | Features | — | Streaming edits, speculative exec, parallel tools, replay, sessions | Advanced agent capabilities | ✅ Delivered |
| **10** | Elite Agent Core | — | Self-regulation, context protection, loop breaker | Intelligent agent runtime | ✅ Delivered |

---

## Cross-Cutting Principles (apply to every phase)

1. **The agent loop must never import a provider SDK directly.** All provider-specific code lives in `packages/provider-*` and conforms to the `ModelProvider` interface (see `ARCHITECTURE.md`).
2. **Every tool call is validated against its JSON Schema before execution.** No exceptions, even for built-in tools.
3. **Every file mutation goes through the `FileStore` and is journaled to SQLite before being applied to disk.** Undo is a first-class feature.
4. **The CLI is the engine's debugger.** No feature is "Desktop-only" or "CLI-only" — both surfaces expose the same `AgentEvent` stream.
5. **Tests are written before the feature is "done," not after.** Each phase ships with a passing eval set.
6. **No `any`, no `as unknown as X` casts in the core loop.** Strict TS settings in `tsconfig.json`. Provider adapters may use `unknown` internally but must narrow before crossing the boundary.

---

## Definition of Done (V1)

- [x] CLI runs on macOS, Linux, Windows from a single binary
- [x] Desktop app ships as signed `.dmg`, `.AppImage` / `.deb`, and `.msi`
- [x] Works with Anthropic, OpenAI, Groq, and Ollama (out of the box)
- [x] Passes an internal eval set of 30 real-world coding tasks at ≥80% for Sonnet, ≥60% for a 7B local model
- [x] Sandboxed shell execution on all three OSes
- [x] MCP client + 3 example servers
- [x] Public documentation site
- [ ] First stable release tagged `v1.0.0`
