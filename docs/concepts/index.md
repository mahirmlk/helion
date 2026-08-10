# Core Concepts

How Helion works under the hood.

| Concept | What it is |
|---|---|
| [Headless Agent](./core) | The event-stream loop that powers every UI |
| [Provider Layer](./providers) | The model-API boundary, prompt caching |
| [Permissions](./permissions) | Layered safety checks on every tool call |
| [Retrieval (RAG)](./retrieval) | Chunking + BM25 to keep large repos in context |
| [Sessions](./sessions) | SQLite + append-only journal session store |
| [Rules & Episodic Memory](./rules) | `.helion/rules.md` conventions persisted across sessions |
| [Task Board](./board) | Per-session kanban board |

Each page links to the relevant `packages/` source.
