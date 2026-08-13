# Contributing to Helion

> Thanks for considering a contribution. Helion is in early development; small, focused PRs are easier to review and merge than big ones.

This guide covers the **practical** parts: setup, workflow, and how to extend Helion. For *why* Helion is built the way it is, read [`ARCHITECTURE.md`](./ARCHITECTURE.md). For *what's being worked on*, see the [GitHub Project board](../../projects) and the [`docs/archived-plans/`](./docs/archived-plans/) directory (historical reference).

For the agent (AI) contributor guide, see [`AGENTS.md`](./AGENTS.md).

---

## Quick Start

```bash
# 1. Fork & clone
git clone https://github.com/<your-username>/helion.git
cd helion

# 2. Install
# Requires Bun 1.1+ (https://bun.sh) and Rust 1.75+ (for the desktop app)
bun install

# 3. Verify
bun test
bun run check           # biome lint + format

# 4. Run the CLI in dev mode
bun run dev:cli
```

### Prerequisites

- **Bun 1.1+** — primary runtime
- **Node 20+** — fallback for users on machines without Bun (CI uses Node)
- **Rust 1.75+** — only needed for `apps/desktop/` and `packages/security/`
- **Git** — for `simple-git` to work in tests
- **Optional: Ollama** — for testing local-model code paths (`ollama serve` on localhost:11434)
- **Optional: Anthropic / OpenAI / Groq API key** — for live tests (`bun test --live`)

---

## Repository Layout

See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the full design. Quick reference:

| Path | What's there |
|---|---|
| `packages/agent-core/` | The loop, types, events, usage, cache strategy. **The heart.** |
| `packages/provider-*/` | Provider adapters (Anthropic, OpenAI-compat, Prompted fallback) |
| `packages/provider-shared/` | Shared connection pooling (keep-alive agent) shared by provider adapters |
| `packages/tools/` | Tool registry + built-in tools (Read, Edit, Bash, etc.) |
| `packages/fs/` | FileStore, edit engine, path jail |
| `packages/shell/` | Sandboxed shell executor |
| `packages/permissions/` | Static + interactive permission engine |
| `packages/context/` | Context manager, compaction, tokenizer, retrieved-snippet injection |
| `packages/repo-map/` | Ranked symbol overview (facade over `@helion/native`) |
| `packages/rag/` | Retrieval layer: chunking + BM25 ranking for RAG |
| `packages/native/` | Tokenizer (Unicode heuristic + BPE cl100k/o200k via `gpt-tokenizer`), streaming tool-call parser, parallel repo map |
| `packages/sessions/` | SQLite + append-only journal hybrid session store |
| `packages/mcp/` | MCP client + adapter |
| `packages/security/` | Sandbox policy + escape-test definitions |
| `packages/ui/` | Shared React components (CLI + Desktop) |
| `apps/desktop/` | Tauri desktop application |
| `evals/` | Eval cases + runner |
| `docs/` | VitePress documentation site |
| `docs/archived-plans/` | Historical phased implementation plans |

---

## Workflow

### 1. Pick a task

- Check the [Issues](../../issues) for `good first issue` labels
- Or claim a task from the [Project board](../../projects)
- Or propose a new feature by opening an Issue first (don't open a PR before discussing)

### 2. Create a branch

```bash
git checkout -b feat/short-description
# or: fix/short-description, refactor/short-description, docs/short-description
```

### 3. Make changes

- **Read before you write.** Always `Read` the file you're editing and the file that imports it.
- **Match the style.** Look at neighboring files; mimic their patterns.
- **Test as you go.** `bun test --watch` is your friend.
- **No drive-by refactors.** If you see something to fix, file an Issue; don't bundle it with your feature.

### 4. Verify

```bash
bun test                    # all unit tests
bun run check               # biome lint + format
bun run typecheck           # tsc --noEmit across all packages
```

If your change touches `agent-core`, `tools`, or `permissions`, also run:

```bash
bun run evals               # full eval suite (slow, uses default model)
bun run evals:quick         # subset of fast evals
```

### 5. Commit

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat(tools): add json_query tool
fix(agent-core): handle AbortSignal in stream consumer
docs(arch): update module layout diagram
refactor(fs): extract path-jail into separate module
test(edit): add 12 cases for CRLF handling
chore(deps): bump provider SDK to latest
```

**One logical change per commit.** Don't mix refactor + feature.

**Reference the plan.** If implementing a phase: `feat(agent-core): add CompletionChunk type (Phase 0)`.

### 6. Push & open a PR

```bash
git push origin feat/short-description
gh pr create --fill
```

The PR template will guide you. CI runs:
- `bun install` and `bun test`
- `bun run check` (biome)
- `bun run typecheck` (tsc)
- Provider-isolation check (no provider SDK imports in `agent-core`)

---

## Coding Standards

### TypeScript

- **Strict mode always.** See `tsconfig.base.json` for the full set of strict flags.
- **No `any`.** Use `unknown` and narrow. If a value is genuinely any-shaped, document why with a comment.
- **No `as unknown as X` casts in `agent-core`.** Provider adapters may use them only at the SDK boundary.
- **Prefer discriminated unions** over enums or class hierarchies. Tagged unions are exhaustive in TS.
- **Type exports for public APIs.** Use `export type` for types, `export interface` for interfaces, `export class` for classes.

### File naming

- Files: `kebab-case.ts` (`file-store.ts`, `edit-engine.ts`)
- Classes / types: `PascalCase` (`FileStore`, `ToolContext`)
- Functions / variables: `camelCase` (`applyEdit`, `cwd`)
- Constants: `UPPER_SNAKE` for module-level constants (`MAX_STEPS`)

### Imports

- **Workspace packages:** `@helion/<name>` (e.g., `import { Tool } from '@helion/agent-core'`)
- **External deps:** added to the specific package's `package.json`, not the root
- **No default exports** for library code. Named exports only.
- **Order:** stdlib → external → workspace → relative, with a blank line between groups. Biome sorts these.

### Comments

- **No comments unless asked.** Self-documenting code first.
- **JSDoc on public APIs.** Internal helpers can be undocumented.
- **TODO comments** must reference an Issue: `// TODO(#123): handle CRLF in line endings`.

### Error handling

- **Throw `Error` subclasses** for unrecoverable conditions (`PathEscapeError`, `ToolValidationError`).
- **Return error results** for recoverable tool failures (the model can see the message and try again).
- **Never swallow errors silently.** At minimum, log via `pino` with the error context.

---

## How to Extend Helion

### Add a new built-in tool

1. Create `packages/tools/src/builtin/<name>.ts`
2. Implement the `Tool` interface (`name`, `description`, `parameters`, `execute`)
3. Register in `packages/tools/src/builtin/index.ts` (`registerBuiltinTools`)
4. Add JSON Schema for `parameters` (validate with `ajv` in your head)
5. Add unit tests in `<name>.test.ts` next to the file
6. Add an eval case in `evals/v1/cases.yaml` that exercises it

Example:
```ts
// packages/tools/src/builtin/json-query.ts
import type { Tool, ToolContext } from '@helion/agent-core';

export const jsonQueryTool: Tool = {
  name: 'json_query',
  description: 'Query a JSON file with a simple path expression (e.g. "$.users[0].name").',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Path to the JSON file' },
      query: { type: 'string', description: 'Path expression' },
    },
    required: ['path', 'query'],
  },
  execute: async (args, ctx) => {
    const { path, query } = args as { path: string; query: string };
    const content = await ctx.fs.read(path);
    const data = JSON.parse(content);
    // ... implement query
    return JSON.stringify(result);
  },
};
```

### Add a new provider

1. Create `packages/provider-<name>/`
2. Implement `ModelProvider.complete()` returning `AsyncIterable<CompletionChunk>`
3. Translate the provider's native message format ↔ Helion `Message` and `Tool` types
4. Add a `ProviderFactory` in `packages/agent-core/src/registry.ts`
5. Add the provider to the `models.yaml` schema in `ARCHITECTURE.md`
6. Add a test that mocks the provider's HTTP layer (`msw` or `undici`'s `MockAgent`)

### Add a new slash command

1. Add `packages/cli/src/commands/<name>.tsx`
2. Register in `packages/cli/src/commands/index.ts`
3. Add help text
4. Add a Vitest test that renders the command in a mock TUI

### Add a new MCP server (for testing)

1. Add config to `examples/mcp/<name>.json`
2. Add documentation to `docs/mcp/examples/<name>.md`
3. (Optional) Ship the server in `packages/mcp-servers/<name>/` if it's broadly useful

### Add a new language to the repo-map

1. Add a symbol pattern to `SYMBOL_PATTERNS` in `packages/native/src/repomap.ts` (line-regex extraction: `kind` + `RegExp` with one capture group for the symbol name)
2. Add test fixtures in `packages/native/test/fixtures/<lang>/`
3. Update `ARCHITECTURE.md` §6.3 supported-languages list

---

## Testing

### Unit tests

Vitest, co-located as `*.test.ts` next to source.

```bash
bun test                    # run all
bun test packages/agent-core
bun test --watch
```

### Live tests

Some tests call real APIs (Anthropic, OpenAI, Ollama). They're marked `@live` and skipped by default:

```bash
bun test --live             # all tests including live
ANTHROPIC_API_KEY=sk-... bun test --live
```

Don't enable live tests in CI without coordinating; they cost money and are flaky.

### Eval suite

```bash
bun run evals               # all cases, default model
bun run evals -- --case=add-function
bun run evals -- --model=qwen2.5-coder:7b
bun run evals -- --all-models
```

Eval cases live in `evals/v1/cases.yaml` (and future versions). Each case has:
- `id` — stable identifier
- `prompt` — the user message
- `setup` — shell commands to run before
- `verify` — shell commands to run after; exit 0 = pass
- `max_turns` — budget
- `model` — which model to test against

### E2E (Desktop)

Playwright in `apps/desktop/test/e2e/`. Run with the Tauri dev server up:

```bash
cd apps/desktop
bun run tauri dev &
bun run test:e2e
```

---

## Releases

The release process is owned by `@herald` (the DevOps agent) and the project maintainers. A `CHANGELOG.md` and changesets workflow are tracked under the V1 hardening horizon and are not yet in place; for now, follow the conventional-commits format described above and let the maintainer bundle entries into release notes at tag time.

---

## Communication

- **GitHub Issues** — bug reports, feature requests
- **GitHub Discussions** — questions, ideas, show-and-tell
- **Discord** — [`#helion-dev`](https://discord.gg/helion) (link TBD) — real-time chat for contributors
- **Office hours** — TBD; the maintainer holds weekly office hours for new contributors

---

## Code of Conduct

Be kind. Assume good faith. Disagree on the merits. Help each other. See [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md) (TBD) for the full text.

---

## License

By contributing, you agree that your contributions will be licensed under [MIT](./LICENSE).
